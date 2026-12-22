import Fuse from "fuse.js";
import type { MovieRow } from "./db.server";

// ── Normalization ──────────────────────────────────────────────
const QUALITY_TOKENS =
  /\b(480p|720p|1080p|2160p|4k|hd|hdrip|webrip|web-dl|bluray|brrip|dvdrip|hdcam|camrip|hevc|x264|x265|10bit)\b/gi;
const LANG_TOKENS =
  /\b(hindi|english|tamil|telugu|malayalam|kannada|punjabi|bengali|marathi|dual audio|multi audio|dual|multi)\b/gi;
const YEAR_TOKEN = /\b(19\d{2}|20\d{2})\b/g;
const EMOJI = /[\p{Emoji_Presentation}\p{Extended_Pictographic}]/gu;

/** Strong normalization for search comparison. */
export function normalizeTitle(input: string): string {
  if (!input) return "";
  let s = input.toLowerCase();
  s = s.replace(EMOJI, " ");
  s = s.replace(QUALITY_TOKENS, " ");
  s = s.replace(LANG_TOKENS, " ");
  s = s.replace(YEAR_TOKEN, " ");
  s = s.replace(/[^\p{L}\p{N}\s]/gu, " "); // strip punctuation
  s = s.replace(/\s+/g, " ").trim();
  return s;
}

