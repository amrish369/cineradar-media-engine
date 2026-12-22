import { Bot, InlineKeyboard, type Context } from "grammy";
import type { Message, UserFromGetMe } from "grammy/types";
import Fuse from "fuse.js";
import {
  chooseSeriesDeliveryEntries,
  coveredSeriesEpisodes,
  groupSeriesCatalog,
  missingSeriesEpisodes,
  parseSeriesCatalogFile,
  parseSmart,
  seriesTag,
  sortSeriesEntries,
  type SeriesCatalogEntry,
  type SeriesCatalogGroup,
  uploadIdentity,
  withSeriesTag,
} from "./smart-parse.server";
import {
  BOT_TOKEN,
  BOT_USERNAME,
  CHANNEL,
  CHANNEL_USERNAME,
  BACKUP_CHANNEL,
  BACKUP_CHANNEL_USERNAME,
  INSTAGRAM_URL,
  ADMIN_IDS,
  PRIMARY_ADMIN,
  isAdmin,
} from "./config.server";
import { MOOD_MAP, detectMood } from "./mood";
import {
  buildMovieEntries,
  fileMatchesRequestedQuality,
  filesForLanguage,
  filesForQuality,
  groupMovieFiles,
  movieLanguageOptions,
  movieQualityChoices,
  movieQualityOptions,
  parseQualityRequest,
  qualityLabel,
  qualityRequestTitle,
  type MovieEntry,
  type MovieGroup,
  flattenMovieFiles,
  movieFileButtonStyle,
  movieFileDetail,
} from "./movie-catalog";
import { detectUploadQuality, detectionLabel, type QualityDetection } from "./quality-detect";
import { formatSeasonStatusLine, seriesStatusForRows } from "./series-status.server";
import {
  getIndianMoviesByType,
  tmdbSearchByTitle,
  tmdbSearchMultiple,
  tmdbSearchTvMultiple,
  tmdbSearchTvProgressive,
  tmdbTvDetailById,
  tmdbTvSeasonInfo,
  tmdbTvReleasedSeasons,
  tmdbVerify,
} from "./tmdb.server";
import {
  smartSearch,
  fuzzySuggest,
  buildSearchText,
  generateAliases,
  normalizeTitle,
} from "./search.server";
import { extractSeriesIntent } from "./series-query";
import {
  banUser,
  clearPendingUpload,
  deleteMovie,
  endConvo,
  fetchAllMovies,
  fetchMoviesByIds,
  fetchMovieById,
  findPendingRequest,
  fulfillRequest,
  getActiveConvo,
  getPayload,
  consumePayload,
  getPendingUpload,
  getUser,
  getUserRequests,
  insertMovie,
  insertRequest,
  isBanned,
  listAllUsers,
  listPendingRequests,
  logChat,
  setConvo,
  setPendingUpload,
  storePayload,
  trackUser,
  unbanUser,
  updateMovie,
  userDisplayName,
  type MovieRow,
  fetchCandidatesFor,
  clearSearchCache,
} from "./db.server";
import { insertBroadcastLog, getSentTmdbIds, markTmdbSent } from "./db.server";
import { getSettings, setSetting, normaliseChatRef, asHttpsLink } from "./settings.server";
import {
  archiveMovieToStorage,
  getMigrationDbStats,
  getMigrationProgress,
  runMigration,
  stopMigration,
} from "./storage.server";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { enqueueDelete } from "./delete-queue.server";
import {
  parseCaption as parseCaptionClean,
  requestMatchesMovie,
  stripJunk,
} from "./caption.server";
import { tmdbDetailById } from "./tmdb.server";
import { planEpisodeButtons, planSeasonButtons } from "./series-audit";
import {
  createSeriesRequest,
  handleSeriesFileIndexed,
  type SeriesRequestRow,
} from "./series-requests.server";
import { parseReferralStart, referralLink } from "./referral";
import { defer, flushDeferred } from "./deferred";
import type { ScanProgress } from "./scanner.server";
import type { SearchOptions } from "./search.server";
import type { TMDBIndian } from "./tmdb.server";
import type { PendingUpload } from "./db.server";

// ─── helpers ────────────────────────────────────────────────
function sanitize(s: string | undefined): string {
  if (typeof s !== "string") return "";
  return s.replace(/[<>]/g, "").trim().slice(0, 200);
}
function escapeMarkdown(t: string | undefined): string {
  if (typeof t !== "string") return "";
  return t.replace(/([_*[\]()~`>#+\-=|{}.!])/g, "\\$1");
}
function fmtSize(bytes: number | null | undefined): string {
  if (!bytes) return "";
  const mb = bytes / (1024 * 1024);
  return mb >= 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${Math.round(mb)} MB`;
}

type BotApi = Context["api"];
type FileSendOpts = Parameters<BotApi["sendVideo"]>[2];
type MoviePatch = Parameters<typeof updateMovie>[1];

function fileKindFromMessage(msg: { document?: unknown } | null | undefined): "video" | "document" {
  return msg?.document ? "document" : "video";
}

const joinPromptAt = new Map<number, number>();

/** Join-groups prompt in the user's DM (works with any bot api instance). */
async function sendJoinPrompt(api: BotApi, uid: number, intro?: string) {
  const s = await getSettings();
  const kb = new InlineKeyboard();
  const mainLink = asHttpsLink(s.main_group_link || s.force_join_link);
  const backupLink = asHttpsLink(s.backup_group_link);
  if (mainLink) kb.url("📢 Main Group Join Karein", mainLink).row();
  if (backupLink) kb.url("🗂️ Backup Group Join Karein", backupLink).row();
  kb.text("✅ Sab Join Kar Li — Verify", "verify_join");
  await api.sendMessage(
    uid,
    intro ??
      `🔒 *File lene ke liye Main aur Backup group join hona zaroori hai.*\n\n` +
        `Aap abhi in groups mein nahi ho (ya group chhod diya hai). Dono join karke *Verify* dabaao, phir file mil jayegi.`,
    { parse_mode: "Markdown", reply_markup: kb },
  );
}

/**
 * Every file going to a user's DM is checked live: user must be in BOTH the
 * main and backup group right now. Groups/channels (negative ids) and admins
 * are not checked. Throws GateBlockedError and shows the join prompt (max once
 * a minute) when the user is not allowed.
 */
async function assertCanReceiveFile(api: BotApi, chatId: number | string) {
  const uid = Number(chatId);
  if (!Number.isFinite(uid) || uid <= 0) return;
  if (isAdmin(uid)) return;
  const { getUserGateStatus, GateBlockedError } = await import("./membership.server");
  const st = await getUserGateStatus(api, uid, { assumeStarted: true });
  if (st.ok) return;
  const last = joinPromptAt.get(uid) || 0;
  if (Date.now() - last > 60_000) {
    joinPromptAt.set(uid, Date.now());
    await sendJoinPrompt(api, uid).catch(() => {});
  }
  throw new GateBlockedError(st);
}

function isGateBlocked(e: unknown): boolean {
  return (e as { name?: string } | null)?.name === "GateBlockedError";
}

async function sendMovieFile(
  api: BotApi,
  chatId: number | string,
  movie: MovieRow,
  opts: FileSendOpts,
) {
  await assertCanReceiveFile(api, chatId);
  const sent = await sendMovieFileRaw(api, chatId, movie, opts);
  // Dashboard downloads graph / top downloads (users only, not groups or channels).
  const uid = Number(chatId);
  if (Number.isFinite(uid) && uid > 0) {
    const { logDownload } = await import("./insights.server");
    await logDownload(uid, movie);
  }
  return sent;
}

async function sendMovieFileRaw(
  api: BotApi,
  chatId: number | string,
  movie: MovieRow,
  opts: FileSendOpts,
) {
  if (movie.storage_chat_id && movie.storage_message_id) {
    try {
      return await api.copyMessage(chatId, movie.storage_chat_id, movie.storage_message_id, opts);
    } catch (e) {
      console.error(
        "[sendMovieFile] copyMessage failed, falling back to file_id",
        movie.id,
        (e as Error).message,
      );
    }
  }
  if (movie.file_kind === "document") {
    return api.sendDocument(chatId, movie.file_id, opts);
  }
  return api.sendVideo(chatId, movie.file_id, opts);
}

function parseCaption(raw: string) {
  return parseCaptionClean(raw);
}

/**
 * Chats currently sending "permanent" messages (skip auto-delete).
 * Permanent (never auto-deleted):
 *   - request auto-delivery files + request status updates sent to the user
 *   - admin → user messages (/dm, /reply, /convo, custom reply)
 *   - request details sent to admins (new request, notes, /pending, convo relay)
 *   - promotions posted to groups (/promote, /promotion)
 *   - broadcasts (sent outside grammY, so the transformer never queues them)
 * Everything else, including normal search downloads, is auto-deleted.
 */
const keepChats = new Map<number, number>();
async function keepMsg<T>(chatId: number | string, fn: () => Promise<T>): Promise<T> {
  const id = Number(chatId);
  keepChats.set(id, (keepChats.get(id) || 0) + 1);
  try {
    return await fn();
  } finally {
    const n = (keepChats.get(id) || 1) - 1;
    if (n <= 0) keepChats.delete(id);
    else keepChats.set(id, n);
  }
}

/**
 * Web-series side of a new upload: link re-upload slots and answer season/episode
 * requests. Movies return immediately, so movie behaviour is unchanged.
 */
async function onSeriesFileIndexed(api: Context["api"], movie: MovieRow): Promise<number> {
  try {
    const parsed = parseSeriesCatalogFile(movie);
    if (!parsed) return 0;
    const tag = (req: SeriesRequestRow) =>
      `S${String(req.season ?? 0).padStart(2, "0")}${req.episode ? `E${String(req.episode).padStart(2, "0")}` : ""}`;
    const result = await handleSeriesFileIndexed(movie, {
      deliver: async (userId, req) => {
        const kb = await withBackupKb(
          new InlineKeyboard().url("📷 Instagram", INSTAGRAM_URL),
          movie.id,
        );
        await keepMsg(userId, () =>
          sendMovieFile(api, userId, movie, {
            caption:
              `🎉 *Aapki Request Ready Hai!*\n\n` +
              `📺 *${escapeMarkdown(movie.title)}*${movie.year ? ` (${movie.year})` : ""}\n` +
              `🌐 ${movie.language || "N/A"} | 📺 ${movie.quality || "N/A"}\n\n` +
              `📩 Aapne request kiya tha: _${escapeMarkdown(`${parsed.title} ${tag(req)}`)}_`,
            parse_mode: "Markdown",
            reply_markup: kb,
          }),
        );
        return true;
      },
      notifySeason: async (userId, req) => {
        await keepMsg(userId, () =>
          api.sendMessage(
            userId,
            `🎉 *${escapeMarkdown(parsed.title)} · Season ${req.season}* ab available hai!\n\n` +
              `Bot mein "${escapeMarkdown(parsed.title)}" search karke Season ${req.season} kholein.`,
            { parse_mode: "Markdown" },
          ),
        );
        return true;
      },
      fulfil: (id) => fulfillRequest(id),
    });
    return result.delivered + result.notified;
  } catch (e) {
    console.error("[series indexed]", movie.id, (e as Error).message);
    return 0;
  }
}

/** Smart auto-delivery of a newly saved/fixed movie to all matching pending requests. */
async function autoDeliverPending(api: Context["api"], movie: MovieRow): Promise<number> {
  let delivered = await onSeriesFileIndexed(api, movie);
  try {
    // Season/episode requests are answered by onSeriesFileIndexed only.
    const pending = (await listPendingRequests()).filter((req) => {
      const kind = (req as { kind?: string }).kind;
      return kind !== "season" && kind !== "episode";
    });
    const titles = [movie.title, movie.original_title || "", ...(movie.aliases || [])].filter(
      Boolean,
    );
    const matched = pending.filter((req) => {
      // "[Quality: 1080p]" requests only take a file of that quality.
      if (!fileMatchesRequestedQuality(movie, req.title)) return false;
      const reqTitle = parseQualityRequest(req.title).title;
      const reqYear = Number((reqTitle.match(/\((\d{4})\)/) || [])[1]) || null;
      if (reqYear && movie.year && Math.abs(reqYear - movie.year) > 1) return false;
      return titles.some((t: string) => requestMatchesMovie(reqTitle, t));
    });
    const seen = new Set<number>();
    const sizeLabel = fmtSize(movie.file_size);
    for (const req of matched) {
      if (seen.has(req.user_id)) {
        await fulfillRequest(req.id);
        continue;
      }
      seen.add(req.user_id);
      try {
        const dmKb = new InlineKeyboard().url("📷 Instagram", INSTAGRAM_URL);
        const kbFinal = await withBackupKb(dmKb, movie.id);
        await keepMsg(req.user_id, () =>
          sendMovieFile(api, req.user_id, movie, {
            caption:
              `🎉 *Aapki Requested Movie Ready Hai!*\n\n` +
              `${movie.media_type === "TV" ? "📺" : "🎬"} *${escapeMarkdown(movie.title)}* (${movie.year || "?"})\n` +
              `🌐 ${movie.language || "N/A"} | 📺 ${movie.quality || "N/A"}` +
              (sizeLabel ? ` | 💾 ${sizeLabel}` : "") +
              `\n\n` +
              `📩 Aapne request kiya tha: _${escapeMarkdown(cleanRequestTitle(req.title))}_`,
            parse_mode: "Markdown",
            reply_markup: kbFinal,
          }),
        );
        await fulfillRequest(req.id);
        delivered++;
      } catch (e) {
        console.error("[auto-deliver]", req.user_id, (e as Error).message);
      }
    }
  } catch (e) {
    console.error("[auto-deliver scan]", (e as Error).message);
  }
  return delivered;
}

function movieBtnLabel(m: MovieRow): string {
  const parts: (string | number)[] = [m.title];
  if (m.year) parts.push(m.year);
  parts.push("|");
  parts.push(m.language || "N/A");
  parts.push("|");
  parts.push(m.quality || "N/A");
  return `⬇️ ${parts.join(" ")}`.slice(0, 60);
}

function formatSize(bytes: number | null | undefined): string | null {
  if (!bytes || bytes <= 0) return null;
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / 1024).toFixed(0)} KB`;
}

function movieRowLabel(m: MovieRow): string {
  const size = formatSize(m.file_size);
  const bits = [m.title];
  if (m.year) bits.push(String(m.year));
  if (m.language) bits.push(m.language);
  if (m.quality) bits.push(m.quality);
  const label = bits.join(" ");
  const prefix = size ? `[${size}] ` : "";
  // Telegram button label max ~64 chars
  return (prefix + label).slice(0, 64);
}

/** Files shown per results page. Telegram allows ~100 buttons; 30 keeps the list readable. */
const FILES_PER_PAGE = 30;

/**
 * One-tap results: the message shows each matching movie's name + year, and below it every
 * file is one full-width coloured button "size · quality · language" that opens the file
 * directly — no quality → language steps.
 * Missing standard qualities stay requestable through one "Quality request" button per movie.
 */
function buildResultsMessage(
  query: string,
  key: string,
  groups: MovieGroup<MovieRow>[],
  page: number,
): { text: string; keyboard: InlineKeyboard; pages: number } {
  const items = flattenMovieFiles(groups);
  const pages = Math.max(1, Math.ceil(items.length / FILES_PER_PAGE));
  const p = Math.min(Math.max(1, page), pages);
  const first = (p - 1) * FILES_PER_PAGE;
  const slice = items.slice(first, first + FILES_PER_PAGE);
  let text = `👋 *Hey,*\n\n📽️ *Results for* 👉 *${escapeMarkdown(query)}*\n📦 ${items.length} file(s)`;
  if (pages > 1) text += ` · _Page ${p}/${pages}_`;
  const kb = new InlineKeyboard();
  kb.url("📷 Instagram", INSTAGRAM_URL).row();
  const onPageGroups = [...new Set(slice.map((i) => i.group))];
  for (const gi of onPageGroups.slice(0, 8)) {
    const g = groups[gi];
    const n = slice.filter((i) => i.group === gi).length;
    // Telegram has no font sizes: bold CAPITALS between lines make the name stand out.
    // Legacy Markdown can't escape inside bold, so markup characters are dropped from the name.
    const name = g.title
      .replace(/[_*`[\]]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .toUpperCase();
    text += `\n\n━━━━━━━━━━━━━━━\n🎬 *${name}${g.year ? ` (${g.year})` : ""}*\n━━━━━━━━━━━━━━━`;
    if (onPageGroups.length > 1) text += `\n📁 ${n} file${n === 1 ? "" : "s"}`;
  }
  if (onPageGroups.length > 8) text += `\n…aur ${onPageGroups.length - 8} movies`;
  // Several movies (e.g. Baaghi, Baaghi 2, Baaghi 3): a name label above each movie's file buttons.
  let lastGroup = -1;
  for (const { group, row } of slice) {
    if (onPageGroups.length > 1 && group !== lastGroup) {
      const g = groups[group];
      kb.text(`🎬 ${g.title}${g.year ? ` (${g.year})` : ""}`.slice(0, 64), "noop").row();
    }
    lastGroup = group;
    kb.text(movieFileDetail(row), `send_${row.id}`).style(movieFileButtonStyle(row)).row();
  }
  text += `\n\n⬇️ *Neeche file par tap karein — seedha mil jayegi.*`;
  // Missing 480p/720p/1080p/4K → request screen (existing mg| view), only for real movies.
  const onPage = onPageGroups;
  const requestable = onPage.filter(
    (gi) =>
      !groups[gi].key.startsWith("row:") &&
      movieQualityChoices(groups[gi].files).some((o) => o.count === 0),
  );
  for (const gi of requestable.slice(0, 3)) {
    const g = groups[gi];
    const label =
      requestable.length === 1
        ? "📩 Dusri quality request karein"
        : `📩 Quality request · ${g.title}`;
    kb.text(label.slice(0, 64), `mg|${key}|${gi}`).danger().row();
  }
  return { text, keyboard: kb, pages };
}

/** The entry (franchise or single movie) holding a group, and the results page it sits on. */
function entryForGroup(
  groups: MovieGroup<MovieRow>[],
  index: number,
): { entry: MovieEntry | null; page: number } {
  const entries = buildMovieEntries(groups);
  const at = entries.findIndex((e) =>
    e.kind === "movie" ? e.group === index : e.groups.includes(index),
  );
  const fileAt = flattenMovieFiles(groups).findIndex((i) => i.group === index);
  return {
    entry: at >= 0 ? entries[at] : null,
    page: Math.floor(Math.max(0, fileAt) / FILES_PER_PAGE) + 1,
  };
}

/** Franchise → its parts (Baaghi, Baaghi 2, Baaghi 3), each opening the quality list. */
async function renderMovieFranchiseView(
  ctx: Context,
  key: string,
  groups: MovieGroup<MovieRow>[],
  index: number,
): Promise<boolean> {
  const { entry, page } = entryForGroup(groups, index);
  if (!entry || entry.kind !== "franchise") return false;
  const files = entry.groups.reduce((n, gi) => n + groups[gi].files.length, 0);
  const text =
    `🎞️ *${escapeMarkdown(entry.title)} Collection*\n📦 ${entry.groups.length} movies · ${files} file(s)\n\n` +
    `🎬 *Part chunein:*`;
  const kb = new InlineKeyboard();
  for (const gi of entry.groups)
    kb.text(movieGroupButtonLabel(groups[gi]), `mg|${key}|${gi}`).row();
  kb.text("⬅️ Back", `pg|${key}|${page}`);
  await showSeriesView(ctx, text, kb, true);
  return true;
}

function movieGroupButtonLabel(group: MovieGroup<MovieRow>): string {
  const qualities = movieQualityOptions(group.files)
    .map((o) => (o.quality === "Other" ? null : o.quality))
    .filter(Boolean);
  const name = `${group.title}${group.year ? ` (${group.year})` : ""}`;
  const n = group.files.length;
  const tail = ` · ${n} file${n === 1 ? "" : "s"}${qualities.length ? ` · ${qualities.join("/")}` : ""}`;
  return `🎬 ${name.slice(0, Math.max(12, 62 - tail.length))}${tail}`.slice(0, 64);
}

/** Search payload rows → the same movie groups the results page showed. */
async function movieGroupsForSearchKey(
  key: string,
): Promise<{ query: string; groups: MovieGroup<MovieRow>[] } | null> {
  const payload = key ? await getPayload(key) : null;
  if (!payload || payload.kind !== "search" || !Array.isArray(payload.ids)) return null;
  const rows = await fetchMoviesByIds(payload.ids as number[]);
  const byId = new Map(rows.map((m) => [m.id, m]));
  const ranked = visibleSeriesRows(
    (payload.ids as number[]).map((id) => byId.get(id)).filter(Boolean) as MovieRow[],
  );
  return { query: payload.query || "", groups: groupMovieFiles(ranked) };
}

/**
 * Movie → quality → language → file. Steps with only one choice are skipped.
 * Returns the single file to deliver when the choices narrow down to exactly one.
 */
async function renderMovieGroupView(
  ctx: Context,
  key: string,
  index: number,
  groups: MovieGroup<MovieRow>[],
  quality: string | null,
  language: string | null,
): Promise<MovieRow | null> {
  const group = groups[index];
  const name = `${group.title}${group.year ? ` (${group.year})` : ""}`;
  const { page } = entryForGroup(groups, index);
  const backToResults = `pg|${key}|${page}`;
  const choices = movieQualityChoices(group.files);
  const kb = new InlineKeyboard();
  let text = `🎬 *${escapeMarkdown(name)}*\n📦 ${group.files.length} file(s)`;

  // Quality step always shows: available qualities open files, missing ones can be requested.
  if (quality === null) {
    const missing = choices.some((o) => o.count === 0);
    text += `\n\n📺 *Download quality chunein:*${missing ? "\n📩 = abhi nahi hai, dabakar request karein" : ""}`;
    choices.forEach((o) =>
      o.count > 0
        ? kb
            .text(
              `📺 ${qualityLabel(o.quality)} · ${o.count} file(s)`,
              `mq|${key}|${index}|${o.quality}`,
            )
            .row()
        : kb
            .text(`📩 ${qualityLabel(o.quality)} — Request`, `mrq|${key}|${index}|${o.quality}`)
            .row(),
    );
    kb.text("⬅️ Back", backToResults);
    await showSeriesView(ctx, text, kb, true);
    return null;
  }

  const q = quality;
  const inQuality = filesForQuality(group.files, q);
  const languages = movieLanguageOptions(inQuality);
  const backToQualities = `mg|${key}|${index}`;
  if (q !== "*") text += `\n📺 ${qualityLabel(q)}`;

  if (language === null && languages.length > 1) {
    text += `\n\n🌐 *Language chunein:*`;
    languages.forEach((o, i) =>
      kb.text(`🌐 ${o.language} · ${o.count} file(s)`, `ml|${key}|${index}|${q}|${i}`).row(),
    );
    kb.text(`🌐 Sabhi languages · ${inQuality.length} file(s)`, `ml|${key}|${index}|${q}|*`).row();
    kb.text("⬅️ Back", backToQualities);
    await showSeriesView(ctx, text, kb, true);
    return null;
  }

  const langName =
    language === null || language === "*" ? "*" : (languages[Number(language)]?.language ?? "*");
  const files = filesForLanguage(inQuality, langName);
  if (files.length === 1 && files[0]) return files[0];
  if (langName !== "*") text += ` · 🌐 ${langName}`;
  text += `\n\n⬇️ *File chunein:*`;
  files.slice(0, 40).forEach((m) => kb.text(movieRowLabel(m), `send_${m.id}`).row());
  const back = languages.length > 1 ? `mq|${key}|${index}|${q}` : backToQualities;
  kb.text("⬅️ Back", back);
  await showSeriesView(ctx, text, kb, true);
  return null;
}

type SeriesCatalogPayload = {
  kind: "series_catalog";
  query: string;
  title: string;
  year: number | null;
  tmdb_id: number | null;
  ids: number[];
  other_ids?: number[];
};

const SERIES_EPISODE_PAGE_SIZE = 24;
const SERIES_COMBINED_MAX = 40;

/** Rows the audit marked as unavailable or duplicate stay out of the bot's series views. */
function visibleSeriesRows<T extends { audit_status?: string | null }>(rows: T[]): T[] {
  return rows.filter((row) => row.audit_status !== "invalid" && row.audit_status !== "duplicate");
}
const SERIES_EPISODE_COLUMNS = 4;

function seasonKey(season: number | null): string {
  return season === null ? "x" : String(season);
}

