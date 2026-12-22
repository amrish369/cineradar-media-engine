/**
 * Smart metadata parser for Telegram movie / web-series files.
 *
 * Handles promotional caption junk, forwarded footer text, uploader handles,
 * URLs, internal "db:<id>" markers and every common season/episode notation:
 *   S01E01 · S01 E01 · S02EP01 · S01E01-E08 · S01 EP 01-08 Combined
 *   S02 01-08 Combined · Season 2 Episode 4 · Complete Season
 */

export type ContentKind = "movie" | "series";

export interface SmartMeta {
  title: string;
  year: number | null;
  language: string | null;
  quality: string | null;
  kind: ContentKind;
  season: number | null;
  episode_start: number | null;
  episode_end: number | null;
  combined: boolean;
}

export const KNOWN_LANGUAGES = [
  "dual audio",
  "multi audio",
  "hindi",
  "english",
  "tamil",
  "telugu",
  "malayalam",
  "kannada",
  "punjabi",
  "bengali",
  "marathi",
  "gujarati",
  "korean",
  "japanese",
  "spanish",
  "urdu",
];

const QUALITY_TOKENS = [
  "2160p",
  "1440p",
  "1080p",
  "720p",
  "540p",
  "480p",
  "360p",
  "4k",
  "uhd",
  "hdr",
  "hdcam",
  "camrip",
  "predvd",
  "hd",
  "sd",
];

const PROMO_LINE =
  /(https?:\/\/|t\.me\/|www\.|@[A-Za-z0-9_]{3,}|\bjoin\b|\bjoin us\b|\bsubscribe\b|\bvisit\b|\bchannel\b|\bfollow\b|\btelegram\b|\bshare\b|\bpowered\s*by\b|\bupload(ed)?\s*by\b|\brequest\b|\bbackup\b|\bmovies?\s*group\b)/i;

const JUNK_TOKENS =
  /\b(bluray|blu-ray|webrip|web-dl|webdl|web|dl|hdrip|hdtv|dvdrip|dvdscr|brrip|bdrip|x264|x265|h264|h265|hevc|avc|10bit|8bit|aac|ac3|dts|ddp5[\s.]?1|dd5[\s.]?1|esub|esubs|msub|msubs|untouched|orig|original|print|hq|nf|amzn|hs|sonyliv|zee5|hotstar|jio|mx|netflix|prime|complete|combined|full|series|season|episode|ep|pahe|psa|yts|rarbg|mkv|mp4|avi|webm|dd|ddp|truehd|atmos|multi|subs?|hin|eng|tam|tel|mal|kan|hdhub4u?|filmy\s*men|filmyzilla|vegamovies|movieflix|migrated|re-archive|skymovieshd|katmovie\w*|9xmovies|bolly4u|worldfree4u|extramovies|tamilrockers|isaimini|cinevood|dvdplay|mkvcinemas)\b/gi;

const EMOJI = /[\p{Extended_Pictographic}\u{FE0F}\u{2190}-\u{21FF}\u{2600}-\u{27BF}]/gu;

/** Remove promo lines, links, handles, emojis and internal db ids from raw text. */
export function cleanRawText(raw: string): string {
  if (!raw) return "";
  const lines = String(raw)
    .replace(/\bdb:\s*\d+\b/gi, " ")
    .split(/[\r\n]+/)
    .map((l) => l.trim())
    .filter(Boolean);

  const kept: string[] = [];
  for (const line of lines) {
    const stripped = line.replace(EMOJI, " ").trim();
    if (!stripped) continue;
    if (PROMO_LINE.test(stripped)) {
      // The first line often mixes the title with a promo handle — keep the
      // part before the promo marker instead of dropping it completely.
      const head = stripped
        .split(
          /https?:\/\/|t\.me\/|www\.|@[A-Za-z0-9_]{3,}|\bjoin\b|\bvisit\b|\bpowered\s*by\b|\bupload(?:ed)?\s*by\b/i,
        )[0]
        .trim();
      if (kept.length === 0 && head.length >= 3) kept.push(head);
      continue;
    }
    kept.push(stripped);
  }
  return (kept.length ? kept.join(" ") : lines.join(" ").replace(EMOJI, " "))
    .replace(/\s+/g, " ")
    .trim();
}

