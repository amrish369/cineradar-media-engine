import { TMDB_API_KEY, TMDB_BASE, TMDB_IMG } from "./config.server";

const LANG_MAP: Record<string, string> = {
  hi: "Hindi",
  ta: "Tamil",
  te: "Telugu",
  ml: "Malayalam",
  kn: "Kannada",
  pa: "Punjabi",
  bn: "Bengali",
  mr: "Marathi",
  en: "English",
};

/** Fields we read from TMDB responses (movie, TV, season, search page). All optional: TMDB omits freely. */
interface TmdbPerson {
  name?: string;
  job?: string;
  order?: number;
}
interface TmdbVideo {
  key?: string;
  site?: string;
  type?: string;
  name?: string;
  official?: boolean;
  iso_639_1?: string;
}
interface TmdbProvider {
  provider_name?: string;
}
interface TmdbItem {
  id: number;
  title?: string;
  name?: string;
  original_title?: string;
  original_name?: string;
  original_language?: string;
  overview?: string;
  release_date?: string;
  first_air_date?: string;
  air_date?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  popularity?: number;
  adult?: boolean;
  vote_average?: number;
  vote_count?: number;
  runtime?: number | null;
  episode_run_time?: number[];
  imdb_id?: string | null;
  number_of_seasons?: number;
  season_number?: number;
  episode_number?: number;
  episode_count?: number;
  genres?: { id?: number; name: string }[];
  created_by?: TmdbPerson[];
  credits?: { cast?: TmdbPerson[]; crew?: TmdbPerson[] };
  external_ids?: { imdb_id?: string | null };
  next_episode_to_air?: {
    air_date?: string;
    episode_number?: number;
    season_number?: number;
  } | null;
  seasons?: TmdbItem[];
  episodes?: TmdbItem[];
  videos?: { results?: TmdbVideo[] };
  recommendations?: { results?: TmdbItem[] };
  similar?: { results?: TmdbItem[] };
  "watch/providers"?: {
    results?: Record<string, { flatrate?: TmdbProvider[]; free?: TmdbProvider[] }>;
  };
}
interface TmdbPage {
  results?: TmdbItem[];
  total_pages?: number;
}
type TmdbParams = Record<string, string | number | boolean | null | undefined>;

async function tmdbGet<T>(endpoint: string, params: TmdbParams = {}): Promise<T | null> {
  const url = new URL(TMDB_BASE + endpoint);
  url.searchParams.set("api_key", TMDB_API_KEY());
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
  }
  try {
    const r = await fetch(url.toString(), { signal: AbortSignal.timeout(8000) });
    if (!r.ok) return null;
    return (await r.json()) as T;
  } catch (e) {
    console.error("[TMDB]", endpoint, (e as Error).message);
    return null;
  }
}

/** User searches only: uploads and verification always read TMDB fresh. */
const SEARCH_CACHE_MS = 10 * 60_000;
const SEARCH_CACHE_MAX = 500;
const searchCache = new Map<string, { at: number; data: unknown }>();

async function tmdbGetForSearch<T>(endpoint: string, params: TmdbParams): Promise<T | null> {
  const key = `${endpoint}?${JSON.stringify(params).toLowerCase()}`;
  const hit = searchCache.get(key);
  if (hit && Date.now() - hit.at < SEARCH_CACHE_MS) return hit.data as T;
  const data = await tmdbGet<T>(endpoint, params);
  // Failed calls (null) are not remembered, so the next search tries again.
  if (data !== null) {
    searchCache.delete(key);
    if (searchCache.size >= SEARCH_CACHE_MAX) {
      const oldest = searchCache.keys().next().value;
      if (oldest !== undefined) searchCache.delete(oldest);
    }
    searchCache.set(key, { at: Date.now(), data });
  }
  return data;
}

export interface TMDBDetail {
  Title: string;
  Year: string;
  Poster: string | null;
  Plot: string;
  imdbRating: string;
  Genre: string;
  Language: string;
  Director: string | null;
  _tmdbId: number;
  _releaseDate: string | null;
}

