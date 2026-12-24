/**
 * Posts one update in the discussion group when a new, TMDB-verified movie or web
 * series enters the database. More files of the same title edit that post
 * (quality, audio, total files) and never create another one.
 *
 * State lives in payload_store under "dnew:<M|T>:<tmdbId>". The key is the primary
 * key, so when ten files arrive together only one of them can insert it and post.
 */
import type { Json } from "@/integrations/supabase/types";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { fetchMovieById, type MovieRow } from "./db.server";
import { trailerUrl, type DiscussionKind } from "./discussion-post";
import {
  buildNewTitleCaption,
  isFreshUpload,
  isSameUnverifiedTitle,
  kindOf,
  NEW_TITLE_WINDOW_MS,
  newTitleKey,
  plainTitle,
  titleStartParam,
  type NewTitleFile,
  type NewTitleInfo,
} from "./new-title-post";
import { getSettings } from "./settings.server";
import { activeBotToken, tg, type TgResult } from "./telegram-file.server";

/**
 * sending: being posted now · retry: not posted, try again · posted: done ·
 * stale: posted, but the latest edit didn't go through · failed: gave up.
 */
interface PostState {
  status: "sending" | "retry" | "posted" | "stale" | "failed";
  kind: DiscussionKind;
  tmdbId: number;
  attempts: number;
  chatId?: number;
  messageId?: number;
  photo?: boolean;
  caption?: string;
  info?: NewTitleInfo;
}

export type AnnounceResult = "posted" | "updated" | "skipped" | "retry" | "failed";

const MAX_ATTEMPTS = 5;
const KEEP_MS = 3 * 365 * 24 * 60 * 60 * 1000;
const FILE_COLS = "id,title,year,language,quality,media_type,tmdb_id";
const scanKey = (movieId: number) => `dscan:${movieId}`;
const asJson = (v: unknown) => v as NonNullable<Json>;

/** Files imported by a channel scan are old catalog, not new releases. */
export async function markScannedFile(movieId: number): Promise<void> {
  const { error } = await supabaseAdmin.from("payload_store").upsert(
    {
      key: scanKey(movieId),
      data: asJson({ movieId }),
      expires_at: new Date(Date.now() + 2 * NEW_TITLE_WINDOW_MS).toISOString(),
    },
    { onConflict: "key" },
  );
  if (error) console.error("[new title] mark scan", error.message);
}

/** Every file of one title. */
export async function fetchTitleFiles(kind: DiscussionKind, tmdbId: number): Promise<MovieRow[]> {
  const { data, error } = await supabaseAdmin
    .from("movies")
    .select("*")
    .eq("tmdb_id", tmdbId)
    .order("id", { ascending: true })
    .limit(1000);
  if (error) throw new Error(error.message);
  return ((data ?? []) as MovieRow[]).filter((r) => kindOf(r.media_type) === kind);
}

async function countedFiles(kind: DiscussionKind, tmdbId: number): Promise<NewTitleFile[]> {
  const { data, error } = await supabaseAdmin
    .from("movies")
    .select(`${FILE_COLS},audit_status`)
    .eq("tmdb_id", tmdbId)
    .limit(1000);
  if (error) throw new Error(error.message);
  return (data ?? []).filter(
    (r) =>
      kindOf(r.media_type) === kind &&
      r.audit_status !== "invalid" &&
      r.audit_status !== "duplicate",
  );
}

/** Was this title in the database before now? Throws when it can't be checked. */
async function existedBefore(row: MovieRow, kind: DiscussionKind, tmdbId: number) {
  const { data: same, error } = await supabaseAdmin
    .from("movies")
    .select("id,media_type,created_at")
    .eq("tmdb_id", tmdbId)
    .order("created_at", { ascending: true })
    .limit(1000);
  if (error) throw new Error(error.message);
  const rows = (same ?? []).filter((r) => kindOf(r.media_type) === kind);
  if (rows.some((r) => !isFreshUpload(r.created_at))) return true;

  const ids = [...new Set([row.id, ...rows.map((r) => r.id)])].slice(0, 200);
  const { data: scanned, error: scanErr } = await supabaseAdmin
    .from("payload_store")
    .select("key")
    .in("key", ids.map(scanKey))
    .limit(1);
  if (scanErr) throw new Error(scanErr.message);
  if (scanned?.length) return true;

  // Older files of the same title that never got a TMDB match.
  const title = plainTitle(kind, row.title);
  const { data: loose, error: looseErr } = await supabaseAdmin
    .from("movies")
    .select("title,year,media_type")
    .is("tmdb_id", null)
    .ilike("title", `${title.replace(/[\\%_]/g, (c) => `\\${c}`)}%`)
    .lt("created_at", new Date(Date.now() - NEW_TITLE_WINDOW_MS).toISOString())
    .limit(200);
  if (looseErr) throw new Error(looseErr.message);
  if ((loose ?? []).some((r) => isSameUnverifiedTitle({ kind, title, year: row.year }, r)))
    return true;

  // A broken series file that was removed and is now being re-uploaded.
  const { data: removed, error: backupErr } = await supabaseAdmin
    .from("movie_backups")
    .select("row_data")
    .eq("action", "remove")
    .eq("row_data->>tmdb_id", String(tmdbId))
    .limit(50);
  if (backupErr) console.warn("[new title] backups", backupErr.message);
  return (removed ?? []).some((b) => {
    const old = b.row_data as { media_type?: string | null; created_at?: string } | null;
    return kindOf(old?.media_type) === kind && !isFreshUpload(old?.created_at ?? "");
  });
}

