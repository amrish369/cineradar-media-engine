/**
 * Discussion-group posts: pure helpers that turn TMDB metadata into an
 * admin-reviewed Telegram photo caption with related hashtags.
 *
 * The admin-edited caption stays movie talk only (no bot links or download talk).
 * Availability status, the verified download button, trailer, related movies and
 * reaction buttons are added by the system around the caption (see below).
 */

export type DiscussionKind = "Movie" | "TV";

export interface DiscussionMeta {
  kind: DiscussionKind;
  tmdbId: number;
  title: string;
  year: number | null;
  releaseDate: string | null; // YYYY-MM-DD
  languageCode: string | null; // TMDB original_language (hi, ta, te, en…)
  languageName: string;
  genres: string[];
  rating: number | null; // TMDB vote_average
  overview: string;
  cast: string[];
  director: string | null; // movie director or TV creator
  posterUrl: string | null;
  providers: string[]; // India streaming providers (flatrate) from TMDB
}

export const CAPTION_LIMIT = 1024;
const MAX_TAGS = 14;

const LANGUAGE_TAGS: Record<string, string[]> = {
  hi: ["#Bollywood", "#HindiMovies", "#BollywoodNews"],
  ta: ["#Kollywood", "#SouthCinema", "#PanIndia", "#HindiDubbed"],
  te: ["#Tollywood", "#SouthCinema", "#PanIndia", "#HindiDubbed"],
  ml: ["#Mollywood", "#SouthCinema", "#HindiDubbed"],
  kn: ["#Sandalwood", "#SouthCinema", "#PanIndia", "#HindiDubbed"],
  en: ["#Hollywood", "#HollywoodHindi"],
};

const PROVIDER_TAGS: { re: RegExp; tag: string }[] = [
  { re: /netflix/i, tag: "#NetflixIndia" },
  { re: /amazon|prime video/i, tag: "#PrimeVideoIN" },
  { re: /hotstar|jiocinema|jio ?hotstar/i, tag: "#JioHotstar" },
  { re: /sony ?liv/i, tag: "#SonyLIV" },
  { re: /zee ?5/i, tag: "#ZEE5" },
];

/** "Jailer 2" → "#Jailer2", "Love & War" → "#LoveAndWar". Null when nothing usable. */
export function titleHashtag(title: string): string | null {
  const words = (title || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/&/g, " and ")
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean);
  if (!words.length) return null;
  const tag = words.map((w) => w[0].toUpperCase() + w.slice(1)).join("");
  if (tag.length < 2 || /^\d+$/.test(tag)) return null;
  return `#${tag.slice(0, 40)}`;
}

function daysBetween(fromIso: string, to: Date): number {
  const from = Date.parse(`${fromIso}T00:00:00Z`);
  if (!Number.isFinite(from)) return NaN;
  return Math.floor((to.getTime() - from) / 86_400_000);
}

export function isUpcoming(meta: Pick<DiscussionMeta, "releaseDate">, now = new Date()): boolean {
  if (!meta.releaseDate) return false;
  const d = daysBetween(meta.releaseDate, now);
  return Number.isFinite(d) && d < 0;
}

export function buildHashtags(meta: DiscussionMeta, now = new Date()): string[] {
  const tags: string[] = [];
  const add = (...t: (string | null | undefined)[]) => {
    for (const x of t)
      if (x && !tags.some((y) => y.toLowerCase() === x.toLowerCase())) tags.push(x);
  };

  add(titleHashtag(meta.title));
  const upcoming = isUpcoming(meta, now);
  const age = meta.releaseDate ? daysBetween(meta.releaseDate, now) : NaN;

  if (meta.kind === "TV") {
    add("#WebSeries", "#OTTReleases", "#OTTUpdates");
    if (Number.isFinite(age) && age >= 0 && age <= 60) add("#NewOnOTT");
  } else if (upcoming) {
    add("#UpcomingMovies", "#OfficialTrailer");
  } else {
    add("#MovieReview");
    if (Number.isFinite(age) && age <= 60) add("#BoxOffice");
  }

  add(...(LANGUAGE_TAGS[meta.languageCode ?? ""] ?? []));

  const providerTags = meta.providers
    .map((p) => PROVIDER_TAGS.find((x) => x.re.test(p))?.tag)
    .filter(Boolean) as string[];
  if (providerTags.length) add("#OTTReleases", ...providerTags);

  return tags.slice(0, MAX_TAGS);
}