function seasonFromKey(value: string): number | null {
  if (value === "x") return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

function qualityForSeriesRow(row: MovieRow): string {
  const raw = row.quality || parseSmart(row.title).quality || "";
  const q = raw.toLowerCase().replace(/\s+/g, "");
  if (/2160|4k|uhd/.test(q)) return "4K";
  if (/1440|2k/.test(q)) return "2K";
  if (/1080/.test(q)) return "1080p";
  if (/720/.test(q)) return "720p";
  if (/540/.test(q)) return "540p";
  if (/480/.test(q)) return "480p";
  if (/360/.test(q)) return "360p";
  return raw || "Other";
}

function qualityCode(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function seriesEntryButtonLabel(entry: SeriesCatalogEntry<MovieRow>): string {
  const tag =
    seriesTag({
      title: entry.title,
      content_kind: "series",
      season: entry.season,
      episode_start: entry.episode_start,
      episode_end: entry.episode_end,
      is_combined: entry.combined,
    }) || "Season file";
  const details = [
    qualityForSeriesRow(entry.row),
    entry.row.language || null,
    formatSize(entry.row.file_size),
  ]
    .filter(Boolean)
    .join(" · ");
  const prefix = entry.combined ? "📦 " : "⬇️ ";
  return `${prefix}${tag}${details ? ` · ${details}` : ""}`.slice(0, 64);
}

async function showSeriesView(
  ctx: Context,
  text: string,
  keyboard: InlineKeyboard,
  edit: boolean,
): Promise<void> {
  if (edit) {
    try {
      await ctx.editMessageText(text, { parse_mode: "Markdown", reply_markup: keyboard });
      return;
    } catch {
      /* fall back to a new message if the previous one is no longer editable */
    }
  }
  await tempReply(ctx, text, { parse_mode: "Markdown", reply_markup: keyboard });
}

async function renderSeriesOverview(
  ctx: Context,
  key: string,
  payload: SeriesCatalogPayload,
  rows: MovieRow[],
  edit = false,
): Promise<void> {
  const seriesIds = new Set(payload.ids);
  const groupRows = visibleSeriesRows(rows.filter((row) => seriesIds.has(row.id)));
  const otherRows = rows.filter((row) => (payload.other_ids || []).includes(row.id));
  const group = groupSeriesCatalog(groupRows)[0];
  if (!group)
    return showSeriesView(ctx, "❌ Is series ki files abhi nahi mili.", new InlineKeyboard(), edit);
  const seasons = new Map<number | null, typeof group.files>();
  for (const entry of group.files) {
    const list = seasons.get(entry.season) || [];
    list.push(entry);
    seasons.set(entry.season, list);
  }
  const orderedSeasons = [...seasons.entries()].sort(
    ([a], [b]) => (a ?? Number.MAX_SAFE_INTEGER) - (b ?? Number.MAX_SAFE_INTEGER),
  );
  const label = `${group.title}${group.year ? ` (${group.year})` : ""}`;
  const tvId = payload.tmdb_id || group.tmdb_id || null;
  const released = tvId ? await tmdbTvReleasedSeasons(tvId).catch(() => [] as number[]) : [];
  const seasonPlan = planSeasonButtons(
    orderedSeasons.map(([season]) => season).filter((season): season is number => season !== null),
    released,
  );
  const missingCount = seasonPlan.filter((item) => !item.available).length;
  const text =
    `📺 *${escapeMarkdown(label)}*\n\n` +
    `📦 ${group.files.length} file(s) · ${seasonPlan.length - missingCount} season(s) available` +
    (missingCount ? ` · ${missingCount} abhi nahi` : "") +
    `\n` +
    `Season chunein:`;
  const keyboard = new InlineKeyboard();
  for (const item of seasonPlan) {
    if (!item.available) {
      keyboard
        .text(`❌ Season ${item.season} · Not Available — Request`, `sreq|${key}|${item.season}|-`)
        .row();
      continue;
    }
    const files = seasons.get(item.season) || [];
    const episodes = coveredSeriesEpisodes(files);
    const full = files.some((entry) => entry.combined && entry.episode_start === null);
    const countLabel = episodes.length
      ? `${episodes.length} episode(s)`
      : full
        ? "Combined"
        : `${files.length} file(s)`;
    keyboard
      .text(`📁 Season ${item.season} · ${countLabel}`, `ss|${key}|${item.season}|all|1`)
      .row();
  }
  const untagged = seasons.get(null);
  if (untagged?.length)
    keyboard.text(`📁 Season tag missing · ${untagged.length} file(s)`, `ss|${key}|x|all|1`).row();
  if (otherRows.length) {
    keyboard.row().text("🎬 Other matching files", "noop").row();
    otherRows
      .slice(0, 5)
      .forEach((movie) => keyboard.text(movieRowLabel(movie), `send_${movie.id}`).row());
  }
  keyboard.url("📷 Instagram", INSTAGRAM_URL);
  await showSeriesView(ctx, text, keyboard, edit);
}

async function renderSeriesSearchResults(
  ctx: Context,
  query: string,
  groups: SeriesCatalogGroup<MovieRow>[],
  otherRows: MovieRow[] = [],
): Promise<void> {
  const selectedGroups = groups.slice(0, 8);
  const stored = await Promise.all(
    selectedGroups.map(async (group) => {
      const payload: SeriesCatalogPayload = {
        kind: "series_catalog",
        query,
        title: group.title,
        year: group.year,
        tmdb_id: group.tmdb_id,
        ids: group.files.map((entry) => entry.row.id),
        other_ids: otherRows.map((row) => row.id),
      };
      return { key: await storePayload(payload), payload, group };
    }),
  );
  if (stored.length === 1) {
    const one = stored[0];
    if (one)
      return renderSeriesOverview(ctx, one.key, one.payload, [
        ...one.group.files.map((entry) => entry.row),
        ...otherRows,
      ]);
  }
  const keyboard = new InlineKeyboard();
  for (const item of stored) {
    const label = `${item.payload.title}${item.payload.year ? ` (${item.payload.year})` : ""}`;
    keyboard
      .text(`📺 ${label} · ${item.group.files.length} file(s)`.slice(0, 64), `sgr|${item.key}`)
      .row();
  }
  if (otherRows.length) {
    keyboard.row().text("🎬 Other matching files", "noop").row();
    otherRows
      .slice(0, 5)
      .forEach((movie) => keyboard.text(movieRowLabel(movie), `send_${movie.id}`).row());
  }
  keyboard.url("📷 Instagram", INSTAGRAM_URL);
  await tempReply(ctx, `📺 *Webseries mil gayi!*\n\nSahi series chunein:`, {
    parse_mode: "Markdown",
    reply_markup: keyboard,
  });
}

/**
 * Search text named a season/episode ("Rangbaaz season 1"): open that season
 * (or episode) straight away when exactly one series matched; otherwise show
 * the normal series list for the show name.
 */
async function renderSeriesIntentResults(
  ctx: Context,
  query: string,
  ranked: MovieRow[],
  season: number | null,
  episode: number | null,
): Promise<void> {
  const rows = visibleSeriesRows(ranked);
  const groups = groupSeriesCatalog(rows);
  const group = groups[0];
  if (groups.length !== 1 || !group || season === null) {
    await renderSearchResults(ctx, query, ranked, 1);
    return;
  }
  const seriesIds = new Set(group.files.map((entry) => entry.row.id));
  const payload: SeriesCatalogPayload = {
    kind: "series_catalog",
    query,
    title: group.title,
    year: group.year,
    tmdb_id: group.tmdb_id,
    ids: [...seriesIds],
    other_ids: rows.filter((row) => !seriesIds.has(row.id)).map((row) => row.id),
  };
  const key = await storePayload(payload);
  const hasEpisode =
    episode !== null &&
    group.files.some(
      (entry) => entry.season === season && !entry.combined && entry.episode_start === episode,
    );
  if (hasEpisode) return renderSeriesEpisodeView(ctx, key, payload, season, episode!, "all", 1);
  // Missing seasons show their own "Not available — Request" button.
  return renderSeriesSeasonView(ctx, key, payload, season, "all", 1, false);
}

async function renderSeriesSeasonView(
  ctx: Context,
  key: string,
  payload: SeriesCatalogPayload,
  season: number | null,
  quality: string,
  page: number,
  edit = true,
): Promise<void> {
  const rows = visibleSeriesRows(await fetchMoviesByIds(payload.ids));
  const group = groupSeriesCatalog(rows)[0];
  const entries = group?.files.filter((entry) => entry.season === season) ?? [];
  if (!entries.length) {
    const kb = new InlineKeyboard();
    if (season !== null)
      kb.text(`🙋 Season ${season} Request karein`, `sreq|${key}|${season}|-`).row();
    kb.text("⬅️ Seasons", `sgr|${key}`);
    return showSeriesView(
      ctx,
      `📺 *${escapeMarkdown(payload.title)}${payload.year ? ` (${payload.year})` : ""}*\n` +
        `❌ ${season === null ? "Is season" : `Season ${season}`} ki files abhi available nahi hain.`,
      kb,
      edit,
    );
  }

  const tvId = payload.tmdb_id || rows.find((row) => row.tmdb_id)?.tmdb_id || null;
  const seasonInfo =
    tvId && season !== null ? await tmdbTvSeasonInfo(tvId, season).catch(() => null) : null;
  const releasedEpisodes = seasonInfo
    ? seasonInfo.episodeNumbers.filter(
        (episode) => !seasonInfo.upcomingEpisodeNumbers.includes(episode),
      )
    : [];
  const missing = seasonInfo ? missingSeriesEpisodes(releasedEpisodes, entries) : [];
  const fullCombined = entries.some((entry) => entry.combined && entry.episode_start === null);
  const covered = coveredSeriesEpisodes(entries);
  const availableCount = seasonInfo ? releasedEpisodes.length - missing.length : covered.length;
  const seasonLabel = season === null ? "Season not tagged" : `Season ${season}`;
  const header =
    `📺 *${escapeMarkdown(group?.title || payload.title)}${payload.year ? ` (${payload.year})` : ""}*\n` +
    `📁 *${seasonLabel}* · ${entries.length} file(s)`;
  let status = "";
  if (seasonInfo?.episodeCount) {
    status = fullCombined
      ? `\n✅ Combined season file present · TMDB lists ${seasonInfo.episodeCount} episodes`
      : `\n✅ ${availableCount}/${releasedEpisodes.length} released episodes indexed`;
    if (!fullCombined && missing.length) {
      const missingText = missing
        .slice(0, 12)
        .map((episode) => `E${String(episode).padStart(2, "0")}`)
        .join(", ");
      status += `\n⚠️ Abhi catalog mein nahi: ${missingText}${missing.length > 12 ? ` +${missing.length - 12} aur` : ""}`;
    }
    if (seasonInfo.upcomingEpisodeNumbers.length) {
      status += `\n🗓️ ${seasonInfo.upcomingEpisodeNumbers.length} upcoming episode(s)`;
      if (seasonInfo.nextAirDate) status += ` · Agla: ${seasonInfo.nextAirDate}`;
    }
  } else if (fullCombined) {
    status = "\n✅ Combined season file available";
  } else if (covered.length) {
    status = `\n📺 ${covered.length} episode number(s) indexed`;
  }

  const qualities = seriesQualities(entries);
  const filtered =
    quality === "all"
      ? entries
      : entries.filter((entry) => qualityCode(qualityForSeriesRow(entry.row)) === quality);

  // Combined / full-season / range files first, then one button per episode in order.
  const combinedEntries = sortSeriesEntries(
    filtered.filter((entry) => entry.combined || entry.episode_start === null),
  );
  const byEpisode = new Map<number, SeriesCatalogEntry<MovieRow>[]>();
  for (const entry of filtered) {
    if (entry.combined || entry.episode_start === null) continue;
    const list = byEpisode.get(entry.episode_start) || [];
    list.push(entry);
    byEpisode.set(entry.episode_start, list);
  }
  const episodes = [...byEpisode.keys()].sort((a, b) => a - b);
  // Released-but-missing episodes get a Request button; a quality filter only shows what exists.
  const episodePlan = planEpisodeButtons(
    episodes,
    quality === "all" && season !== null ? releasedEpisodes : [],
    covered,
    fullCombined,
  );
  const totalPages = Math.max(1, Math.ceil(episodePlan.length / SERIES_EPISODE_PAGE_SIZE));
  const currentPage = Math.min(Math.max(1, page), totalPages);
  const shownEpisodes = episodePlan.slice(
    (currentPage - 1) * SERIES_EPISODE_PAGE_SIZE,
    currentPage * SERIES_EPISODE_PAGE_SIZE,
  );
  const sk = seasonKey(season);

  const keyboard = new InlineKeyboard();
  if (qualities.length > 1) {
    const qualityOptions = ["all", ...qualities.map(qualityCode)];
    qualityOptions.forEach((value, index) => {
      const label =
        value === "all"
          ? "All quality"
          : qualities.find((item) => qualityCode(item) === value) || value;
      keyboard.text(`${quality === value ? "✓ " : ""}${label}`, `ss|${key}|${sk}|${value}|1`);
      if ((index + 1) % 3 === 0) keyboard.row();
    });
    keyboard.row();
  }

  if (currentPage === 1 && combinedEntries.length) {
    keyboard.text("📦 Combined / Full season", "noop").row();
    // Saari combined files dikhao (pehle sirf 6 dikhti thi aur "+N" button kuch nahi kholta tha).
    // Telegram ek message mein 100 buttons tak allow karta hai; 40 ke baad quality filter se chhota karo.
    for (const entry of combinedEntries.slice(0, SERIES_COMBINED_MAX))
      keyboard.text(seriesEntryButtonLabel(entry), `send_${entry.row.id}`).row();
    if (combinedEntries.length > SERIES_COMBINED_MAX) {
      keyboard
        .text(`+${combinedEntries.length - SERIES_COMBINED_MAX} aur — upar quality chunein`, "noop")
        .row();
    }
  }

  if (shownEpisodes.length) {
    keyboard.text("🎞️ Episodes", "noop").row();
    shownEpisodes.forEach(({ episode, available }, index) => {
      const epLabel = `E${String(episode).padStart(2, "0")}`;
      if (!available) {
        keyboard.text(`❌${epLabel}`, `sreq|${key}|${sk}|${episode}`);
      } else {
        const files = byEpisode.get(episode) || [];
        const label = `${epLabel}${files.length > 1 ? ` (${files.length})` : ""}`;
        const only = files.length === 1 ? files[0] : undefined;
        keyboard.text(
          label,
          only ? `send_${only.row.id}` : `sep|${key}|${sk}|${episode}|${quality}|${currentPage}`,
        );
      }
      if ((index + 1) % SERIES_EPISODE_COLUMNS === 0) keyboard.row();
    });
    keyboard.row();
  }

  if (!combinedEntries.length && !episodePlan.length) {
    keyboard.text("Is quality mein file nahi mili", "noop").row();
  }

  if (totalPages > 1) {
    if (currentPage > 1)
      keyboard.text("⬅️ Previous", `ss|${key}|${sk}|${quality}|${currentPage - 1}`);
    keyboard.text(`📄 ${currentPage}/${totalPages}`, "noop");
    if (currentPage < totalPages)
      keyboard.text("Next ➡️", `ss|${key}|${sk}|${quality}|${currentPage + 1}`);
    keyboard.row();
  }
  if (episodes.length || combinedEntries.length)
    keyboard.text("📥 Poora season bhejo", `sall|${key}|${sk}|${quality}`).row();
  keyboard.text("⬅️ Seasons", `sgr|${key}`).url("📷 Instagram", INSTAGRAM_URL);
  const hasMissing = episodePlan.some((item) => !item.available);
  const hint =
    episodes.length || hasMissing
      ? `\n\nEpisode chunein (bracket mein = kai quality)${hasMissing ? "\n❌ = abhi nahi hai, dabakar request karein" : ""}:`
      : "\n\nFile chunein:";
  await showSeriesView(ctx, `${header}${status}${hint}`, keyboard, edit);
}

function seriesQualities(entries: SeriesCatalogEntry<MovieRow>[]): string[] {
  return [...new Set(entries.map((entry) => qualityForSeriesRow(entry.row)))]
    .sort((a, b) => {
      const rank = (value: string) =>
        ["4K", "2K", "1080p", "720p", "540p", "480p", "360p"].indexOf(value);
      const ar = rank(a),
        br = rank(b);
      return (ar < 0 ? 99 : ar) - (br < 0 ? 99 : br) || a.localeCompare(b);
    })
    .slice(0, 6);
}

/** All files of one episode (different quality / language), best quality first. */
async function renderSeriesEpisodeView(
  ctx: Context,
  key: string,
  payload: SeriesCatalogPayload,
  season: number | null,
  episode: number,
  quality: string,
  page: number,
): Promise<void> {
  const rows = visibleSeriesRows(await fetchMoviesByIds(payload.ids));
  const group = groupSeriesCatalog(rows)[0];
  const order = ["4K", "2K", "1080p", "720p", "540p", "480p", "360p"];
  const rank = (entry: SeriesCatalogEntry<MovieRow>) => {
    const r = order.indexOf(qualityForSeriesRow(entry.row));
    return r < 0 ? 99 : r;
  };
  const files = (group?.files ?? [])
    .filter(
      (entry) => entry.season === season && !entry.combined && entry.episode_start === episode,
    )
    .filter((entry) => quality === "all" || qualityCode(qualityForSeriesRow(entry.row)) === quality)
    .sort((a, b) => rank(a) - rank(b) || a.row.id - b.row.id);
  const sk = seasonKey(season);
  const back = new InlineKeyboard().text("⬅️ Episodes", `ss|${key}|${sk}|${quality}|${page}`);
  if (!files.length) return showSeriesView(ctx, "❌ Is episode ki file nahi mili.", back, true);
  const tag = `${season === null ? "" : `S${String(season).padStart(2, "0")}`}E${String(episode).padStart(2, "0")}`;
  const keyboard = new InlineKeyboard();
  for (const entry of files.slice(0, 10))
    keyboard.text(seriesEntryButtonLabel(entry), `send_${entry.row.id}`).row();
  keyboard
    .text("⬅️ Episodes", `ss|${key}|${sk}|${quality}|${page}`)
    .text("⬅️ Seasons", `sgr|${key}`);
  const title = group?.title || payload.title;
  await showSeriesView(
    ctx,
    `📺 *${escapeMarkdown(title)}${payload.year ? ` (${payload.year})` : ""}*\n🎞️ *${tag}* · ${files.length} file(s)\n\nQuality chunein:`,
    keyboard,
    true,
  );
}

async function deliverSeriesSeason(
  ctx: Context,
  payload: SeriesCatalogPayload,
  season: number | null,
  quality: string,
): Promise<void> {
  const rows = visibleSeriesRows(await fetchMoviesByIds(payload.ids));
  const group = groupSeriesCatalog(rows)[0];
  const entries = sortSeriesEntries(
    (group?.files ?? []).filter((entry) => entry.season === season),
  );
  const files = chooseSeriesDeliveryEntries(entries, quality);
  if (!files.length) {
    await ctx.answerCallbackQuery({
      text: "Is quality mein episodes nahi mile.",
      show_alert: true,
    });
    return;
  }

  const userId = ctx.from?.id;
  if (!userId) {
    await ctx.answerCallbackQuery({ text: "User nahi mila.", show_alert: true });
    return;
  }
  const groupChat = ctx.chat?.type !== "private";
  const title = group?.title || payload.title;
  const seasonLabel = season === null ? "Season" : `Season ${season}`;
  try {
    await ctx.api.sendMessage(
      userId,
      `📥 *${escapeMarkdown(title)} · ${seasonLabel}*\n${files.length} file(s) bhejna shuru kar raha hoon.`,
      { parse_mode: "Markdown" },
    );
  } catch {
    if (groupChat) {
      await tempReply(
        ctx,
        `▶️ *Pehle CineRadar bot ko Start karein*, phir yahi button dobara dabayein.`,
        {
          parse_mode: "Markdown",
          reply_markup: new InlineKeyboard().url(
            "🤖 Bot kholein",
            `https://t.me/${meName(ctx)}?start=from_group`,
          ),
        },
      );
      await ctx.answerCallbackQuery({
        text: "Pehle bot ko DM mein Start karein.",
        show_alert: true,
      });
      return;
    }
    await ctx.answerCallbackQuery({
      text: "DM nahi khul paayi. Bot ko /start bhej kar try karein.",
      show_alert: true,
    });
    return;
  }

  await ctx.answerCallbackQuery({ text: `${files.length} file(s) DM mein bheji ja rahi hain.` });
  let sent = 0;
  let failed = 0;
  for (const [index, entry] of files.entries()) {
    const movie = entry.row;
    const parsed = parseSeriesCatalogFile(movie);
    const tag = parsed
      ? seriesTag({
          title: parsed.title,
          content_kind: "series",
          season: parsed.season,
          episode_start: parsed.episode_start,
          episode_end: parsed.episode_end,
          is_combined: parsed.combined,
        })
      : null;
    const caption =
      `📺 *${escapeMarkdown(title)}*${payload.year ? ` (${payload.year})` : ""}\n` +
      `${tag ? `🎞️ ${escapeMarkdown(tag)}\n` : ""}` +
      `🌐 ${escapeMarkdown(movie.language || "N/A")} | 📺 ${escapeMarkdown(qualityForSeriesRow(movie))}`;
    const keyboard = await withBackupKb(
      new InlineKeyboard().url("📷 Instagram", INSTAGRAM_URL),
      movie.id,
    );
    try {
      await sendMovieFile(ctx.api, userId, movie, {
        caption,
        parse_mode: "Markdown",
        reply_markup: keyboard,
      });
      sent++;
    } catch (error) {
      if (isGateBlocked(error)) {
        failed += files.length - index;
        break;
      }
      failed++;
      console.error("[series send all] file", movie.id, (error as Error).message);
    }
    if (index < files.length - 1) await new Promise<void>((resolve) => setTimeout(resolve, 1050));
  }
  await ctx.api
    .sendMessage(
      userId,
      `✅ *${escapeMarkdown(title)} · ${seasonLabel}*\n📥 Bheji gayi: ${sent}/${files.length}` +
        (failed ? `\n⚠️ ${failed} file(s) nahi bhej paayi.` : ""),
      { parse_mode: "Markdown" },
    )
    .catch((error) => console.error("[series send all] summary", (error as Error).message));
  if (groupChat) {
    await tempReply(
      ctx,
      `📩 ${escapeMarkdown(title)} — ${sent}/${files.length} file(s) DM mein bhej di.`,
      {
        parse_mode: "Markdown",
        reply_markup: new InlineKeyboard().url(
          "🤖 CineRadar Bot Kholein",
          `https://t.me/${meName(ctx)}`,
        ),
      },
    );
  }
}

async function renderSearchResults(
  ctx: Context,
  query: string,
  ranked: MovieRow[],
  page = 1,
  editKey?: string,
): Promise<{ delivered?: boolean }> {
  if (!ranked.length) return {};
  ranked = visibleSeriesRows(ranked);
  if (!ranked.length) return {};
  const seriesGroups = groupSeriesCatalog(ranked);
  const seriesFileCount = seriesGroups.reduce((total, group) => total + group.files.length, 0);
  if (seriesFileCount > 0 && seriesFileCount * 2 >= ranked.length) {
    const seriesIds = new Set(
      seriesGroups.flatMap((group) => group.files.map((entry) => entry.row.id)),
    );
    const otherRows = ranked.filter((movie) => !seriesIds.has(movie.id));
    await renderSeriesSearchResults(ctx, query, seriesGroups, otherRows);
    return {};
  }
  const ids = ranked.map((m) => m.id);
  const key = editKey || (await storePayload({ kind: "search", query, ids }));
  // One button per movie; its files open as quality → language choices.
  const groups = groupMovieFiles(ranked);
  const { text, keyboard, pages } = buildResultsMessage(query, key, groups, page);
  if (pages > 1) {
    keyboard.row();
    if (page > 1) keyboard.text("⬅️ Previous", `pg|${key}|${page - 1}`);
    keyboard.text(`📄 ${page}/${pages}`, "noop");
    if (page < pages) keyboard.text("Next ➡️", `pg|${key}|${page + 1}`);
  }
  // TMDB-verify the user's raw query and append a request button at the bottom.
  const reqKey = encodeURIComponent(query).slice(0, 50);
  const reqLabel = `📩 Request "${query.slice(0, 30)}"`;
  keyboard.row().text(reqLabel, `req_pick_${reqKey}`);
  if (editKey) {
    try {
      await ctx.editMessageText(text, { parse_mode: "Markdown", reply_markup: keyboard });
    } catch {
      await ctx.reply(text, { parse_mode: "Markdown", reply_markup: keyboard });
    }
  } else {
    await tempReply(ctx, text, { parse_mode: "Markdown", reply_markup: keyboard });
  }
  return {};
}

async function tempReply(ctx: Context, text: string, opts: Parameters<Context["reply"]>[1] = {}) {
  const msg = await ctx.reply(text, opts).catch((e) => {
    console.error("[tempReply]", (e as Error).message);
    return null;
  });
  // Outgoing messages are auto-queued by the global API transformer in createBot().
  return msg;
}

async function tempPhoto(
  ctx: Context,
  photo: string,
  opts: Parameters<Context["replyWithPhoto"]>[1] = {},
) {
  const msg = await ctx.replyWithPhoto(photo, opts).catch((e) => {
    console.error("[tempPhoto]", (e as Error).message);
    return null;
  });
  return msg;
}

function langOk(ml: string | null, want: string): boolean {
  const a = (ml || "").toLowerCase(),
    b = want.toLowerCase();
  return a === b || (b === "hindi" && (!a || /dual|multi/.test(a)));
}

function releaseReason(
  date: string | null | undefined,
  mediaType: "Movie" | "TV" = "Movie",
): string {
  const noun = mediaType === "TV" ? "series" : "movie";
  if (!date) return `\n❓ Is ${noun} ki release date pata nahi — shayad abhi announce hi hui hai.`;
  const d = new Date(date);
  const nice = d.toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" });
  if (d.getTime() > Date.now())
    return `\n📅 *Yeh ${noun} abhi release nahi hui hai!*\nExpected release: *${nice}*\nRelease ke baad hi file aayegi — abhi pre-request kar lo.`;
  return `\n❌ *${mediaType === "TV" ? "Series" : "Movie"} ${nice} ko release ho chuki hai, par abhi hamare paas available nahi hai.*\nRequest karo — admin jaldi upload karega.`;
}

function isSeriesRequest(title: string): boolean {
  return /^\s*\[TV Series\]\s*/i.test(title);
}

function cleanRequestTitle(title: string): string {
  return title.replace(/^\s*\[TV Series\]\s*/i, "").trim();
}

// ── DB search ──
function searchMovies(list: MovieRow[], query: string, filters: SearchOptions = {}): MovieRow[] {
  return smartSearch(list, query, {
    language: filters.language ?? null,
    quality: filters.quality ?? null,
    year: filters.year ?? null,
    limit: 100,
  });
}

function cleanName(str: string): string {
  return str
    .replace(/[^a-zA-Z0-9\s]/g, "")
    .toLowerCase()
    .trim();
}

function fuzzyMatchMultiple(list: MovieRow[], query: string, limit = 5): MovieRow[] {
  return fuzzySuggest(list, query, limit);
}

const KNOWN_LANGUAGES = [
  "hindi",
  "english",
  "tamil",
  "telugu",
  "malayalam",
  "kannada",
  "dual audio",
  "multi audio",
  "punjabi",
  "bengali",
  "marathi",
];
function parseQuery(raw: string) {
  const query = raw.toLowerCase().trim();
  const yearMatch = query.match(/\b(19\d{2}|20\d{2})\b/);
  const year = yearMatch ? yearMatch[0] : null;
  let namePart = query.replace(/\b(19\d{2}|20\d{2})\b/, "").trim();
  let language: string | null = null;
  const sortedLangs = [...KNOWN_LANGUAGES].sort((a, b) => b.length - a.length);
  for (const lang of sortedLangs) {
    const regex = new RegExp(`\\b${lang}\\b`, "i");
    if (regex.test(namePart)) {
      language = lang.charAt(0).toUpperCase() + lang.slice(1);
      namePart = namePart.replace(regex, "").trim();
      break;
    }
  }
  let movieName = namePart.replace(/\s+/g, " ").trim();
  if (!movieName) movieName = query;
  return { movieName, year, language };
}

// Hinglish filler words jo users movie naam ke saath likhte hain ("dangal movie hindi me").
const FILLER_WORDS = [
  "download",
  "downloads",
  "downloading",
  "kaise",
  "karein",
  "kare",
  "karo",
  "kro",
  "krdo",
  "karna",
  "bhejo",
  "bhej",
  "bhejdo",
  "bhejde",
  "dena",
  "dedo",
  "de",
  "dijiye",
  "chahiye",
  "chaiye",
  "chahie",
  "link",
  "links",
  "movie",
  "movies",
  "moviee",
  "muvi",
  "muvie",
  "film",
  "films",
  "picture",
  "pictures",
  "pic",
  "full",
  "hd",
  "print",
  "watch",
  "online",
  "free",
  "quality",
  "wali",
  "wala",
  "wale",
  "me",
  "mein",
  "mai",
  "main",
  "ka",
  "ki",
  "ke",
  "se",
  "hai",
  "he",
  "hoga",
  "hogi",
  "chahta",
  "chahti",
  "hu",
  "hoon",
  "please",
  "pls",
  "plz",
  "send",
  "kardo",
  "kar",
  "naam",
  "name",
];

/** Rule-based query cleaner — "dangal movie hindi me" → "dangal" (0 sec, no AI call). */
function cleanQuery(raw: string): string {
  let s = (raw || "").toLowerCase();
  s = s.replace(/[^\p{L}\p{N}\s]/gu, " ");
  const words = s.split(/\s+/).filter((w) => w && !FILLER_WORDS.includes(w));
  return words.join(" ").trim();
}

function buildFilterKeyboard(query: string, results: MovieRow[]): InlineKeyboard {
  const years = [...new Set(results.map((m) => m.year).filter(Boolean))].sort().reverse();
  const langs = [...new Set(results.map((m) => m.language).filter(Boolean))].sort();
  const quals = [...new Set(results.map((m) => m.quality).filter(Boolean))].sort();
  const kb = new InlineKeyboard();
  if (years.length > 1) {
    years.slice(0, 5).forEach((y) => kb.text(`📅 ${y}`, `f|${query}|year|${y}`));
    kb.row();
  }
  if (langs.length > 1) {
    langs.slice(0, 4).forEach((l) => kb.text(`🌐 ${l}`, `f|${query}|lang|${l}`));
    kb.row();
  }
  if (quals.length > 1) {
    quals.slice(0, 5).forEach((q) => kb.text(`📺 ${q}`, `f|${query}|qual|${q}`));
    kb.row();
  }
  if (years.length > 1 || langs.length > 1 || quals.length > 1) {
    kb.text(`🔄 All (${results.length})`, `f|${query}|all|all`);
  }
  return kb;
}

function mergeKeyboards(a: InlineKeyboard, b: InlineKeyboard): InlineKeyboard {
  return new InlineKeyboard([...(a.inline_keyboard ?? []), ...(b.inline_keyboard ?? [])]);
}

// Backup group button (per-file). Returns null if not configured.
async function backupGroupKb(): Promise<InlineKeyboard | null> {
  const s = await getSettings();
  const url = asHttpsLink(s.backup_group_link);
  if (!url) return null;
  return new InlineKeyboard().url("🗂️ Backup Group", url);
}

/** Public shareable web page for a movie (works from any browser). */
export async function movieWebUrl(movieId: number): Promise<string> {
  const s = await getSettings();
  const base = (s.public_site_url || "").replace(/\/+$/, "");
  return `${base}/m/${movieId}`;
}

/** Telegram Mini App URL (opens the catalog inside Telegram). */
async function miniAppUrl(): Promise<string | null> {
  const s = await getSettings();
  const base = (s.public_site_url || "").replace(/\/+$/, "");
  if (!/^https:\/\//i.test(base)) return null;
  return `${base}/app`;
}

/** Inline keyboard with the "Open Movie App" web_app button (private chats only). */
async function miniAppKb(): Promise<InlineKeyboard | null> {
  const url = await miniAppUrl();
  if (!url) return null;
  return new InlineKeyboard().webApp("🎬 Open Movie App", url);
}

async function withBackupKb(
  kb?: InlineKeyboard | null,
  movieId?: number,
): Promise<InlineKeyboard | undefined> {
  const backup = await backupGroupKb();
  let extra: InlineKeyboard | null = backup;
  if (movieId && !kb) {
    const web = new InlineKeyboard().url("📷 Instagram", INSTAGRAM_URL);
    extra = extra ? mergeKeyboards(extra, web) : web;
  }
  if (!extra) return kb ?? undefined;
  if (!kb) return extra;
  return mergeKeyboards(kb, extra);
}

// ── force join: ek hi membership source (start + main + backup group) ──
// Baaki kisi bhi group me bot normal kaam karta hai — wahan join zaroori nahi.
async function gateStatus(bot: Bot, userId: number, fresh = false, assumeStarted = false) {
  const { getUserGateStatus } = await import("./membership.server");
  return getUserGateStatus(bot.api, userId, { fresh, assumeStarted });
}

async function gateLabels(bot: Bot, userId: number, fresh = false, assumeStarted = false) {
  const { missingLabels } = await import("./membership.server");
  const st = await gateStatus(bot, userId, fresh, assumeStarted);
  return { st, labels: missingLabels(st) };
}

/** Username of the bot that is currently handling the update (multi-bot safe). */
function meName(ctx: { me?: { username?: string } } | null | undefined): string {
  return ctx?.me?.username || BOT_USERNAME();
}

function startAndJoinKb(uname: string): InlineKeyboard {
  return new InlineKeyboard().url("▶️ Start & Join All", `https://t.me/${uname}?start=join`);
}

/** Can the bot verify members of this required group? Shown in /settings. */
async function gateHealth(ctx: Context, id: number | null, link: string | null): Promise<string> {
  const { resolveGateTarget } = await import("./membership");
  const { target, required } = resolveGateTarget(id, normaliseChatRef(link || ""));
  if (!required) return "not set";
  if (target === null)
    return "⚠️ private link — Dashboard → Settings mein chat ID daalo (abhi sab users block)";
  try {
    const me = await ctx.api.getChatMember(target, ctx.me.id);
    return me.status === "administrator" || me.status === "creator"
      ? "✅ check OK"
      : "⚠️ bot admin nahi (sab users block)";
  } catch (e) {
    return `⚠️ check fail: ${escapeMarkdown((e as Error).message).slice(0, 80)}`;
  }
}

async function sendJoinAllInDm(bot: Bot, uid: number) {
  await sendJoinPrompt(
    bot.api,
    uid,
    `🎬 *Welcome CineRadar!*\n\n` +
      `Bot use karne se pehle neeche diye sab groups join karo, phir *Verify* dabaao.\n` +
      `Verify hone ke baad group me movie ka naam likhte hi turant reply milega.`,
  ).catch((e) => console.error("[sendJoinAllInDm]", (e as Error).message));
}

async function sendForceJoinMsg(ctx: Context) {
  const s = await getSettings();
  const mainLink = asHttpsLink(s.main_group_link || s.force_join_link);
  const backupLink = asHttpsLink(s.backup_group_link);
  const kb = new InlineKeyboard();
  if (mainLink) kb.url("📢 Main Group Join Karein", mainLink).row();
  if (backupLink) kb.url("🗂️ Backup Group Join Karein", backupLink).row();
  kb.text("✅ Join Kar Li — Verify", "verify_join");
  await ctx
    .reply(
      `🔒 *Bot Use Karne Ke Liye Pehle Group Join Karein!*\n\n` +
        (mainLink ? `📢 Main Group: ${mainLink}\n` : "") +
        (backupLink ? `🗂️ Backup Group: ${backupLink}\n\n` : "\n") +
        `Join karke *"✅ Join Kar Li — Verify"* button dabaao.`,
      { parse_mode: "Markdown", reply_markup: kb },
    )
    .catch((e) => console.error("[sendForceJoinMsg]", (e as Error).message));
}

// ── Daily TMDB digest ──
async function maybeSendDailyDigest(bot: Bot, userId: number) {
  try {
    const key = `daily_sent_user_${userId}`;
    const { data: row } = await supabaseAdmin
      .from("bot_settings")
      .select("value")
      .eq("key", key)
      .maybeSingle();
    const todayUTC = new Date().toISOString().slice(0, 10);
    if (row && row.value === todayUTC) return;

    const sent = await getSentTmdbIds();
    const released = await getIndianMoviesByType("new", 12);
    const upcoming = await getIndianMoviesByType("upcoming", 12);
    const freshReleased = released.filter((m) => !sent.has(m._tmdbId)).slice(0, 2);
    const freshUpcoming = upcoming.filter((m) => !sent.has(m._tmdbId)).slice(0, 1);
    if (!freshReleased.length && !freshUpcoming.length) {
      await supabaseAdmin.from("bot_settings").upsert(
        {
          key,
          value: todayUTC,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "key" },
      );
      return;
    }

    const intro =
      `🎬 *Daily Movie Update — ${todayUTC}*\n\n` +
      `🆕 ${freshReleased.length} recently released  •  🔮 ${freshUpcoming.length} upcoming`;
    await bot.api.sendMessage(userId, intro, { parse_mode: "Markdown" }).catch(() => {});

    const send = async (m: TMDBIndian, label: string) => {
      const cap =
        `${label} *${escapeMarkdown(m.Title)}* (${m.Year})\n` +
        (m._releaseDate ? `📅 ${escapeMarkdown(m._releaseDate)}\n` : "") +
        (m._language && m._language !== "N/A" ? `🌐 ${escapeMarkdown(m._language)}\n` : "") +
        (m.imdbRating !== "N/A" ? `⭐ TMDB: ${m.imdbRating}/10\n` : "") +
        (m.Plot !== "N/A" ? `\n📖 ${escapeMarkdown(String(m.Plot).slice(0, 220))}` : "");
      try {
        await bot.api.sendPhoto(userId, m.Poster, { caption: cap, parse_mode: "Markdown" });
      } catch (e) {
        console.error("[daily digest send]", userId, (e as Error).message);
      }
    };
    for (const m of freshReleased) await send(m, "🆕");
    for (const m of freshUpcoming) await send(m, "🔮");

    await markTmdbSent([
      ...freshReleased.map((m) => ({ tmdb_id: m._tmdbId, kind: "released" })),
      ...freshUpcoming.map((m) => ({ tmdb_id: m._tmdbId, kind: "upcoming" })),
    ]);
    await supabaseAdmin.from("bot_settings").upsert(
      {
        key,
        value: todayUTC,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "key" },
    );
  } catch (e) {
    console.error("[daily digest]", (e as Error).message);
  }
}

// ─── finishUpload ───
async function finishUpload(ctx: Context, pend: PendingUpload, adminId: number) {
  if (!pend.name || !pend.name.trim()) {
    await clearPendingUpload(adminId);
    return ctx.reply("❌ Movie name missing. Upload kancelled karein aur dobara try karein.");
  }
  if (!pend.file_id) {
    await clearPendingUpload(adminId);
    return ctx.reply("❌ File ID missing. Pehle video/file bhejein.");
  }

  const yearNum = pend.year ? Number(String(pend.year).trim()) : null;

  // Clean junk (HDTS, CLEAN, Powered By…, emojis) before TMDB
  const reparsed = parseCaptionClean(pend.name);
  const cleanName = reparsed.name || stripJunk(pend.name) || pend.name.trim();
  const yearHint = yearNum && Number.isFinite(yearNum) ? yearNum : reparsed.year;

  // Web series (S01 / S01E05 / Combined) → sirf TV search, show ka saaf naam ("Mirzapur") se.
  // Release tags (DS4K, AAC5, mkvCinema) TMDB query aur title dono se hat jaate hain.
  const ident = uploadIdentity(`${cleanName} ${pend.name}`);
  const isSeries = ident.isSeries && !!ident.seriesTitle;
  const tmdbQuery = isSeries ? ident.seriesTitle! : cleanName;

  // Auto TMDB verification
  let verified: Awaited<ReturnType<typeof tmdbVerify>> = null;
  try {
    // Series ke liye year hint nahi: file ka year aksar season ka hota hai, show ka nahi.
    verified = isSeries
      ? await tmdbVerify(tmdbQuery, null, { only: "TV" })
      : await tmdbVerify(cleanName, yearHint);
    if (verified && verified.confidence < 0.85) verified = null; // weak → admin picks
  } catch (e) {
    console.error("[tmdbVerify]", (e as Error).message);
  }

  const finalTitle = verified?.title
    ? withSeriesTag(verified.title, `${cleanName} ${pend.name}`)
    : isSeries
      ? withSeriesTag(tmdbQuery, `${cleanName} ${pend.name}`)
      : cleanName;
  const finalYear = verified?.year ?? yearHint ?? null;
  // Quality: real resolution / name tag stay; estimates are redone with the TMDB runtime now known.
  let qualityDet: QualityDetection | null = null;
  if (pend.quality_source !== "manual" && pend.quality_source !== "video") {
    const det = detectUploadQuality({
      width: pend.width,
      height: pend.height,
      duration: pend.duration,
      fileSize: pend.file_size,
      name: `${pend.name || ""} ${pend.file_name || ""}`.trim(),
      runtimeMinutes: verified?.runtime ?? null,
    });
    if (det.quality) qualityDet = det;
  }
  const finalQuality: string | null = qualityDet?.quality ?? pend.quality ?? null;
  const finalLang = pend.language ?? reparsed.language ?? verified?.language ?? null;
  const aliases = generateAliases(finalTitle, verified?.original_title || null);
  const searchText = buildSearchText({
    title: finalTitle,
    original_title: verified?.original_title || null,
    overview: verified?.overview || null,
    genres: verified?.genres || null,
    aliases,
  });

  const { movie: inserted, error: insErr } = await insertMovie({
    title: finalTitle,
    file_id: pend.file_id,
    file_kind: pend.file_kind === "document" ? "document" : "video",
    year: finalYear,
    language: finalLang,
    quality: finalQuality,
    type: null,
    added_by: adminId,
    file_size: pend.file_size ?? null,
    storage_chat_id: null,
    storage_message_id: null,
    tmdb_id: verified?.tmdb_id ?? null,
    imdb_id: verified?.imdb_id ?? null,
    original_title: verified?.original_title ?? null,
    poster_url: verified?.poster_url ?? null,
    backdrop_url: verified?.backdrop_url ?? null,
    overview: verified?.overview ?? null,
    genres: verified?.genres ?? null,
    runtime: verified?.runtime ?? null,
    media_type: verified?.media_type ?? (isSeries ? "TV" : null),
    aliases,
    search_text: searchText,
    tmdb_verified: !!verified,
  });
  await clearPendingUpload(adminId);

  if (!inserted) {
    return ctx.reply(
      `❌ Movie save nahi hui.\n\nReason: \`${insErr || "unknown"}\`\n\nDobara /edit <id> se retry karein.`,
      { parse_mode: "Markdown" },
    );
  }

  const archived = await archiveMovieToStorage(ctx.api, inserted).catch(() => null);
  if (archived) {
    inserted.storage_chat_id = archived.chat_id;
    inserted.storage_message_id = archived.message_id;
  }

  const sizeLabel = fmtSize(pend.file_size);
  const caption =
    (isSeries ? `✅ *Web Series Saved!*\n\n📺 ` : `✅ *Movie Saved!*\n\n🎬 `) +
    `${escapeMarkdown(finalTitle)} (${finalYear || "?"})\n` +
    `🌐 ${pend.language || "N/A"} | 📺 ${finalQuality || "N/A"}` +
    (sizeLabel ? ` | 💾 ${sizeLabel}` : "") +
    `\n` +
    (qualityDet ? `🔍 Quality: ${escapeMarkdown(detectionLabel(qualityDet))}\n` : "") +
    (qualityDet?.warning
      ? `⚠️ ${escapeMarkdown(qualityDet.warning)} Galat ho to /edit ${inserted.id} se badlein.\n`
      : "") +
    `🆔 ID: \`${inserted.id}\``;
  const kb = new InlineKeyboard()
    .text("📢 Post to Channel", `post_to_channel_${inserted.id}`)
    .text("❌ No", "dismiss_post");
  const reply = await ctx.reply(caption, { parse_mode: "Markdown", reply_markup: kb });

  // TMDB match nahi mila → admin ko TMDB options ke buttons
  if (!verified) {
    try {
      // Series upload → sirf web series (TV) options; movie upload → movie options.
      const opts = isSeries
        ? await tmdbSearchTvProgressive(tmdbQuery, 5)
        : await tmdbSearchMultiple(cleanName, 5);
      const kind = isSeries ? "TV" : "Movie";
      const icon = isSeries ? "📺" : "🎬";
      const what = isSeries ? "web series" : "movie";
      if (opts.length) {
        const okb = new InlineKeyboard();
        for (const o of opts) {
          const key = await storePayload({ movieId: inserted.id, tmdbId: o.tmdbId, kind });
          const seasons = isSeries && o.seasonCount ? ` • ${o.seasonCount} season` : "";
          okb
            .text(
              `${icon} ${o.title} (${o.year}) • ${o.language}${seasons}`.slice(0, 60),
              `tmfix_${key}`,
            )
            .row();
        }
        okb.text("✏️ Jaisa hai waisa rakhein", "dismiss_post");
        await ctx.reply(
          `⚠️ TMDB par exact match nahi mila: "${tmdbQuery}"\nSahi ${what} chuniye — title/year/poster auto-fix ho jayega:`,
          { reply_markup: okb },
        );
      } else {
        await ctx.reply(
          `⚠️ TMDB par ${what} "${tmdbQuery}" nahi mila.\n\n✍️ Sahi naam type karne ke liye: /edit ${inserted.id}\n(Naya naam dete hi TMDB match ke buttons aa jayenge.)`,
        );
      }
    } catch (e) {
      console.error("[tmdb options]", (e as Error).message);
    }
  }

  const delivered = await autoDeliverPending(ctx.api, inserted);
  if (delivered > 0) {
    await ctx.reply(`📨 Auto-delivered to ${delivered} requesting user(s).`).catch(() => {});
  }
  return reply;
}

// ── bot factory ──
export function createBot(
  tokenOverride?: string,
  botId: number | null = null,
  botInfo?: UserFromGetMe,
): Bot {
  // With a cached botInfo, bot.init() skips the Telegram getMe call.
  const bot = new Bot(tokenOverride ?? BOT_TOKEN(), botInfo ? { botInfo } : undefined);

  bot.catch((err) => {
    console.error(
      "[telegram bot]",
      err.error instanceof Error ? err.error.message : String(err.error),
    );
  });

  // ── Universal auto-delete: har outgoing message (text/photo/video/document/
  // copyMessage/media group) queue me chala jata hai. Storage channel skip.
  const AUTO_DELETE_METHODS = new Set([
    "sendMessage",
    "sendPhoto",
    "sendVideo",
    "sendDocument",
    "sendAnimation",
    "sendAudio",
    "sendVoice",
    "sendSticker",
    "sendMediaGroup",
    "copyMessage",
    "forwardMessage",
  ]);
  bot.api.config.use(async (prev, method, payload, signal) => {
    const res = await prev(method, payload, signal);
    try {
      if (AUTO_DELETE_METHODS.has(method as string)) {
        const chatId = Number((payload as { chat_id?: unknown } | undefined)?.chat_id);
        // keepMsg() is only active while its send is in flight, so read it now.
        if (Number.isFinite(chatId) && !keepChats.has(chatId)) {
          // Queue the delete in the background: the next reply doesn't wait for this DB write.
          defer("auto-delete outgoing", async () => {
            const s = await getSettings();
            const storage = Number(s.storage_channel_id);
            if (s.autodelete_status && chatId !== storage) {
              // grammY transformers can receive either Telegram's response envelope
              // or the already-unwrapped result depending on the active API client.
              const response = res;
              const result: unknown = response?.ok === true ? response.result : response;
              const values = Array.isArray(result) ? result : [result];
              const ids = values.map(
                (value) => (value as { message_id?: number } | null)?.message_id,
              );
              await enqueueDelete(chatId, ids, s.autodelete_timer, botId);
            }
          });
        }
      }
    } catch (e) {
      console.error("[auto-delete transformer]", (e as Error).message);
    }
    return res;
  });

  // Group mein har reply us user ko tag kare jiski request hai (reply quote + naam mention).
  bot.use(async (ctx, next) => {
    const { mentionContextFor, tagGroupPayload } = await import("./group-mention");
    const mc = mentionContextFor(ctx);
    if (mc) {
      ctx.api.config.use((prev, method, payload, signal) =>
        prev(method, tagGroupPayload(method, payload, mc), signal),
      );
    }
    await next();
  });

  // Load settings first so dashboard-managed admin IDs apply to this update.
  bot.use(async (_ctx, next) => {
    try {
      await getSettings();
    } catch (e) {
      console.warn("[settings load]", (e as Error).message);
    }
    await next();
  });

  // Discussion group: bot kisi bhi message, command ya join par jawab nahi deta.
  // Sirf admin ka /setdiscussiongroup chalta hai; membership tracking chupchaap chalti hai.
  // Post ke 🔥/👍/👎 reaction buttons yahin handle hote hain (sirf popup toast, koi message nahi).
  // Group ke messages auto-delete queue mein bhi nahi jaate.
  bot.use(async (ctx, next) => {
    let discussionId: number | null = null;
    try {
      discussionId = (await getSettings()).discussion_group_id;
    } catch (e) {
      console.warn("[discussion settings]", (e as Error).message);
    }
    const { isDiscussionChat, allowedInDiscussionGroup, isDiscussionVoteCallback } =
      await import("./discussion-post");
    if (!isDiscussionChat(ctx.chat?.id, discussionId)) return next();
    if (ctx.update.chat_member) return next();
    if (allowedInDiscussionGroup(ctx.message?.text, isAdmin(ctx.from?.id))) return next();
    if (ctx.callbackQuery && isDiscussionVoteCallback(ctx.callbackQuery.data)) {
      const { handleDiscussionVote } = await import("./discussion-group.server");
      await handleDiscussionVote(ctx);
      return;
    }
    if (ctx.callbackQuery) await ctx.answerCallbackQuery().catch(() => {});
  });

  // Incoming messages (user + admin, private + group) bhi delete queue me.
  bot.use(async (ctx, next) => {
    const chatId = ctx.chat?.id;
    const msgId = ctx.message?.message_id ?? ctx.editedMessage?.message_id;
    if (chatId && msgId) {
      // Background: queuing the user's message for deletion must not delay the reply.
      defer("auto-delete incoming", async () => {
        const s = await getSettings();
        if (s.autodelete_status && Number(chatId) !== Number(s.storage_channel_id)) {
          await enqueueDelete(chatId, [msgId], s.autodelete_timer, botId);
        }
      });
    }
    return next();
  });

  // ── Auto-index: storage channel me post hui har file khud DB me ─────
  const autoIndexPost = async (msg: Message, isEdit: boolean) => {
    try {
      const { indexChannelPost } = await import("./autoindex.server");
      const r = await indexChannelPost(msg, isEdit);
      if (r.status === "skipped") return;
      if (r.status === "error") {
        console.error("[autoindex]", r.reason);
      } else {
        console.log(`[autoindex] ${r.status} #${r.id} ${r.title}`);
        if (r.id) {
          const saved = await fetchMovieById(r.id).catch(() => null);
          if (saved) await onSeriesFileIndexed(bot.api, saved);
        }
        await supabaseAdmin.from("activity_logs").insert({
          admin_email: "bot:autoindex",
          action: `autoindex_${r.status}`,
          details: { id: r.id, title: r.title, quality: r.quality, size: r.size },
        });
      }
      const admin = PRIMARY_ADMIN();
      if (admin) {
        const text =
          r.status === "error"
            ? `⚠️ Auto-index fail: ${r.reason}`
            : `🗂️ Auto-index ${r.status}\n🎬 ${r.title}\n📺 ${r.quality || "N/A"}${r.size ? ` | 💾 ${r.size}` : ""}\n🆔 ${r.id}`;
        await bot.api.sendMessage(admin, text).catch(() => {});
      }
    } catch (e) {
      console.error("[autoindex handler]", (e as Error).message);
    }
  };
  bot.on("channel_post", async (ctx) => {
    await autoIndexPost(ctx.channelPost, false);
  });
  bot.on("edited_channel_post", async (ctx) => {
    await autoIndexPost(ctx.editedChannelPost, true);
  });

  // ── Group/channel membership tracking (real-time) ───────────────────
  bot.on("chat_member", async (ctx) => {
    try {
      const { trackChatMemberUpdate } = await import("./growth.server");
      await trackChatMemberUpdate(ctx.update.chat_member);
    } catch (e) {
      console.error("[chat_member track]", (e as Error).message);
    }
    try {
      const { trackPromoChatMember } = await import("./promo-join.server");
      await trackPromoChatMember(ctx.update.chat_member);
    } catch (e) {
      console.error("[promo chat_member]", (e as Error).message);
    }
  });

  bot.on("chat_join_request", async (ctx) => {
    try {
      await ctx.approveChatJoinRequest(ctx.from.id);
      await bot.api
        .sendMessage(
          ctx.from.id,
          `🎉 *Welcome to CineRadar AI!*\n\n` +
            `✅ Aapki join request accept ho gayi!\n\n` +
            `🎬 Ab aap bot use kar sakte hain:\n` +
            `• Movie ka naam type karo\n` +
            `• /random — random movie\n` +
            `• /debate — live voting\n` +
            `• Mood type karo: happy, sad, action...\n\n` +
            `📷 *Instagram follow karein:* ${INSTAGRAM_URL}`,
          { parse_mode: "Markdown" },
        )
        .catch(() => {});
    } catch (e) {
      console.error("[JOIN REQUEST]", (e as Error).message);
    }
  });

  bot.use(async (ctx, next) => {
    const uid = ctx.from?.id;
    if (!uid) return next();
    // Start the live join check together with the ban lookup (same result, half the wait).
    // The gate below still awaits a live Telegram check — nothing is skipped or cached longer.
    if (!isAdmin(uid) && !ctx.callbackQuery?.data?.startsWith("verify_")) {
      const chatType = ctx.chat?.type || ctx.callbackQuery?.message?.chat?.type;
      const inPrivate = chatType === "private";
      gateStatus(bot, uid, false, inPrivate).catch(() => {});
    }
    if (await isBanned(uid)) {
      await ctx.reply("🚫 You are banned.").catch(() => {});
      return;
    }
    // Referral: capture "/start ref_<id>" before the join gate, so a new user is credited
    // even when they first have to join the groups. Only brand-new users count.
    const referrerId = ctx.chat?.type === "private" ? parseReferralStart(ctx.message?.text) : null;
    if (referrerId) {
      try {
        const { recordReferral } = await import("./referral.server");
        const total = await recordReferral(uid, referrerId);
        if (total !== null) {
          await ctx.api
            .sendMessage(
              referrerId,
              `🎉 Aapke invite link se ek naya user bot se juda!\n👥 Total invites: ${total}\n\n/refer se apne stats dekho.`,
            )
            .catch(() => {});
        }
      } catch (e) {
        console.error("[REFERRAL]", (e as Error).message);
      }
    }
    if (isAdmin(uid)) return next();
    // Daily digest is now sent only by the morning cron (digest.server.ts), never on user messages.
    void maybeSendDailyDigest;

    // Promotion force-join (Dashboard → Promotion): main/backup gate ke baad chalta hai.
    const promoBlocked = async (): Promise<boolean> => {
      if (!ctx.from) return false;
      const { missingPromoGroups, showPromoPrompt } = await import("./promo-join.server");
      const missing = await missingPromoGroups(ctx.api, ctx.from).catch((e) => {
        console.error("[promo gate]", (e as Error).message);
        return [];
      });
      if (!missing.length) return false;
      await showPromoPrompt(ctx, missing);
      if (ctx.callbackQuery) {
        await ctx
          .answerCallbackQuery({
            text: `📢 Pehle ye join karo:\n• ${missing.map((g) => g.title).join("\n• ")}`.slice(
              0,
              190,
            ),
            show_alert: true,
          })
          .catch(() => {});
      }
      return true;
    };

    if (ctx.callbackQuery?.data === "verify_promo") {
      const { handlePromoVerify } = await import("./promo-join.server");
      await handlePromoVerify(ctx);
      return;
    }

    if (ctx.callbackQuery?.data === "verify_join") {
      const inPrivate = (ctx.chat?.type || ctx.callbackQuery?.message?.chat?.type) === "private";
      const { st, labels } = await gateLabels(bot, uid, true, inPrivate);
      if (st.ok) {
        await trackUser(uid, ctx.from?.first_name, ctx.from?.username, botId);
        try {
          await ctx.editMessageReplyMarkup({ reply_markup: new InlineKeyboard() });
        } catch {
          // Buttons already changed or message too old to edit — nothing to do.
        }
        await deliverUserPendingRequests(ctx, uid).catch(() => {});
        await ctx
          .reply(
            `✅ *Verification Successful!*\n\n` +
              `🎬 Ab aap CineRadar AI use kar sakte hain!\n` +
              `Ab group me movie ka naam likhte hi turant reply milega — ya yahin DM me type karo.\n` +
              `/help se sab commands dekho.`,
            { parse_mode: "Markdown" },
          )
          .catch(() => {});
        return ctx.answerCallbackQuery({ text: "✅ Verified! Bot use kar sakte hain." });
      }
      return ctx.answerCallbackQuery({
        text: `❌ Abhi baaki hai:\n• ${labels.join("\n• ")}`,
        show_alert: true,
      });
    }

    const chatType = ctx.chat?.type || ctx.callbackQuery?.message?.chat?.type;
    if (chatType && chatType !== "private") {
      // Kisi bhi group se message aaye: sirf bot start + main group + backup group zaroori.
      // Jis group me message aaya (agar woh main/backup nahi hai) use join karna zaroori nahi.
      const { st, labels } = await gateLabels(bot, uid);
      if (st.ok) {
        if (await promoBlocked()) return;
        return next();
      }

      if (ctx.callbackQuery) {
        return ctx.answerCallbackQuery({
          text: `⚠️ Pehle ye poora karein:\n• ${labels.join("\n• ")}`,
          show_alert: true,
        });
      }

      const uname = ctx.from?.username ? `@${ctx.from.username}` : (ctx.from?.first_name ?? "user");
      await ctx
        .reply(
          `⚠️ ${uname}, pehle ye poora karo:\n• ${labels.join("\n• ")}\n\n` +
            `Neeche button dabaao — ek click me DM khulega, Start hoga aur sab join links milenge.`,
          { reply_markup: startAndJoinKb(meName(ctx)) },
        )
        .catch(() => null);
      // Incoming middleware and outgoing API transformer queue both messages.
      return;
    }

    const priv = await gateStatus(bot, uid, false, true);
    if (!priv.ok) {
      if (ctx.callbackQuery) {
        await sendForceJoinMsg(ctx).catch(() => {});
        return ctx.answerCallbackQuery({
          text: "⚠️ Pehle sab group join karein!",
          show_alert: true,
        });
      }
      return sendForceJoinMsg(ctx);
    }
    if (await promoBlocked()) return;
    return next();
  });

  // ─── COMMANDS ───
  async function deliverUserPendingRequests(ctx: Context, userId: number): Promise<number> {
    const pending = (await getUserRequests(userId)).filter((r) => r.status === "pending");
    if (!pending.length) return 0;

    let delivered = 0;

    for (const req of pending) {
      const reqTitle = parseQualityRequest(req.title).title;
      const query = cleanRequestTitle(reqTitle)
        .replace(/\s*\(\d{4}\)\s*$/, "")
        .trim();
      const candidatesForRequest = await fetchCandidatesFor([query || reqTitle]);
      // A quality request stays pending until that quality is uploaded.
      const candidates = searchMovies(candidatesForRequest, query || reqTitle).filter((m) =>
        fileMatchesRequestedQuality(m, req.title),
      );
      const movie = candidates[0] ?? null;
      if (!movie) continue;

      const caption =
        `🎉 *Aapki Requested Movie Ready Hai!*\n\n` +
        `🎬 *${escapeMarkdown(movie.title)}* (${movie.year || "?"})\n` +
        `🌐 ${movie.language || "N/A"} | 📺 ${movie.quality || "N/A"}\n\n` +
        `✅ *Ab aap is movie ko download kar sakte hain!*`;

      try {
        const kb = new InlineKeyboard()
          .text(`⬇️ Download Karein`, `send_${movie.id}`)
          .row()
          .url("📷 Instagram", INSTAGRAM_URL);
        const replyMarkup = await withBackupKb(kb, movie.id);
        await keepMsg(userId, () =>
          sendMovieFile(ctx.api, userId, movie, {
            caption,
            parse_mode: "Markdown",
            reply_markup: replyMarkup,
          }),
        );
        await fulfillRequest(req.id);
        delivered++;
      } catch (e) {
        console.error(
          "[verify_join] deliver requested movie failed",
          userId,
          req.id,
          (e as Error).message,
        );
      }
    }

    return delivered;
  }

  bot.command("upload", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("❌ Admin only.");
    await clearPendingUpload(ctx.from!.id);
    return ctx.reply(
      `📤 *Upload Ready*\n\n` +
        `Video/document bhejo, phir bot step-by-step title/year/language lega.\n\n` +
        `⚡ Fast save ke liye caption ke saath bhejo:\n` +
        `\`War 2019 720p Hindi\`\n\n` +
        `Quality aur file size auto-detect hoga.`,
      { parse_mode: "Markdown" },
    );
  });

  bot.command("start", async (ctx) => {
    const uid = ctx.from!.id;
    const chatType = ctx.chat?.type;
    await trackUser(uid, ctx.from?.first_name, ctx.from?.username, botId);
    if (chatType === "private") {
      import("./growth.server")
        .then(({ upsertMembership }) => upsertMembership(uid, { started: true }))
        .catch(() => {});
    }
    if (chatType !== "private") {
      const kb = new InlineKeyboard().url(
        "🤖 Bot DM Mein Start Karein",
        `https://t.me/${meName(ctx)}?start=from_group`,
      );
      return ctx
        .reply(`Bot ko DM mein start karein taaki movies download kar sakein aur updates milein.`, {
          reply_markup: kb,
        })
        .catch(() => {});
    }
    const firstName = ctx.from?.first_name || "User";
    const startParam = ctx.match as string;

    // Deep-link: group se "Start & Join All" tap
    if (startParam === "join") {
      await sendJoinAllInDm(bot, uid);
      return;
    }

    // Deep-link: user tapped "Start Bot to Receive File" in a group
    // Deep-link: "Download Now" tapped on the public web page (/m/<id>)
    if (startParam?.startsWith("dl_")) {
      const mid = Number(startParam.slice(3));
      const m = Number.isFinite(mid) ? await fetchMovieById(mid) : null;
      if (m) {
        const caption =
          `🎬 *${escapeMarkdown(m.title)}* (${m.year || "?"})\n` +
          `🌐 ${m.language || "N/A"} | 📺 ${m.quality || "N/A"}\n\n` +
          `⏱️ *Auto-delete in few min — forward karke save karo.*`;
        try {
          await sendMovieFile(ctx.api, uid, m, {
            caption,
            parse_mode: "Markdown",
            reply_markup: await withBackupKb(null, m.id),
          });
        } catch {
          await ctx
            .reply("❌ File deliver nahi ho paayi. Admin ko contact karein.")
            .catch(() => {});
        }
        return;
      }
      await ctx.reply("❌ Ye movie ab database me nahi hai.").catch(() => {});
      return;
    }

    if (startParam?.startsWith("get_")) {
      const mid = Number(startParam.slice(4));
      const m = Number.isFinite(mid) ? await fetchMovieById(mid) : null;
      if (m) {
        const caption =
          `🎬 *${escapeMarkdown(m.title)}* (${m.year || "?"})\n` +
          `🌐 ${m.language || "N/A"} | 📺 ${m.quality || "N/A"}\n\n` +
          `⏱️ *Auto-delete in 5 min — forward karke save karo.*`;
        try {
          await sendMovieFile(ctx.api, uid, m, {
            caption,
            parse_mode: "Markdown",
            reply_markup: await withBackupKb(null, m.id),
          });
          // Outgoing API transformer queues the delivered file.
        } catch (e) {
          await ctx
            .reply("❌ File deliver nahi ho paayi. Admin ko contact karein.")
            .catch(() => {});
        }
        return;
      }
    }

    const appKb = await miniAppKb();

    const fromGroup = startParam?.includes("from_group") || startParam?.includes("ref");
    if (fromGroup) {
      return ctx
        .reply(
          `✅ *Bot Start Ho Gaya, ${escapeMarkdown(firstName)}!*\n\n` +
            `Ab aapko milega:\n` +
            `📢 Daily movie updates\n` +
            `📩 Download notifications\n` +
            `🗳️ Debate results\n` +
            `🎬 Direct movie DMs\n\n` +
            `👇 *Ab kya karo?*\n` +
            `Movie App kholo ya movie ka naam type karo.`,
          { parse_mode: "Markdown", reply_markup: appKb ?? undefined },
        )
        .catch(() => {});
    }
    return ctx.reply(
      `🎬 *Welcome to CineRadar AI, ${escapeMarkdown(firstName)}!*\n\n` +
        `━━━━━━━━━━━━━━━━━━━\n` +
        `📱 *Movie App* — poster ke saath poora catalog, niche button se kholo\n\n` +
        `🔍 *Movie Dhundho*\n` +
        `Movie ka naam type karo (min 3 letters)\n\n` +
        `🎭 *Mood Se Dhundho*\n` +
        `happy • sad • romantic • scary\n` +
        `funny • action • chill • mystery\n` +
        `Ya emoji bhejo: 😄 😢 ❤️ 😱 😂 💥\n\n` +
        `🎲 /random — Random movie\n` +
        `🆕 /new — Nayi releases\n` +
        `🔮 /upcoming — Aane wali movies\n` +
        `📋 /myrequests — Apni requests\n` +
        `❓ /help — Poori guide\n\n` +
        `━━━━━━━━━━━━━━━━━━━\n` +
        `⏱️ _Messages 5 min mein delete hote hain — forward karke save karo_\n` +
        `⚡ _3x Fast Download ke liye website visit karein ek baar_`,
      { parse_mode: "Markdown", reply_markup: appKb ?? undefined },
    );
  });

  // 🎬 Telegram Mini App — catalog inside Telegram
  bot.command("app", async (ctx) => {
    const url = await miniAppUrl();
    if (!url) {
      return ctx.reply(
        "⚠️ Movie App abhi set nahi hai. Admin: /settings me website link set karein.",
      );
    }
    if (ctx.chat?.type !== "private") {
      return ctx
        .reply("📱 Movie App bot ke DM me khulta hai.", {
          reply_markup: new InlineKeyboard().url(
            "🎬 Open Movie App",
            `https://t.me/${meName(ctx)}?start=app`,
          ),
        })
        .catch(() => {});
    }
    return ctx.reply(
      `📱 *CineRadar Movie App*\n\nPoster, search, quality filter — sab Telegram ke andar. File chunte hi seedha yahin deliver hogi.`,
      { parse_mode: "Markdown", reply_markup: (await miniAppKb()) ?? undefined },
    );
  });

  // Admin: chat ke menu button ko Movie App bana do (sab users ke liye)
  bot.command("setmenu", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("❌ Admin only.");
    const url = await miniAppUrl();
    if (!url) return ctx.reply("⚠️ Pehle /settings me public website link (https://…) set karein.");
    try {
      await ctx.api.setChatMenuButton({
        menu_button: { type: "web_app", text: "🎬 Movies", web_app: { url } },
      });
      return ctx.reply(`✅ Menu button set: ${url}`);
    } catch (e) {
      return ctx.reply(`❌ Set nahi hua: ${(e as Error).message}`);
    }
  });

  bot.command("link", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return;
    const arg = (ctx.match as string)?.trim();
    const id = Number(arg);
    if (!Number.isFinite(id) || id <= 0) {
      return tempReply(ctx, "Usage: /link &lt;movieId&gt;", { parse_mode: "HTML" });
    }
    const m = await fetchMovieById(id);
    if (!m) return tempReply(ctx, "❌ Movie ID nahi mili.");
    const url = await movieWebUrl(m.id);
    return tempReply(ctx, `🔗 <b>${m.title}</b>${m.year ? ` (${m.year})` : ""}\n${url}`, {
      parse_mode: "HTML",
      reply_markup: new InlineKeyboard().url("🔗 Open Link", url),
    });
  });

  bot.command("ai", async (ctx) => {
    const q = String(ctx.match || "").trim();
    if (!q)
      return tempReply(
        ctx,
        "🤖 Kuch bhi pucho: /ai movie kaise download karein?\nYa movie describe karo: /ai SRK hockey coach movie",
      );
    await ctx.replyWithChatAction("typing").catch(() => {});
    const { aiGuide, aiResolveTitles } = await import("./ai.server");
    const [answer, titles] = await Promise.all([aiGuide(q), aiResolveTitles(q)]);
    const all = await fetchCandidatesFor(titles);
    const kb = new InlineKeyboard();
    for (const t of titles) {
      const hit = searchMovies(all, t)[0];
      if (hit) kb.text(`⬇️ ${t}`.slice(0, 40), `send_${hit.id}`).row();
    }
    return tempReply(ctx, answer || "🤖 AI abhi busy hai, thodi der baad try karo.", {
      reply_markup: kb,
    });
  });

  const referCommand = async (ctx: Context) => {
    const uid = ctx.from?.id;
    if (!uid) return;
    if (ctx.chat?.type !== "private") {
      return ctx
        .reply("Apna invite link lene ke liye bot ko DM mein /refer bhejein.")
        .catch(() => {});
    }
    const link = referralLink(meName(ctx), uid);
    let stats = { referred: 0, started: 0, joined_group: 0, active: 0 };
    try {
      const { referralStatsFor } = await import("./referral.server");
      stats = await referralStatsFor(uid);
    } catch (e) {
      console.error("[REFERRAL stats]", (e as Error).message);
    }
    return ctx
      .reply(
        `👥 <b>Aapka Invite Link</b>\n\n<code>${link}</code>\n\n` +
          `Is link se jo naya user bot start karega, wo aapke naam judega.\n\n` +
          `📊 <b>Aapke Stats</b>\n` +
          `• Invite kiye: ${stats.referred}\n` +
          `• Group join kiya: ${stats.joined_group}\n` +
          `• Active (7 din): ${stats.active}`,
        { parse_mode: "HTML", link_preview_options: { is_disabled: true } },
      )
      .catch(() => {});
  };
  bot.command(["refer", "invite"], referCommand);

  bot.command("help", async (ctx) => {
    const helpText =
      `🎬 <b>CineRadar AI — Commands</b>\n\n` +
      `🔍 <b>Search:</b> Just type movie name (min 3 chars)\n` +
      `📺 <b>Filters:</b> Year / Language / Quality buttons appear after search\n` +
      `📩 <b>Request:</b> Button appears if movie not found\n\n` +
      `🎭 <b>Mood Search:</b> Type your mood and get instant suggestion!\n` +
      `   happy • sad • romantic • scary • funny • action • chill • mystery\n` +
      `   Ya emoji bhejo: 😄 😢 ❤️ 😱 😂 💥 😌 🔍\n\n` +
      `🎲 /random — Database se random movie\n` +
      `   Ya sirf "random" type karo\n\n` +
      `🆕 /new — New Bollywood &amp; South Indian releases\n` +
      `🔮 /upcoming — Upcoming Indian movies\n` +
      `📋 /myrequests — Track your requests\n\n` +
      `⚡ <b>3x Fast Download:</b> Website par ek baar visit karein\n\n` +
      `👑 <b>Admin only</b>\n` +
      `• Uploads: /upload, /fastupload on|off, /edit &lt;id&gt;\n` +
      `• Library: /search, /seriesstatus &lt;name&gt;, /delete &lt;id&gt;, /random\n` +
      `• Requests: /pending, /reply &lt;reqId&gt; &lt;msg&gt;\n` +
      `• Users: /stats, /ban &lt;id&gt;, /unban &lt;id&gt;, /dm &lt;id&gt; &lt;msg&gt;, /convo &lt;id&gt;, /endconvo, /export_users\n` +
      `• Broadcast: /broadcast &lt;msg&gt;, /cancelbroadcast, /promote &lt;msg&gt;, /promotion (wizard)\n` +
      `• Settings: /settings, /autodelete on|off [sec], /setdiscussiongroup\n` +
      `• Force-join &amp; promotion groups: Dashboard → Settings / Promotion\n` +
      `• Storage: /storage, /setstoragechannel &lt;-100…&gt;, /migrate_old_files, /migrate_status, /migrate_stop`;
    await tempReply(ctx, helpText, { parse_mode: "HTML" });
  });

  bot.command("new", async (ctx) => {
    const loading = await ctx.reply(`🔄 TMDB se nayi Indian releases dhundh raha hoon...`);
    try {
      const list = await getIndianMoviesByType("new", 5);
      await ctx.api.deleteMessage(ctx.chat!.id, loading.message_id).catch(() => {});
      if (!list.length) return tempReply(ctx, "❌ No new Indian movies found.");
      const allMovies = await fetchCandidatesFor(list.map((movie) => movie.Title));
      for (const m of list) {
        const relDate =
          m._releaseDate && m._releaseDate !== "upcoming" ? `📅 Release: ${m._releaseDate}\n` : "";
        const langLine =
          m._language && m._language !== "N/A" ? `🌐 ${escapeMarkdown(m._language)}\n` : "";
        const caption =
          `🆕 *${escapeMarkdown(m.Title)}* (${m.Year})\n` +
          relDate +
          langLine +
          (m.imdbRating !== "N/A" ? `⭐ IMDb: ${m.imdbRating}/10\n` : "") +
          (m.Plot !== "N/A" ? `\n📖 ${escapeMarkdown(m.Plot.slice(0, 200))}\n` : "") +
          `\n⚡ *3x Fast Download ke liye website par ek baar visit karein!*`;
        const isUploaded = searchMovies(allMovies, m.Title).length > 0;
        const kb = new InlineKeyboard();
        if (!isUploaded) {
          const key = await storePayload({ title: m.Title, year: m.Year, language: m._language });
          kb.text(`📩 Request: ${m.Title} (${m.Year})`, `req_confirm_${key}`).row();
        }
        kb.url("📷 Instagram", INSTAGRAM_URL);
        await tempPhoto(ctx, m.Poster, { caption, parse_mode: "Markdown", reply_markup: kb });
      }
    } catch (e) {
      console.error("[/new]", (e as Error).message);
      await tempReply(ctx, "❌ Error fetching new movies. Thodi der baad try karo.");
    }
  });

  bot.command("upcoming", async (ctx) => {
    const loading = await ctx.reply(`🔄 TMDB se upcoming Indian movies dhundh raha hoon...`);
    try {
      const list = await getIndianMoviesByType("upcoming", 5);
      await ctx.api.deleteMessage(ctx.chat!.id, loading.message_id).catch(() => {});
      if (!list.length) return tempReply(ctx, "❌ No upcoming Indian movies found.");
      const allMovies = await fetchCandidatesFor(list.map((movie) => movie.Title));
      for (const m of list) {
        const relDate = m._releaseDate
          ? `📅 Release Date: *${escapeMarkdown(m._releaseDate)}*\n`
          : `📅 Coming Soon\n`;
        const langLine = m._language !== "N/A" ? `🌐 ${escapeMarkdown(m._language)}\n` : "";
        const caption =
          `🔮 *${escapeMarkdown(m.Title)}* (${m.Year})\n` +
          relDate +
          langLine +
          (m.imdbRating !== "N/A" ? `⭐ IMDb: ${m.imdbRating}/10\n` : "") +
          (m.Plot !== "N/A" ? `\n📖 ${escapeMarkdown(m.Plot.slice(0, 200))}\n` : "") +
          `\n⚡ *3x Fast Download ke liye website par ek baar visit karein!*`;
        const isUploaded = searchMovies(allMovies, m.Title).length > 0;
        const kb = new InlineKeyboard();
        if (!isUploaded) {
          const key = await storePayload({ title: m.Title, year: m.Year, language: m._language });
          kb.text(`📩 Request: ${m.Title} (${m.Year})`, `req_confirm_${key}`).row();
        }
        kb.url("📷 Instagram", INSTAGRAM_URL);
        await tempPhoto(ctx, m.Poster, { caption, parse_mode: "Markdown", reply_markup: kb });
      }
    } catch (e) {
      console.error("[/upcoming]", (e as Error).message);
      await tempReply(ctx, "❌ Error fetching upcoming movies. Thodi der baad try karo.");
    }
  });

  bot.command("myrequests", async (ctx) => {
    const reqs = await getUserRequests(ctx.from!.id);
    if (!reqs.length)
      return tempReply(
        ctx,
        "📭 Abhi tak koi request nahi ki.\n\nMovie search karo aur Request button dabao.",
      );
    const emoji: Record<string, string> = { pending: "⏳", fulfilled: "✅", rejected: "❌" };
    let txt = `📩 *Aapki Requests (${reqs.length})*\n\n`;
    reqs.slice(0, 15).forEach((r) => {
      const e = emoji[r.status] || "⏳";
      const date = new Date(r.created_at).toLocaleDateString("en-IN", {
        day: "2-digit",
        month: "short",
      });
      txt += `${e} ${isSeriesRequest(r.title) ? "📺" : "🎬"} *${escapeMarkdown(cleanRequestTitle(r.title))}*\n   ${r.status} — ${date}\n\n`;
    });
    await tempReply(ctx, txt, { parse_mode: "Markdown" });
  });

  bot.command("random", async (ctx) => {
    await trackUser(ctx.from!.id, ctx.from?.first_name, ctx.from?.username, botId);
    await sendRandomMovie(ctx);
  });

  async function sendRandomMovie(ctx: Context, mood: string | null = null) {
    const list = await fetchAllMovies();
    if (!list.length)
      return tempReply(ctx, "❌ Database abhi empty hai. Koi movie available nahi.");
    const pick = list[Math.floor(Math.random() * list.length)];
    const moodLabel = mood && MOOD_MAP[mood] ? ` — ${MOOD_MAP[mood].label}` : "";
    const caption =
      `🎲 *Random Pick${moodLabel}*\n\n` +
      `🎬 *${escapeMarkdown(pick.title)}* (${pick.year || "?"})\n` +
      `🌐 ${pick.language || "N/A"} | 📺 ${pick.quality || "N/A"}\n\n` +
      `⚡ *3x Fast Download ke liye website visit karein!*`;
    const kb = new InlineKeyboard()
      .text(`⬇️ Download`, `send_${pick.id}`)
      .text(`🎲 Aur Ek`, mood ? `rand_mood_${mood}` : "rand_any")
      .row()
      .url("📷 Instagram", INSTAGRAM_URL);
    return tempReply(ctx, caption, { parse_mode: "Markdown", reply_markup: kb });
  }

  // ─── ADMIN COMMANDS ───
  bot.command("autoindex", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("❌ Admin only.");
    const arg = (ctx.message?.text ?? "").replace("/autoindex", "").trim().toLowerCase();
    const s = await getSettings(true);
    if (arg !== "on" && arg !== "off") {
      return ctx.reply(
        `🗂️ Auto-index: *${s.auto_index ? "ON" : "OFF"}*\n` +
          `Storage channel: \`${s.storage_channel_id}\`\n\n` +
          `Usage: \`/autoindex on\` ya \`/autoindex off\`\n` +
          `ON hone par storage channel me post ki gayi har file khud DB me add ho jayegi.`,
        { parse_mode: "Markdown" },
      );
    }
    await setSetting("auto_index", arg === "on");
    return ctx.reply(`✅ Auto-index ab *${arg.toUpperCase()}* hai.`, { parse_mode: "Markdown" });
  });

  bot.command("inviteall", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("❌ Admin only.");
    const mode = (ctx.message?.text ?? "").toLowerCase().includes("remind") ? "remind" : "invite";
    await ctx.reply(`📣 ${mode === "remind" ? "Reminder" : "Invite"} campaign start ho raha hai…`);
    const { runInviteCampaign } = await import("./growth.server");
    const r = await runInviteCampaign(mode as "invite" | "remind");
    return ctx.reply(
      `📣 *Campaign Report*\n\n` +
        `👥 Target: ${r.total}\n✅ Sent: ${r.sent}\n❌ Failed: ${r.failed}\n` +
        `🚫 Blocked: ${r.blocked}\n⏭️ Skipped: ${r.skipped}` +
        (r.errors.length ? `\n\n⚠️ ${escapeMarkdown(r.errors.slice(0, 3).join(" | "))}` : ""),
      { parse_mode: "Markdown" },
    );
  });

  bot.command("stats", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("❌ Admin only.");
    const movies = await fetchAllMovies();
    const users = await listAllUsers();
    const pending = await listPendingRequests();
    const { count: bannedCount } = await (
      await import("@/integrations/supabase/client.server")
    ).supabaseAdmin
      .from("banned")
      .select("*", { count: "exact", head: true });
    const txt =
      `📊 *CineRadar AI — Statistics*\n\n` +
      `🎬 *Movies:* ${movies.length}\n` +
      `👥 *Total Users:* ${users.length}\n` +
      `📩 *Pending Requests:* ${pending.length}\n` +
      `🚫 *Banned:* ${bannedCount ?? 0}\n`;
    await ctx.reply(txt, { parse_mode: "Markdown" });
  });

  bot.command("broadcast", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("❌ Admin only.");
    const text = (ctx.message?.text ?? "").replace(/^\/broadcast(?:@\w+)?/i, "").trim();
    if (!text) return ctx.reply("Usage: /broadcast <message>");
    // Runs as a background job in small batches; a webhook request can't message every user itself.
    const { createBroadcastJob, processBroadcastBatch } = await import("./broadcast.server");
    const { escapeHtml } = await import("./broadcast");
    try {
      const job = await createBroadcastJob({
        text: `📢 <b>Announcement</b>\n\n${escapeHtml(text)}`,
        parse_mode: "HTML",
        admin_id: ctx.from!.id,
        notify_chat_id: ctx.chat!.id,
        notify_bot_id: botId,
      });
      const perBot = job.bots.map((b) => `• @${b.bot_username}: ${b.total} users`).join("\n");
      await ctx.reply(
        `📢 Broadcast #${job.id} started — har bot apne saare users ko bhejega:\n${perBot}\n\n` +
          `Pehle 10 users ko abhi bhej raha hoon. Baaki users ke liye dashboard → Broadcast page kholo, wahan apne aap batches mein chalega.\n` +
          `Khatam hone par yahin report aayegi. Rokne ke liye: /cancelbroadcast`,
      );
      await processBroadcastBatch(job.id, 10); // kick off a small first batch right away
    } catch (e) {
      await ctx.reply(`❌ ${(e as Error).message}`);
    }
  });

  bot.command("cancelbroadcast", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("❌ Admin only.");
    const { getRunningBroadcast, cancelBroadcastJob } = await import("./broadcast.server");
    const job = await getRunningBroadcast();
    if (!job) return ctx.reply("No broadcast is running.");
    const done = await cancelBroadcastJob(job.id);
    await ctx.reply(
      `🛑 Broadcast #${job.id} cancelled after ${done?.processed ?? job.processed}/${job.total} users (✅ ${done?.success ?? job.success}).`,
    );
  });

  bot.command("delete", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("❌ Admin only.");
    const id = Number((ctx.message?.text ?? "").replace("/delete", "").trim());
    if (!Number.isFinite(id)) return ctx.reply("❌ Usage: /delete <movieId>");
    const m = await fetchMovieById(id);
    if (!m) return ctx.reply("❌ Movie not found.");
    await deleteMovie(id);
    await ctx.reply(`✅ Deleted: ${escapeMarkdown(m.title)}`, { parse_mode: "Markdown" });
  });

  bot.command("ban", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("❌ Admin only.");
    const id = Number((ctx.message?.text ?? "").replace("/ban", "").trim());
    if (!Number.isFinite(id)) return ctx.reply("Usage: /ban <userId>");
    await banUser(id);
    await ctx.reply(`✅ Banned: ${id}`);
  });
  bot.command("unban", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("❌ Admin only.");
    const id = Number((ctx.message?.text ?? "").replace("/unban", "").trim());
    if (!Number.isFinite(id)) return ctx.reply("Usage: /unban <userId>");
    await unbanUser(id);
    await ctx.reply(`✅ Unbanned: ${id}`);
  });

  bot.command("pending", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("❌ Admin only.");
    const pend = await listPendingRequests();
    if (!pend.length) return ctx.reply("✅ No pending requests.");
    const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    let txt = `📩 <b>Pending Requests — ${pend.length} total</b>\n\n`;
    const kb = new InlineKeyboard();
    pend.slice(0, 20).forEach((r, i) => {
      const date = new Date(r.created_at).toLocaleDateString("en-IN");
      const user = r.username ? `@${esc(r.username)}` : String(r.user_id);
      txt += `<b>${i + 1}.</b> 🎬 ${esc(r.title)}\n   👤 ${user}  |  🆔 <code>${r.user_id}</code>\n   📅 ${esc(date)}\n\n`;
      kb.text(`✅ Fulfill #${i + 1}`, `rdi_${r.id}`).row();
    });
    try {
      await keepMsg(ctx.chat!.id, () => ctx.reply(txt, { parse_mode: "HTML", reply_markup: kb }));
    } catch (e) {
      await ctx.reply(`❌ Error showing pending: ${(e as Error).message}`);
    }
  });

  bot.command("search", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("❌ Admin only.");
    const q = (ctx.message?.text ?? "").replace("/search", "").trim();
    if (!q) return ctx.reply("Usage: /search <name>");
    const candidates = await fetchCandidatesFor([q]);
    const res = searchMovies(candidates, q);
    if (!res.length) return ctx.reply("❌ No results.");
    let txt = `🔍 *${res.length} result(s) for "${escapeMarkdown(q)}"*\n\n`;
    res.slice(0, 15).forEach((m) => {
      txt += `\`${m.id}\` — ${escapeMarkdown(m.title)} (${m.year || "?"}) | ${m.language || "?"} | ${m.quality || "?"}\n`;
    });
    await ctx.reply(txt, { parse_mode: "Markdown" });
  });

  bot.command("seriesstatus", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("❌ Admin only.");
    const query = (ctx.message?.text ?? "").replace(/^\/seriesstatus(?:@\w+)?/i, "").trim();
    if (!query) return ctx.reply("Usage: /seriesstatus <webseries name>");
    const candidates = await fetchCandidatesFor([query]);
    const statuses = await seriesStatusForRows(candidates, 3);
    if (!statuses.length) return ctx.reply("❌ Is naam ki indexed webseries nahi mili.");

    const sections = statuses.map(
      (status) =>
        `🎬 *${escapeMarkdown(status.title)}${status.year ? ` (${status.year})` : ""}*\n${status.seasons.slice(0, 8).map(formatSeasonStatusLine).join("\n")}`,
    );
    await ctx.reply(`📊 *Webseries availability*\n\n${sections.join("\n\n")}`, {
      parse_mode: "Markdown",
    });
  });

  bot.command("dm", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("❌ Admin only.");
    const args = (ctx.message?.text ?? "").replace("/dm", "").trim();
    if (!args) return ctx.reply(`📤 Usage: /dm <userId> <message>`);
    const sp = args.indexOf(" ");
    if (sp === -1) return ctx.reply("❌ Message likhna zaroori hai.");
    const targetId = Number(args.slice(0, sp).trim());
    const dmMsg = args.slice(sp + 1).trim();
    if (!Number.isFinite(targetId)) return ctx.reply("❌ Valid userId dein.");
    try {
      await keepMsg(targetId, () =>
        ctx.api.sendMessage(
          targetId,
          `📣 *CineRadar AI — Admin Message*\n\n${escapeMarkdown(dmMsg)}\n\n— 👑 CineRadar Admin`,
          { parse_mode: "Markdown" },
        ),
      );
      await ctx.reply(`✅ Message Bheja to ${targetId}`);
    } catch (e) {
      await ctx.reply(`❌ Failed: ${(e as Error).message}`);
    }
  });

  bot.command("convo", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("❌ Admin only.");
    const targetId = Number((ctx.message?.text ?? "").replace("/convo", "").trim());
    if (!Number.isFinite(targetId)) {
      const active = await getActiveConvo();
      if (active) {
        const name = await userDisplayName(active.target_user_id);
        return ctx.reply(
          `💬 *Active Conversation*\n👤 ${escapeMarkdown(name)} (\`${active.target_user_id}\`)\n\n🛑 /endconvo se band karein`,
          { parse_mode: "Markdown" },
        );
      }
      return ctx.reply(`Usage: /convo <userId>`);
    }
    await setConvo(ctx.from!.id, targetId);
    await ctx.reply(`✅ Conversation started with ${targetId}`);
    try {
      await keepMsg(targetId, () =>
        ctx.api.sendMessage(
          targetId,
          `📣 *CineRadar Admin aapse baat karna chahte hain.*\n\nAap seedha yahan reply kar sakte hain.`,
          { parse_mode: "Markdown" },
        ),
      );
    } catch (e) {
      console.warn("[admin contact notify]", (e as Error).message);
    }
  });

  bot.command("endconvo", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("❌ Admin only.");
    await endConvo();
    await ctx.reply(`🛑 Conversation ended.`);
  });

  bot.command("fastupload", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("⛔ Admin Only Command");
    const arg = (ctx.message?.text ?? "").replace("/fastupload", "").trim().toLowerCase();
    if (arg !== "on" && arg !== "off") {
      const s = await getSettings(true);
      return ctx.reply(
        `Usage: \`/fastupload on\` or \`/fastupload off\`\n\nCurrent: *${s.upload_mode === "fast" ? "FAST" : "NORMAL"}*`,
        { parse_mode: "Markdown" },
      );
    }
    try {
      if (arg === "on") {
        await setSetting("upload_mode", "fast");
        return ctx.reply("✅ Fast Upload Enabled");
      }
      await setSetting("upload_mode", "normal");
      return ctx.reply("✅ Fast Upload Disabled\n\n📋 Normal Upload Mode Enabled");
    } catch (e) {
      console.error("[/fastupload]", (e as Error).message);
      return ctx.reply("❌ Operation Failed");
    }
  });

  bot.command("autodelete", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("⛔ Admin Only Command");
    const parts = (ctx.message?.text ?? "").trim().split(/\s+/);
    const arg = (parts[1] || "").toLowerCase();
    if (arg !== "on" && arg !== "off") {
      const s = await getSettings(true);
      return ctx.reply(
        `Usage: \`/autodelete on\` or \`/autodelete off [seconds]\`\n\n` +
          `Current: *${s.autodelete_status ? "ON" : "OFF"}* · Timer: *${s.autodelete_timer}s*`,
        { parse_mode: "Markdown" },
      );
    }
    try {
      if (arg === "on") {
        await setSetting("autodelete_status", true);
        if (parts[2]) {
          const t = Number(parts[2]);
          if (Number.isFinite(t) && t >= 2 && t <= 600) await setSetting("autodelete_timer", t);
        }
        return ctx.reply("✅ Auto Delete Enabled");
      }
      await setSetting("autodelete_status", false);
      return ctx.reply("✅ Auto Delete Disabled");
    } catch (e) {
      console.error("[/autodelete]", (e as Error).message);
      return ctx.reply("❌ Operation Failed");
    }
  });

  // Force-join groups (main, backup, promotion) ab sirf Dashboard → Settings / Promotion se set hote hain.
  // /setforcejoin, /removeforcejoin, /setmaingroup, /setbackupgroup commands hata diye gaye.

  bot.command("setdiscussiongroup", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("⛔ Admin Only Command");
    const raw = (ctx.message?.text ?? "").replace(/^\/setdiscussiongroup(?:@\w+)?/i, "").trim();
    const inGroup = ctx.chat?.type === "group" || ctx.chat?.type === "supergroup";
    if (!inGroup) {
      return ctx.reply(
        "Ye command *Discussion group ke andar* bhejo — bot group ki ID save kar lega.\n" +
          "Link bhi save karna ho to: `/setdiscussiongroup https://t.me/your_group`",
        { parse_mode: "Markdown" },
      );
    }
    try {
      const { normaliseGroupLink } = await import("./discussion-post");
      await setSetting("discussion_group_id", Number(ctx.chat!.id));
      const uname = ctx.chat?.username as string | undefined;
      const link = normaliseGroupLink(raw) ?? (uname ? `https://t.me/${uname}` : null);
      if (link) await setSetting("discussion_group_link", link);
      const s = await getSettings(true);
      return ctx.reply(
        `✅ Discussion Group Set\nChat ID: ${s.discussion_group_id}\nLink: ${s.discussion_group_link ?? "— (Dashboard → Settings mein link daalo)"}\n\n` +
          `Is group mein bot ab kisi bhi message ka jawab nahi dega (sirf post ke 🔥/👍/👎 reaction buttons chalenge). Posts Dashboard → Discussion se approve karke bhejo.`,
      );
    } catch {
      return ctx.reply("❌ Operation Failed");
    }
  });

  bot.command("settings", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("⛔ Admin Only Command");
    const s = await getSettings(true);
    return ctx.reply(
      `⚙ *Bot Settings*\n\n` +
        `📤 Upload Mode: *${s.upload_mode === "fast" ? "FASTUPLOAD" : "NORMAL"}*\n` +
        `🗑 Auto Delete: *${s.autodelete_status ? "ON" : "OFF"}* (${s.autodelete_timer}s)\n` +
        `📢 Channel (optional, required nahi): *${s.force_join_link ?? "—"}*\n` +
        `📢 Main Group: ${s.main_group_link ?? "—"} (ID: ${s.main_group_id ?? "—"}) — ${await gateHealth(ctx, s.main_group_id, s.main_group_link)}\n` +
        `🗂️ Backup Group: ${s.backup_group_link ?? "—"} (ID: ${s.backup_group_id ?? "—"}) — ${await gateHealth(ctx, s.backup_group_id, s.backup_group_link)}\n` +
        `💾 Storage Channel: \`${s.storage_channel_id}\``,
      { parse_mode: "Markdown" },
    );
  });

  bot.command("storage", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("⛔ Admin Only Command");
    const s = await getSettings(true);
    const { total, archived, legacy } = await getMigrationDbStats();
    let chatTitle = "—";
    try {
      const info = await ctx.api.getChat(s.storage_channel_id);
      chatTitle = info?.title || info?.username || String(s.storage_channel_id);
    } catch (e) {
      chatTitle = `⚠️ inaccessible (${(e as Error).message})`;
    }
    return ctx.reply(
      `💾 <b>Storage Status</b>\n\n` +
        `Channel: <code>${s.storage_channel_id}</code>\n` +
        `Title: ${String(chatTitle).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!)}\n\n` +
        `🎬 Total movies: <b>${total}</b>\n` +
        `✅ Archived: <b>${archived}</b>\n` +
        `🕰 Legacy (file_id only): <b>${legacy}</b>\n\n` +
        `Run /migrate_old_files to mirror legacy files.`,
      { parse_mode: "HTML" },
    );
  });

  bot.command("setstoragechannel", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("⛔ Admin Only Command");
    const raw = (ctx.message?.text ?? "").replace("/setstoragechannel", "").trim();
    const id = Number(raw);
    if (!Number.isFinite(id) || !raw) {
      return ctx.reply("Usage: `/setstoragechannel -100xxxxxxxxxx`", { parse_mode: "Markdown" });
    }
    await setSetting("storage_channel_id", id);
    return ctx.reply(`✅ Storage channel set to \`${id}\``, { parse_mode: "Markdown" });
  });

  // ── Channel Range Scanner: purani storage-channel files DB me import ──
  const runScanAndReport = async (ctx: Context, p: ScanProgress) => {
    const { runScanBatch } = await import("./scanner.server");
    const helper = Number(ctx.from?.id);
    const r = await runScanBatch(ctx.api, helper, p);
    const kb = r.running
      ? new InlineKeyboard().text("▶️ Aage Scan Karein", "scan_continue")
      : undefined;
    await ctx.reply(
      `🔎 <b>Channel Scan</b> (${r.from} → ${r.to})\n\n` +
        `📍 Ab tak: <b>${Math.min(r.next - 1, r.to)}</b>\n` +
        `✅ Naye add: <b>${r.inserted}</b>\n♻️ Update: <b>${r.updated}</b>\n` +
        `⏭ Pehle se the: <b>${r.skipped}</b>\n📭 Khali/non-file: <b>${r.empty}</b>\n❌ Error: <b>${r.errors}</b>\n\n` +
        (r.running
          ? `Aage badhne ke liye button dabayein ya /scan likhein.`
          : `🎉 Scan poora ho gaya!`),
      { parse_mode: "HTML", reply_markup: kb },
    );
  };

  bot.command("scan", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("⛔ Admin Only Command");
    if (ctx.chat?.type !== "private")
      return ctx.reply("Ye command bot ki private chat me chalayein.");
    const { getScanProgress, newScan } = await import("./scanner.server");
    const args = (ctx.message?.text ?? "").split(/\s+/).slice(1).map(Number);
    let p;
    if (args.length >= 2 && args[0] > 0 && args[1] >= args[0]) {
      p = newScan(args[0], args[1]);
      await ctx.reply(
        `🚀 Scan shuru: message ${args[0]} se ${args[1]} tak. Thoda intezaar karein…`,
      );
    } else {
      p = await getScanProgress();
      if (!p || !p.running || args[0] === 0) {
        const { latestChannelMessageId } = await import("./scanner.server");
        const last = await latestChannelMessageId(ctx.api);
        if (!last)
          return ctx.reply(
            "❌ Storage channel me bot post nahi kar pa raha. Bot ko channel admin (Post + Delete) banayein.",
          );
        p = newScan(1, last);
        await ctx.reply(
          `🚀 Auto Sync shuru: channel ke 1 se ${last} tak saare posts check honge.\nJo DB me nahi hai wo add honge, baaki skip.\nBackground me apne aap chalega — khatam hone par report milegi.`,
        );
      }
    }
    p.helper = Number(ctx.from?.id);
    p.auto = true;
    await runScanAndReport(ctx, p);
  });

  bot.callbackQuery("scan_continue", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.answerCallbackQuery({ text: "Admin only" });
    await ctx.answerCallbackQuery({ text: "Scan chal raha hai…" });
    const { getScanProgress } = await import("./scanner.server");
    const p = await getScanProgress();
    if (!p || !p.running)
      return ctx.reply("Koi scan chal nahi raha. /scan <start> <end> se shuru karein.");
    await runScanAndReport(ctx, p);
  });

  bot.command("migrate_old_files", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("⛔ Admin Only Command");
    const arg = (ctx.message?.text ?? "").replace("/migrate_old_files", "").trim();
    const batch = Math.min(Math.max(Number(arg) || 15, 1), 25);
    const stats = await getMigrationDbStats();

    if (!stats.legacy) {
      return ctx.reply("✅ No legacy movies left — everything is already in storage channel.");
    }

    await ctx.reply(
      `🚚 <b>Migration batch started</b>\n\n` +
        `Total movies: <b>${stats.total}</b>\n` +
        `Old movies found: <b>${stats.legacy}</b>\n` +
        `This batch: <b>${batch}</b>\n\n` +
        `Please wait, I will send the result in this chat.`,
      { parse_mode: "HTML" },
    );

    try {
      const p = await runMigration(ctx.api, { batch });
      const after = await getMigrationDbStats();
      await ctx.reply(
        `📦 <b>Batch complete</b>\n\n` +
          `✅ Done (total): <b>${p.done}</b>\n` +
          `❌ Failed (total): <b>${p.failed}</b>\n` +
          `🕰 Remaining legacy: <b>${after.legacy}</b>\n` +
          (p.last_error
            ? `⚠️ Last error: <code>${String(p.last_error)
                .replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!)
                .slice(0, 800)}</code>\n`
            : ``) +
          `\n` +
          (after.legacy > 0
            ? `Run <code>/migrate_old_files</code> again to continue.`
            : `🎉 All movies are now mirrored to the storage channel.`),
        { parse_mode: "HTML" },
      );
    } catch (e) {
      console.error("[migrate] fatal", (e as Error).message);
      await ctx.reply(`❌ Migration error: ${(e as Error).message}`);
    }
  });

  bot.command("migrate_status", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("⛔ Admin Only Command");
    const p = await getMigrationProgress();
    const stats = await getMigrationDbStats();
    return ctx.reply(
      `📦 <b>Migration Status</b>\n\n` +
        `State: <b>${p.running ? "RUNNING" : "IDLE"}</b>\n` +
        `Total movies: <b>${stats.total}</b>\n` +
        `Archived: <b>${stats.archived}</b>\n` +
        `Old left: <b>${stats.legacy}</b>\n` +
        `Done counter: <b>${p.done}</b>\n` +
        `Failed counter: <b>${p.failed}</b>\n` +
        `Current id: <code>${p.current_id ?? "—"}</code>\n` +
        `Last id: <code>${p.last_id}</code>\n` +
        (p.last_error
          ? `Last error: <code>${String(p.last_error)
              .replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!)
              .slice(0, 800)}</code>\n`
          : ``) +
        (p.started_at ? `Started: ${p.started_at}` : ``),
      { parse_mode: "HTML" },
    );
  });

  bot.command("migrate_stop", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("⛔ Admin Only Command");
    await stopMigration();
    return ctx.reply("🛑 Migration stop requested. Will halt after current item.");
  });

  bot.command("export_users", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("⛔ Admin Only Command");
    const users = await listAllUsers();
    const buf = Buffer.from(JSON.stringify(users, null, 2), "utf8");
    try {
      await ctx.api.sendDocument(
        ctx.from!.id,
        new (await import("grammy")).InputFile(buf, `users-${Date.now()}.json`),
      );
      return ctx.reply(`✅ Exported ${users.length} users to your DM.`);
    } catch (e) {
      return ctx.reply(`❌ Export failed: ${(e as Error).message}`);
    }
  });

  bot.command("promotion", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("⛔ Admin Only Command");
    const uid = ctx.from!.id;
    await clearPendingUpload(uid);
    await setPendingUpload(uid, { mode: "promotion", step: "desc" });
    return ctx.reply("📣 *Step 1 of 2:* Send Promotion Description", { parse_mode: "Markdown" });
  });

  bot.command("promote", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("❌ Admin only.");
    const text = (ctx.message?.text ?? "").replace("/promote", "").trim();
    if (!text) {
      return ctx.reply(
        `Usage: \`/promote <message>\`\n\nMessage main + backup group dono mein post hoga.`,
        { parse_mode: "Markdown" },
      );
    }
    const targets = [CHANNEL(), BACKUP_CHANNEL()];
    const kb = new InlineKeyboard()
      .url("🎬 Movies Bot — Start", `https://t.me/${meName(ctx)}?start=promo`)
      .row()
      .url("📷 Instagram", INSTAGRAM_URL);
    let ok = 0;
    const fail: string[] = [];
    for (const ch of targets) {
      try {
        await keepMsg(ch, () =>
          ctx.api.sendMessage(
            ch,
            `📣 *Promotion*\n\n${escapeMarkdown(text)}\n\n— 🎬 CineRadar AI`,
            { parse_mode: "Markdown", reply_markup: kb },
          ),
        );
        ok++;
      } catch (e) {
        fail.push(`${ch}: ${(e as Error).message}`);
      }
    }
    return ctx.reply(
      `✅ Posted to ${ok}/${targets.length}` + (fail.length ? `\n❌ ${fail.join("\n")}` : ""),
    );
  });

  bot.command("reply", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("❌ Admin only.");
    const args = (ctx.message?.text ?? "").replace("/reply", "").trim();
    const sp = args.indexOf(" ");
    if (sp === -1)
      return ctx.reply("Usage: `/reply <requestId> <message>`", { parse_mode: "Markdown" });
    const reqId = Number(args.slice(0, sp).trim());
    const message = args.slice(sp + 1).trim();
    if (!Number.isFinite(reqId) || !message) return ctx.reply("❌ Valid requestId + message dein.");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: req } = await supabaseAdmin
      .from("requests")
      .select("*")
      .eq("id", reqId)
      .maybeSingle();
    if (!req) return ctx.reply("❌ Request not found.");
    try {
      await keepMsg(req.user_id, () =>
        ctx.api.sendMessage(
          req.user_id,
          `📩 *Admin Reply* — aapki request: _${escapeMarkdown(cleanRequestTitle(req.title))}_\n\n${escapeMarkdown(message)}`,
          { parse_mode: "Markdown" },
        ),
      );
      return ctx.reply(`✅ Reply bhej di to ${req.user_id} (${escapeMarkdown(req.title)})`, {
        parse_mode: "Markdown",
      });
    } catch (e) {
      return ctx.reply(`❌ Failed: ${(e as Error).message}`);
    }
  });

  bot.command("edit", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("❌ Admin only.");
    const arg = (ctx.message?.text ?? "").replace("/edit", "").trim();
    const id = Number(arg);
    if (!Number.isFinite(id)) {
      return ctx.reply(
        `✏️ *Edit Movie*\n\nUsage: \`/edit <movieId>\`\n\nUse /search to find IDs.`,
        { parse_mode: "Markdown" },
      );
    }
    const m = await fetchMovieById(id);
    if (!m) return ctx.reply("❌ Movie not found.");

    await clearPendingUpload(ctx.from!.id);
    await setPendingUpload(ctx.from!.id, { mode: "edit", id, step: "field" });

    const kb = new InlineKeyboard()
      .text("📝 Title", `edit_field_title`)
      .text("📅 Year", `edit_field_year`)
      .row()
      .text("🌐 Language", `edit_field_language`)
      .text("📺 Quality", `edit_field_quality`)
      .row()
      .text("❌ Cancel", "edit_cancel");
    return ctx.reply(
      `✏️ *Edit Movie \`${m.id}\`*\n\n` +
        `🎬 ${escapeMarkdown(m.title)}\n` +
        `📅 ${m.year ?? "—"}  |  🌐 ${m.language ?? "—"}  |  📺 ${m.quality ?? "—"} \n\n` +
        `Kaunsa field edit karna hai? *Neeche button dabao:*`,
      { parse_mode: "Markdown", reply_markup: kb },
    );
  });

  bot.on("message:new_chat_members", async (ctx) => {
    for (const member of ctx.message.new_chat_members) {
      if (member.id === ctx.me.id) continue;
      const firstName = escapeMarkdown(member.first_name);
      const welcomeMsg =
        `👋 Welcome ${firstName}\\!\n\n` +
        `🎬 *CineRadar AI* me aapka swagat hai\\.\n` +
        `📌 Movie paane ke liye bas movie ka naam type karein \\(minimum 3 letters\\)\\.\n` +
        `🔍 Example: *Krish*\n\n` +
        `💡 *Website visit karein daily 3x speed download ke liye\\!*\n\n` +
        `🔥 Enjoy HD Movies\\!`;
      await tempReply(ctx, welcomeMsg, { parse_mode: "MarkdownV2" });
    }
  });

  bot.on("my_chat_member", async (ctx) => {
    const newStatus = ctx.update.my_chat_member.new_chat_member.status;
    const oldStatus = ctx.update.my_chat_member.old_chat_member.status;
    // Dashboard → Promotion picker ke liye group/channel yaad rakho (koi command nahi chahiye).
    import("./promo-join.server")
      .then(({ rememberBotChat }) => rememberBotChat(ctx.update.my_chat_member))
      .catch((e) => console.error("[remember chat]", (e as Error).message));
    if (newStatus === "member" && oldStatus !== "member") {
      const helpText =
        `🤖 *CineRadar AI is now active in this group\\!*\n\n` +
        `🎬 *Available Commands:*\n` +
        `• Type movie name \\(min 3 letters\\) — Search & download\n` +
        `• /new — New Bollywood & South releases\n` +
        `• /upcoming — Upcoming Indian movies\n` +
        `• /myrequests — Track your requests\n` +
        `• /help — Show this message\n\n` +
        `📷 *Instagram:* amrish\\.369\n\n` +
        `📌 *This message is pinned for easy access\\.*\n` +
        `🔞 No 18\\+ content allowed\\.\n` +
        `👑 Admin: @cineradarai\\_admin`;
      try {
        const sent = await ctx.api.sendMessage(ctx.chat.id, helpText, { parse_mode: "MarkdownV2" });
        await ctx.api.pinChatMessage(ctx.chat.id, sent.message_id).catch(() => {});
      } catch (e) {
        console.error("bot added", (e as Error).message);
      }
    }
  });

  // ─── MESSAGE HANDLER ───
  bot.on("message", async (ctx) => {
    const msg = ctx.message;
    const uid = ctx.from!.id;
    const isA = isAdmin(uid);
    // Stats only (last seen / message count / subscriber list) — don't hold the reply for it.
    defer("trackUser", () => trackUser(uid, ctx.from?.first_name, ctx.from?.username, botId));
    // Both lookups below are needed for a text message — fetch them together, not one after another.
    const convoP = msg.text ? getActiveConvo() : Promise.resolve(null);
    const noteWaitP =
      msg.text && !msg.text.startsWith("/") && ctx.chat?.type === "private"
        ? supabaseAdmin
            .from("payload_store")
            .select("data, expires_at")
            .eq("key", `note_wait_${uid}`)
            .maybeSingle()
            .then(({ data }) => data)
        : Promise.resolve(null);
    // Avoid an unhandled rejection if we return before awaiting one of them.
    convoP.catch(() => {});
    noteWaitP.then(undefined, () => {});

    if (isA && msg.text && !msg.text.startsWith("/")) {
      const active = await convoP;
      if (active && active.admin_id === uid) {
        const pend = await getPendingUpload(uid);
        if (!pend) {
          try {
            await keepMsg(active.target_user_id, () =>
              ctx.api.sendMessage(
                active.target_user_id,
                `📣 *CineRadar Admin:*\n\n${escapeMarkdown(msg.text)}`,
                { parse_mode: "Markdown" },
              ),
            );
            await ctx.reply(`✅ Bhej diya to ${active.target_user_id}`);
          } catch (e) {
            await ctx.reply(`❌ Failed: ${(e as Error).message}`);
          }
          return;
        }
      }
    }

    if (!isA && msg.text) {
      const active = await convoP;
      if (active && active.target_user_id === uid) {
        if (msg.text.startsWith("/")) {
          await ctx
            .reply(
              `🔒 *Abhi aap admin se baat kar rahe hain.*\n\nIs waqt commands available nahi hain.\nSeedha message karein — admin jawab denge.`,
              { parse_mode: "Markdown" },
            )
            .catch(() => {});
          return;
        }
        const name = await userDisplayName(uid);
        await logChat(uid, "user", msg.text);
        try {
          await keepMsg(active.admin_id, () =>
            ctx.api.sendMessage(active.admin_id, `💬 [${name}] (${uid}):\n\n${msg.text}`),
          );
        } catch (e) {
          console.warn("[forward to admin]", (e as Error).message);
        }
        return;
      }
    }

    if (msg.text && !msg.text.startsWith("/") && ctx.chat?.type === "private") {
      const wait = await noteWaitP;
      if (wait && new Date(wait.expires_at).getTime() > Date.now()) {
        await supabaseAdmin.from("payload_store").delete().eq("key", `note_wait_${uid}`);
        const reqId = (wait.data as { reqId?: number } | null)?.reqId;
        const { data: req } = await supabaseAdmin
          .from("requests")
          .select("title")
          .eq("id", reqId ?? 0)
          .maybeSingle();
        const note = msg.text.slice(0, 800);
        await logChat(uid, "user", `[Request note #${reqId}] ${note}`);
        for (const adminId of ADMIN_IDS()) {
          const akb = new InlineKeyboard()
            .text("💬 Custom Reply", `req_reply_${uid}`)
            .row()
            .text(`✅ Fulfill #${reqId}`, `rdi_${reqId}`);
          const nm = await userDisplayName(uid);
          await keepMsg(adminId, () =>
            ctx.api.sendMessage(
              adminId,
              `📝 Request Note #${reqId}\n\n🎬 ${req?.title ?? "?"}\n👤 ${nm} (${uid})\n\n💬 ${note}`,
              { reply_markup: akb },
            ),
          ).catch(() => {});
        }
        await ctx
          .reply("✅ Aapka message request ke saath admin ko bhej diya gaya!")
          .catch(() => {});
        return;
      }
    }

    if (isA && (msg.video || msg.document)) {
      const fileId = msg.video?.file_id ?? msg.document?.file_id;
      const fileKind = fileKindFromMessage(msg);
      const fileSize = msg.video?.file_size ?? msg.document?.file_size ?? null;
      const rawCaption = (msg.caption ?? "").trim();
      const fileName = (msg.document?.file_name ?? msg.video?.file_name ?? "").trim();
      const capName = parseCaption(rawCaption).name;
      // Caption khali/sirf notice ho ya bahut lamba ho → asli file name use karo
      const caption =
        (!capName || capName.split(/\s+/).length > 7) && fileName ? fileName : rawCaption;
      if (!fileId) {
        return ctx.reply("❌ File ID nahi mila. Dobara try karein.");
      }

      const sizeLabel = fmtSize(fileSize);
      // Real picture size + runtime from Telegram (only for files sent as video; .mkv documents have none).
      const media = {
        width: msg.video?.width ?? null,
        height: msg.video?.height ?? null,
        duration: msg.video?.duration ?? null,
        file_name: fileName || null,
      };
      const autoDet = detectUploadQuality({ ...media, fileSize, name: caption || fileName });
      const autoQual = autoDet.quality;
      const s = await getSettings(true);
      const fastMode = s.upload_mode === "fast";

      if (fastMode) {
        const parsed = parseCaption(caption);
        if (!parsed.name) {
          return ctx.reply(
            "⚠️ Fast Upload mode ON hai par caption se name parse nahi hua.\n\nCaption format: `War 2019 720p Hindi`",
            { parse_mode: "Markdown" },
          );
        }
        await clearPendingUpload(uid);
        const pend = {
          mode: "upload",
          file_id: fileId,
          file_kind: fileKind,
          file_size: fileSize,
          name: parsed.name,
          year: parsed.year ? String(parsed.year) : null,
          language: parsed.language,
          quality: autoQual,
          quality_source: autoDet.source,
          ...media,
        };
        return finishUpload(ctx, pend, uid);
      }

      await clearPendingUpload(uid);
      await setPendingUpload(uid, {
        mode: "upload",
        step: "name",
        file_id: fileId,
        file_kind: fileKind,
        file_size: fileSize,
        ...media,
      });
      return ctx.reply(
        `✅ *File Received — Normal Upload*` +
          (sizeLabel ? ` (${sizeLabel})` : "") +
          (autoQual ? ` → 📺 Auto-detected: *${escapeMarkdown(detectionLabel(autoDet))}*` : "") +
          `\n\n📝 *Step 1/3:* Movie / Web Series ka naam type karein (series ho to S01E01 ya S01 Combined bhi likhein):\n\n` +
          `_Tip: \`/fastupload on\` se caption-based one-shot upload enable hota hai._`,
        { parse_mode: "Markdown" },
      );
    }

    if (isA && msg.text) {
      const pend = await getPendingUpload(uid);
      if (pend) {
        const text = sanitize(msg.text);

        if (pend.mode === "promotion") {
          if (pend.step === "desc") {
            pend.desc = msg.text.trim();
            pend.step = "url";
            await setPendingUpload(uid, pend);
            return ctx.reply("🔗 *Step 2 of 2:* Send URL", { parse_mode: "Markdown" });
          }
          if (pend.step === "url") {
            const url = msg.text.trim();
            if (!/^https?:\/\//i.test(url)) {
              return ctx.reply("❌ Invalid URL. Must start with http(s)://");
            }
            await clearPendingUpload(uid);
            const s = await getSettings(true);
            const targets = [s.main_group_link, s.backup_group_link]
              .map((x) => normaliseChatRef(x || ""))
              .filter((x): x is string => !!x);
            const kb = new InlineKeyboard().url("🔗 Join Now", url);
            let ok = 0;
            const fail: string[] = [];
            for (const t of targets) {
              try {
                await keepMsg(t, () =>
                  ctx.api.sendMessage(t, `📢 ${pend.desc}`, { reply_markup: kb }),
                );
                ok++;
              } catch (e) {
                fail.push(`${t}: ${(e as Error).message}`);
              }
            }
            return ctx.reply(
              `✅ Promotion posted to ${ok}/${targets.length}` +
                (fail.length ? `\n\n❌ ${fail.join("\n")}` : ""),
            );
          }
        }

        if (pend.mode === "edit" && pend.step === "value" && pend.field) {
          const patch: MoviePatch = {};
          if (pend.field === "year") {
            const y = Number(text);
            if (!Number.isFinite(y) || y < 1900 || y > 2100) {
              return ctx.reply("❌ Valid year dein (e.g. 2024).");
            }
            patch.year = y;
          } else {
            if (!text.trim()) return ctx.reply("❌ Yeh field empty nahi ho sakti.");
            (patch as Record<string, unknown>)[pend.field] = text.trim();
          }
          const { movie, error } = await updateMovie(pend.id ?? 0, patch);
          await clearPendingUpload(uid);
          if (!movie)
            return ctx.reply(`❌ Edit failed: \`${error || "unknown"}\``, {
              parse_mode: "Markdown",
            });
          return ctx.reply(
            `✅ *Updated Successfully!*\n\n🎬 ${escapeMarkdown(movie.title)}\n` +
              `📅 ${movie.year ?? "—"}  |  🌐 ${movie.language ?? "—"}  |  📺 ${movie.quality ?? "—"}`,
            { parse_mode: "Markdown" },
          );
        }

        if (pend.mode === "edit" && pend.step === "field") {
          return ctx.reply(
            `⚠️ *Button dabao!*\n\nKaunsa field edit karna hai, uska button select karein.`,
            { parse_mode: "Markdown" },
          );
        }

        if (pend.mode === "upload" || !pend.mode) {
          if (pend.step === "name") {
            if (!text.trim())
              return ctx.reply("❌ Movie name empty nahi ho sakta. Dobara type karein.");
            pend.name = text.trim();
            pend.step = "year";
            await setPendingUpload(uid, pend);
            return ctx.reply("📅 *Step 2/4:* Release year likho (e.g. 2025):", {
              parse_mode: "Markdown",
            });
          }
          if (pend.step === "year") {
            const y = Number(text.trim());
            if (!Number.isFinite(y) || y < 1900 || y > 2100) {
              return ctx.reply("❌ Valid year dein (e.g. 2024). Dobara type karein:");
            }
            pend.year = String(y);
            pend.step = "language";
            await setPendingUpload(uid, pend);
            const kb = new InlineKeyboard()
              .text("🇮🇳 Hindi", "ul_lang_Hindi")
              .text("🇺🇸 English", "ul_lang_English")
              .row()
              .text("🎭 Dual Audio", "ul_lang_Dual Audio")
              .text("🌍 Multi Audio", "ul_lang_Multi Audio")
              .row()
              .text("🎬 Telugu", "ul_lang_Telugu")
              .text("🎬 Tamil", "ul_lang_Tamil")
              .row()
              .text("🎬 Malayalam", "ul_lang_Malayalam")
              .text("🎬 Kannada", "ul_lang_Kannada")
              .row()
              .text("🎬 Punjabi", "ul_lang_Punjabi")
              .text("🎬 Bengali", "ul_lang_Bengali");
            return ctx.reply(
              "🌐 *Step 3/3:* Language select karo (quality file size se auto-detect ho jayegi):",
              { parse_mode: "Markdown", reply_markup: kb },
            );
          }
          if (pend.step === "language") {
            const kb = new InlineKeyboard()
              .text("🇮🇳 Hindi", "ul_lang_Hindi")
              .text("🇺🇸 English", "ul_lang_English")
              .row()
              .text("🎭 Dual Audio", "ul_lang_Dual Audio")
              .text("🌍 Multi Audio", "ul_lang_Multi Audio")
              .row()
              .text("🎬 Telugu", "ul_lang_Telugu")
              .text("🎬 Tamil", "ul_lang_Tamil")
              .row()
              .text("🎬 Malayalam", "ul_lang_Malayalam")
              .text("🎬 Kannada", "ul_lang_Kannada")
              .row()
              .text("🎬 Punjabi", "ul_lang_Punjabi")
              .text("🎬 Bengali", "ul_lang_Bengali");
            return ctx.reply("⚠️ *Upar se language button dabao:*", {
              parse_mode: "Markdown",
              reply_markup: kb,
            });
          }
          if (pend.step === "quality") {
            const kb = new InlineKeyboard()
              .text("360p", "ul_qual_360p")
              .text("480p", "ul_qual_480p")
              .row()
              .text("720p", "ul_qual_720p")
              .text("1080p", "ul_qual_1080p")
              .row()
              .text("4K UHD", "ul_qual_4K")
              .text("HDR", "ul_qual_HDR");
            return ctx.reply("⚠️ *Upar se quality button dabao:*", {
              parse_mode: "Markdown",
              reply_markup: kb,
            });
          }
        }
        await clearPendingUpload(uid);
        return ctx.reply("⚠️ Upload state reset. Dobara video/file bhejein.");
      }
    }

    if (!msg.text || msg.text.startsWith("/")) return;
    if (msg.text.length < 3) return tempReply(ctx, "⚠️ Please enter at least 3 characters.");

    const rawQuery = sanitize(msg.text);
    if (!isA) await logChat(uid, "user", rawQuery);

    const mood = detectMood(rawQuery);
    if (mood) {
      await sendRandomMovie(ctx, mood);
      const kb = new InlineKeyboard();
      const others = Object.entries(MOOD_MAP).filter(([m]) => m !== mood);
      others.forEach(([m, d], i) => {
        kb.text(d.label, `mood_${m}`);
        if ((i + 1) % 3 === 0) kb.row();
      });
      kb.row();
      await tempReply(ctx, `${MOOD_MAP[mood].label} mood detect kiya! Aur moods try karo:`, {
        parse_mode: "Markdown",
        reply_markup: kb,
      });
      return;
    }

    if (
      rawQuery.toLowerCase().trim() === "random" ||
      rawQuery.toLowerCase().includes("random movie")
    ) {
      return sendRandomMovie(ctx);
    }

    const { movieName: parsedName, year: parsedYear, language: parsedLang } = parseQuery(rawQuery);
    const cleanedPre = parseQuery(cleanQuery(rawQuery)).movieName;
    // "Rangbaaz season 1" / "Panchayat S3" → show name "rangbaaz" + season 1.
    const seriesIntent = extractSeriesIntent(parsedName);
    const seriesBase =
      seriesIntent.isSeries &&
      seriesIntent.base.length >= 2 &&
      seriesIntent.base !== parsedName.toLowerCase()
        ? seriesIntent.base
        : null;
    const allMovies = await fetchCandidatesFor(
      seriesBase
        ? [parsedName, cleanedPre, rawQuery, seriesBase]
        : [parsedName, cleanedPre, rawQuery],
    );
    const seriesHits = (() => {
      if (!seriesBase) return [] as MovieRow[];
      let hits = searchMovies(allMovies, seriesBase);
      if (parsedLang) hits = hits.filter((m) => langOk(m.language, parsedLang));
      return groupSeriesCatalog(visibleSeriesRows(hits)).length > 0 ? hits : [];
    })();
    if (!isA) {
      // Dashboard "Searches" report: what users looked for and whether the database had it.
      const direct = searchMovies(allMovies, parsedName).length;
      const cleaned =
        direct === 0 &&
        cleanedPre.length >= 3 &&
        cleanedPre.toLowerCase() !== parsedName.toLowerCase()
          ? searchMovies(allMovies, cleanedPre).length
          : 0;
      const { logSearch } = await import("./insights.server");
      await logSearch(uid, rawQuery, Math.max(direct, cleaned, seriesHits.length), ctx.chat?.type);
    }
    if (seriesBase && seriesHits.length > 0) {
      return renderSeriesIntentResults(
        ctx,
        seriesBase,
        seriesHits,
        seriesIntent.season,
        seriesIntent.episode,
      );
    }
    // User ne season/episode/"web series" likha = webseries request. Movies mat dikhao.
    if (seriesBase) {
      return showTMDBRequestButtons(ctx, seriesBase, null, null, {
        seriesOnly: true,
        season: seriesIntent.season,
        episode: seriesIntent.episode,
      });
    }
    {
      let quick = searchMovies(allMovies, parsedName);
      if (parsedYear) quick = quick.filter((m) => String(m.year) === parsedYear);
      if (parsedLang) quick = quick.filter((m) => langOk(m.language, parsedLang));
      if (quick.length > 0) return renderSearchResults(ctx, parsedName, quick, 1);
    }
    const lookupName = seriesBase ?? parsedName;
    const tmdb = await tmdbSearchByTitle(lookupName);

    if (tmdb) {
      let caption = `🎬 *${escapeMarkdown(tmdb.Title)}* (${tmdb.Year})\n`;
      if (tmdb.Genre !== "N/A") caption += `🎭 ${escapeMarkdown(tmdb.Genre)}\n`;
      if (tmdb.imdbRating !== "N/A") caption += `⭐ TMDB: ${tmdb.imdbRating}/10\n`;
      if (tmdb.Director) caption += `🎥 ${escapeMarkdown(tmdb.Director)}\n`;
      if (tmdb.Language !== "N/A") caption += `🌐 ${escapeMarkdown(tmdb.Language)}\n`;
      if (tmdb.Plot !== "N/A") caption += `\n📖 ${escapeMarkdown(tmdb.Plot.slice(0, 200))}\n`;

      let matches = searchMovies(allMovies, parsedName);
      if (parsedYear) matches = matches.filter((m) => String(m.year) === parsedYear);
      if (parsedLang) matches = matches.filter((m) => langOk(m.language, parsedLang));

      if (matches.length > 0) {
        if (tmdb.Poster) {
          await tempPhoto(ctx, tmdb.Poster, {
            caption: caption + `\n✅ *Available — ${matches.length} version(s)*`,
            parse_mode: "Markdown",
          });
        }
        return renderSearchResults(ctx, parsedName, matches, 1);
      }
      if (await tryAiResolve(ctx, rawQuery)) return;
      return showTMDBRequestButtons(
        ctx,
        lookupName,
        tmdb.Poster,
        caption + releaseReason(tmdb._releaseDate),
      );
    }

    let results = searchMovies(allMovies, parsedName);
    if (parsedYear) results = results.filter((m) => String(m.year) === parsedYear);
    if (parsedLang) results = results.filter((m) => langOk(m.language, parsedLang));
    if (results.length > 0) {
      await renderSearchResults(ctx, parsedName, results, 1);
      return;
    }

    const fuzzy = fuzzyMatchMultiple(allMovies, parsedName.toLowerCase(), 5);
    if (fuzzy.length) {
      const txt =
        `🔍 *Database mein similar mila:*\n\n` +
        fuzzy.map((m) => `• *${escapeMarkdown(m.title)}* (${m.year || "?"})`).join("\n") +
        `\n\n__Direct search nahi mila, shayad aap yahi dhundh rahe the?__`;
      const kb = new InlineKeyboard();
      const reqKey = encodeURIComponent(parsedName).slice(0, 50);
      fuzzy.forEach((m) =>
        kb
          .text(`⬇️ Get: ${m.title}`.slice(0, 40), `send_${m.id}`)
          .text(`📩 Request`, `req_pick_${reqKey}`)
          .row(),
      );
      kb.text(`📩 Request "${parsedName.slice(0, 25)}"`, `req_pick_${reqKey}`).row();
      kb.url("📷 Instagram", INSTAGRAM_URL);
      return tempReply(ctx, txt, { parse_mode: "Markdown", reply_markup: kb });
    }

    // Pass 2 — rule-based query cleaner: "dangal movie hindi me" → "dangal" (0 sec, no AI).
    const cleanedQ = parseQuery(cleanQuery(rawQuery));
    if (
      cleanedQ.movieName.length >= 3 &&
      cleanedQ.movieName.toLowerCase() !== parsedName.toLowerCase()
    ) {
      let cResults = searchMovies(allMovies, cleanedQ.movieName);
      if (cleanedQ.year) cResults = cResults.filter((m) => String(m.year) === cleanedQ.year);
      if (cleanedQ.language)
        cResults = cResults.filter((m) => langOk(m.language, cleanedQ.language!));
      if (cResults.length > 0) {
        await tempReply(
          ctx,
          `🧹 Aapne likha tha "${escapeMarkdown(parsedName)}" — clean karke *${escapeMarkdown(cleanedQ.movieName)}* search kiya:`,
          { parse_mode: "Markdown" },
        );
        return renderSearchResults(ctx, cleanedQ.movieName, cResults, 1);
      }
      const cTmdb = await tmdbSearchByTitle(cleanedQ.movieName);
      if (cTmdb) {
        return showTMDBRequestButtons(
          ctx,
          cleanedQ.movieName,
          cTmdb.Poster,
          releaseReason(cTmdb._releaseDate),
        );
      }
    }

    if (await tryAiResolve(ctx, rawQuery)) return;
    return showTMDBRequestButtons(ctx, lookupName, null, null);
  });

  async function deliverToUser(ctx: Context, m: MovieRow) {
    const uid = ctx.from!.id;
    const caption =
      `🎉 *Yeh movie hamare paas available hai — file bhej di!*\n\n` +
      `🎬 *${escapeMarkdown(m.title)}* (${m.year || "?"})\n` +
      `🌐 ${m.language || "N/A"} | 📺 ${m.quality || "N/A"}\n\n` +
      `⏱️ *Yeh file kuch minute mein auto-delete ho jayegi. Forward karke save karein.*`;
    const kb = new InlineKeyboard().url("📷 Instagram", INSTAGRAM_URL);
    try {
      await sendMovieFile(ctx.api, uid, m, {
        caption,
        parse_mode: "Markdown",
        reply_markup: await withBackupKb(kb, m.id),
      });
      await logChat(uid, "bot", `[Auto-deliver on request] ${m.title}`);
      if (ctx.chat?.type && ctx.chat.type !== "private") {
        await tempReply(
          ctx,
          `📩 ${m.title} available thi — file privately aapke DM mein bhej di!\n👉 CineRadar bot ko open karke check karein.`,
          {
            reply_markup: new InlineKeyboard().url(
              "🤖 CineRadar Bot Kholein",
              `https://t.me/${meName(ctx)}`,
            ),
          },
        );
      }
    } catch (e) {
      if (isGateBlocked(e)) {
        await tempReply(ctx, `🔒 File ke liye pehle Main aur Backup group join karein.`, {
          reply_markup: startAndJoinKb(meName(ctx)),
        });
        return;
      }
      const deepKb = new InlineKeyboard().url(
        "▶️ Start Bot to Receive File",
        `https://t.me/${meName(ctx)}?start=get_${m.id}`,
      );
      await tempReply(
        ctx,
        `📩 *${escapeMarkdown(m.title)}* available hai! Pehle bot start karo, file automatically aa jayegi.`,
        { parse_mode: "Markdown", reply_markup: deepKb },
      );
    }
  }

  async function tryAiResolve(ctx: Context, rawQuery: string): Promise<boolean> {
    try {
      const { aiResolveTitles } = await import("./ai.server");
      const titles = await aiResolveTitles(rawQuery);
      const candidates: string[] = [];
      for (const t of titles) {
        const tt = (t || "").trim();
        if (!tt || tt.toLowerCase() === rawQuery.toLowerCase().trim()) continue;
        if (candidates.some((c) => c.toLowerCase() === tt.toLowerCase())) continue;
        candidates.push(tt);
        if (candidates.length >= 3) break;
      }
      if (candidates.length === 0) return false;
      // Confirmation flow: sirf movie buttons + "kya aap yeh search kar rahe the?"
      const kb = new InlineKeyboard();
      for (const t of candidates) {
        const key = await storePayload({ title: t });
        kb.text(`🎬 ${t}`.slice(0, 64), `aiq_${key}`).row();
      }
      kb.url("📷 Instagram", INSTAGRAM_URL);
      await tempReply(ctx, `🤖 Kya aap yeh movie search kar rahe the? Sahi wali par tap karein:`, {
        reply_markup: kb,
      });
      return true;
    } catch (e) {
      console.error("[ai] resolve failed", e);
    }
    return false;
  }

  async function showTMDBRequestButtons(
    ctx: Context,
    query: string,
    fallbackPoster: string | null,
    existingCaption: string | null,
    series: { seriesOnly: boolean; season: number | null; episode: number | null } | null = null,
  ) {
    const [movieResults, tvResults] = await Promise.all([
      series?.seriesOnly
        ? Promise.resolve([] as Awaited<ReturnType<typeof tmdbSearchMultiple>>)
        : tmdbSearchMultiple(query, 5),
      tmdbSearchTvMultiple(query, series?.seriesOnly ? 8 : 5),
    ]);
    const tmdbResults = [...movieResults, ...tvResults]
      .sort((a, b) => Number(a.mediaType === "TV") - Number(b.mediaType === "TV"))
      .slice(0, 8);
    const display = tmdbResults;
    const safeQuery = escapeMarkdown(query);
    const wanted =
      series?.season != null
        ? series.episode != null
          ? ` S${String(series.season).padStart(2, "0")}E${String(series.episode).padStart(2, "0")}`
          : ` Season ${series.season}`
        : "";
    const kb = new InlineKeyboard();
    for (const r of display) {
      const isSeries = r.mediaType === "TV";
      const seasons = isSeries && !wanted && r.seasonCount ? ` · ${r.seasonCount} seasons` : "";
      const label =
        `${isSeries ? "📺" : "🎬"} ${r.title} (${r.year})${isSeries ? wanted : ""}${seasons}`.slice(
          0,
          64,
        );
      const key = await storePayload({
        title: r.title,
        year: r.year,
        language: r.language,
        mediaType: r.mediaType || "Movie",
        tmdbId: r.tmdbId ?? null,
        season: isSeries ? (series?.season ?? null) : null,
        episode: isSeries ? (series?.episode ?? null) : null,
        seasonCount: r.seasonCount ?? null,
        nextEpisodeDate: r.nextEpisodeDate ?? null,
        releaseDate: r.releaseDate || "",
      });
      kb.text(label, `req_confirm_${key}`).row();
    }
    if (series?.seriesOnly) {
      // TMDB par na mile tab bhi request webseries ke roop mein hi jaye.
      const key = await storePayload({
        title: query.replace(/\b\w/g, (c) => c.toUpperCase()),
        year: "",
        language: "",
        mediaType: "TV",
        tmdbId: null,
        season: series.season,
        episode: series.episode,
      });
      kb.text(
        `📩 "${query.slice(0, 25)}${wanted}" Request Karein`.slice(0, 64),
        `req_confirm_${key}`,
      ).row();
    } else {
      kb.text(
        `📩 "${query.slice(0, 30)}" Request Karein`,
        `req_pick_${encodeURIComponent(query)}`,
      ).row();
    }
    kb.url("📷 Instagram", INSTAGRAM_URL);
    if (series?.seriesOnly) {
      const head =
        `📺 *Webseries request:* ${safeQuery}${wanted}\n\n` +
        `❌ Yeh ${wanted ? wanted.trim() : "series"} abhi hamare paas nahi hai.\n`;
      const tail = display.length
        ? `TMDB par yeh webseries mili — sahi series chunein, request admin ko jayegi:`
        : `Neeche button se request karein — admin jaldi upload karega.`;
      const poster = display[0]?.poster;
      if (poster)
        return tempPhoto(ctx, poster, {
          caption: head + tail,
          parse_mode: "Markdown",
          reply_markup: kb,
        });
      return tempReply(ctx, head + tail, { parse_mode: "Markdown", reply_markup: kb });
    }
    if (display.length > 0) {
      const tvOnly = display.every((item) => item.mediaType === "TV");
      const poster = tvOnly ? display[0]?.poster : fallbackPoster || display[0]?.poster;
      const caption = tvOnly
        ? `📺 *TMDB par webseries mili!*\n\nKaunsi series chahiye? Select karo:`
        : (existingCaption || `🎬 TMDB par movies/series mili. Sahi title chunein:`) +
          `\n\nKaunsi chahiye? Select karo:`;
      if (poster) {
        return tempPhoto(ctx, poster, {
          caption,
          parse_mode: "Markdown",
          reply_markup: kb,
        });
      }
      return tempReply(
        ctx,
        `${tvOnly ? "📺" : "🔍"} *"${safeQuery}"* abhi hamare paas nahi hai.\n\nTMDB pe yeh movies/webseries mili hain — sahi wali select karo:\n_Ek click mein request admin ke paas jayegi_`,
        { parse_mode: "Markdown", reply_markup: kb },
      );
    }
    return tempReply(
      ctx,
      `❓ *"${safeQuery}"* naam ki movie/webseries catalog mein nahi mili (na hamare paas, na TMDB pe).\n\nNaam thoda alag ho sakta hai — spelling check karo ya request bhejo:`,
      { parse_mode: "Markdown", reply_markup: kb },
    );
  }

  // ─── CALLBACK HANDLER ───
  bot.on("callback_query:data", async (ctx) => {
    const data = ctx.callbackQuery.data;
    const uid = ctx.from.id;
    const chatId = ctx.callbackQuery.message?.chat?.id;

    if (data === "rand_any") {
      await ctx.answerCallbackQuery({ text: "🎲 Naya random pick..." });
      return sendRandomMovie(ctx);
    }
    if (data.startsWith("rand_mood_")) {
      const mood = data.slice("rand_mood_".length);
      await ctx.answerCallbackQuery({ text: `🎲 ${MOOD_MAP[mood]?.label || mood} random...` });
      return sendRandomMovie(ctx, mood);
    }
    if (data.startsWith("mood_")) {
      const mood = data.slice("mood_".length);
      if (!MOOD_MAP[mood]) return ctx.answerCallbackQuery({ text: "❌ Invalid mood" });
      await ctx.answerCallbackQuery({ text: `${MOOD_MAP[mood].label} movies...` });
      return sendRandomMovie(ctx, mood);
    }

    if (data.startsWith("aiq_")) {
      const p = await getPayload(data.slice("aiq_".length));
      if (!p?.title) return ctx.answerCallbackQuery({ text: "⏳ Yeh button expire ho gaya" });
      await ctx.answerCallbackQuery({ text: `🔍 ${p.title} search...` });
      const allMovies = await fetchCandidatesFor([p.title]);
      const hits = searchMovies(allMovies, p.title);
      if (hits.length > 0) return renderSearchResults(ctx, p.title, hits, 1);
      return showTMDBRequestButtons(ctx, p.title, null, null);
    }

    if (data.startsWith("sgr|")) {
      const key = data.split("|")[1];
      const payload = key ? await getPayload(key) : null;
      if (!payload || payload.kind !== "series_catalog" || !Array.isArray(payload.ids)) {
        return ctx.answerCallbackQuery({
          text: "⌛ Series list expire ho gayi. Dobara search karein.",
          show_alert: true,
        });
      }
      await ctx.answerCallbackQuery();
      const rows = await fetchMoviesByIds([...payload.ids, ...(payload.other_ids || [])]);
      return renderSeriesOverview(ctx, key, payload as SeriesCatalogPayload, rows, true);
    }

    if (data.startsWith("ss|")) {
      const parts = data.split("|");
      const key = parts[1];
      const requestedSeason = parts[2];
      const quality = parts[3] || "all";
      const page = Math.max(1, Number(parts[4]) || 1);
      const payload = key ? await getPayload(key) : null;
      if (
        !key ||
        requestedSeason === undefined ||
        !payload ||
        payload.kind !== "series_catalog" ||
        !Array.isArray(payload.ids)
      ) {
        return ctx.answerCallbackQuery({
          text: "⌛ Season list expire ho gayi. Dobara search karein.",
          show_alert: true,
        });
      }
      await ctx.answerCallbackQuery();
      return renderSeriesSeasonView(
        ctx,
        key,
        payload as SeriesCatalogPayload,
        seasonFromKey(requestedSeason),
        quality,
        page,
      );
    }

    if (data.startsWith("sep|")) {
      const parts = data.split("|");
      const key = parts[1];
      const requestedSeason = parts[2];
      const episode = Number(parts[3]);
      const quality = parts[4] || "all";
      const page = Math.max(1, Number(parts[5]) || 1);
      const payload = key ? await getPayload(key) : null;
      if (
        !key ||
        requestedSeason === undefined ||
        !Number.isSafeInteger(episode) ||
        !payload ||
        payload.kind !== "series_catalog" ||
        !Array.isArray(payload.ids)
      ) {
        return ctx.answerCallbackQuery({
          text: "⌛ Season list expire ho gayi. Dobara search karein.",
          show_alert: true,
        });
      }
      await ctx.answerCallbackQuery();
      return renderSeriesEpisodeView(
        ctx,
        key,
        payload as SeriesCatalogPayload,
        seasonFromKey(requestedSeason),
        episode,
        quality,
        page,
      );
    }

    if (data.startsWith("sreq|")) {
      const parts = data.split("|");
      const key = parts[1];
      const season = Number(parts[2]);
      const episode = parts[3] && parts[3] !== "-" ? Number(parts[3]) : null;
      const payload = key ? await getPayload(key) : null;
      if (
        !key ||
        !Number.isSafeInteger(season) ||
        season < 1 ||
        (episode !== null && !Number.isSafeInteger(episode)) ||
        !payload ||
        payload.kind !== "series_catalog"
      ) {
        return ctx.answerCallbackQuery({
          text: "⌛ Series list expire ho gayi. Dobara search karein.",
          show_alert: true,
        });
      }
      const p = payload as SeriesCatalogPayload;
      const result = await createSeriesRequest(
        { id: uid, username: ctx.from?.username ?? null },
        { title: p.title, year: p.year, tmdb_id: p.tmdb_id },
        season,
        episode,
      );
      const what =
        episode === null
          ? `Season ${season}`
          : `S${String(season).padStart(2, "0")}E${String(episode).padStart(2, "0")}`;
      const text =
        result === "created"
          ? `✅ ${p.title} ${what} request ho gaya. Upload hote hi aapko bhej denge.`
          : result === "exists"
            ? `⏳ ${what} ki request pehle se hai. Upload hote hi bhej denge.`
            : "⚠️ Request save nahi hui, thodi der baad try karein.";
      return ctx.answerCallbackQuery({ text, show_alert: true });
    }

    if (data.startsWith("sall|")) {
      const parts = data.split("|");
      const key = parts[1];
      const requestedSeason = parts[2];
      const quality = parts[3] || "all";
      const payload = key ? await getPayload(key) : null;
      if (
        !key ||
        requestedSeason === undefined ||
        !payload ||
        payload.kind !== "series_catalog" ||
        !Array.isArray(payload.ids)
      ) {
        return ctx.answerCallbackQuery({
          text: "⌛ Season list expire ho gayi. Dobara search karein.",
          show_alert: true,
        });
      }
      return deliverSeriesSeason(
        ctx,
        payload as SeriesCatalogPayload,
        seasonFromKey(requestedSeason),
        quality,
      );
    }

    if (data === "edit_cancel") {
      if (!isAdmin(uid)) return ctx.answerCallbackQuery({ text: "❌ Admin only" });
      await clearPendingUpload(uid);
      try {
        await ctx.editMessageReplyMarkup({ reply_markup: new InlineKeyboard() });
      } catch {
        // Buttons already changed or message too old to edit — nothing to do.
      }
      return ctx.answerCallbackQuery({ text: "✅ Edit cancelled" });
    }

    if (data.startsWith("edit_field_")) {
      if (!isAdmin(uid)) return ctx.answerCallbackQuery({ text: "❌ Admin only" });
      const pend = await getPendingUpload(uid);
      if (!pend || pend.mode !== "edit") {
        return ctx.answerCallbackQuery({
          text: "❌ No active edit. Use /edit <id>",
          show_alert: true,
        });
      }
      const field = data.slice("edit_field_".length);

      if (field === "language") {
        pend.field = "language";
        pend.step = "value";
        await setPendingUpload(uid, pend);
        const kb = new InlineKeyboard()
          .text("🇮🇳 Hindi", "edit_lang_Hindi")
          .text("🇺🇸 English", "edit_lang_English")
          .row()
          .text("🎭 Dual Audio", "edit_lang_Dual Audio")
          .text("🌍 Multi Audio", "edit_lang_Multi Audio")
          .row()
          .text("🎬 Telugu", "edit_lang_Telugu")
          .text("🎬 Tamil", "edit_lang_Tamil")
          .row()
          .text("🎬 Malayalam", "edit_lang_Malayalam")
          .text("🎬 Kannada", "edit_lang_Kannada")
          .row()
          .text("❌ Cancel", "edit_cancel");
        await ctx.answerCallbackQuery({ text: "🌐 Language select karein" });
        return ctx.reply("🌐 *New language select karo:*", {
          parse_mode: "Markdown",
          reply_markup: kb,
        });
      }

      if (field === "quality") {
        pend.field = "quality";
        pend.step = "value";
        await setPendingUpload(uid, pend);
        const kb = new InlineKeyboard()
          .text("360p", "edit_qual_360p")
          .text("480p", "edit_qual_480p")
          .row()
          .text("720p", "edit_qual_720p")
          .text("1080p", "edit_qual_1080p")
          .row()
          .text("4K UHD", "edit_qual_4K")
          .text("HDR", "edit_qual_HDR")
          .row()
          .text("❌ Cancel", "edit_cancel");
        await ctx.answerCallbackQuery({ text: "📺 Quality select karein" });
        return ctx.reply("📺 *New quality select karo:*", {
          parse_mode: "Markdown",
          reply_markup: kb,
        });
      }

      pend.field = field;
      pend.step = "value";
      await setPendingUpload(uid, pend);
      await ctx.answerCallbackQuery({ text: `✏️ ${field} type karein` });
      return ctx.reply(
        `✏️ *New ${field} type karein:*\n\n_Current: ${field === "title" ? "Movie naam" : "Year"}_`,
        { parse_mode: "Markdown" },
      );
    }

    if (data.startsWith("edit_lang_") || data.startsWith("edit_qual_")) {
      if (!isAdmin(uid)) return ctx.answerCallbackQuery({ text: "❌ Admin only" });
      const pend = await getPendingUpload(uid);
      if (!pend || pend.mode !== "edit") {
        return ctx.answerCallbackQuery({
          text: "❌ No active edit. Use /edit <id>",
          show_alert: true,
        });
      }
      const isLang = data.startsWith("edit_lang_");
      const val = data.slice(isLang ? "edit_lang_".length : "edit_qual_".length);
      const patch: MoviePatch = isLang ? { language: val } : { quality: val };
      const { movie, error } = await updateMovie(pend.id ?? 0, patch);
      await clearPendingUpload(uid);
      if (!movie) {
        return ctx.answerCallbackQuery({
          text: `❌ Update failed: ${error || "Unknown error"}`,
          show_alert: true,
        });
      }
      await ctx.answerCallbackQuery({ text: `✅ ${isLang ? "Language" : "Quality"} updated!` });
      return ctx.reply(
        `✅ *Updated Successfully!*\n\n🎬 ${escapeMarkdown(movie.title)}\n` +
          `📅 ${movie.year ?? "—"}  |  🌐 ${movie.language ?? "—"}  |  📺 ${movie.quality ?? "—"}`,
        { parse_mode: "Markdown" },
      );
    }

    if (data.startsWith("ul_lang_")) {
      if (!isAdmin(uid)) return ctx.answerCallbackQuery({ text: "❌ Admin only" });
      const pend = await getPendingUpload(uid);
      if (!pend)
        return ctx.answerCallbackQuery({
          text: "❌ No active upload. Pehle file bhejein.",
          show_alert: true,
        });
      pend.language = data.slice("ul_lang_".length);
      const det = detectUploadQuality({
        width: pend.width,
        height: pend.height,
        duration: pend.duration,
        fileSize: pend.file_size,
        name: `${pend.name || ""} ${pend.file_name || ""}`.trim(),
      });
      const autoQ = det.quality;
      if (autoQ) {
        pend.quality = autoQ;
        pend.quality_source = det.source;
        await setPendingUpload(uid, pend);
        await ctx.answerCallbackQuery({ text: `✅ ${pend.language} · 📺 Auto: ${autoQ}` });
        return finishUpload(ctx, pend, uid);
      }
      pend.step = "quality";
      await setPendingUpload(uid, pend);
      await ctx.answerCallbackQuery({ text: `✅ Language: ${pend.language}` });
      const kb = new InlineKeyboard()
        .text("360p", "ul_qual_360p")
        .text("480p", "ul_qual_480p")
        .row()
        .text("720p", "ul_qual_720p")
        .text("1080p", "ul_qual_1080p")
        .row()
        .text("4K UHD", "ul_qual_4K")
        .text("HDR", "ul_qual_HDR");
      return ctx.reply(
        `✅ Language: *${pend.language}*\n\n📺 Quality select karo (resolution/runtime se detect nahi hui):`,
        { parse_mode: "Markdown", reply_markup: kb },
      );
    }

    if (data.startsWith("ul_qual_")) {
      if (!isAdmin(uid)) return ctx.answerCallbackQuery({ text: "❌ Admin only" });
      const pend = await getPendingUpload(uid);
      if (!pend)
        return ctx.answerCallbackQuery({
          text: "❌ No active upload. Pehle file bhejein.",
          show_alert: true,
        });
      pend.quality = data.slice("ul_qual_".length);
      pend.quality_source = "manual";
      await setPendingUpload(uid, pend);
      await ctx.answerCallbackQuery({ text: `✅ Quality: ${pend.quality} — Saving...` });
      return finishUpload(ctx, pend, uid);
    }

    const deliverMovieById = async (id: number) => {
      const m = await fetchMovieById(id);
      if (!m) return ctx.answerCallbackQuery({ text: "❌ Movie not found", show_alert: true });

      await logChat(uid, "bot", `[Download] ${m.title}`);
      const caption =
        `🎬 *${escapeMarkdown(m.title)}* (${m.year || "?"})\n` +
        `🌐 ${m.language || "N/A"} | 📺 ${m.quality || "N/A"}\n\n` +
        `✅ File aapke chat mein rahegi — chahein to forward karke save karein.`;

      const kb = new InlineKeyboard().url("📷 Instagram", INSTAGRAM_URL);
      const deliveryKb = await withBackupKb(kb, m.id);

      try {
        const chatType = ctx.chat?.type;
        const inGroup = chatType && chatType !== "private";

        if (inGroup) {
          // 🛡️ Copyright: NEVER deliver file in group. Always DM the user.
          try {
            await sendMovieFile(ctx.api, uid, m, {
              caption,
              parse_mode: "Markdown",
              reply_markup: deliveryKb,
            });
            // Outgoing API transformer queues the delivered file.
            await ctx.answerCallbackQuery({
              text: "📩 File privately aapke DM mein bhej di gayi hai!\n\n👉 CineRadar bot ko open karke check karein.",
              show_alert: true,
            });
            await tempReply(
              ctx,
              `📩 *${escapeMarkdown(m.title)}* — file aapke personal DM mein bhej di gayi hai!\n👉 CineRadar bot ko open karke check karein.`,
              {
                parse_mode: "Markdown",
                reply_markup: new InlineKeyboard().url(
                  "🤖 CineRadar Bot Kholein",
                  `https://t.me/${meName(ctx)}`,
                ),
              },
            );
          } catch (dmErr) {
            if (isGateBlocked(dmErr)) {
              await ctx.api
                .sendMessage(
                  chatId!,
                  `🔒 File ke liye pehle *Main* aur *Backup* group join karein, phir dobara try karein.`,
                  { parse_mode: "Markdown", reply_markup: startAndJoinKb(meName(ctx)) },
                )
                .catch(() => {});
              return ctx.answerCallbackQuery({
                text: "🔒 Pehle Main aur Backup group join karein!",
                show_alert: true,
              });
            }
            // User hasn't started the bot → deep-link them
            const deepKb = new InlineKeyboard().url(
              "▶️ Open & Start CineRadar Bot",
              `https://t.me/${meName(ctx)}?start=get_${m.id}`,
            );
            await ctx.api
              .sendMessage(
                chatId!,
                `📩 *${escapeMarkdown(m.title)}* — file aapko privately bheji jayegi.\n` +
                  `👉 Pehle CineRadar bot ko open karke *Start* karein, file turant mil jayegi!`,
                { parse_mode: "Markdown", reply_markup: deepKb },
              )
              .catch(() => {});
            await ctx.answerCallbackQuery({
              text: "▶️ Pehle CineRadar bot ko open karke Start karein — file turant mil jayegi!",
              show_alert: true,
            });
          }
          return;
        }

        // Private chat — deliver directly
        await sendMovieFile(ctx.api, uid, m, {
          caption,
          parse_mode: "Markdown",
          reply_markup: deliveryKb,
        });
        // Outgoing API transformer queues the delivered file.
        return ctx.answerCallbackQuery({ text: `📥 ${m.title} deliver ho rahi hai!` });
      } catch (e) {
        if (isGateBlocked(e)) {
          return ctx.answerCallbackQuery({
            text: "🔒 Pehle Main aur Backup group join karein!",
            show_alert: true,
          });
        }
        const err = e as { description?: string; message?: string } | null;
        const desc = err?.description || err?.message || String(e);
        console.error("[send_] movie_id=", m.id, "storage_chat=", m.storage_chat_id, "err=", desc);
        try {
          await ctx.api.sendMessage(
            PRIMARY_ADMIN(),
            `⚠️ Send failed\nmovie #${m.id} — ${m.title}\nto chat: ${chatId ?? uid}\nerror: ${desc}`,
          );
        } catch (e) {
          console.warn("[send-failed admin alert]", (e as Error).message);
        }
        return ctx.answerCallbackQuery({ text: "❌ Delivery failed", show_alert: true });
      }
    };

    if (data.startsWith("send_")) {
      return deliverMovieById(Number(data.slice("send_".length)));
    }

    /** Quality request from the movie's quality list ("Baaghi 2 (2018) [Quality: 1080p]"). */
    const requestMovieQuality = async (group: MovieGroup<MovieRow>, quality: string) => {
      const title = qualityRequestTitle(group.title, group.year, quality);
      const label = `${group.title}${group.year ? ` (${group.year})` : ""} · ${qualityLabel(quality)}`;
      const already = await findPendingRequest(uid, title);
      if (already) {
        return ctx.answerCallbackQuery({
          text: `⏳ ${label} ki request pehle se hai. Upload hote hi bhej denge.`,
          show_alert: true,
        });
      }
      const inserted = await insertRequest(uid, ctx.from?.username || null, title);
      if (!inserted)
        return ctx.answerCallbackQuery({
          text: "❌ Request save nahi hui, dobara try karein.",
          show_alert: true,
        });
      await ctx.answerCallbackQuery({
        text: `✅ ${label} request ho gaya. Upload hote hi aapko bhej denge.`,
        show_alert: true,
      });
      const nm = await userDisplayName(uid);
      for (const adminId of ADMIN_IDS()) {
        const adminKb = new InlineKeyboard()
          .text("💬 Custom Reply", `req_reply_${uid}`)
          .row()
          .text(`✅ Fulfill #${inserted.id}`, `rdi_${inserted.id}`);
        await keepMsg(adminId, () =>
          ctx.api.sendMessage(
            adminId,
            `📩 *New Quality Request*\n\n🎬 *${escapeMarkdown(label)}*\n` +
              `📦 Abhi available: ${escapeMarkdown(
                movieQualityOptions(group.files)
                  .map((o) => o.quality)
                  .join(", ") || "—",
              )}\n` +
              `👤 ${escapeMarkdown(nm)} (${uid})`,
            { parse_mode: "Markdown", reply_markup: adminKb },
          ),
        ).catch(() => {});
      }
    };

    // Grouped movie results: mf|key|i (franchise parts), mg|key|i (quality list), mq|key|i|q (languages),
    // ml|key|i|q|lang (files), mrq|key|i|q (request a quality that isn't uploaded yet).
    if (
      data.startsWith("mf|") ||
      data.startsWith("mg|") ||
      data.startsWith("mq|") ||
      data.startsWith("ml|") ||
      data.startsWith("mrq|")
    ) {
      const [kind, key = "", idx = "", quality, language] = data.split("|");
      const found = await movieGroupsForSearchKey(key);
      const index = Number(idx);
      const group = found && Number.isInteger(index) ? found.groups[index] : undefined;
      if (!found || !group) {
        return ctx.answerCallbackQuery({
          text: "⌛ Search expire ho gaya — dobara search karein.",
          show_alert: true,
        });
      }
      if (kind === "mf") {
        if (await renderMovieFranchiseView(ctx, key, found.groups, index))
          return ctx.answerCallbackQuery();
      }
      if (kind === "mrq" && quality) {
        // Uploaded in the meantime → open it instead of requesting.
        if (filesForQuality(group.files, quality).length === 0)
          return requestMovieQuality(group, quality);
      }
      const single = await renderMovieGroupView(
        ctx,
        key,
        index,
        found.groups,
        kind === "mg" || kind === "mf" ? null : (quality ?? null),
        kind === "ml" ? (language ?? null) : null,
      );
      if (single) return deliverMovieById(single.id);
      return ctx.answerCallbackQuery();
    }

    if (data.startsWith("pg|")) {
      const [, key, pageStr] = data.split("|");
      const page = Math.max(1, Number(pageStr) || 1);
      const payload = await getPayload(key);
      if (!payload || payload.kind !== "search" || !Array.isArray(payload.ids)) {
        return ctx.answerCallbackQuery({
          text: "⌛ Search expired — please search again.",
          show_alert: true,
        });
      }
      const selectedRows = await fetchMoviesByIds(payload.ids as number[]);
      const byId = new Map(selectedRows.map((m) => [m.id, m]));
      const ranked = (payload.ids as number[])
        .map((id) => byId.get(id))
        .filter(Boolean) as MovieRow[];
      await ctx.answerCallbackQuery();
      await renderSearchResults(ctx, payload.query || "", ranked, page, key);
      return;
    }

    if (data.startsWith("f|")) {
      const parts = data.split("|");
      if (parts.length < 4) return ctx.answerCallbackQuery();
      const [, q, type, val] = parts;
      const candidates = await fetchCandidatesFor([q || ""]);
      const filters: SearchOptions = {};
      if (type === "lang") filters.language = val;
      if (type === "qual") filters.quality = val;
      if (type === "year") filters.year = val;
      const results =
        type === "all"
          ? searchMovies(candidates, q || "")
          : searchMovies(candidates, q || "", filters);
      if (!results.length) return ctx.answerCallbackQuery({ text: "No results", show_alert: true });
      const seriesGroups = groupSeriesCatalog(results);
      const seriesFileCount = seriesGroups.reduce((total, group) => total + group.files.length, 0);
      if (seriesFileCount > 0 && seriesFileCount * 2 >= results.length) {
        await ctx.answerCallbackQuery({ text: `${seriesFileCount} series file(s)` });
        const seriesIds = new Set(
          seriesGroups.flatMap((group) => group.files.map((entry) => entry.row.id)),
        );
        const otherRows = results.filter((movie) => !seriesIds.has(movie.id));
        return renderSeriesSearchResults(ctx, q || "", seriesGroups, otherRows);
      }
      const kb = new InlineKeyboard();
      results.forEach((m) => kb.text(movieBtnLabel(m), `send_${m.id}`).row());
      kb.url("📷 Instagram", INSTAGRAM_URL);
      const fkb = buildFilterKeyboard(q, results);
      try {
        await ctx.editMessageReplyMarkup({ reply_markup: mergeKeyboards(kb, fkb) });
      } catch {
        // Buttons already changed or message too old to edit — nothing to do.
      }
      return ctx.answerCallbackQuery({ text: `${results.length} result(s)` });
    }

    if (data.startsWith("req_pick_")) {
      const rawQuery = decodeURIComponent(data.slice("req_pick_".length));
      await ctx.answerCallbackQuery({ text: "🔍 TMDB se verify kar raha hoon..." });
      const [movieResults, tvResults] = await Promise.all([
        tmdbSearchMultiple(rawQuery, 6),
        tmdbSearchTvMultiple(rawQuery, 6),
      ]);
      const tmdbResults = [...movieResults, ...tvResults].slice(0, 10);
      const allMovies = await fetchCandidatesFor([
        rawQuery,
        ...tmdbResults.map((result) => result.title),
      ]);
      const findAvail = (title: string, year?: string): MovieRow | null => {
        const hits = searchMovies(allMovies, title);
        const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9]/g, "");
        const exact = hits.filter((m) => norm(m.title) === norm(title));
        const pool = exact.length ? exact : [];
        if (year && year !== "?") {
          const y = pool.find((m) => String(m.year) === year);
          if (y) return y;
          if (pool.some((m) => m.year)) return null;
        }
        return pool[0] ?? null;
      };

      if (!tmdbResults.length) {
        const direct = searchMovies(allMovies, rawQuery);
        if (direct.length === 1) {
          await deliverToUser(ctx, direct[0]);
          return;
        }
        const already = await findPendingRequest(uid, rawQuery);
        if (already) return ctx.reply("⚠️ Yeh movie already request ki hui hai!");
        const ins = await insertRequest(uid, ctx.from.username || null, rawQuery);
        const nkb = new InlineKeyboard();
        if (ins) nkb.text("✍️ Apna Message / Note Likhein (Optional)", `req_note_${ins.id}`);
        await tempReply(
          ctx,
          `✅ Request bhej di: ${rawQuery}\n\n❓ TMDB pe is naam ki movie verify nahi hui — admin manually check karega.\n/myrequests se track karo.`,
          { reply_markup: nkb },
        );
        for (const adminId of ADMIN_IDS()) {
          const nm = await userDisplayName(uid);
          await keepMsg(adminId, () =>
            ctx.api.sendMessage(
              adminId,
              `📩 New Request (TMDB unverified)\n\n🎬 ${rawQuery}\n👤 ${nm} (${uid})`,
            ),
          ).catch(() => {});
        }
        return;
      }

      const options = tmdbResults.map((r) => ({ r, avail: findAvail(r.title, r.year) }));
      // Single clear match that is already available → deliver automatically.
      if (options.length === 1 && options[0].avail) {
        await deliverToUser(ctx, options[0].avail);
        return;
      }
      const kb = new InlineKeyboard();
      for (const { r, avail } of options) {
        const isSeries = r.mediaType === "TV";
        const prefix = isSeries ? "📺" : "🎬";
        if (avail) {
          kb.text(
            `✅ ${prefix} ${r.title} (${r.year}) — Abhi Payein`.slice(0, 64),
            `send_${avail.id}`,
          ).row();
        } else {
          const key = await storePayload({
            title: r.title,
            year: r.year,
            language: r.language,
            releaseDate: r.releaseDate || "",
            mediaType: r.mediaType || "Movie",
            seasonCount: r.seasonCount ?? null,
            nextEpisodeDate: r.nextEpisodeDate ?? null,
          });
          kb.text(
            `📩 ${prefix} ${r.title} (${r.year}) — Request`.slice(0, 64),
            `req_confirm_${key}`,
          ).row();
        }
      }
      kb.text("❌ Cancel", "noop");
      const anyAvail = options.some((o) => o.avail);
      await tempReply(
        ctx,
        `🔍 "${rawQuery}" ke liye TMDB pe yeh movies/webseries mili hain:\n\n` +
          (anyAvail ? `✅ = hamare paas available — tap karo, file turant aa jayegi\n` : "") +
          `📩 = available nahi — tap karo, request admin ko jayegi`,
        { reply_markup: kb },
      );
      return;
    }

    if (data.startsWith("req_confirm_")) {
      const key = data.slice("req_confirm_".length);
      const stored = await consumePayload(key);
      if (!stored) return ctx.answerCallbackQuery({ text: "❌ Request expired", show_alert: true });
      const title = stored.title ?? "";
      const year = stored.year || "";
      const lang = stored.language || "";
      const isSeries = stored.mediaType === "TV";
      const reqSeason =
        isSeries && Number.isSafeInteger(stored.season) && Number(stored.season) > 0
          ? Number(stored.season)
          : null;
      const reqEpisode =
        reqSeason !== null && Number.isSafeInteger(stored.episode) ? Number(stored.episode) : null;
      const seasonTag =
        reqSeason === null
          ? ""
          : reqEpisode === null
            ? ` · Season ${reqSeason}`
            : ` · S${String(reqSeason).padStart(2, "0")}E${String(reqEpisode).padStart(2, "0")}`;
      const displayName = (year && year !== "?" ? `${title} (${year})` : title) + seasonTag;
      const requestName = isSeries ? `[TV Series] ${displayName}` : displayName;
      let inserted: { id: number } | null = null;
      if (reqSeason !== null) {
        // Season/episode request: series_key + season columns, so upload hote hi user ko auto-notify.
        const result = await createSeriesRequest(
          { id: uid, username: ctx.from.username ?? null },
          { title, year: Number(year) || null, tmdb_id: Number(stored.tmdbId) || null },
          reqSeason,
          reqEpisode,
        );
        if (result === "exists")
          return ctx.answerCallbackQuery({
            text: `⚠️ "${displayName}" already requested!`,
            show_alert: true,
          });
        if (result === "error")
          return ctx.answerCallbackQuery({
            text: "⚠️ Request save nahi hui, thodi der baad try karein.",
            show_alert: true,
          });
      } else {
        const already = await findPendingRequest(uid, requestName);
        if (already)
          return ctx.answerCallbackQuery({
            text: `⚠️ "${displayName}" already requested!`,
            show_alert: true,
          });
        inserted = await insertRequest(uid, ctx.from.username || null, requestName);
      }
      await ctx.answerCallbackQuery({ text: `✅ Request sent: ${displayName.slice(0, 40)}` });
      const reason =
        stored.releaseDate !== undefined
          ? releaseReason(stored.releaseDate, isSeries ? "TV" : "Movie") + "\n"
          : "";
      const seriesInfo = isSeries
        ? `📺 Webseries${stored.seasonCount ? ` · ${stored.seasonCount} seasons` : ""}${stored.nextEpisodeDate ? ` · next episode ${stored.nextEpisodeDate}` : ""}\n`
        : "";
      const nkb = new InlineKeyboard();
      if (inserted)
        nkb.text("✍️ Apna Message / Note Likhein (Optional)", `req_note_${inserted.id}`);
      await tempReply(
        ctx,
        `✅ *Request Bhej Di!*\n\n${isSeries ? "📺" : "🎬"} *${escapeMarkdown(displayName)}*\n` +
          seriesInfo +
          (lang ? `🌐 ${escapeMarkdown(lang)}\n` : "") +
          reason +
          `\n📥 Upload hote hi file aapko automatically mil jayegi.\n📋 /myrequests se track karo.`,
        { parse_mode: "Markdown", reply_markup: nkb },
      );
      for (const adminId of ADMIN_IDS()) {
        const adminKb = new InlineKeyboard().text("💬 Custom Reply", `req_reply_${uid}`).row();
        if (inserted) adminKb.text(`✅ Fulfill #${inserted.id}`, `rdi_${inserted.id}`);
        const nm = await userDisplayName(uid);
        await keepMsg(adminId, () =>
          ctx.api.sendMessage(
            adminId,
            `📩 *New ${isSeries ? "Webseries" : "Movie"} Request*\n\n${isSeries ? "📺" : "🎬"} *${escapeMarkdown(displayName)}*\n` +
              seriesInfo +
              (lang ? `🌐 ${escapeMarkdown(lang)}\n` : "") +
              `👤 ${escapeMarkdown(nm)} (${uid})`,
            { parse_mode: "Markdown", reply_markup: adminKb },
          ),
        ).catch(() => {});
      }
      return;
    }

    if (data.startsWith("req_note_")) {
      const reqId = Number(data.slice("req_note_".length));
      if (!Number.isFinite(reqId)) return ctx.answerCallbackQuery();
      await supabaseAdmin.from("payload_store").delete().eq("key", `note_wait_${uid}`);
      await supabaseAdmin.from("payload_store").insert({
        key: `note_wait_${uid}`,
        data: { reqId },
        expires_at: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
      });
      await ctx.answerCallbackQuery();
      await ctx.api
        .sendMessage(
          uid,
          `💬 Apni baat likh kar bhejein (optional)\n\nJaise: Hindi Dubbed chahiye, 1080p, season 2, ya koi aur detail.\nAgle 15 minute mein jo message bhejoge woh request ke saath admin ko jayega.`,
        )
        .catch(async () => {
          await ctx
            .reply(
              `▶️ Note likhne ke liye pehle bot ko DM mein start karein: https://t.me/${meName(ctx)}`,
            )
            .catch(() => {});
        });
      return;
    }

    if (data.startsWith("req_reply_")) {
      if (!isAdmin(uid)) return ctx.answerCallbackQuery({ text: "❌ Admin only" });
      const targetId = Number(data.slice("req_reply_".length));
      if (!Number.isFinite(targetId)) return ctx.answerCallbackQuery({ text: "❌ Invalid user" });
      await setConvo(uid, targetId);
      await ctx.answerCallbackQuery({ text: `💬 Convo started with ${targetId}` });
      try {
        await keepMsg(targetId, () =>
          ctx.api.sendMessage(
            targetId,
            `📣 *CineRadar Admin aapse baat karna chahte hain — aapki request ke baare mein.*\n\nSeedha yahaan reply karein.`,
            { parse_mode: "Markdown" },
          ),
        );
      } catch (e) {
        console.warn("[admin contact notify]", (e as Error).message);
      }
      return ctx.reply(
        `💬 *Convo started.* Ab aap jo type karenge wo seedha user (${targetId}) ko jayega.\n\n🛑 /endconvo se band karein.`,
        { parse_mode: "Markdown" },
      );
    }

    if (data.startsWith("rdi_")) {
      if (!isAdmin(uid)) return ctx.answerCallbackQuery({ text: "❌ Admin only" });
      const id = Number(data.slice("rdi_".length));
      const req = await fulfillRequest(id);
      if (!req) return ctx.answerCallbackQuery({ text: "❌ Request not found", show_alert: true });
      const titleForSearch = cleanRequestTitle(parseQualityRequest(req.title).title)
        .replace(/\s*\(\d{4}\)\s*$/, "")
        .trim();
      const candidates = await fetchCandidatesFor([titleForSearch]);
      // Quality requests ("[Quality: 1080p]") only send a file of that quality.
      const matched = searchMovies(candidates, titleForSearch).filter((m) =>
        fileMatchesRequestedQuality(m, req.title),
      );
      if (!matched.length) {
        try {
          await keepMsg(req.user_id, () =>
            ctx.api.sendMessage(
              req.user_id,
              `📩 *Aapki Request Update!*\n\n${isSeriesRequest(req.title) ? "📺" : "🎬"} *${escapeMarkdown(cleanRequestTitle(req.title))}*\n\n✅ Admin ne aapki request dekh li hai!\n⏳ File jaldi upload hogi.`,
              { parse_mode: "Markdown" },
            ),
          );
        } catch (e) {
          console.warn("[request seen notify]", (e as Error).message);
        }
        return ctx.answerCallbackQuery({ text: "✅ User notified — movie not yet in DB" });
      }
      const m = matched[0];
      const dmKb = new InlineKeyboard()
        .text(`⬇️ Download Karein`, `send_${m.id}`)
        .row()
        .url("📷 Instagram", INSTAGRAM_URL);
      try {
        const replyMarkup = await withBackupKb(dmKb, m.id);
        await keepMsg(req.user_id, () =>
          sendMovieFile(ctx.api, req.user_id, m, {
            caption:
              `🎉 *Aapki Requested File Ready Hai!*\n\n${m.media_type === "TV" ? "📺" : "🎬"} *${escapeMarkdown(m.title)}* (${m.year || "?"})\n` +
              `🌐 ${m.language || "N/A"} | 📺 ${m.quality || "N/A"}\n\n` +
              `✅ *Ab aap is movie ko download kar sakte hain!*`,
            parse_mode: "Markdown",
            reply_markup: replyMarkup,
          }),
        );
        return ctx.answerCallbackQuery({ text: `✅ ${m.title} — DM bhej di!` });
      } catch (e) {
        if (isGateBlocked(e)) {
          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
          await supabaseAdmin
            .from("requests")
            .update({ status: "pending", fulfilled_at: null })
            .eq("id", id);
          await ctx
            .reply(
              `⚠️ User ${req.user_id} Main/Backup group mein nahi hai — request pending rakhi. Join + Verify karte hi file apne aap mil jayegi.`,
            )
            .catch(() => {});
          return ctx.answerCallbackQuery({
            text: "🔒 User ne group join nahi kiya — pending",
            show_alert: true,
          });
        }
        await ctx
          .reply(`⚠️ Marked fulfilled, lekin DM nahi gayi: ${(e as Error).message}`)
          .catch(() => {});
        return ctx.answerCallbackQuery({ text: "✅ Fulfilled (DM failed)", show_alert: true });
      }
    }

    if (data.startsWith("tmfix_")) {
      if (!isAdmin(uid)) return ctx.answerCallbackQuery({ text: "❌ Admin only" });
      const p = await consumePayload(data.slice("tmfix_".length));
      if (!p)
        return ctx.answerCallbackQuery({ text: "⌛ Option expire ho gaya", show_alert: true });
      // Purane buttons (bina kind) movie the; naye series buttons "TV" bhejte hain.
      const meta =
        p.kind === "TV"
          ? await tmdbTvDetailById(Number(p.tmdbId))
          : await tmdbDetailById(Number(p.tmdbId));
      const cur = await fetchMovieById(Number(p.movieId));
      if (!meta || !cur)
        return ctx.answerCallbackQuery({ text: "❌ TMDB/movie nahi mili", show_alert: true });
      const fixedTitle = withSeriesTag(meta.title, cur.title);
      const aliases = generateAliases(meta.title, meta.original_title || null);
      const { movie: fixed, error } = await updateMovie(cur.id, {
        title: fixedTitle,
        year: meta.year,
        language: cur.language || meta.language,
        tmdb_id: meta.tmdb_id,
        imdb_id: meta.imdb_id,
        original_title: meta.original_title,
        poster_url: meta.poster_url,
        backdrop_url: meta.backdrop_url,
        overview: meta.overview,
        genres: meta.genres,
        runtime: meta.runtime,
        media_type: meta.media_type,
        aliases,
        search_text: buildSearchText({
          title: meta.title,
          original_title: meta.original_title,
          aliases,
        }),
        tmdb_verified: true,
      });
      if (!fixed) return ctx.answerCallbackQuery({ text: `❌ ${error}`, show_alert: true });
      await ctx.answerCallbackQuery({ text: "✅ TMDB se fix ho gaya" });
      await ctx
        .editMessageText(`✅ Fixed: ${fixed.title} (${fixed.year || "?"}) — ID ${fixed.id}`)
        .catch(() => {});
      const n = await autoDeliverPending(ctx.api, fixed);
      if (n > 0) await ctx.reply(`📨 Auto-delivered to ${n} requesting user(s).`).catch(() => {});
      return;
    }

    if (data.startsWith("post_to_channel_")) {
      if (!isAdmin(uid)) return ctx.answerCallbackQuery({ text: "❌ Admin only" });
      const id = Number(data.slice("post_to_channel_".length));
      const m = await fetchMovieById(id);
      if (!m) return ctx.answerCallbackQuery({ text: "❌ Movie not found" });
      try {
        const isSeriesFile = !!parseSeriesCatalogFile(m);
        await sendMovieFile(ctx.api, CHANNEL(), m, {
          caption:
            (isSeriesFile ? `📺 *New Web Series Added!*\n\n` : `🎬 *New Movie Added!*\n\n`) +
            `${escapeMarkdown(m.title)} (${m.year || "?"})\n` +
            `🌐 ${m.language || "N/A"} | 📺 ${m.quality || "N/A"}\n\n📥 Use the bot to download!\n` +
            `⚡ *3x Fast Download ke liye website par ek baar visit karein!*`,
          parse_mode: "Markdown",
        });
        try {
          await ctx.editMessageReplyMarkup({
            reply_markup: new InlineKeyboard().text("✅ Posted to Channel", "noop"),
          });
        } catch {
          // Buttons already changed or message too old to edit — nothing to do.
        }
        return ctx.answerCallbackQuery({ text: "✅ Posted to channel!" });
      } catch (e) {
        return ctx.answerCallbackQuery({
          text: `❌ Failed: ${(e as Error).message}`,
          show_alert: true,
        });
      }
    }

    if (data === "dismiss_post" || data === "noop" || data === "done") {
      try {
        await ctx.editMessageReplyMarkup({ reply_markup: new InlineKeyboard() });
      } catch {
        // Buttons already changed or message too old to edit — nothing to do.
      }
      return ctx.answerCallbackQuery();
    }

    return ctx.answerCallbackQuery();
  });

  void PRIMARY_ADMIN;
  return bot;
}