async function readState(key: string): Promise<PostState | null> {
  const { data, error } = await supabaseAdmin
    .from("payload_store")
    .select("data")
    .eq("key", key)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data?.data as unknown as PostState | undefined) ?? null;
}

async function saveState(key: string, state: PostState): Promise<void> {
  const { error } = await supabaseAdmin
    .from("payload_store")
    .update({ data: asJson(state) })
    .eq("key", key);
  if (error) console.error("[new title] save", error.message);
}

/** Only one caller can win: the first insert, or the first to take over a retry. */
async function claim(key: string, state: PostState, retry: boolean): Promise<boolean> {
  if (retry) {
    const { data, error } = await supabaseAdmin
      .from("payload_store")
      .update({ data: asJson(state) })
      .eq("key", key)
      .eq("data->>status", "retry")
      .select("key");
    if (error) throw new Error(error.message);
    return (data?.length ?? 0) > 0;
  }
  const { error } = await supabaseAdmin.from("payload_store").insert({
    key,
    data: asJson(state),
    expires_at: new Date(Date.now() + KEEP_MS).toISOString(),
  });
  if (!error) return true;
  if (error.code === "23505") return false;
  throw new Error(error.message);
}

async function loadInfo(
  kind: DiscussionKind,
  tmdbId: number,
): Promise<{ info: NewTitleInfo; image: string | null } | null> {
  const { tmdbDetailById, tmdbDiscussionExtras, tmdbDiscussionMeta, tmdbTvDetailById } =
    await import("./tmdb.server");
  const [meta, extras, detail] = await Promise.all([
    tmdbDiscussionMeta(kind, tmdbId),
    tmdbDiscussionExtras(kind, tmdbId, 0).catch(() => null),
    (kind === "TV" ? tmdbTvDetailById(tmdbId) : tmdbDetailById(tmdbId)).catch(() => null),
  ]);
  if (!meta?.title) return null;
  return {
    info: {
      kind,
      tmdbId,
      title: meta.title,
      year: meta.year,
      releaseDate: meta.releaseDate,
      rating: meta.rating,
      genres: meta.genres,
      runtime: detail?.runtime ?? null,
      trailer: trailerUrl(extras?.trailerKey, meta),
    },
    image: meta.posterUrl ?? detail?.backdrop_url ?? null,
  };
}

let botName: { token: string; username: string } | null = null;
async function keyboard(token: string, info: NewTitleInfo) {
  if (botName?.token !== token) {
    const r = await tg<{ username?: string }>(token, "getMe", {});
    if (!r.result?.username) throw new Error(`getMe: ${r.description ?? "no username"}`);
    botName = { token, username: r.result.username };
  }
  const link = `https://t.me/${botName.username}?start=${titleStartParam(info.kind, info.tmdbId)}`;
  return {
    inline_keyboard: [
      [
        { text: "⚡ Get File ⚡", url: link },
        { text: "▶️ Trailer", url: info.trailer },
      ],
    ],
  };
}

const isTemporary = (r: TgResult) => {
  const code = r.error_code ?? 0;
  return code === 429 || code === 0 || code >= 500;
};