export async function tmdbSearchByTitle(title: string): Promise<TMDBDetail | null> {
  const data = await tmdbGetForSearch<TmdbPage>("/search/movie", {
    query: title,
    language: "en-US",
    include_adult: false,
    page: 1,
  });
  if (!data?.results?.length) return null;
  const top = data.results[0];
  const detail = await tmdbGetForSearch<TmdbItem>(`/movie/${top.id}`, {
    language: "en-US",
    append_to_response: "credits",
  });
  if (!detail) return null;
  const language =
    LANG_MAP[detail.original_language ?? ""] || detail.original_language?.toUpperCase() || "N/A";
  const genres = detail.genres?.map((g) => g.name).join(", ") || "N/A";
  const director = detail.credits?.crew?.find((c) => c.job === "Director")?.name || null;
  const poster = detail.poster_path ? `${TMDB_IMG}${detail.poster_path}` : null;
  return {
    Title: detail.title ?? "",
    Year: detail.release_date?.slice(0, 4) || "?",
    Poster: poster,
    Plot: detail.overview || "N/A",
    imdbRating: detail.vote_average ? detail.vote_average.toFixed(1) : "N/A",
    Genre: genres,
    Language: language,
    Director: director,
    _tmdbId: detail.id,
    _releaseDate: detail.release_date || null,
  };
}

// ── Verified metadata (movie or TV) ───────────────────────────
export interface VerifiedMetadata {
  media_type: "Movie" | "TV";
  tmdb_id: number;
  imdb_id: string | null;
  title: string;
  original_title: string;
  year: number | null;
  language: string;
  overview: string;
  genres: string;
  poster_url: string | null;
  backdrop_url: string | null;
  runtime: number | null;
  confidence: number; // 0..1
  release_date: string | null;
}

function scoreCandidate(query: string, candTitle: string, candOrig: string): number {
  const norm = (s: string) =>
    (s || "")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, " ")
      .replace(/\s+/g, " ")
      .trim();
  const q = norm(query);
  const a = norm(candTitle);
  const b = norm(candOrig);
  if (!q) return 0;
  if (a === q || b === q) return 1;
  if (a.startsWith(q) || b.startsWith(q)) return 0.9;
  if (a.includes(q) || b.includes(q)) return 0.75;
  // query contains the candidate title (query has extra junk words)
  if (a.length >= 4 && q.startsWith(a)) return 0.85;
  if (a.length >= 4 && q.includes(a)) return 0.7;
  // token overlap
  const qt = new Set(q.split(" ").filter((w) => w.length > 1));
  const at = new Set(a.split(/\s+/).filter((w) => w.length > 1));
  let overlap = 0;
  for (const w of qt) if (at.has(w)) overlap++;
  return qt.size ? (overlap / qt.size) * 0.6 : 0;
}

/** Full metadata for a specific TMDB movie id (admin-picked match). */
export async function tmdbDetailById(id: number): Promise<VerifiedMetadata | null> {
  const detail = await tmdbGet<TmdbItem>(`/movie/${id}`, {
    language: "en-US",
    append_to_response: "external_ids",
  });
  if (!detail) return null;
  const release = detail.release_date || null;
  const year = release ? Number(release.slice(0, 4)) : null;
  return {
    media_type: "Movie",
    tmdb_id: id,
    imdb_id: detail.external_ids?.imdb_id ?? detail.imdb_id ?? null,
    title: detail.title || detail.original_title || "",
    original_title: detail.original_title || "",
    year: Number.isFinite(year as number) ? (year as number) : null,
    language:
      LANG_MAP[detail.original_language ?? ""] || detail.original_language?.toUpperCase() || "N/A",
    overview: detail.overview || "",
    genres: detail.genres?.map((g) => g.name).join(", ") || "",
    poster_url: detail.poster_path ? `${TMDB_IMG}${detail.poster_path}` : null,
    backdrop_url: detail.backdrop_path
      ? `https://image.tmdb.org/t/p/w1280${detail.backdrop_path}`
      : null,
    runtime: detail.runtime ?? null,
    confidence: 1,
    release_date: release,
  };
}

