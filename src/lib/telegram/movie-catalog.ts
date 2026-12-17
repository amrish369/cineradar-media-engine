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

// ─── Franchises (Baaghi, Baaghi 2, Baaghi 3 → one button) ───

const ROMAN_PARTS: Record<string, number> = {
  II: 2,
  III: 3,
  IV: 4,
  VI: 6,
  VII: 7,
  VIII: 8,
  IX: 9,
};
const PART_WORDS = /^(part|chapter|vol|volume)$/i;

/**
 * Split a movie name into its franchise base and part number.
 * "Baaghi 3" → { base: "Baaghi", part: 3 }, "Stree 2: Sarkate Ka Aatank" → { base: "Stree", part: 2 },
 * "KGF Chapter 2" → { base: "KGF", part: 2 }, "Baaghi" → { base: "Baaghi", part: 1 }.
 * Only single-digit parts (2–9) and Roman II–IX count, so "Article 15" or "Section 375" stay as they are.
 */
export function movieFranchiseParts(title: string): {
  base: string;
  part: number;
  numbered: boolean;
} {
  const words = title.trim().split(/\s+/).filter(Boolean);
  for (let i = 1; i < words.length; i++) {
    const w = words[i].replace(/[^\p{L}\p{N}]/gu, "");
    let part: number | null = null;
    const baseEnd = i;
    if (PART_WORDS.test(w)) {
      const next = (words[i + 1] || "").replace(/[^\p{L}\p{N}]/gu, "");
      if (/^[1-9]$/.test(next)) part = Number(next);
      else if (ROMAN_PARTS[next]) part = ROMAN_PARTS[next];
    } else if (/^[2-9]$/.test(w)) {
      part = Number(w);
    } else if (ROMAN_PARTS[w]) {
      part = ROMAN_PARTS[w];
    }
    if (part === null) continue;
    const base = words
      .slice(0, baseEnd)
      .join(" ")
      .replace(/[:\-–—,]+$/, "")
      .trim();
    if (/\p{L}{2,}/u.test(base)) return { base, part, numbered: true };
    break;
  }
  return { base: title.trim(), part: 1, numbered: false };
}

export function franchiseKey(title: string): string {
  return normalizeSeriesName(movieFranchiseParts(title).base);
}

/** A search/catalog entry: one movie, or a franchise holding several movies (indexes into groups). */
export type MovieEntry =
  | { kind: "movie"; group: number }
  | { kind: "franchise"; key: string; title: string; groups: number[] };

/**
 * Put sequels of one franchise under one entry. Needs at least two different movies and
 * at least one numbered part ("Baaghi 2"), so Don (1978) and Don (2006) alone stay separate.
 * Web-series groups ("row:" keys) never join a franchise. Entries keep search order.
 */
export function buildMovieEntries<T extends MovieCatalogRow>(
  groups: MovieGroup<T>[],
): MovieEntry[] {
  const byKey = new Map<string, number[]>();
  const numbered = new Set<string>();
  groups.forEach((g, i) => {
    if (g.key.startsWith("row:")) return;
    const parts = movieFranchiseParts(g.title);
    const key = normalizeSeriesName(parts.base);
    if (!key) return;
    if (parts.numbered) numbered.add(key);
    byKey.set(key, [...(byKey.get(key) ?? []), i]);
  });
  const entries: MovieEntry[] = [];
  const placed = new Set<string>();
  groups.forEach((g, i) => {
    const key = g.key.startsWith("row:")
      ? ""
      : normalizeSeriesName(movieFranchiseParts(g.title).base);
    const members = key ? (byKey.get(key) ?? []) : [];
    if (!key || members.length < 2 || !numbered.has(key)) {
      entries.push({ kind: "movie", group: i });
      return;
    }
    if (placed.has(key)) return;
    placed.add(key);
    const ordered = [...members].sort((a, b) => {
      const pa = movieFranchiseParts(groups[a].title).part;
      const pb = movieFranchiseParts(groups[b].title).part;
      return pa - pb || (groups[a].year ?? 9999) - (groups[b].year ?? 9999);
    });
    const first = groups[ordered[0]];
    entries.push({
      kind: "franchise",
      key,
      title: movieFranchiseParts(first.title).base,
      groups: ordered,
    });
  });
  return entries;
}

// ─── Quality requests ───

