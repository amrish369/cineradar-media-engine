import {
  normalizeSeriesName,
  parseSeriesCatalogFile,
  parseSmart,
  seriesCoreTitle,
} from "./smart-parse.server";

/** Minimal row shape the movie grouping needs (a subset of MovieRow). */
export interface MovieCatalogRow {
  id: number;
  title: string;
  year: number | null;
  language: string | null;
  quality: string | null;
  file_size?: number | null;
  tmdb_id?: number | null;
  media_type?: string | null;
  type?: string | null;
}

export interface MovieGroup<T extends MovieCatalogRow> {
  key: string;
  title: string;
  year: number | null;
  tmdb_id: number | null;
  files: T[];
}

/** Quality buttons in the order users expect: 480p → 720p → 1080p → 4K. */
export const QUALITY_ORDER = [
  "360p",
  "480p",
  "540p",
  "720p",
  "1080p",
  "1440p",
  "4K",
  "Other",
] as const;
export type QualityBucket = (typeof QUALITY_ORDER)[number];

function bucketFrom(text: string): QualityBucket | null {
  const s = text.toLowerCase();
  if (/2160p|\b4k\b|\buhd\b/.test(s)) return "4K";
  if (/1440p|\b2k\b/.test(s)) return "1440p";
  if (/1080p|\bfhd\b/.test(s)) return "1080p";
  if (/720p/.test(s)) return "720p";
  if (/540p/.test(s)) return "540p";
  if (/480p/.test(s)) return "480p";
  if (/360p|240p/.test(s)) return "360p";
  return null;
}

/** Map a file to its quality bucket: quality column first, then the title. */
export function qualityBucket(row: Pick<MovieCatalogRow, "quality" | "title">): QualityBucket {
  return bucketFrom(row.quality || "") ?? bucketFrom(row.title || "") ?? "Other";
}

export function qualityLabel(bucket: string): string {
  if (bucket === "4K") return "4K (2160p)";
  if (bucket === "Other") return "Other quality";
  return bucket;
}

export function sortQualities(buckets: Iterable<string>): string[] {
  const order = QUALITY_ORDER as readonly string[];
  return [...new Set(buckets)].sort((a, b) => order.indexOf(a) - order.indexOf(b));
}

const LANG_ALIASES: Record<string, string> = {
  hin: "Hindi",
  hindi: "Hindi",
  eng: "English",
  english: "English",
  tam: "Tamil",
  tamil: "Tamil",
  tel: "Telugu",
  telugu: "Telugu",
  mal: "Malayalam",
  malayalam: "Malayalam",
  kan: "Kannada",
  kannada: "Kannada",
  pun: "Punjabi",
  punjabi: "Punjabi",
  ben: "Bengali",
  bengali: "Bengali",
  bangla: "Bengali",
  mar: "Marathi",
  marathi: "Marathi",
  guj: "Gujarati",
  gujarati: "Gujarati",
  kor: "Korean",
  korean: "Korean",
  jap: "Japanese",
  japanese: "Japanese",
  spa: "Spanish",
  spanish: "Spanish",
  urdu: "Urdu",
  "dual audio": "Dual Audio",
  dual: "Dual Audio",
  "multi audio": "Multi Audio",
  multi: "Multi Audio",
};

/**
 * Languages one file carries. "Hindi + English", "Hindi-Tamil" or "Hin, Eng" give
 * several languages, so the file shows up under each of them.
 */
export function movieLanguages(row: Pick<MovieCatalogRow, "language">): string[] {
  const raw = (row.language || "").trim();
  if (!raw) return ["Unknown"];
  const whole = LANG_ALIASES[raw.toLowerCase()];
  if (whole) return [whole];
  const label = /\bdual\s*audio\b/i.test(raw)
    ? "Dual Audio"
    : /\bmulti\s*audio\b/i.test(raw)
      ? "Multi Audio"
      : null;
  const parts = raw
    .replace(/\b(?:dual|multi)\s*audio\b/gi, " ")
    .replace(/[[\]()]/g, " ")
    .split(/[,+/&|-]|\band\b/i)
    .map((p) => p.trim())
    .filter(Boolean);
  const out: string[] = label ? [label] : [];
  for (const p of parts) {
    const name = LANG_ALIASES[p.toLowerCase()] ?? p.replace(/\b\p{L}/gu, (c) => c.toUpperCase());
    if (!out.includes(name)) out.push(name);
  }
  // "Dual Audio [Hindi-English]" → the real languages are more useful than the label.
  const real = out.filter((l) => l !== "Dual Audio" && l !== "Multi Audio");
  return real.length ? real : out.length ? out : ["Unknown"];
}