// ─── Dashboard → Requests: "file chuno → sab requesters ko bhej do" ───
export interface RequesterDeliveryResult {
  sent: number;
  joinPending: number;
  failed: { user_id: number; reason: string }[];
  fulfilledIds: number[];
}

/**
 * Send one catalog file to every user behind the given pending requests and mark
 * their requests fulfilled. Each user gets the file from a bot they started
 * (active bot first). Users who left Main/Backup get the join prompt and their
 * request stays pending; it is delivered automatically after they verify.
 */
export async function deliverFileToRequesters(
  movieId: number,
  requestIds: number[],
): Promise<RequesterDeliveryResult> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const movie = await fetchMovieById(movieId);
  if (!movie) throw new Error("File nahi mili (movie id galat hai).");
  const ids = [...new Set(requestIds.map(Number).filter((n) => Number.isFinite(n) && n > 0))];
  const out: RequesterDeliveryResult = { sent: 0, joinPending: 0, failed: [], fulfilledIds: [] };
  if (!ids.length) return out;

  const { data: reqRows } = await supabaseAdmin
    .from("requests")
    .select("id,user_id,title,status")
    .in("id", ids)
    .eq("status", "pending");
  const byUser = new Map<number, { ids: number[]; title: string }>();
  for (const r of (reqRows ?? []) as { id: number; user_id: number; title: string }[]) {
    const e = byUser.get(r.user_id) ?? { ids: [], title: r.title };
    e.ids.push(r.id);
    byUser.set(r.user_id, e);
  }
  if (!byUser.size) return out;

  // Bots: active first, then other enabled ones. A user can only get messages from a bot they started.
  const { data: botRows } = await supabaseAdmin
    .from("bot_tokens")
    .select("id,token,is_active,enabled")
    .eq("enabled", true)
    .order("id");
  const bots = ((botRows ?? []) as { id: number; token: string; is_active: boolean }[]).sort(
    (a, b) => Number(b.is_active) - Number(a.is_active),
  );
  const userIds = [...byUser.keys()];
  const subs = new Map<number, Set<number>>();
  try {
    const { data } = await supabaseAdmin
      .from("bot_subscribers")
      .select("bot_id,telegram_id")
      .in("telegram_id", userIds)
      .eq("status", "active");
    for (const s of (data ?? []) as { bot_id: number; telegram_id: number }[]) {
      const set = subs.get(Number(s.telegram_id)) ?? new Set<number>();
      set.add(Number(s.bot_id));
      subs.set(Number(s.telegram_id), set);
    }
  } catch {
    /* bot_subscribers not migrated yet → active bot for everyone */
  }

  const apis = new Map<string, Context["api"]>();
  const apiFor = (token: string, botId: number | null) => {
    let api = apis.get(token);
    if (!api) {
      api = createBot(token, botId).api as Context["api"];
      apis.set(token, api);
    }
    return api;
  };
  const fallbackToken = bots[0]?.token || BOT_TOKEN();
  const sizeLabel = fmtSize(movie.file_size);
  const kb = await withBackupKb(new InlineKeyboard().url("📷 Instagram", INSTAGRAM_URL), movie.id);

  for (const [uid, info] of byUser) {
    const mine = subs.get(uid);
    const bot = (mine && bots.find((b) => mine.has(b.id))) || bots[0] || null;
    const api = apiFor(bot?.token || fallbackToken, bot?.id ?? null);
    try {
      await keepMsg(uid, () =>
        sendMovieFile(api, uid, movie, {
          caption:
            `🎉 *Aapki Requested Movie Ready Hai!*\n\n` +
            `${parseSeriesCatalogFile(movie) ? "📺" : "🎬"} *${escapeMarkdown(movie.title)}* (${movie.year || "?"})\n` +
            `🌐 ${movie.language || "N/A"} | 📺 ${movie.quality || "N/A"}` +
            (sizeLabel ? ` | 💾 ${sizeLabel}` : "") +
            `\n\n` +
            `📩 Aapne request kiya tha: _${escapeMarkdown(cleanRequestTitle(info.title))}_`,
          parse_mode: "Markdown",
          reply_markup: kb,
        }),
      );
      for (const id of info.ids) {
        await fulfillRequest(id);
        out.fulfilledIds.push(id);
      }
      out.sent++;
    } catch (e) {
      if (isGateBlocked(e)) {
        out.joinPending++;
        continue;
      }
      const msg = (e as Error).message || "unknown";
      const reason = /blocked by the user/i.test(msg)
        ? "User ne bot block kiya hai"
        : /chat not found|initiate conversation/i.test(msg)
          ? "User ne bot start nahi kiya"
          : msg.slice(0, 140);
      out.failed.push({ user_id: uid, reason });
    }
  }
  // Sent files were queued for auto-delete in the background — finish that before returning.
  await flushDeferred();
  return out;
}