interface SeriesHit {
  season: number | null;
  ep_start: number | null;
  ep_end: number | null;
  combined: boolean;
  consumed: string[];
}

function detectSeries(text: string): SeriesHit | null {
  const t = text;
  const combinedWord = /\b(combined|complete|full\s*season|all\s*episodes?|batch)\b/i.test(t);

  const patterns: Array<{ re: RegExp; map: (m: RegExpMatchArray) => SeriesHit }> = [
    // S01 E01 04 / S01 EP 01 04 — space-separated episode range (no dash)
    {
      re: /\bS\s*(\d{1,2})\s*[.\-_ ]*\s*(?:E|EP|EPS|EPISODE)\s*(\d{1,3})\s+(\d{1,3})\b/i,
      map: (m) => ({
        season: +m[1],
        ep_start: +m[2],
        ep_end: +m[3],
        combined: true,
        consumed: [m[0]],
      }),
    },
    // E05 10 / EP 01 04 — episode range without season and without dash
    {
      re: /\b(?:E|EP|EPS|EPISODE)\s*(\d{1,3})\s+(\d{1,3})\b/i,
      map: (m) => ({
        season: null,
        ep_start: +m[1],
        ep_end: +m[2],
        combined: true,
        consumed: [m[0]],
      }),
    },
    // S01E01-E08 / S01 EP 01 - 08 / S02EP01 / S01 E01
    {
      re: /\bS\s*(\d{1,2})\s*[.\-_ ]*\s*(?:E|EP|EPS|EPISODE)\s*(\d{1,3})\s*(?:[-–—]|\s+to\s+)\s*(?:E|EP|EPISODE)?\s*(\d{1,3})\b/i,
      map: (m) => ({
        season: +m[1],
        ep_start: +m[2],
        ep_end: +m[3],
        combined: true,
        consumed: [m[0]],
      }),
    },
    {
      re: /\bS\s*(\d{1,2})\s*[.\-_ ]*\s*(?:E|EP|EPS|EPISODE)\s*(\d{1,3})\b/i,
      map: (m) => ({
        season: +m[1],
        ep_start: +m[2],
        ep_end: +m[2],
        combined: combinedWord,
        consumed: [m[0]],
      }),
    },
    // E01-E08 / EP 01-08 (no season)
    {
      re: /\b(?:E|EP|EPS|EPISODES?)\s*(\d{1,3})\s*(?:[-–—]|\s+to\s+)\s*(?:E|EP)?\s*(\d{1,3})\b/i,
      map: (m) => ({
        season: null,
        ep_start: +m[1],
        ep_end: +m[2],
        combined: true,
        consumed: [m[0]],
      }),
    },
    // Season 2 Episode 4 / Season 02 Ep 4-8
    {
      re: /\bSeason\s*(\d{1,2})\s*(?:[-–—:]|\s)*\s*(?:Episode|Ep|E)\s*(\d{1,3})(?:\s*(?:[-–—]|\s+to\s+)\s*(?:Episode|Ep|E)?\s*(\d{1,3}))?\b/i,
      map: (m) => ({
        season: +m[1],
        ep_start: +m[2],
        ep_end: m[3] ? +m[3] : +m[2],
        combined: !!m[3] || combinedWord,
        consumed: [m[0]],
      }),
    },
    // S02 01-08 Combined
    {
      re: /\bS\s*(\d{1,2})\s+(\d{1,3})\s*(?:[-–—]|\s+to\s+)\s*(\d{1,3})\b/i,
      map: (m) => ({
        season: +m[1],
        ep_start: +m[2],
        ep_end: +m[3],
        combined: true,
        consumed: [m[0]],
      }),
    },
    // Single episode without a season: "Episode 5" / "EP 05" / "E05"
    {
      re: /\b(?:EPISODE|EP)\s*[.\-_]?\s*(\d{1,3})\b|\bE(\d{2,3})\b/i,
      map: (m) => {
        const episode = +(m[1] ?? m[2]);
        return {
          season: null,
          ep_start: episode,
          ep_end: episode,
          combined: false,
          consumed: [m[0]],
        };
      },
    },
    // Complete Season 2 / Season 2 Complete / S02 Complete
    {
      re: /\b(?:complete\s*)?season\s*(\d{1,2})\b(?:\s*(?:complete|combined))?/i,
      map: (m) => ({
        season: +m[1],
        ep_start: null,
        ep_end: null,
        combined: true,
        consumed: [m[0]],
      }),
    },
    {
      re: /\bS\s*(\d{1,2})\b(?=\s*(?:complete|combined|\b))/i,
      map: (m) => ({
        season: +m[1],
        ep_start: null,
        ep_end: null,
        combined: combinedWord,
        consumed: [m[0]],
      }),
    },
  ];

  for (const p of patterns) {
    const m = t.match(p.re);
    if (m) {
      const hit = p.map(m);
      if (hit.season !== null && (hit.season < 0 || hit.season > 60)) continue;
      if (hit.ep_start !== null && hit.ep_end !== null && hit.ep_end < hit.ep_start) continue;
      if (hit.ep_end !== null && hit.ep_start !== null && hit.ep_end - hit.ep_start > 200) continue;
      return hit;
    }
  }
  return null;
}