function languageRank(l: string): number {
  return l === "Hindi" ? 0 : l === "Unknown" ? 2 : 1;
}

export function sortLanguages(langs: Iterable<string>): string[] {
  return [...new Set(langs)].sort(
    (a, b) => languageRank(a) - languageRank(b) || a.localeCompare(b),
  );
}

/** Clean movie name used for grouping ("Pushpa 2 2024 Hindi 1080p HEVC" → "Pushpa 2"). */
export function movieCoreTitle(title: string): string {
  const parsed = parseSmart(title).title || title;
  const core = seriesCoreTitle(parsed).title.trim();
  return core.length >= 2 ? core : parsed.trim() || title.trim();
}

function isSeriesFile(row: MovieCatalogRow): boolean {
  return parseSeriesCatalogFile(row) !== null;
}

/**
 * Group movie files: one group per actual movie. Files sharing a TMDB id always merge;
 * otherwise the same clean name with the same (or a missing) year merges. Two different
 * TMDB ids or two different years stay separate (Don 1978 vs Don 2006).
 * Web-series files are never merged — each stays its own one-file group.
 * Groups keep the order of their best-ranked file.
 */
export function groupMovieFiles<T extends MovieCatalogRow>(rows: T[]): MovieGroup<T>[] {
  const groups: MovieGroup<T>[] = [];
  const names = new Map<MovieGroup<T>, string>();
  for (const row of rows) {
    if (isSeriesFile(row)) {
      groups.push({
        key: `row:${row.id}`,
        title: row.title,
        year: row.year ?? null,
        tmdb_id: row.tmdb_id ?? null,
        files: [row],
      });
      continue;
    }
    const title = movieCoreTitle(row.title);
    const name = normalizeSeriesName(title);
    const tmdb = row.tmdb_id ?? null;
    const year = row.year ?? null;
    const target = groups.find((g) => {
      if (g.key.startsWith("row:")) return false;
      if (tmdb !== null && g.tmdb_id === tmdb) return true;
      if (names.get(g) !== name) return false;
      if (tmdb !== null && g.tmdb_id !== null && g.tmdb_id !== tmdb) return false;
      return year === null || g.year === null || g.year === year;
    });
    if (target) {
      target.files.push(row);
      if (target.tmdb_id === null && tmdb !== null) target.tmdb_id = tmdb;
      if (target.year === null && year !== null) target.year = year;
      continue;
    }
    const group: MovieGroup<T> = {
      key: tmdb !== null ? `tmdb:${tmdb}` : `name:${name}|${year ?? "?"}`,
      title,
      year,
      tmdb_id: tmdb,
      files: [row],
    };
    names.set(group, name);
    groups.push(group);
  }
  for (const g of groups) g.files = sortMovieFiles(g.files);
  return groups;
}

/** Files inside a movie: low → high quality, then language, then smaller file first. */
export function sortMovieFiles<T extends MovieCatalogRow>(files: T[]): T[] {
  const order = QUALITY_ORDER as readonly string[];
  return [...files].sort(
    (a, b) =>
      order.indexOf(qualityBucket(a)) - order.indexOf(qualityBucket(b)) ||
      languageRank(movieLanguages(a)[0]) - languageRank(movieLanguages(b)[0]) ||
      movieLanguages(a)[0].localeCompare(movieLanguages(b)[0]) ||
      (a.file_size ?? 0) - (b.file_size ?? 0) ||
      a.id - b.id,
  );
}

/** Quality buttons for one movie, with file counts. */
export function movieQualityOptions<T extends MovieCatalogRow>(
  files: T[],
): { quality: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const f of files) counts.set(qualityBucket(f), (counts.get(qualityBucket(f)) ?? 0) + 1);
  return sortQualities(counts.keys()).map((quality) => ({
    quality,
    count: counts.get(quality) ?? 0,
  }));
}

export function filesForQuality<T extends MovieCatalogRow>(files: T[], quality: string): T[] {
  return files.filter((f) => quality === "*" || qualityBucket(f) === quality);
}

/** Language buttons for a set of files (a file with two languages counts for both). */
export function movieLanguageOptions<T extends MovieCatalogRow>(
  files: T[],
): { language: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const f of files) for (const l of movieLanguages(f)) counts.set(l, (counts.get(l) ?? 0) + 1);
  return sortLanguages(counts.keys()).map((language) => ({
    language,
    count: counts.get(language) ?? 0,
  }));
}

export function filesForLanguage<T extends MovieCatalogRow>(files: T[], language: string): T[] {
  return files.filter((f) => language === "*" || movieLanguages(f).includes(language));
}
