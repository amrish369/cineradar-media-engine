/* eslint-disable @typescript-eslint/no-explicit-any -- Telegram API payloads are untyped JSON */
/**
 * Discussion group workflow (server side): catalog availability check, follow-up
 * status message with verified download link / release date / related movies,
 * and the 🔥 / 👍 / 👎 reaction votes.
 *
 * Reuses existing tables only:
 *  - movies         → availability (TMDB ID, else title + year)
 *  - payload_store  → one vote row per (title, user) + posted title details
 *  - requests       → 🔥/👍 on a title that isn't uploaded yet adds a pending request,
 *                     so the existing auto-delivery sends the file to the user
 *                     the moment the movie is uploaded.
 */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  buildFollowUpText,
  discussionAvailability,
  discussionRequestTitle,
  matchCatalog,
  parseVoteCallback,
  postKey,
  reactionRow,
  tallyVotes,
  trailerUrl,
  voteKey,
  votePrefix,
  voteToast,
  type CatalogHit,
  type DiscussionAvailability,
  type DiscussionKind,
  type DiscussionMeta,
  type DiscussionReaction,
  type ReactionCounts,
  type RelatedTitle,
} from "./discussion-post";

const CATALOG_COLS = "id,title,year,tmdb_id,original_title,media_type";
const FAR_FUTURE_MS = 3 * 365 * 24 * 60 * 60 * 1000;

const likeSafe = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/** Is this TMDB title already uploaded? Exact TMDB ID first, then title + year. */
export async function findInCatalog(
  meta: Pick<DiscussionMeta, "kind" | "tmdbId" | "title" | "year">,
): Promise<CatalogHit | null> {
  const { data: byId, error } = await supabaseAdmin
    .from("movies")
    .select(CATALOG_COLS)
    .eq("tmdb_id", meta.tmdbId)
    .limit(20);
  if (error) console.error("[discussion] catalog by id", error.message);
  const hit = matchCatalog(meta, (byId ?? []) as CatalogHit[]);
  if (hit) return hit;
  const title = (meta.title || "").trim();
  if (!title) return null;
  const pat = likeSafe(title);
  const { data: byTitle, error: e2 } = await supabaseAdmin
    .from("movies")
    .select(CATALOG_COLS)
    .or(`title.ilike.${JSON.stringify(pat)},original_title.ilike.${JSON.stringify(pat)}`)
    .limit(20);
  if (e2) console.error("[discussion] catalog by title", e2.message);
  return matchCatalog(meta, (byTitle ?? []) as CatalogHit[]);
}

/** Marks related titles that are already on CineRadar (one query by TMDB ID). */
async function markRelatedInCatalog(
  kind: DiscussionKind,
  related: RelatedTitle[],
): Promise<RelatedTitle[]> {
  const ids = related.map((r) => r.tmdbId);
  if (!ids.length) return related;
  const { data } = await supabaseAdmin
    .from("movies")
    .select(CATALOG_COLS)
    .in("tmdb_id", ids)
    .limit(200);
  const rows = (data ?? []) as CatalogHit[];
  return related.map((r) => {
    const hit = rows.find(
      (m) =>
        m.tmdb_id === r.tmdbId && (kind === "TV" ? m.media_type === "TV" : m.media_type !== "TV"),
    );
    return { ...r, catalogId: hit?.id ?? null };
  });
}

let usernameCache: { token: string; username: string | null } | null = null;
async function botUsername(token: string): Promise<string | null> {
  if (usernameCache?.token === token) return usernameCache.username;
  const { tg } = await import("./telegram-file.server");
  const r = await tg<{ username?: string }>(token, "getMe", {});
  const username = r.ok ? (r.result?.username ?? null) : null;
  usernameCache = { token, username };
  return username;
}