/** Auto-verify: search movie + tv, pick the best confident match. */
/** Progressive fallback: drop trailing words until TMDB finds something. */
export async function tmdbVerify(
  query: string,
  yearHint?: number | null,
  opts: { only?: "Movie" | "TV" } = {},
): Promise<VerifiedMetadata | null> {
  const words = query.replace(/[._]+/g, " ").trim().split(/\s+/).filter(Boolean);
  for (let n = words.length; n >= 1 && n >= Math.min(words.length, 1); n--) {
    const q = words.slice(0, n).join(" ");
    if (n < words.length && q.length < 3) break;
    const r = await tmdbVerifyOnce(q, yearHint, opts.only);
    if (r) return r;
    if (words.length - n >= 3) break;
  }
  return null;
}

async function tmdbVerifyOnce(
  query: string,
  yearHint?: number | null,
  only?: "Movie" | "TV",
): Promise<VerifiedMetadata | null> {
  const cleaned = query.replace(/[._]+/g, " ").replace(/\s+/g, " ").trim();
  if (!cleaned) return null;

  const params: TmdbParams = { query: cleaned, language: "en-US", include_adult: false };
  if (yearHint) params.year = yearHint;

  const [movieRes, tvRes] = await Promise.all([
    only === "TV" ? Promise.resolve(null) : tmdbGet<TmdbPage>("/search/movie", params),
    only === "Movie"
      ? Promise.resolve(null)
      : tmdbGet<TmdbPage>("/search/tv", {
          query: cleaned,
          language: "en-US",
          include_adult: false,
        }),
  ]);

  type Cand = {
    id: number;
    kind: "Movie" | "TV";
    title: string;
    orig: string;
    year: string | null;
    score: number;
    popularity: number;
    raw: TmdbItem;
  };
  const cands: Cand[] = [];
  for (const m of movieRes?.results ?? []) {
    const title = m.title || m.original_title || "";
    const orig = m.original_title || "";
    const yr = m.release_date ? m.release_date.slice(0, 4) : null;
    let s = scoreCandidate(cleaned, title, orig);
    if (yearHint && yr && Number(yr) === Number(yearHint)) s += 0.1;
    cands.push({
      id: m.id,
      kind: "Movie",
      title,
      orig,
      year: yr,
      score: s,
      popularity: m.popularity ?? 0,
      raw: m,
    });
  }
  for (const m of tvRes?.results ?? []) {
    const title = m.name || m.original_name || "";
    const orig = m.original_name || "";
    const yr = m.first_air_date ? m.first_air_date.slice(0, 4) : null;
    let s = scoreCandidate(cleaned, title, orig);
    if (yearHint && yr && Number(yr) === Number(yearHint)) s += 0.1;
    cands.push({
      id: m.id,
      kind: "TV",
      title,
      orig,
      year: yr,
      score: s,
      popularity: m.popularity ?? 0,
      raw: m,
    });
  }
  if (!cands.length) return null;
  cands.sort((a, b) => b.score - a.score || b.popularity - a.popularity);
  const top = cands[0];
  if (top.score < 0.55) return null;

  // Fetch full detail
  const endpoint = top.kind === "Movie" ? `/movie/${top.id}` : `/tv/${top.id}`;
  const append = top.kind === "Movie" ? "external_ids" : "external_ids";
  const detail = await tmdbGet<TmdbItem>(endpoint, {
    language: "en-US",
    append_to_response: append,
  });
  if (!detail) return null;

  const language =
    LANG_MAP[detail.original_language ?? ""] || detail.original_language?.toUpperCase() || "N/A";
  const genres = detail.genres?.map((g) => g.name).join(", ") || "";
  const poster = detail.poster_path ? `${TMDB_IMG}${detail.poster_path}` : null;
  const backdrop = detail.backdrop_path
    ? `https://image.tmdb.org/t/p/w1280${detail.backdrop_path}`
    : null;
  const isMovie = top.kind === "Movie";
  const release = isMovie ? detail.release_date : detail.first_air_date;
  const year = release ? Number(release.slice(0, 4)) : null;
  const runtime = isMovie
    ? (detail.runtime ?? null)
    : Array.isArray(detail.episode_run_time) && detail.episode_run_time.length
      ? detail.episode_run_time[0]
      : null;

  return {
    media_type: top.kind,
    tmdb_id: top.id,
    imdb_id: detail.external_ids?.imdb_id ?? detail.imdb_id ?? null,
    title: isMovie ? detail.title || top.title : detail.name || top.title,
    original_title: isMovie ? detail.original_title || "" : detail.original_name || "",
    year: Number.isFinite(year as number) ? (year as number) : null,
    language,
    overview: detail.overview || "",
    genres,
    poster_url: poster,
    backdrop_url: backdrop,
    runtime: runtime ?? null,
    confidence: Math.min(1, top.score),
    release_date: release || null,
  };
}

