/**
 * Discussion-group posts: pure helpers that turn TMDB metadata into an
 * admin-reviewed Telegram photo caption with related hashtags.
 *
 * These posts are for movie talk only — they never mention bot uploads,
 * never link to the bot and never carry a file or download button.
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
 * In the discussion group the bot never answers anyone. The only thing it still
 * processes is an admin's /setdiscussiongroup setup command.
 */
export function allowedInDiscussionGroup(
  text: string | null | undefined,
  isAdmin: boolean,
): boolean {
  if (!isAdmin) return false;
  return /^\/setdiscussiongroup(?:@\w+)?(?:\s|$)/i.test((text || "").trim());
}