/** Lighter normalization — preserves the whole title minus punctuation. */
export function lightNormalize(input: string): string {
  if (!input) return "";
  return input
    .toLowerCase()
    .replace(EMOJI, " ")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Roman-numeral / part-number aliases. */
const ROMAN: Array<[RegExp, string]> = [
  [/\bpart\s*(\d+)\b/gi, "$1"],
  [/\bchapter\s*(\d+)\b/gi, "$1"],
  [/\bii\b/gi, "2"],
  [/\biii\b/gi, "3"],
  [/\biv\b/gi, "4"],
  [/\bv\b/gi, "5"],
];

/** Auto-generate alias strings for a title. */
export function generateAliases(title: string, originalTitle?: string | null): string[] {
  const out = new Set<string>();
  const base = [title, originalTitle].filter(Boolean) as string[];
  for (const t of base) {
    const norm = normalizeTitle(t);
    if (norm) out.add(norm);
    // Remove subtitle after ":" or "-"
    const noSub = norm.split(/[:\-–—]/)[0].trim();
    if (noSub && noSub !== norm) out.add(noSub);
    // Roman -> digit rewrites
    let rewritten = norm;
    for (const [re, rep] of ROMAN) rewritten = rewritten.replace(re, rep);
    if (rewritten && rewritten !== norm) out.add(rewritten);
    // Drop "the "
    if (norm.startsWith("the ")) out.add(norm.slice(4));
    // Add compact form (no spaces)
    const compact = norm.replace(/\s+/g, "");
    if (compact.length >= 4) out.add(compact);
  }
  return [...out].filter((s) => s.length >= 2);
}

/** Build the search_text blob stored per row. */
export function buildSearchText(m: Partial<MovieRow>): string {
  const parts = [
    m.title,
    m.original_title,
    m.overview,
    m.genres,
    ...((m.aliases as string[] | null) ?? []),
  ]
    .filter(Boolean)
    .map((s) => String(s));
  return normalizeTitle(parts.join(" | "));
}

// ── Dynamic Fuse threshold ─────────────────────────────────────
export function dynamicThreshold(query: string): number {
  const len = query.trim().length;
  if (len <= 4) return 0.25;
  if (len <= 8) return 0.35;
  if (len <= 14) return 0.42;
  return 0.5;
}

// ── Multi-tier search ──────────────────────────────────────────
export interface SearchOptions {
  language?: string | null;
  quality?: string | null;
  year?: string | number | null;
  limit?: number;
}

function applyFilters(list: MovieRow[], opts: SearchOptions): MovieRow[] {
  return list.filter((m) => {
    if (opts.language) {
      const ml = (m.language || "").toLowerCase();
      const ol = opts.language.toLowerCase();
      const multi = /dual|multi/.test(ml) || !ml;
      if (ml !== ol && !(multi && ol === "hindi")) return false;
    }
    if (opts.quality && (m.quality || "").toLowerCase() !== opts.quality.toLowerCase())
      return false;
    if (opts.year && String(m.year) !== String(opts.year)) return false;
    return true;
  });
}

/** Multi-tier search: exact → normalized → alias → fuzzy → partial. */
export function smartSearch(
  list: MovieRow[],
  rawQuery: string,
  opts: SearchOptions = {},
): MovieRow[] {
  const limit = opts.limit ?? 50;
  const q = rawQuery.trim();
  if (!q) return [];
  const qNorm = normalizeTitle(q);
  const qLight = lightNormalize(q);
  const filtered = applyFilters(list, opts);
  // Assign a relevance score to every candidate (lower = better, Fuse-style).
  const scoreMap = new Map<number, number>();
  const consider = (m: MovieRow, s: number) => {
    const prev = scoreMap.get(m.id);
    if (prev === undefined || s < prev) scoreMap.set(m.id, s);
  };

  // Tier 1 — exact title (case-insensitive): score 0.
  for (const m of filtered) {
    if (m.title.toLowerCase() === q.toLowerCase()) consider(m, 0);
  }
  // Tier 2 — normalized title / original_title exact: 0.05.
  for (const m of filtered) {
    if (normalizeTitle(m.title) === qNorm) consider(m, 0.05);
    else if (m.original_title && normalizeTitle(m.original_title) === qNorm) consider(m, 0.08);
  }
  // Tier 3 — alias match: 0.12.
  for (const m of filtered) {
    const aliases: string[] = (m.aliases as string[] | null) ?? [];
    if (aliases.some((a) => a === qNorm || a === qLight)) consider(m, 0.12);
  }
  // Tier 4 — substring: 0.2.
  for (const m of filtered) {
    const t = normalizeTitle(m.title);
    const orig = normalizeTitle(m.original_title || "");
    if (t.includes(qNorm) || orig.includes(qNorm)) consider(m, 0.2);
  }
  // Tier 4b — space-insensitive substring ("spiderman" ↔ "spider man"): 0.2.
  const cq = qNorm.replace(/\s+/g, "");
  if (cq.length >= 3) {
    for (const m of filtered) {
      const ct = normalizeTitle(m.title).replace(/\s+/g, "");
      const co = normalizeTitle(m.original_title || "").replace(/\s+/g, "");
      if (ct.includes(cq) || (co && co.includes(cq))) consider(m, 0.2);
    }
  }
  // Tier 5 — Fuse fuzzy with proper config (includeScore, shouldSort, distance).
  const fuse = new Fuse(filtered, {
    keys: [
      { name: "title", weight: 0.6 },
      { name: "original_title", weight: 0.2 },
      { name: "aliases", weight: 0.2 },
    ],
    threshold: dynamicThreshold(qNorm || q),
    distance: 100,
    ignoreLocation: true,
    minMatchCharLength: Math.min(3, Math.max(2, Math.floor(qNorm.length / 3))),
    includeScore: true,
    shouldSort: true,
    isCaseSensitive: false,
  });
  for (const r of fuse.search(qNorm || q)) {
    if ((r.score ?? 1) > 0.3) continue; // drop weak/unrelated fuzzy hits
    // Offset fuzzy scores so exact/normalized/alias hits win.
    consider(r.item, 0.25 + (r.score ?? 0.5));
  }

  if (scoreMap.size === 0) return [];
  const scored = [...scoreMap.entries()]
    .map(([id, s]) => ({ movie: filtered.find((m) => m.id === id)!, score: s }))
    .filter((x) => x.movie);

  // Sort by score (lower = better).
  scored.sort((a, b) => a.score - b.score);

  // Franchise lock: agar koi strong match (exact / normalized / alias / substring) hai,
  // to usi naam ki saari files + uske sequels/parts (Dhamaal, Dhamaal 2, Dhamaal 3)
  // dikhao — lekin bilkul alag movies nahi.
  const strong = scored.filter((x) => x.score <= 0.2);
  if (strong.length > 0) {
    // Base name = jo user ne search kiya (agar wo strong match ka prefix hai),
    // warna best match ka title.
    const bestTitle = normalizeTitle(strong[0].movie.title);
    const compact = (s: string) => s.replace(/\s+/g, "");
    const base = qNorm && compact(bestTitle).startsWith(compact(qNorm)) ? qNorm : bestTitle;
    const cBase = compact(base);

    const belongs = (m: MovieRow) => {
      const cands = [normalizeTitle(m.title), normalizeTitle(m.original_title || "")]
        .filter(Boolean)
        .map(compact);
      return cands.some((c) => {
        if (c === cBase) return true;
        if (!c.startsWith(cBase)) return false;
        // Sequel / part suffix: "dhamaal2", "dhamaal3", "spidermannowayhome"
        return c.length > cBase.length;
      });
    };

    const family = scored.filter((x) => belongs(x.movie));
    const pick = family.length > 0 ? family : strong;
    // Exact query match sabse upar, phir score, phir year desc.
    pick.sort((a, b) => {
      const ae = compact(normalizeTitle(a.movie.title)) === cBase ? 0 : 1;
      const be = compact(normalizeTitle(b.movie.title)) === cBase ? 0 : 1;
      if (ae !== be) return ae - be;
      if (a.score !== b.score) return a.score - b.score;
      return (a.movie.year ?? 0) - (b.movie.year ?? 0);
    });
    return pick.slice(0, limit).map((x) => x.movie);
  }

  // Sirf fuzzy match mila — wahi lautao (bot iska fallback UI dikhata hai).
  return scored.slice(0, limit).map((x) => x.movie);
}

/** Fuzzy suggestions when smartSearch returns nothing. */
export function fuzzySuggest(list: MovieRow[], rawQuery: string, limit = 5): MovieRow[] {
  const qNorm = normalizeTitle(rawQuery);
  if (!qNorm) return [];
  const fuse = new Fuse(list, {
    keys: [
      { name: "title", weight: 0.5 },
      { name: "original_title", weight: 0.2 },
      { name: "aliases", weight: 0.3 },
    ],
    threshold: Math.min(0.45, dynamicThreshold(qNorm) + 0.05),
    ignoreLocation: true,
    minMatchCharLength: 2,
    includeScore: true,
  });
  return fuse
    .search(qNorm)
    .filter((r) => (r.score ?? 1) <= 0.3)
    .slice(0, limit)
    .map((r) => r.item);
}

// ── Dedupe + rank ──────────────────────────────────────────────
/**
 * Deduplicate by tmdb_id → imdb_id → normalized(title)+year, and
 * sort by: exact normalized title match, then year desc (newest first),
 * then original list order (which reflects search relevance / popularity).
 */
export function dedupeAndRank(
  list: MovieRow[],
  rawQuery: string,
  scores?: Map<number, number>,
): MovieRow[] {
  const qNorm = normalizeTitle(rawQuery);
  const seen = new Map<string, MovieRow>();
  const order = new Map<number, number>();
  list.forEach((m, i) => order.set(m.id, i));
  for (const m of list) {
    // Collapse duplicate movies by strong identity: TMDB id → IMDb id → normalized title.
    // For a given movie, keep the single best variant (verified / archived / better quality).
    const key = m.tmdb_id
      ? `t:${m.tmdb_id}`
      : m.imdb_id
        ? `i:${m.imdb_id}`
        : `n:${normalizeTitle(m.title)}`;
    const prev = seen.get(key);
    if (!prev) {
      seen.set(key, m);
      continue;
    }
    // Prefer verified → archived → better score → newer id.
    const scorePrev = scores?.get(prev.id) ?? 1;
    const scoreCur = scores?.get(m.id) ?? 1;
    const better =
      (m.tmdb_verified ? 1 : 0) - (prev.tmdb_verified ? 1 : 0) ||
      (m.storage_message_id ? 1 : 0) - (prev.storage_message_id ? 1 : 0) ||
      scorePrev - scoreCur ||
      m.id - prev.id;
    if (better > 0) seen.set(key, m);
  }
  const arr = [...seen.values()];
  arr.sort((a, b) => {
    if (scores) {
      const sa = scores.get(a.id) ?? 1;
      const sb = scores.get(b.id) ?? 1;
      if (sa !== sb) return sa - sb;
    }
    const ax = normalizeTitle(a.title) === qNorm ? 1 : 0;
    const bx = normalizeTitle(b.title) === qNorm ? 1 : 0;
    if (ax !== bx) return bx - ax;
    const ay = a.year ?? 0;
    const by = b.year ?? 0;
    if (ay !== by) return by - ay;
    return (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0);
  });
  return arr;
}

/** Convenience: is the top result an exact (normalized) title match with no other exact matches? */
export function isSingleExactMatch(list: MovieRow[], rawQuery: string): boolean {
  const qNorm = normalizeTitle(rawQuery);
  if (!qNorm || list.length === 0) return false;
  const exact = list.filter((m) => normalizeTitle(m.title) === qNorm);
  return exact.length === 1;
}