export interface TMDBMatch {
  title: string;
  year: string;
  language: string;
  tmdbId: number;
  poster: string | null;
  overview: string;
  releaseDate?: string;
  mediaType?: "Movie" | "TV";
  seasonCount?: number | null;
  nextEpisodeDate?: string | null;
}

export async function tmdbSearchMultiple(
  query: string,
  maxResults = 5,
  cached = false,
): Promise<TMDBMatch[]> {
  const words = query.replace(/[._]+/g, " ").trim().split(/\s+/).filter(Boolean);
  // Full query first, then the first 4…1 words (titles usually come first).
  const tries = [words.length, ...[4, 3, 2, 1].filter((n) => n < words.length)];
  for (const n of tries) {
    const q = words.slice(0, n).join(" ");
    if (n < words.length && q.length < 3) continue;
    const r = await tmdbSearchOnce(q, maxResults, cached);
    if (r.length) return r;
  }
  return [];
}

async function tmdbSearchOnce(
  query: string,
  maxResults: number,
  cached: boolean,
): Promise<TMDBMatch[]> {
  const get = cached ? tmdbGetForSearch : tmdbGet;
  const data = await get<TmdbPage>("/search/movie", {
    query,
    language: "en-US",
    include_adult: false,
    page: 1,
  });
  if (!data?.results?.length) return [];
  return data.results.slice(0, maxResults).map((m) => ({
    title: m.title ?? "",
    year: m.release_date ? m.release_date.slice(0, 4) : "?",
    language: LANG_MAP[m.original_language ?? ""] || m.original_language?.toUpperCase() || "N/A",
    tmdbId: m.id,
    poster: m.poster_path ? `${TMDB_IMG}${m.poster_path}` : null,
    overview: m.overview || "",
    releaseDate: m.release_date || "",
    mediaType: "Movie" as const,
  }));
}

/** TV-only options for a series upload: full name first, then shorter prefixes ("Mirzapur Extra" → "Mirzapur"). */
export async function tmdbSearchTvProgressive(query: string, maxResults = 5): Promise<TMDBMatch[]> {
  const words = query.replace(/[._]+/g, " ").trim().split(/\s+/).filter(Boolean);
  const tries = [words.length, ...[3, 2, 1].filter((n) => n < words.length)];
  for (const n of tries) {
    const q = words.slice(0, n).join(" ");
    if (n < words.length && q.length < 3) continue;
    const r = await tmdbSearchTvMultiple(q, maxResults);
    if (r.length) return r;
  }
  return [];
}

/** Search TV shows and include season count plus the next announced episode date. */
export async function tmdbSearchTvMultiple(
  query: string,
  maxResults = 6,
  cached = false,
): Promise<TMDBMatch[]> {
  const cleaned = query.replace(/[._]+/g, " ").trim();
  if (!cleaned) return [];
  const get = cached ? tmdbGetForSearch : tmdbGet;
  const data = await get<TmdbPage>("/search/tv", {
    query: cleaned,
    language: "en-US",
    include_adult: false,
    page: 1,
  });
  const results = (data?.results ?? []).slice(0, Math.min(8, Math.max(1, maxResults)));
  return Promise.all(
    results.map(async (show): Promise<TMDBMatch> => {
      const detail = await get<TmdbItem>(`/tv/${show.id}`, { language: "en-US" });
      const releaseDate = show.first_air_date || detail?.first_air_date || "";
      return {
        title: show.name || show.original_name || "",
        year: releaseDate.slice(0, 4) || "?",
        language:
          LANG_MAP[show.original_language ?? ""] || show.original_language?.toUpperCase() || "N/A",
        tmdbId: show.id,
        poster: show.poster_path ? `${TMDB_IMG}${show.poster_path}` : null,
        overview: show.overview || detail?.overview || "",
        releaseDate,
        mediaType: "TV",
        seasonCount: Number.isFinite(detail?.number_of_seasons)
          ? (detail?.number_of_seasons ?? null)
          : null,
        nextEpisodeDate: detail?.next_episode_to_air?.air_date || null,
      };
    }),
  );
}