function detectQuality(text: string): { quality: string | null; consumed: string | null } {
  for (const q of QUALITY_TOKENS) {
    const re = new RegExp(`\\b${q}\\b`, "i");
    const m = text.match(re);
    if (m) {
      const low = q.toLowerCase();
      const quality =
        low === "4k" || low === "uhd"
          ? "4K"
          : low === "hdr"
            ? "HDR"
            : low === "hd"
              ? "HD"
              : low === "sd"
                ? "SD"
                : low === "hdcam"
                  ? "HDCAM"
                  : low === "camrip"
                    ? "CAMRip"
                    : low === "predvd"
                      ? "PreDVD"
                      : low;
      return { quality, consumed: m[0] };
    }
  }
  return { quality: null, consumed: null };
}

function detectLanguage(text: string): { language: string | null; consumed: string | null } {
  for (const lang of [...KNOWN_LANGUAGES].sort((a, b) => b.length - a.length)) {
    const re = new RegExp(`\\b${lang}\\b`, "i");
    const m = text.match(re);
    if (m) {
      const language = lang.replace(/\b\w/g, (c) => c.toUpperCase());
      return { language, consumed: m[0] };
    }
  }
  return { language: null, consumed: null };
}

function cleanTitleText(s: string): string {
  return s
    .replace(/\[[^\]]*\]|\{[^}]*\}/g, " ")
    .replace(/\((?!\s*(?:19|20)\d{2}\s*\))[^)]*\)/g, " ")
    .replace(JUNK_TOKENS, " ")
    .replace(/[._]+/g, " ")
    .replace(/[|@#~*+]+/g, " ")
    .replace(/\s*[-–—:,]+\s*$/g, " ")
    .replace(/^\s*[-–—:,]+\s*/g, " ")
    .replace(/\bN\/A\b/gi, " ")
    .replace(
      /\b(?:\w+(?:movies?hd|moviez|flix|hub|4u|rockers)|(?:movies?hd|moviez|hdhub|filmy)\w*)\b/gi,
      " ",
    )
    .replace(/\bx\d{1,4}\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\s+[57]\s+1\b/g, " ")
    .replace(/(?:\s+(?:x\d+|[a-z]))+$/i, "")
    .replace(/\s+/g, " ")
    .replace(/[-–—:,|]+$/, "")
    .trim();
}

/** Parse a caption / filename into structured metadata. */
export function parseSmart(raw: string, fileName?: string | null): SmartMeta {
  const source = cleanRawText(raw) || cleanRawText(fileName || "");
  let s = source.replace(/\.(mkv|mp4|avi|webm|mov|m4v)\b/gi, " ");

  const series = detectSeries(s);
  if (series) for (const c of series.consumed) s = s.replace(c, " ");

  const yearM = s.match(/\b(19\d{2}|20\d{2})\b/);
  const year = yearM ? Number(yearM[0]) : null;
  if (yearM) s = s.replace(yearM[0], " ");

  const q = detectQuality(s);
  if (q.consumed) s = s.replace(q.consumed, " ");

  const l = detectLanguage(s);
  if (l.consumed) s = s.replace(l.consumed, " ");

  let title = cleanTitleText(s);
  if (title.length < 2 && fileName) {
    title = cleanTitleText(cleanRawText(fileName).replace(/\.(mkv|mp4|avi|webm|mov|m4v)\b/gi, " "));
  }

  return {
    title,
    year,
    language: l.language,
    quality: q.quality,
    kind: series ? "series" : "movie",
    season: series?.season ?? null,
    episode_start: series?.ep_start ?? null,
    episode_end: series?.ep_end ?? null,
    combined: !!series?.combined,
  };
}

export interface CaptionSource {
  title: string;
  year?: number | null;
  language?: string | null;
  quality?: string | null;
  content_kind?: string | null;
  season?: number | null;
  episode_start?: number | null;
  episode_end?: number | null;
  is_combined?: boolean | null;
  file_size?: number | null;
}

export interface SeriesCatalogRow {
  id: number;
  title: string;
  year?: number | null;
  language?: string | null;
  quality?: string | null;
  file_size?: number | null;
  media_type?: string | null;
  type?: string | null;
  tmdb_id?: number | null;
}

export interface SeriesCatalogEntry<T extends SeriesCatalogRow = SeriesCatalogRow> {
  row: T;
  title: string;
  season: number | null;
  episode_start: number | null;
  episode_end: number | null;
  combined: boolean;
}

export interface SeriesCatalogGroup<T extends SeriesCatalogRow = SeriesCatalogRow> {
  key: string;
  title: string;
  year: number | null;
  tmdb_id: number | null;
  files: SeriesCatalogEntry<T>[];
}

function isExplicitMovie(row: SeriesCatalogRow): boolean {
  return /^movie$/i.test(`${row.media_type || ""}`.trim());
}

/** Release/encode tags that leak into series names ("Panchayat S03 DS4K SDR", "Panchayat TVF"). */
const SERIES_NAME_NOISE =
  /^(?:sdr|hdr\d*|dv|dovi|webri?p?|webri|web|tvf|opus|av1|aac\d*|ddp?\d*|eac3|ac3|atmos|10bi?t?|8bi?t?|hevc|x26[45]|h26[45]|nf|amzn|zee5|sonyliv|jiocinema|jc|hs|dsnp|mx|org|rip|hq|esubs?|msubs?|dual|multi|audio|uncut|proper|repack)$/i;

/** Release sites / uploader channels that get prepended or appended to file names. */
const UPLOADER_TAGS =
  /^(?:mkvcinemas?|mkvking|mkvhub|hdhub\w*|vegamovies|katmoviehd|moviesmod|filmyzilla|filmywap|pahe|psa|tamilblasters|tamilmv|bollyflix|moviesflix|extramovies|skymovieshd|mlwbd|cinevood|telly|desire)$/i;

/**
 * Cut a parsed series name at the first token that is clearly not part of the show name:
 * a stray season tag (S02), a release tag (DS4K, AAC5, 10Bi, TVF) or anything after it.
 * Returns the season number when a stray "S02" tag is found.
 */
export function seriesCoreTitle(title: string): { title: string; season: number | null } {
  const words = title.split(/\s+/).filter(Boolean);
  let season: number | null = null;
  for (let i = 1; i < words.length; i++) {
    const w = words[i].replace(/[^\p{L}\p{N}]/gu, "");
    const seasonTag = /^s(\d{1,2})$/i.exec(w);
    const mixed = /\d/.test(w) && /\p{L}/u.test(w);
    // Uploader/site tags: "mkvCinema", "iBOMMA" (lowercase then uppercase) or a known release site.
    const uploaderTag = /^\p{Ll}+\p{Lu}/u.test(w) || UPLOADER_TAGS.test(w);
    if (seasonTag || mixed || uploaderTag || SERIES_NAME_NOISE.test(w)) {
      if (seasonTag) season = Number(seasonTag[1]);
      return { title: words.slice(0, i).join(" "), season };
    }
  }
  return { title, season };
}

/** Parse one stored file's series identity and episode range. */
export function parseSeriesCatalogFile<T extends SeriesCatalogRow>(
  row: T,
): SeriesCatalogEntry<T> | null {
  const raw = parseSmart(row.title);
  const core = seriesCoreTitle(raw.title);
  const parsed = { ...raw, title: core.title, season: raw.season ?? core.season };
  const isTv = /^(tv|tv\s*show|series|web\s*series)$/i.test(
    `${row.media_type || row.type || ""}`.trim(),
  );
  if (parsed.kind !== "series" && !isTv) return null;
  // "Star Wars Episode 4" style movie titles: a TMDB movie match without a season tag is not a series file.
  if (isExplicitMovie(row) && parsed.season === null) return null;
  if (parsed.title.length < 2) return null;
  return {
    row,
    title: parsed.title,
    season: parsed.season,
    episode_start: parsed.episode_start,
    episode_end: parsed.episode_end,
    combined: parsed.combined,
  };
}

export function normalizeSeriesName(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/**
 * Episode files uploaded without a season number ("Show E05") belong to Season 1
 * when the series has no other season; otherwise they stay untagged for an admin.
 */
export function inferMissingSeasons<T extends SeriesCatalogRow>(
  entries: SeriesCatalogEntry<T>[],
): SeriesCatalogEntry<T>[] {
  const knownSeasons = new Set(
    entries.map((entry) => entry.season).filter((season): season is number => season !== null),
  );
  const onlySeasonOne = knownSeasons.size === 0 || (knownSeasons.size === 1 && knownSeasons.has(1));
  if (!onlySeasonOne) return entries;
  return entries.map((entry) =>
    entry.season === null && entry.episode_start !== null ? { ...entry, season: 1 } : entry,
  );
}

/** Group the indexed catalog by series name and year without loading any other rows. */
export function groupSeriesCatalog<T extends SeriesCatalogRow>(rows: T[]): SeriesCatalogGroup<T>[] {
  const groups = new Map<string, SeriesCatalogGroup<T>>();
  for (const row of rows) {
    const entry = parseSeriesCatalogFile(row);
    if (!entry) continue;
    const normalized = normalizeSeriesName(entry.title);
    const year = row.year ?? null;
    const key = `${normalized}|${year ?? "?"}`;
    let group = groups.get(key);
    if (!group) {
      group = { key, title: entry.title, year, tmdb_id: row.tmdb_id ?? null, files: [] };
      groups.set(key, group);
    } else if (!group.tmdb_id && row.tmdb_id) {
      group.tmdb_id = row.tmdb_id;
    }
    group.files.push(entry);
  }

  // One show is often stored under several years (upload year, wrong TMDB match) or a
  // shared TMDB id with slightly different names: fold those into one group. Same-name
  // groups stay apart only when they carry two different TMDB ids (a remake, say).
  const all = [...groups.values()].sort((a, b) => b.files.length - a.files.length);
  const merged = new Set<SeriesCatalogGroup<T>>();
  for (const group of all) {
    if (merged.has(group)) continue;
    const name = normalizeSeriesName(group.title);
    const target = all.find(
      (other) =>
        other !== group &&
        !merged.has(other) &&
        ((group.tmdb_id !== null && other.tmdb_id === group.tmdb_id) ||
          (normalizeSeriesName(other.title) === name &&
            (group.tmdb_id === null || other.tmdb_id === null || group.tmdb_id === other.tmdb_id))),
    );
    if (!target) continue;
    target.files.push(...group.files);
    if (!target.tmdb_id && group.tmdb_id) target.tmdb_id = group.tmdb_id;
    // Show the first-aired year: the earliest year any file of the show carries.
    if (group.year !== null && (target.year === null || group.year < target.year))
      target.year = group.year;
    merged.add(group);
  }

  return all
    .filter((group) => !merged.has(group))
    .map((group) => ({ ...group, files: sortSeriesEntries(inferMissingSeasons(group.files)) }))
    .sort((a, b) => b.files.length - a.files.length || a.title.localeCompare(b.title));
}

/** Natural season/episode order; complete/combined files appear before individual episodes. */
export function sortSeriesEntries<T extends SeriesCatalogRow>(
  entries: SeriesCatalogEntry<T>[],
): SeriesCatalogEntry<T>[] {
  return [...entries].sort((a, b) => {
    const seasonOrder =
      (a.season ?? Number.MAX_SAFE_INTEGER) - (b.season ?? Number.MAX_SAFE_INTEGER);
    if (seasonOrder) return seasonOrder;
    if (a.combined !== b.combined) return a.combined ? -1 : 1;
    const episodeOrder =
      (a.episode_start ?? Number.MAX_SAFE_INTEGER) - (b.episode_start ?? Number.MAX_SAFE_INTEGER);
    if (episodeOrder) return episodeOrder;
    const endOrder =
      (a.episode_end ?? Number.MAX_SAFE_INTEGER) - (b.episode_end ?? Number.MAX_SAFE_INTEGER);
    if (endOrder) return endOrder;
    return a.row.id - b.row.id;
  });
}

/** Episode numbers represented by individual or ranged files in a season. */
export function coveredSeriesEpisodes<T extends SeriesCatalogRow>(
  entries: SeriesCatalogEntry<T>[],
): number[] {
  const covered = new Set<number>();
  for (const entry of entries) {
    if (entry.episode_start === null || entry.episode_end === null) continue;
    for (let episode = entry.episode_start; episode <= entry.episode_end; episode++)
      covered.add(episode);
  }
  return [...covered].sort((a, b) => a - b);
}

/** Missing TMDB episode numbers; an explicitly complete season file covers the full season. */
export function missingSeriesEpisodes<T extends SeriesCatalogRow>(
  expectedNumbers: number[],
  entries: SeriesCatalogEntry<T>[],
): number[] {
  if (entries.some((entry) => entry.combined && entry.episode_start === null)) return [];
  const covered = new Set(coveredSeriesEpisodes(entries));
  return [...new Set(expectedNumbers)]
    .sort((a, b) => a - b)
    .filter((episode) => !covered.has(episode));
}

/** Choose one best-quality file per episode for a one-tap season delivery. */
export function chooseSeriesDeliveryEntries<T extends SeriesCatalogRow>(
  entries: SeriesCatalogEntry<T>[],
  requestedQuality: string,
): SeriesCatalogEntry<T>[] {
  const qualityOf = (entry: SeriesCatalogEntry<T>) => {
    const raw = entry.row.quality || parseSmart(entry.row.title).quality || "";
    const q = raw.toLowerCase().replace(/\s+/g, "");
    if (/2160|4k|uhd/.test(q)) return "4k";
    if (/1440|2k/.test(q)) return "2k";
    if (/1080/.test(q)) return "1080p";
    if (/720/.test(q)) return "720p";
    if (/540/.test(q)) return "540p";
    if (/480/.test(q)) return "480p";
    if (/360/.test(q)) return "360p";
    return raw.toLowerCase().replace(/[^a-z0-9]/g, "") || "other";
  };
  const requested = requestedQuality.toLowerCase().replace(/[^a-z0-9]/g, "");
  const candidates = entries.filter(
    (entry) => requested === "all" || qualityOf(entry) === requested,
  );
  if (!candidates.length) return [];

  const rank = (entry: SeriesCatalogEntry<T>) => {
    const quality = qualityOf(entry);
    const qualityRank = ["4k", "2k", "1080p", "720p", "540p", "480p", "360p"].indexOf(quality);
    const languageRank = /hindi|dual|multi/i.test(entry.row.language || "") ? 0 : 1;
    return [qualityRank < 0 ? 99 : qualityRank, languageRank, entry.row.id] as const;
  };
  const bestFirst = (a: SeriesCatalogEntry<T>, b: SeriesCatalogEntry<T>) => {
    const ar = rank(a),
      br = rank(b);
    return ar[0] - br[0] || ar[1] - br[1] || ar[2] - br[2];
  };
  const individuals = candidates.filter(
    (entry) =>
      !entry.combined && entry.episode_start !== null && entry.episode_start === entry.episode_end,
  );
  if (individuals.length) {
    const byEpisode = new Map<number, SeriesCatalogEntry<T>>();
    for (const entry of individuals) {
      const episode = entry.episode_start;
      if (episode === null) continue;
      const previous = byEpisode.get(episode);
      if (!previous || bestFirst(entry, previous) < 0) byEpisode.set(episode, entry);
    }
    return [...byEpisode.values()].sort((a, b) => (a.episode_start ?? 0) - (b.episode_start ?? 0));
  }

  const combined = candidates.filter((entry) => entry.combined);
  if (combined.length) {
    const byRange = new Map<string, SeriesCatalogEntry<T>>();
    for (const entry of combined) {
      const range =
        entry.episode_start === null ? "full" : `${entry.episode_start}-${entry.episode_end}`;
      const previous = byRange.get(range);
      if (!previous || bestFirst(entry, previous) < 0) byRange.set(range, entry);
    }
    return sortSeriesEntries([...byRange.values()]);
  }

  const best = candidates.slice().sort(bestFirst)[0];
  return best ? [best] : [];
}

function fmtSize(bytes?: number | null): string | null {
  if (!bytes || bytes <= 0) return null;
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(0)} MB`;
  return `${(bytes / 1024).toFixed(0)} KB`;
}

/** Compact tag for buttons / storage captions, e.g. "S01E01-E04 Combined". */
export function seriesTag(m: CaptionSource): string | null {
  const season = m.season ?? null;
  const epS = m.episode_start ?? null;
  const epE = m.episode_end ?? null;
  if (m.content_kind !== "series" && !season && !epS) return null;
  if (!season && !epS) return null;
  const pad = (n: number) => String(n).padStart(2, "0");
  const s = season ? `S${pad(season)}` : "";
  if (epS && epE && epE > epS) {
    return `${s}E${pad(epS)}-E${pad(epE)}${m.is_combined ? " Combined" : ""}`.trim();
  }
  if (epS) return `${s}E${pad(epS)}`;
  return `${s}${m.is_combined ? " Combined" : ""}`.trim();
}

/** Extract a series tag ("S01E01", "S01E01-E08 Combined", "S02 Combined") from raw text. */
export function seriesTagFromText(text: string | null | undefined): string | null {
  if (!text) return null;
  const s = parseSmart(text);
  if (s.kind !== "series") return null;
  return seriesTag({
    title: s.title,
    content_kind: "series",
    season: s.season,
    episode_start: s.episode_start,
    episode_end: s.episode_end,
    is_combined: s.combined,
  });
}

/** Append the series tag from `source` to a (TMDB) base title, unless already present. */
export function withSeriesTag(baseTitle: string, source: string | null | undefined): string {
  const tag = seriesTagFromText(source);
  if (!tag) return baseTitle;
  if (baseTitle.toLowerCase().includes(tag.toLowerCase())) return baseTitle;
  return `${baseTitle} ${tag}`;
}

/** Human label for the season/episode part, e.g. "Season 1 · Episode 01-08 (Combined)". */
export function episodeLabel(m: CaptionSource): string | null {
  const season = m.season ?? null;
  const epS = m.episode_start ?? null;
  const epE = m.episode_end ?? null;
  if (m.content_kind !== "series" && !season && !epS) return null;
  if (!season && !epS) return null;
  const pad = (n: number) => String(n).padStart(2, "0");
  const parts: string[] = [];
  if (season) parts.push(`Season ${season}`);
  if (epS && epE && epE > epS) parts.push(`Episode ${pad(epS)}-${pad(epE)}`);
  else if (epS) parts.push(`Episode ${pad(epS)}`);
  else parts.push("Complete");
  let s = parts.join(" · ");
  if (m.is_combined && epS) s += ` (Combined)`;
  return s;
}

/**
 * User-facing caption built purely from cleaned metadata.
 * Never contains db ids, links, handles or promotional text.
 */
export function buildUserCaption(
  m: CaptionSource,
  opts: { escape?: (s: string) => string; footer?: string | null } = {},
): string {
  const esc = opts.escape ?? ((x: string) => x);
  const lines: string[] = [];
  lines.push(`🎬 ${esc(m.title)}${m.year ? ` (${m.year})` : ""}`);
  const ep = episodeLabel(m);
  if (ep) lines.push(`📺 ${esc(ep)}`);
  const bits = [
    m.language ? `🌐 ${esc(m.language)}` : null,
    m.quality ? `🎞️ ${esc(m.quality)}` : null,
    fmtSize(m.file_size) ? `💾 ${fmtSize(m.file_size)}` : null,
  ].filter(Boolean);
  if (bits.length) lines.push(bits.join(" | "));
  if (opts.footer) lines.push("", opts.footer);
  return lines.join("\n");
}

// ── Catalog repair ─────────────────────────────────────────────

export interface SeriesFixInput extends SeriesCatalogRow {
  original_title?: string | null;
}

export interface SeriesFixPlan {
  /** ok = already clean, fix = safe automatic patch, manual = admin must edit, skip = not a series */
  action: "ok" | "fix" | "manual" | "skip";
  patch: {
    title?: string;
    media_type?: string;
    quality?: string;
    language?: string;
    year?: number;
  } | null;
  reason: string | null;
}

/**
 * Decide how to repair one stored file so search, season grouping and delivery read
 * a canonical "Name S01E05" / "Name S01 Combined" title.
 * `siblingSeasons` lists the season numbers already indexed for the same show; it lets an
 * episode without a season number be placed in Season 1 only when no other season exists.
 */
export function planSeriesFix(row: SeriesFixInput, siblingSeasons: number[] = []): SeriesFixPlan {
  const parsed = parseSmart(row.title);
  const markedTv = /^(tv|tv\s*show|series|web\s*series)$/i.test(
    `${row.media_type || row.type || ""}`.trim(),
  );
  if (parsed.kind === "series" && parsed.season === null && isExplicitMovie(row)) {
    return { action: "skip", patch: null, reason: null };
  }
  if (parsed.kind !== "series") {
    return markedTv
      ? { action: "manual", patch: null, reason: "TV file hai par season/episode tag nahi mila" }
      : { action: "skip", patch: null, reason: null };
  }
  if (parsed.title.length < 2) {
    return { action: "manual", patch: null, reason: "Series ka naam samajh nahi aaya" };
  }

  let season = parsed.season;
  if (season === null) {
    if (parsed.episode_start === null) {
      return { action: "manual", patch: null, reason: "Season number missing" };
    }
    const others = siblingSeasons.filter((value) => value !== 1);
    if (others.length) {
      return {
        action: "manual",
        patch: null,
        reason: "Season number missing (series ke kai seasons hain)",
      };
    }
    season = 1;
  }

  const tag = seriesTag({
    title: parsed.title,
    content_kind: "series",
    season,
    episode_start: parsed.episode_start,
    episode_end: parsed.episode_end,
    is_combined: parsed.combined,
  });
  if (!tag) return { action: "manual", patch: null, reason: "Season/episode tag nahi ban paaya" };

  const patch: NonNullable<SeriesFixPlan["patch"]> = {};
  const canonical = `${parsed.title} ${tag}`;
  if (canonical !== row.title) patch.title = canonical;
  if (!markedTv) patch.media_type = "TV";
  if (!row.quality && parsed.quality) patch.quality = parsed.quality;
  if (!row.language && parsed.language) patch.language = parsed.language;
  if (!row.year && parsed.year) patch.year = parsed.year;

  return Object.keys(patch).length
    ? { action: "fix", patch, reason: null }
    : { action: "ok", patch: null, reason: null };
}

export interface UploadIdentity {
  /** True when the upload is clearly a web-series file (has a season tag or is a combined pack). */
  isSeries: boolean;
  /** Clean show name for TMDB lookups ("Mirzapur" from "Mirzapur DS4K AAC5 S01 Combined"). */
  seriesTitle: string | null;
  season: number | null;
  episode_start: number | null;
  episode_end: number | null;
  combined: boolean;
}

/**
 * Decide whether an uploaded file is a web series before TMDB is asked.
 * "Star Wars Episode 4" (episode number, no season, not combined) is left undecided (isSeries=false)
 * so the old movie+TV search still runs for it.
 */
export function uploadIdentity(name: string): UploadIdentity {
  const smart = parseSmart(name);
  const core = seriesCoreTitle(smart.title);
  const season = smart.season ?? core.season;
  const isSeries =
    smart.kind === "series" && (season !== null || smart.combined) && core.title.length >= 2;
  return {
    isSeries,
    seriesTitle: isSeries ? core.title : null,
    season,
    episode_start: smart.episode_start,
    episode_end: smart.episode_end,
    combined: smart.combined,
  };
}