export function discussionQuestion(meta: DiscussionMeta, now = new Date()): string {
  if (meta.kind === "TV")
    return "💬 Aapko ye series kaisi lagi? Kaun sa season ya character best laga — comment mein batao 👇";
  if (isUpcoming(meta, now))
    return "💬 Trailer dekha? Is movie se kitni ummeed hai — comment mein batao 👇";
  return "💬 Aapne dekhi? 1–10 mein rating do aur apna review likho 👇";
}

function clip(text: string, max: number): string {
  const t = text.replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, Math.max(0, max - 1));
  const sp = cut.lastIndexOf(" ");
  return `${(sp > max * 0.6 ? cut.slice(0, sp) : cut).trim()}…`;
}

/** Plain-text caption (no parse mode) that always fits Telegram's 1024-char photo limit. */
export function buildDiscussionCaption(meta: DiscussionMeta, now = new Date()): string {
  const upcoming = isUpcoming(meta, now);
  const head: string[] = [];
  head.push(
    `${meta.kind === "TV" ? "📺" : "🎬"} ${meta.title}${meta.year ? ` (${meta.year})` : ""}`,
  );
  const info = [
    meta.rating && meta.rating > 0 ? `⭐ ${meta.rating.toFixed(1)}/10 TMDB` : null,
    meta.genres.length ? `🎭 ${meta.genres.slice(0, 3).join(", ")}` : null,
    meta.languageName && meta.languageName !== "N/A" ? `🌐 ${meta.languageName}` : null,
  ].filter(Boolean);
  if (info.length) head.push(info.join(" | "));
  if (meta.releaseDate)
    head.push(
      `📅 ${upcoming ? "Release" : meta.kind === "TV" ? "First aired" : "Released"}: ${meta.releaseDate}`,
    );
  if (meta.director)
    head.push(`${meta.kind === "TV" ? "✍️ Creator" : "🎬 Director"}: ${meta.director}`);
  if (meta.cast.length) head.push(`👥 Cast: ${meta.cast.slice(0, 5).join(", ")}`);

  const question = discussionQuestion(meta, now);
  const tags = buildHashtags(meta, now).join(" ");
  const fixed = `${head.join("\n")}\n\n\n\n${question}\n\n${tags}`;
  const room = CAPTION_LIMIT - fixed.length;
  const overview = meta.overview && room > 40 ? `📝 ${clip(meta.overview, room - 3)}` : "";

  const parts = [head.join("\n")];
  if (overview) parts.push(overview);
  parts.push(question);
  if (tags) parts.push(tags);
  return parts.join("\n\n").slice(0, CAPTION_LIMIT);
}

/**
 * Validate an admin-edited caption before posting. Discussion posts must not
 * advertise downloads or link to bots; returns an error message or null.
 */