export interface TMDBSeasonInfo {
  episodeNumbers: number[];
  upcomingEpisodeNumbers: number[];
  episodeCount: number;
  nextAirDate: string | null;
}

/** Episode inventory for one season, used to report real missing episode numbers. */
export async function tmdbTvSeasonInfo(
  tvId: number,
  season: number,
): Promise<TMDBSeasonInfo | null> {
  if (!Number.isSafeInteger(tvId) || tvId <= 0 || !Number.isSafeInteger(season) || season < 0)
    return null;
  const detail = await tmdbGet<TmdbItem>(`/tv/${tvId}/season/${season}`, { language: "en-US" });
  if (!Array.isArray(detail?.episodes)) return null;
  const episodes = detail.episodes
    .map((episode) => ({
      number: Number(episode.episode_number),
      date: episode.air_date || "",
    }))
    .filter(
      (episode: { number: number }) => Number.isSafeInteger(episode.number) && episode.number > 0,
    );
  const today = new Date().toISOString().slice(0, 10);
  const upcoming = episodes.filter((episode: { date: string }) => episode.date > today);
  const next = upcoming.map((episode: { date: string }) => episode.date).sort()[0] || null;
  return {
    episodeNumbers: episodes
      .map((episode: { number: number }) => episode.number)
      .sort((a: number, b: number) => a - b),
    upcomingEpisodeNumbers: upcoming.map((episode: { number: number }) => episode.number),
    episodeCount: episodes.length,
    nextAirDate: next,
  };
}

export interface TMDBIndian {
  Title: string;
  Year: string;
  Poster: string;
  Plot: string;
  imdbRating: string;
  Genre: string;
  Language: string;
  _releaseDate: string;
  _language: string;
  _tmdbId: number;
  _popularity: number;
}