function asHttps(link: string | null | undefined): string | null {
  const s = (link || "").trim();
  if (!s) return null;
  if (/^@[A-Za-z0-9_]{4,}$/.test(s)) return `https://t.me/${s.slice(1)}`;
  if (/^https?:\/\//i.test(s)) return s.replace(/^http:/i, "https:");
  if (/^(t\.me|telegram\.me)\//i.test(s)) return `https://${s}`;
  return null;
}

export interface DiscussionExtras {
  status: DiscussionAvailability;
  hit: CatalogHit | null;
  trailer: string;
  related: RelatedTitle[];
}

export async function prepareDiscussionExtras(meta: DiscussionMeta): Promise<DiscussionExtras> {
  const { tmdbDiscussionExtras } = await import("./tmdb.server");
  const [hit, extras] = await Promise.all([
    findInCatalog(meta),
    tmdbDiscussionExtras(meta.kind, meta.tmdbId).catch(() => ({
      trailerKey: null,
      related: [] as RelatedTitle[],
    })),
  ]);
  const related = await markRelatedInCatalog(meta.kind, extras.related.slice(0, 5)).catch(() =>
    extras.related.slice(0, 5),
  );
  return {
    status: discussionAvailability(meta, hit),
    hit,
    trailer: trailerUrl(extras.trailerKey, meta),
    related,
  };
}

/** Keyboard for the poster post: trailer, reactions, (optional) join-discussion button. */
export function postKeyboard(
  meta: DiscussionMeta,
  extras: DiscussionExtras,
  discussionLink: string | null,
) {
  const rows: any[][] = [
    [{ text: "▶️ Trailer dekho (YouTube)", url: extras.trailer }],
    reactionRow(meta.kind, meta.tmdbId),
  ];
  if (discussionLink) rows.push([{ text: "💬 Discussion mein judo", url: discussionLink }]);
  return { inline_keyboard: rows };
}

/**
 * Reply under the post: availability status (download link / release date),
 * related movies and "ab kaun si movie upload karni hai?". Never throws.
 */
export async function sendDiscussionFollowUp(opts: {
  token: string;
  chatId: number;
  replyTo: number | null;
  meta: DiscussionMeta;
  extras: DiscussionExtras;
  mainGroupLink: string | null;
}): Promise<number | null> {
  const { token, chatId, replyTo, meta, extras } = opts;
  try {
    const { tg } = await import("./telegram-file.server");
    const uname = await botUsername(token);
    const rows: any[][] = [];
    if (extras.status === "available" && extras.hit && uname) {
      rows.push([
        { text: "⬇️ Download Now", url: `https://t.me/${uname}?start=dl_${extras.hit.id}` },
      ]);
    }
    const main = asHttps(opts.mainGroupLink);
    if (extras.status === "available" && main)
      rows.push([{ text: "📢 Main Group Join Karo", url: main }]);
    if (uname) {
      for (const r of extras.related.filter((x) => x.catalogId).slice(0, 3)) {
        rows.push([
          {
            text: `⬇️ ${r.title}${r.year ? ` (${r.year})` : ""}`.slice(0, 60),
            url: `https://t.me/${uname}?start=dl_${r.catalogId}`,
          },
        ]);
      }
    }
    rows.push([{ text: "▶️ Trailer dekho (YouTube)", url: extras.trailer }]);
    const body: Record<string, unknown> = {
      chat_id: chatId,
      text: buildFollowUpText(meta, extras.status, extras.related),
      link_preview_options: { is_disabled: true },
      reply_markup: { inline_keyboard: rows },
    };
    if (replyTo) body.reply_parameters = { message_id: replyTo, allow_sending_without_reply: true };
    const r = await tg<{ message_id: number }>(token, "sendMessage", body);
    if (!r.ok) console.error("[discussion] follow-up", r.description);
    return r.ok ? (r.result?.message_id ?? null) : null;
  } catch (e) {
    console.error("[discussion] follow-up", (e as Error).message);
    return null;
  }
}

/** Remember the posted title so votes know its name/year without calling TMDB again. */
export async function savePostedTitle(meta: DiscussionMeta): Promise<void> {
  await supabaseAdmin.from("payload_store").upsert(
    {
      key: postKey(meta.kind, meta.tmdbId),
      data: {
        kind: meta.kind,
        tmdbId: meta.tmdbId,
        title: meta.title,
        year: meta.year,
        releaseDate: meta.releaseDate,
      } as any,
      expires_at: new Date(Date.now() + FAR_FUTURE_MS).toISOString(),
    },
    { onConflict: "key" },
  );
}

async function postedTitle(kind: DiscussionKind, tmdbId: number) {
  const { data } = await supabaseAdmin
    .from("payload_store")
    .select("data")
    .eq("key", postKey(kind, tmdbId))
    .maybeSingle();
  const p = (data as any)?.data;
  if (p?.title) return p as { title: string; year: number | null; releaseDate: string | null };
  const { tmdbDiscussionMeta } = await import("./tmdb.server");
  const meta = await tmdbDiscussionMeta(kind, tmdbId);
  return meta ? { title: meta.title, year: meta.year, releaseDate: meta.releaseDate } : null;
}

export async function voteCounts(kind: DiscussionKind, tmdbId: number): Promise<ReactionCounts> {
  const { data } = await supabaseAdmin
    .from("payload_store")
    .select("data")
    .like("key", `${votePrefix(kind, tmdbId)}%`)
    .limit(20000);
  return tallyVotes(((data ?? []) as any[]).map((r) => r.data ?? {}));
}

/**
 * Save one user's vote. Same vote twice = duplicate (nothing changes); a different
 * button changes the vote. 🔥/👍 on a not-yet-uploaded title adds a pending request
 * so the user gets the file automatically on upload; 👎 removes that request again.
 */
export async function recordDiscussionVote(v: {
  userId: number;
  username: string | null;
  kind: DiscussionKind;
  tmdbId: number;
  reaction: DiscussionReaction;
}): Promise<{ previous: DiscussionReaction | null; duplicate: boolean; willNotify: boolean }> {
  const key = voteKey(v.kind, v.tmdbId, v.userId);
  const { data: row } = await supabaseAdmin
    .from("payload_store")
    .select("data")
    .eq("key", key)
    .maybeSingle();
  const prev = ((row as any)?.data ?? null) as {
    reaction: DiscussionReaction;
    requestId?: number | null;
    ownRequest?: boolean;
  } | null;
  if (prev?.reaction === v.reaction) {
    return { previous: prev.reaction, duplicate: true, willNotify: !!prev.requestId };
  }

  let requestId: number | null = prev?.requestId ?? null;
  let ownRequest = !!prev?.ownRequest;
  const wantsNotify = v.reaction !== "not";

  if (wantsNotify && !requestId) {
    const info = await postedTitle(v.kind, v.tmdbId);
    if (info) {
      const hit = await findInCatalog({
        kind: v.kind,
        tmdbId: v.tmdbId,
        title: info.title,
        year: info.year,
      });
      if (!hit) {
        const { findPendingRequest, insertRequest } = await import("./db.server");
        const title = discussionRequestTitle(info);
        const existing = await findPendingRequest(v.userId, title).catch(() => null);
        if (existing) {
          requestId = existing.id;
          ownRequest = false;
        } else {
          const created = await insertRequest(v.userId, v.username, title);
          if (created) {
            requestId = created.id;
            ownRequest = true;
          }
        }
      }
    }
  }
  if (!wantsNotify && requestId) {
    if (ownRequest) {
      await supabaseAdmin.from("requests").delete().eq("id", requestId).eq("status", "pending");
    }
    requestId = null;
    ownRequest = false;
  }

  await supabaseAdmin.from("payload_store").upsert(
    {
      key,
      data: { reaction: v.reaction, requestId, ownRequest, at: new Date().toISOString() } as any,
      expires_at: new Date(Date.now() + FAR_FUTURE_MS).toISOString(),
    },
    { onConflict: "key" },
  );

  return { previous: prev?.reaction ?? null, duplicate: false, willNotify: !!requestId };
}

/** Reaction button tap inside the discussion group. The bot replies only with a popup toast. */
export async function handleDiscussionVote(ctx: any): Promise<void> {
  const cq = ctx.callbackQuery;
  const vote = parseVoteCallback(cq?.data);
  if (!vote || !ctx.from?.id) {
    await ctx.answerCallbackQuery().catch(() => {});
    return;
  }
  try {
    const { isBanned } = await import("./db.server");
    if (await isBanned(ctx.from.id)) {
      await ctx
        .answerCallbackQuery({ text: "🚫 Aap banned ho, vote nahi kar sakte." })
        .catch(() => {});
      return;
    }
    const res = await recordDiscussionVote({
      userId: ctx.from.id,
      username: ctx.from.username ?? null,
      kind: vote.kind,
      tmdbId: vote.tmdbId,
      reaction: vote.reaction,
    });
    await ctx
      .answerCallbackQuery({
        text: voteToast(res.previous, vote.reaction, res.willNotify),
        show_alert: false,
      })
      .catch(() => {});
    if (res.duplicate) return;

    // Refresh the counts on the reaction row, keep every other button as it is.
    const msg = cq.message;
    const kb: any[][] | undefined = msg?.reply_markup?.inline_keyboard;
    if (!msg || !kb) return;
    const counts = await voteCounts(vote.kind, vote.tmdbId);
    const next = kb.map((row) =>
      row.some((b: any) => typeof b.callback_data === "string" && b.callback_data.startsWith("dv:"))
        ? reactionRow(vote.kind, vote.tmdbId, counts)
        : row,
    );
    await ctx.api
      .editMessageReplyMarkup(msg.chat.id, msg.message_id, {
        reply_markup: { inline_keyboard: next },
      })
      .catch(() => {});
  } catch (e) {
    console.error("[discussion vote]", (e as Error).message);
    await ctx
      .answerCallbackQuery({ text: "⚠️ Vote save nahi hua, thodi der baad dobara try karo." })
      .catch(() => {});
  }
}