export function captionProblem(caption: string, allowedLink?: string | null): string | null {
  const text = (caption || "").trim();
  if (!text) return "Caption khali hai";
  if (text.length > CAPTION_LIMIT)
    return `Caption ${CAPTION_LIMIT} characters se lamba hai (${text.length})`;
  const allowed = (allowedLink || "").trim().toLowerCase().replace(/\/+$/, "");
  const links = text.match(/(?:https?:\/\/)?(?:t\.me|telegram\.me)\/[^\s]+/gi) ?? [];
  for (const l of links) {
    const norm = l
      .toLowerCase()
      .replace(/^https?:\/\//, "https://")
      .replace(/\/+$/, "");
    const full = norm.startsWith("https://") ? norm : `https://${norm}`;
    if (!allowed || full !== allowed.replace(/^http:\/\//, "https://")) {
      return "Discussion post mein Telegram/bot link nahi daal sakte";
    }
  }
  if (/@\w*bot\b/i.test(text)) return "Discussion post mein bot username nahi daal sakte";
  if (/\b(download|upload(?:ed)? ho gayi|file milegi|link milega)\b/i.test(text)) {
    return "Discussion post mein download/upload wali baat nahi honi chahiye";
  }
  return null;
}

/** Discussion group invite links must be https t.me links (public or private invite). */
export function normaliseGroupLink(raw: string | null | undefined): string | null {
  const s = (raw || "").trim();
  if (!s) return null;
  if (/^@[A-Za-z0-9_]{4,}$/.test(s)) return `https://t.me/${s.slice(1)}`;
  const m = s.match(/^(?:https?:\/\/)?(?:t\.me|telegram\.me)\/(\+?[A-Za-z0-9_-]+)\/?$/i);
  return m ? `https://t.me/${m[1]}` : null;
}

/** True when an update belongs to the configured discussion group. */
export function isDiscussionChat(
  chatId: number | string | null | undefined,
  discussionGroupId: number | null | undefined,
): boolean {
  if (chatId === null || chatId === undefined || !discussionGroupId) return false;
  return Number(chatId) === Number(discussionGroupId);
}

/**
 * In the discussion group the bot never answers anyone's messages. It only
 * processes an admin's /setdiscussiongroup setup command (here) and the
 * reaction buttons on its own posts (isDiscussionVoteCallback).
 */
export function allowedInDiscussionGroup(
  text: string | null | undefined,
  isAdmin: boolean,
): boolean {
  if (!isAdmin) return false;
  return /^\/setdiscussiongroup(?:@\w+)?(?:\s|$)/i.test((text || "").trim());
}

// ─── Discussion group: availability, trailer, related movies, reactions ───
// Sab user-facing text natural Hinglish mein hai.

export type DiscussionReaction = "excited" | "interested" | "not";
export type DiscussionAvailability = "available" | "upcoming" | "unavailable";

export const REACTIONS: { code: string; reaction: DiscussionReaction; label: string }[] = [
  { code: "f", reaction: "excited", label: "🔥 Excited" },
  { code: "i", reaction: "interested", label: "👍 Interested" },
  { code: "n", reaction: "not", label: "👎 Not Interested" },
];

export const AVAILABLE_MSG =
  "🎉 Good News! Ye movie CineRadar par already available hai. Download links neeche diye gaye hain.";
export const UPCOMING_MSG =
  "🎬 Ye movie abhi release nahi hui hai. Release ke 24 hours ke andar CineRadar par upload karne ka target hai.";
export const ASK_NEXT_UPLOAD =
  "🗳️ Ab aap batao — agli kaun si movie ya web series CineRadar par upload karni hai? " +
  "Comment mein naam likho, jiska sabse zyada wait hai woh pehle aayegi 👇";

const kindCode = (kind: DiscussionKind) => (kind === "TV" ? "T" : "M");

/** Callback data for a reaction button, e.g. "dv:i:M:12345" (well under Telegram's 64 bytes). */
export function voteCallbackData(
  reaction: DiscussionReaction,
  kind: DiscussionKind,
  tmdbId: number,
): string {
  const code = REACTIONS.find((r) => r.reaction === reaction)!.code;
  return `dv:${code}:${kindCode(kind)}:${tmdbId}`;
}

export function parseVoteCallback(
  data: string | null | undefined,
): { reaction: DiscussionReaction; kind: DiscussionKind; tmdbId: number } | null {
  const m = /^dv:([fin]):([MT]):(\d{1,12})$/.exec((data || "").trim());
  if (!m) return null;
  const tmdbId = Number(m[3]);
  if (!Number.isSafeInteger(tmdbId) || tmdbId <= 0) return null;
  return {
    reaction: REACTIONS.find((r) => r.code === m[1])!.reaction,
    kind: m[2] === "T" ? "TV" : "Movie",
    tmdbId,
  };
}

export function isDiscussionVoteCallback(data: string | null | undefined): boolean {
  return parseVoteCallback(data) !== null;
}

export type ReactionCounts = Record<DiscussionReaction, number>;
export const emptyCounts = (): ReactionCounts => ({ excited: 0, interested: 0, not: 0 });

/** One inline-keyboard row: 🔥 Excited | 👍 Interested | 👎 Not Interested (with counts once votes exist). */
export function reactionRow(
  kind: DiscussionKind,
  tmdbId: number,
  counts: ReactionCounts = emptyCounts(),
): { text: string; callback_data: string }[] {
  return REACTIONS.map((r) => ({
    text: counts[r.reaction] > 0 ? `${r.label} (${counts[r.reaction]})` : r.label,
    callback_data: voteCallbackData(r.reaction, kind, tmdbId),
  }));
}

/** payload_store key for one user's vote — one row per (title, user), so votes can't duplicate. */
export function voteKey(kind: DiscussionKind, tmdbId: number, userId: number): string {
  return `${votePrefix(kind, tmdbId)}${userId}`;
}
export function votePrefix(kind: DiscussionKind, tmdbId: number): string {
  return `dvote:${kindCode(kind)}:${tmdbId}:`;
}
/** payload_store key holding the posted title's details for later votes. */
export function postKey(kind: DiscussionKind, tmdbId: number): string {
  return `dpost:${kindCode(kind)}:${tmdbId}`;
}

export function tallyVotes(rows: { reaction?: string | null }[]): ReactionCounts {
  const c = emptyCounts();
  for (const r of rows) if (r.reaction && r.reaction in c) c[r.reaction as DiscussionReaction]++;
  return c;
}

export function voteToast(
  previous: DiscussionReaction | null,
  next: DiscussionReaction,
  willNotify: boolean,
): string {
  const label = REACTIONS.find((r) => r.reaction === next)!.label;
  if (previous === next)
    return `Aap pehle hi ${label} vote kar chuke ho 🙂 Vote badalna ho to dusra button dabao.`;
  const head = previous ? `✅ Vote badal gaya: ${label}` : `✅ Vote save ho gaya: ${label}`;
  if (next === "not") return `${head}. Koi baat nahi, aapko is title ka notification nahi aayega.`;
  if (willNotify)
    return `${head}! Upload hote hi bot aapko DM mein bata dega — bas bot ko ek baar /start kar lena.`;
  return `${head}! Thanks, aapki pasand note kar li gayi 🙌`;
}

export interface CatalogHit {
  id: number;
  title: string;
  year: number | null;
  tmdb_id: number | null;
  original_title?: string | null;
  media_type?: string | null;
}

export function normTitle(s: string | null | undefined): string {
  return (s || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Pick the uploaded catalog row for a TMDB title: exact TMDB ID first (same kind),
 * else the same title (or original title) with the same year (±1).
 */
export function matchCatalog(
  meta: Pick<DiscussionMeta, "kind" | "tmdbId" | "title" | "year">,
  rows: CatalogHit[],
): CatalogHit | null {
  const sameKind = (r: CatalogHit) =>
    meta.kind === "TV" ? r.media_type === "TV" : r.media_type !== "TV";
  const byId = rows.find((r) => r.tmdb_id === meta.tmdbId && sameKind(r));
  if (byId) return byId;
  const want = normTitle(meta.title);
  if (!want) return null;
  return (
    rows.find((r) => {
      if (r.tmdb_id && r.tmdb_id !== meta.tmdbId) return false;
      if (!sameKind(r) && r.media_type) return false;
      const titleOk = normTitle(r.title) === want || normTitle(r.original_title) === want;
      if (!titleOk) return false;
      if (meta.year && r.year) return Math.abs(meta.year - r.year) <= 1;
      return true;
    }) ?? null
  );
}

export function discussionAvailability(
  meta: Pick<DiscussionMeta, "releaseDate">,
  hit: CatalogHit | null,
  now = new Date(),
): DiscussionAvailability {
  if (hit) return "available";
  return isUpcoming(meta, now) ? "upcoming" : "unavailable";
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2026-12-25" → "25 Dec 2026". */
export function formatReleaseDate(iso: string | null | undefined): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || "");
  if (!m) return null;
  const month = MONTHS[Number(m[2]) - 1];
  return month ? `${Number(m[3])} ${month} ${m[1]}` : null;
}

export function discussionRequestTitle(meta: Pick<DiscussionMeta, "title" | "year">): string {
  return meta.year ? `${meta.title} (${meta.year})` : meta.title;
}

/** YouTube trailer: the TMDB video when known, else a YouTube search for the trailer. */
export function trailerUrl(
  youtubeKey: string | null | undefined,
  meta: Pick<DiscussionMeta, "title" | "year" | "kind">,
): string {
  if (youtubeKey && /^[A-Za-z0-9_-]{6,20}$/.test(youtubeKey))
    return `https://www.youtube.com/watch?v=${youtubeKey}`;
  const q =
    `${meta.title}${meta.year ? ` ${meta.year}` : ""} ${meta.kind === "TV" ? "series" : ""} official trailer`
      .replace(/\s+/g, " ")
      .trim();
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`;
}

export interface RelatedTitle {
  tmdbId: number;
  kind: DiscussionKind;
  title: string;
  year: number | null;
  catalogId?: number | null; // set when already on CineRadar
}

/** Status message posted under a discussion post (plain text). */
export function buildStatusMessage(
  meta: Pick<DiscussionMeta, "kind" | "title" | "year" | "releaseDate">,
  status: DiscussionAvailability,
): string {
  const name = `${meta.kind === "TV" ? "📺" : "🎬"} ${discussionRequestTitle(meta)}`;
  const word = meta.kind === "TV" ? "series" : "movie";
  if (status === "available") {
    return (
      `${meta.kind === "TV" ? AVAILABLE_MSG.replace("Ye movie", "Ye series") : AVAILABLE_MSG}\n\n${name}\n` +
      `⬇️ "Download Now" dabao — bot DM mein file bhej dega. ` +
      `File ke liye Main Group aur Backup Group join hona zaroori hai.`
    );
  }
  if (status === "upcoming") {
    const date = formatReleaseDate(meta.releaseDate);
    return (
      `${meta.kind === "TV" ? UPCOMING_MSG.replace("Ye movie", "Ye series") : UPCOMING_MSG}\n\n${name}\n` +
      (date ? `📅 Release Date: ${date}\n` : "") +
      `👍 Interested ya 🔥 Excited dabao — upload hote hi bot aapko DM mein notification bhej dega.`
    );
  }
  return (
    `😕 Ye ${word} abhi CineRadar par available nahi hai, lekin hum jaldi lane ki koshish karenge.\n\n${name}\n` +
    `👍 Interested ya 🔥 Excited dabao — upload hote hi bot aapko DM mein notification bhej dega.`
  );
}

export function buildRelatedMessage(
  related: RelatedTitle[],
  status: DiscussionAvailability,
): string {
  if (!related.length) return "";
  const head =
    status === "available"
      ? "🍿 Iske alawa aap ye movies bhi dekh sakte ho:"
      : "🍿 Jab tak ye nahi aati, tab tak iske jaisi ye movies dekh sakte ho:";
  const lines = related.map((r) => {
    const name = `${r.title}${r.year ? ` (${r.year})` : ""}`;
    return r.catalogId ? `✅ ${name} — CineRadar par available` : `• ${name}`;
  });
  return `${head}\n${lines.join("\n")}`;
}

export function buildFollowUpText(
  meta: Pick<DiscussionMeta, "kind" | "title" | "year" | "releaseDate">,
  status: DiscussionAvailability,
  related: RelatedTitle[],
): string {
  return [buildStatusMessage(meta, status), buildRelatedMessage(related, status), ASK_NEXT_UPLOAD]
    .filter(Boolean)
    .join("\n\n")
    .slice(0, 4096);
}