export async function getIndianMoviesByType(
  type: "new" | "upcoming" = "new",
  count = 5,
): Promise<TMDBIndian[]> {
  const today = new Date().toISOString().slice(0, 10);
  const future60 = new Date(Date.now() + 60 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const past30 = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const langCodes = ["hi", "ta", "te", "ml", "kn", "pa", "bn", "mr"];
  const dateFilter =
    type === "new"
      ? { "primary_release_date.gte": past30, "primary_release_date.lte": today }
      : { "primary_release_date.gte": today, "primary_release_date.lte": future60 };
  const allResults: TmdbItem[] = [];
  for (const lang of langCodes) {
    const data = await tmdbGet<TmdbPage>("/discover/movie", {
      with_original_language: lang,
      region: "IN",
      sort_by: "release_date.desc",
      include_adult: false,
      language: "en-US",
      page: 1,
      ...dateFilter,
    });
    if (data?.results?.length) allResults.push(...data.results);
    if (allResults.length >= count * 4) break;
  }
  const seen = new Set<number>();
  const unique = allResults.filter((m) => {
    if (seen.has(m.id)) return false;
    seen.add(m.id);
    return true;
  });
  unique.sort((a, b) => {
    if (!a.release_date) return 1;
    if (!b.release_date) return -1;
    return type === "new"
      ? b.release_date.localeCompare(a.release_date)
      : a.release_date.localeCompare(b.release_date);
  });
  const out: TMDBIndian[] = [];
  for (const m of unique) {
    if (!m.poster_path) continue;
    const releaseDate = m.release_date || "";
    const language =
      LANG_MAP[m.original_language ?? ""] || m.original_language?.toUpperCase() || "N/A";
    out.push({
      Title: m.title ?? "",
      Year: releaseDate ? releaseDate.slice(0, 4) : "?",
      Poster: `${TMDB_IMG}${m.poster_path}`,
      Plot: m.overview || "N/A",
      imdbRating: m.vote_average ? m.vote_average.toFixed(1) : "N/A",
      Genre: "N/A",
      Language: language,
      _releaseDate: releaseDate,
      _language: language,
      _tmdbId: m.id,
      _popularity: m.popularity ?? 0,
    });
    if (out.length >= count) break;
  }
  return out;
}
// ── Movie + TV search options (used by bulk auto-match) ───────
export interface TMDBOption {
  tmdbId: number;
  kind: "Movie" | "TV";
  title: string;
  year: string | null;
}

export async function tmdbSearchOptions(query: string, max = 10): Promise<TMDBOption[]> {
  const [mv, tv] = await Promise.all([
    tmdbGet<TmdbPage>("/search/movie", { query, language: "en-US", include_adult: false }),
    tmdbGet<TmdbPage>("/search/tv", { query, language: "en-US", include_adult: false }),
  ]);
  const out: (TMDBOption & { pop: number })[] = [];
  for (const m of mv?.results ?? [])
    out.push({
      tmdbId: m.id,
      kind: "Movie",
      title: m.title || m.original_title || "",
      year: m.release_date?.slice(0, 4) || null,
      pop: m.popularity ?? 0,
    });
  for (const t of tv?.results ?? [])
    out.push({
      tmdbId: t.id,
      kind: "TV",
      title: t.name || t.original_name || "",
      year: t.first_air_date?.slice(0, 4) || null,
      pop: t.popularity ?? 0,
    });
  return out
    .sort((a, b) => b.pop - a.pop)
    .slice(0, max)
    .map(({ pop: _p, ...o }) => o);
}

export async function tmdbTvDetailById(id: number): Promise<VerifiedMetadata | null> {
  const d = await tmdbGet<TmdbItem>(`/tv/${id}`, {
    language: "en-US",
    append_to_response: "external_ids",
  });
  if (!d) return null;
  const release = d.first_air_date || null;
  const year = release ? Number(release.slice(0, 4)) : null;
  return {
    media_type: "TV",
    tmdb_id: id,
    imdb_id: d.external_ids?.imdb_id ?? null,
    title: d.name || d.original_name || "",
    original_title: d.original_name || "",
    year: Number.isFinite(year as number) ? (year as number) : null,
    language: LANG_MAP[d.original_language ?? ""] || d.original_language?.toUpperCase() || "N/A",
    overview: d.overview || "",
    genres: d.genres?.map((g) => g.name).join(", ") || "",
    poster_url: d.poster_path ? `${TMDB_IMG}${d.poster_path}` : null,
    backdrop_url: d.backdrop_path ? `https://image.tmdb.org/t/p/w1280${d.backdrop_path}` : null,
    runtime: d.episode_run_time?.[0] ?? null,
    confidence: 1,
    release_date: release,
  };
}

const releasedSeasonCache = new Map<number, { at: number; seasons: number[] }>();

/** Season numbers (1..N) TMDB lists as already aired, cached for 6 hours per show. */
export async function tmdbTvReleasedSeasons(tvId: number): Promise<number[]> {
  if (!Number.isSafeInteger(tvId) || tvId <= 0) return [];
  const cached = releasedSeasonCache.get(tvId);
  if (cached && Date.now() - cached.at < 6 * 60 * 60 * 1000) return cached.seasons;
  const detail = await tmdbGet<TmdbItem>(`/tv/${tvId}`, { language: "en-US" });
  if (!Array.isArray(detail?.seasons)) return [];
  const today = new Date().toISOString().slice(0, 10);
  const seasons = detail.seasons
    .filter(
      (s) =>
        Number(s.season_number) > 0 &&
        Number(s.episode_count) > 0 &&
        s.air_date &&
        s.air_date <= today,
    )
    .map((s) => Number(s.season_number))
    .sort((a: number, b: number) => a - b);
  releasedSeasonCache.set(tvId, { at: Date.now(), seasons });
  return seasons;
}

// ── Discussion-group post metadata (poster, cast, India OTT providers) ──
export async function tmdbDiscussionMeta(
  kind: "Movie" | "TV",
  id: number,
): Promise<import("./discussion-post").DiscussionMeta | null> {
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  const path = kind === "TV" ? `/tv/${id}` : `/movie/${id}`;
  const d = await tmdbGet<TmdbItem>(path, {
    language: "en-US",
    append_to_response: "credits,watch/providers",
  });
  if (!d) return null;
  const release: string | null = (kind === "TV" ? d.first_air_date : d.release_date) || null;
  const year = release ? Number(release.slice(0, 4)) : null;
  const cast: string[] = (d.credits?.cast ?? [])
    .slice()
    .sort((a, b) => (a.order ?? 99) - (b.order ?? 99))
    .map((c) => c.name)
    .filter((n): n is string => Boolean(n))
    .slice(0, 5);
  const director: string | null =
    kind === "TV"
      ? (d.created_by ?? [])
          .map((c) => c.name)
          .filter(Boolean)
          .slice(0, 2)
          .join(", ") || null
      : (d.credits?.crew?.find((c) => c.job === "Director")?.name ?? null);
  const india = d["watch/providers"]?.results?.IN;
  const providers: string[] = [...(india?.flatrate ?? []), ...(india?.free ?? [])]
    .map((p) => p.provider_name)
    .filter((n): n is string => Boolean(n));
  return {
    kind,
    tmdbId: id,
    title: (kind === "TV" ? d.name || d.original_name : d.title || d.original_title) || "",
    year: Number.isFinite(year as number) ? (year as number) : null,
    releaseDate: release,
    languageCode: d.original_language ?? null,
    languageName:
      LANG_MAP[d.original_language ?? ""] || d.original_language?.toUpperCase() || "N/A",
    genres: (d.genres ?? []).map((g) => g.name).filter(Boolean),
    rating: typeof d.vote_average === "number" && (d.vote_count ?? 0) > 0 ? d.vote_average : null,
    overview: d.overview || "",
    cast,
    director,
    posterUrl: d.poster_path ? `${TMDB_IMG}${d.poster_path}` : null,
    providers: [...new Set(providers)],
  };
}

// ── Discussion-group extras: YouTube trailer + related titles ──
export async function tmdbDiscussionExtras(
  kind: "Movie" | "TV",
  id: number,
  maxRelated = 6,
): Promise<{ trailerKey: string | null; related: import("./discussion-post").RelatedTitle[] }> {
  const empty = { trailerKey: null, related: [] };
  if (!Number.isSafeInteger(id) || id <= 0) return empty;
  const path = kind === "TV" ? `/tv/${id}` : `/movie/${id}`;
  const d = await tmdbGet<TmdbItem>(path, {
    language: "en-US",
    append_to_response: "videos,recommendations,similar",
    include_video_language: "hi,en,null",
  });
  if (!d) return empty;
  const vids: TmdbVideo[] = (d.videos?.results ?? []).filter(
    (v) => v?.site === "YouTube" && v?.key,
  );
  const score = (v: TmdbVideo) =>
    (v.type === "Trailer" ? 4 : v.type === "Teaser" ? 2 : 0) +
    (v.official ? 1 : 0) +
    (v.iso_639_1 === "hi" ? 0.5 : 0);
  const best = vids
    .filter((v) => v.type === "Trailer" || v.type === "Teaser")
    .sort((a, b) => score(b) - score(a))[0];
  const seen = new Set<number>([id]);
  const related: import("./discussion-post").RelatedTitle[] = [];
  for (const r of [...(d.recommendations?.results ?? []), ...(d.similar?.results ?? [])]) {
    if (related.length >= maxRelated) break;
    const rid = Number(r?.id);
    const title = kind === "TV" ? r?.name || r?.original_name : r?.title || r?.original_title;
    if (!rid || seen.has(rid) || !title || r?.adult) continue;
    seen.add(rid);
    const date: string = (kind === "TV" ? r.first_air_date : r.release_date) || "";
    const year = date ? Number(date.slice(0, 4)) : NaN;
    related.push({ tmdbId: rid, kind, title, year: Number.isFinite(year) ? year : null });
  }
  return { trailerKey: best?.key ?? null, related };
}
