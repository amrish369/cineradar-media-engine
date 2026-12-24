/**
 * "New files added" posts for the discussion group: pure helpers.
 * One post per movie / web series, however many files it has.
 */
import { formatReleaseDate, normTitle, type DiscussionKind } from "./discussion-post";
import {
  movieCoreTitle,
  movieLanguages,
  qualityBucket,
  sortLanguages,
  sortQualities,
} from "./movie-catalog";
import {
  inferMissingSeasons,
  parseSeriesCatalogFile,
  parseSmart,
  seriesCoreTitle,
} from "./smart-parse.server";

/** A title counts as new only while its oldest file is younger than this. */
export const NEW_TITLE_WINDOW_MS = 24 * 60 * 60 * 1000;

export interface NewTitleFile {
  id: number;
  title: string;
  year: number | null;
  language: string | null;
  quality: string | null;
  media_type: string | null;
  tmdb_id?: number | null;
}

/** Title details saved with the post, so later edits don't need TMDB again. */
export interface NewTitleInfo {
  kind: DiscussionKind;
  tmdbId: number;
  title: string;
  year: number | null;
  releaseDate: string | null;
  rating: number | null;
  genres: string[];
  runtime: number | null;
  trailer: string;
}

export const kindOf = (mediaType: string | null | undefined): DiscussionKind =>
  mediaType === "TV" ? "TV" : "Movie";

export function newTitleKey(kind: DiscussionKind, tmdbId: number): string {
  return `dnew:${kind === "TV" ? "T" : "M"}:${tmdbId}`;
}

export function isFreshUpload(createdAt: string, now = Date.now()): boolean {
  const at = Date.parse(createdAt);
  return Number.isFinite(at) && now - at < NEW_TITLE_WINDOW_MS;
}

/** Deep link payload that opens every file of a title: "title_m_123" / "title_t_123". */
export function titleStartParam(kind: DiscussionKind, tmdbId: number): string {
  return `title_${kind === "TV" ? "t" : "m"}_${tmdbId}`;
}

export function parseTitleStart(
  param: string | null | undefined,
): { kind: DiscussionKind; tmdbId: number } | null {
  const m = /^title_([mt])_(\d{1,12})$/.exec((param || "").trim());
  if (!m || Number(m[2]) <= 0) return null;
  return { kind: m[1] === "t" ? "TV" : "Movie", tmdbId: Number(m[2]) };
}

/** Name without season, quality and release tags. */
export function plainTitle(kind: DiscussionKind, title: string): string {
  if (kind === "Movie") return movieCoreTitle(title);
  return seriesCoreTitle(parseSmart(title).title || title).title || title;
}

/** Is an older file without a TMDB match really the same title? */
export function isSameUnverifiedTitle(
  info: Pick<NewTitleInfo, "kind" | "title" | "year">,
  row: Pick<NewTitleFile, "title" | "year" | "media_type">,
): boolean {
  const want = normTitle(info.title);
  if (!want || normTitle(plainTitle(info.kind, row.title)) !== want) return false;
  if (info.kind === "TV") return true; // a series file's year is often the season's year
  if (row.media_type === "TV") return false;
  return !info.year || !row.year || Math.abs(info.year - row.year) <= 1;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function formatRuntime(minutes: number | null | undefined): string | null {
  if (!minutes || minutes <= 0) return null;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h ? `${h}h` : "", m ? `${m}m` : ""].filter(Boolean).join(" ");
}

/** Telegram HTML caption. Unknown details are left out. */
export function buildNewTitleCaption(info: NewTitleInfo, files: NewTitleFile[]): string {
  const qualities = sortQualities(files.map(qualityBucket)).filter((q) => q !== "Other");
  const audio = sortLanguages(files.flatMap(movieLanguages)).filter((l) => l !== "Unknown");
  const lines: string[] = [];
  const add = (icon: string, label: string, value: string | null) => {
    if (value) lines.push(`${icon} <i>${label}:</i> ${esc(value)}`);
  };
  add("♻️", "Category", info.kind === "TV" ? "#Series" : "#Movies");
  add("📅", "Release", formatReleaseDate(info.releaseDate));
  add("⭐", "Rating", info.rating ? `${info.rating.toFixed(1)}/10` : null);
  add("🎭", "Genre", info.genres.slice(0, 4).join(", "));
  add("⏳", "Runtime", formatRuntime(info.runtime));
  if (info.kind === "TV") {
    const entries = inferMissingSeasons(
      files.map((f) => parseSeriesCatalogFile(f)).filter((e) => e !== null),
    );
    const seasons = [...new Set(entries.map((e) => e.season).filter((n) => n !== null))];
    add("📀", "Season", seasons.sort((a, b) => a - b).join(", "));
  }
  add("🖼️", "Quality", qualities.join(", "));
  add("🌍", "Audio", audio.slice(0, 8).join(", "));
  add("💾", "Total Files", String(files.length));
  const name = `${info.title}${info.year ? ` ${info.year}` : ""}`.slice(0, 200);
  const head = info.kind === "TV" ? "NEW SERIES ADDED" : "NEW MOVIE ADDED";
  return (
    `<blockquote>💯 <b>${head}</b> ✅</blockquote>\n\n` +
    `<blockquote>${info.kind === "TV" ? "📺" : "🎬"} <i>Name:</i> <code>${esc(name)}</code>\n\n` +
    `${lines.join("\n")}</blockquote>`
  );
}