/** Qualities every movie offers as buttons: available ones open files, missing ones can be requested. */
export const REQUESTABLE_QUALITIES = ["480p", "720p", "1080p", "4K"] as const;

/** Every quality button for a movie: available buckets with counts plus missing standard ones (count 0). */
export function movieQualityChoices<T extends MovieCatalogRow>(
  files: T[],
): { quality: string; count: number }[] {
  const have = movieQualityOptions(files);
  const counts = new Map(have.map((o) => [o.quality, o.count]));
  for (const q of REQUESTABLE_QUALITIES) if (!counts.has(q)) counts.set(q, 0);
  return sortQualities(counts.keys()).map((quality) => ({
    quality,
    count: counts.get(quality) ?? 0,
  }));
}

const QUALITY_TAG = /\s*\[Quality:\s*([^\]]+)\]\s*$/i;

/** Request title for one quality of a movie: "Baaghi 2 (2018) [Quality: 1080p]". */
export function qualityRequestTitle(title: string, year: number | null, quality: string): string {
  return `${title}${year ? ` (${year})` : ""} [Quality: ${quality}]`;
}

/** Split a request title into the movie part and the requested quality (null for normal requests). */
export function parseQualityRequest(reqTitle: string): { title: string; quality: string | null } {
  const m = QUALITY_TAG.exec(reqTitle);
  if (!m) return { title: reqTitle, quality: null };
  const q = bucketFrom(m[1]) ?? (m[1].trim() === "Other" ? "Other" : null);
  return { title: reqTitle.replace(QUALITY_TAG, "").trim(), quality: q };
}

/** True when an uploaded file satisfies a request's quality (normal requests accept any quality). */
export function fileMatchesRequestedQuality(
  row: Pick<MovieCatalogRow, "quality" | "title">,
  reqTitle: string,
): boolean {
  const { quality } = parseQualityRequest(reqTitle);
  return quality === null || qualityBucket(row) === quality;
}

// ─── One-tap results (every file of every movie as a direct button) ───

/** One file button on the search results page, in the order the user sees it. */
export interface MovieFileListItem<T extends MovieCatalogRow> {
  group: number;
  row: T;
}

/**
 * Flatten search groups into one file list: franchise parts in part order (Baaghi → 2 → 3),
 * other movies in search order, and inside each movie the files sorted by quality,
 * language and size. Used to show every file at once instead of quality → language steps.
 */
export function flattenMovieFiles<T extends MovieCatalogRow>(
  groups: MovieGroup<T>[],
): MovieFileListItem<T>[] {
  const out: MovieFileListItem<T>[] = [];
  for (const entry of buildMovieEntries(groups)) {
    const order = entry.kind === "movie" ? [entry.group] : entry.groups;
    for (const gi of order) for (const row of groups[gi].files) out.push({ group: gi, row });
  }
  return out;
}

function shortSize(bytes: number | null | undefined): string | null {
  if (!bytes || bytes <= 0) return null;
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)}GB`;
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)}MB`;
  return `${Math.max(1, Math.round(bytes / 1024))}KB`;
}

/** Size · language · quality for one file ("📁 2.50GB · Hindi · 1080p"); unknown parts are left out. */
export function movieFileDetail(row: MovieCatalogRow): string {
  const bits: string[] = [];
  const size = shortSize(row.file_size);
  if (size) bits.push(size);
  const langs = movieLanguages(row).filter((l) => l !== "Unknown");
  if (langs.length) bits.push(langs.join("+"));
  const q = qualityBucket(row);
  if (q !== "Other") bits.push(q);
  else if (row.quality?.trim()) bits.push(row.quality.trim().slice(0, 10));
  return `📁 ${bits.length ? bits.join(" · ") : "File"}`;
}

/** Short button under the detail list: "#3 · 1080p" (number matches the list above). */
export function movieFileButtonText(n: number, row: MovieCatalogRow): string {
  const q = qualityBucket(row);
  const tag = q !== "Other" ? q : row.quality?.trim().slice(0, 8) || "File";
  return `#${n} · ${tag}`;
}

/** Button colour: 1080p and up green, everything else blue. */
export function movieFileButtonStyle(row: MovieCatalogRow): "success" | "primary" {
  const q = qualityBucket(row);
  return q === "1080p" || q === "1440p" || q === "4K" ? "success" : "primary";
}