async function publish(key: string, state: PostState, chatId: number): Promise<AnnounceResult> {
  const again = async (reason: string, countIt = true): Promise<AnnounceResult> => {
    const attempts = state.attempts + (countIt ? 1 : 0);
    const status = attempts >= MAX_ATTEMPTS ? "failed" : "retry";
    console.error(`[new title] ${key} ${status}: ${reason}`);
    await saveState(key, { ...state, status, attempts });
    return status;
  };
  let sent: TgResult<{ message_id: number }>;
  let token: string;
  let info: NewTitleInfo;
  let caption: string;
  let photo: boolean;
  try {
    const [loaded, files, activeToken] = await Promise.all([
      loadInfo(state.kind, state.tmdbId),
      countedFiles(state.kind, state.tmdbId),
      activeBotToken(),
    ]);
    if (!loaded) return again("TMDB details not available");
    if (!files.length) return again("no files");
    token = activeToken;
    info = loaded.info;
    caption = buildNewTitleCaption(info, files);
    photo = !!loaded.image;
    const common = {
      chat_id: chatId,
      parse_mode: "HTML",
      reply_markup: await keyboard(token, info),
    };
    const asText = () =>
      tg<{ message_id: number }>(token, "sendMessage", { ...common, text: caption });
    sent = photo
      ? await tg(token, "sendPhoto", { ...common, photo: loaded.image, caption })
      : await asText();
    if (!sent.ok && photo && sent.error_code === 400 && /photo|url|file/i.test(sent.description!)) {
      photo = false;
      sent = await asText();
    }
  } catch (e) {
    return again((e as Error).message);
  }
  if (!sent.ok) {
    // No clear answer from Telegram: it may have posted, so never send a second one.
    if (isTemporary(sent) && sent.error_code !== 429) {
      console.error(`[new title] ${key} unknown result: ${sent.description}`);
      await saveState(key, { ...state, status: "failed" });
      return "failed";
    }
    return again(sent.description || "Telegram error", sent.error_code !== 429);
  }
  const posted: PostState = {
    ...state,
    status: "posted",
    chatId,
    messageId: sent.result?.message_id,
    photo,
    caption,
    info,
  };
  await saveState(key, posted);
  // Files that arrived while this was being posted.
  await syncPost(key, posted);
  return "posted";
}

/** Edit the existing post until it matches the files in the database. */
async function syncPost(key: string, state: PostState): Promise<AnnounceResult> {
  const { info, chatId, messageId } = state;
  if (!info || !chatId || !messageId) return "skipped";
  let changed = false;
  let current = state;
  for (let i = 0; i < 3; i++) {
    const files = await countedFiles(info.kind, info.tmdbId);
    if (!files.length) break;
    const caption = buildNewTitleCaption(info, files);
    if (caption === current.caption && current.status === "posted") break;
    const token = await activeBotToken();
    const r = await tg(token, state.photo ? "editMessageCaption" : "editMessageText", {
      chat_id: chatId,
      message_id: messageId,
      [state.photo ? "caption" : "text"]: caption,
      parse_mode: "HTML",
      reply_markup: await keyboard(token, info),
    });
    if (!r.ok && !/not modified/i.test(r.description || "")) {
      console.error(`[new title] ${key} edit: ${r.description}`);
      await saveState(key, { ...current, status: isTemporary(r) ? "stale" : "posted" });
      return "skipped";
    }
    changed = true;
    current = { ...current, status: "posted", caption };
    await saveState(key, current);
  }
  return changed ? "updated" : "skipped";
}

async function continuePost(
  key: string,
  state: PostState,
  chatId: number,
): Promise<AnnounceResult> {
  if (state.status === "posted" || state.status === "stale") return syncPost(key, state);
  if (state.status !== "retry") return "skipped";
  const next: PostState = { ...state, status: "sending" };
  return (await claim(key, next, true)) ? publish(key, next, chatId) : "skipped";
}

/** Call after a file is saved or gets its TMDB match. Never throws. */
export async function announceNewTitle(movieId: number): Promise<AnnounceResult> {
  try {
    const { discussion_group_id: chatId } = await getSettings();
    if (!chatId) return "skipped";
    const row = await fetchMovieById(movieId);
    if (!row?.tmdb_verified || !row.tmdb_id) return "skipped";
    const kind = kindOf(row.media_type);
    const key = newTitleKey(kind, row.tmdb_id);
    const state = await readState(key);
    if (state) return await continuePost(key, state, chatId);
    if (!isFreshUpload(row.created_at)) return "skipped";
    if (await existedBefore(row, kind, row.tmdb_id)) return "skipped";
    const first: PostState = { status: "sending", kind, tmdbId: row.tmdb_id, attempts: 0 };
    if (!(await claim(key, first, false))) return "skipped";
    return await publish(key, first, chatId);
  } catch (e) {
    console.error("[new title]", movieId, (e as Error).message);
    return "skipped";
  }
}

/** Minute job: posts and edits Telegram or TMDB refused earlier. */
export async function retryNewTitlePosts(limit = 5): Promise<{ new_title_retries: number }> {
  const { discussion_group_id: chatId } = await getSettings();
  if (!chatId) return { new_title_retries: 0 };
  const { data, error } = await supabaseAdmin
    .from("payload_store")
    .select("key,data")
    .like("key", "dnew:%")
    .in("data->>status", ["retry", "stale"])
    .limit(limit);
  if (error) throw new Error(error.message);
  for (const r of data ?? []) {
    await continuePost(r.key, r.data as unknown as PostState, chatId).catch((e) =>
      console.error("[new title] retry", r.key, (e as Error).message),
    );
  }
  return { new_title_retries: data?.length ?? 0 };
}
