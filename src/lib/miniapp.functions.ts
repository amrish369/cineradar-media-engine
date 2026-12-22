import { createServerFn } from "@tanstack/react-start";

export interface MiniMovie {
  id: number;
  title: string;
  year: number | null;
  language: string | null;
  quality: string | null;
  file_size: number | null;
  poster_url: string | null;
  backdrop_url: string | null;
  overview: string | null;
  genres: string | null;
  runtime: number | null;
  tmdb_id: number | null;
  media_type: string | null;
  type: string | null;
}

export interface MiniSeriesFile extends MiniMovie {
  season: number | null;
  episode_start: number | null;
  episode_end: number | null;
  combined: boolean;
}

export interface MiniSeriesCard {
  id: number;
  title: string;
  year: number | null;
  poster_url: string | null;
  backdrop_url: string | null;
  overview: string | null;
  tmdb_id: number | null;
  file_count: number;
  seasons: number[];
}

export interface MiniSeriesDetail extends MiniSeriesCard {
  files: MiniSeriesFile[];
}

const COLS =
  "id,title,year,language,quality,file_size,poster_url,backdrop_url,overview,genres,runtime,tmdb_id,media_type,type";

async function activeBotUsername(): Promise<string> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data } = await supabaseAdmin
    .from("bot_tokens")
    .select("bot_username")
    .eq("is_active", true)
    .eq("enabled", true)
    .limit(1)
    .maybeSingle();
  const u = data?.bot_username as string | undefined;
  return (u || process.env["BOT_USERNAME"] || "cineradarai_bot").replace(/^@/, "");
}

async function fillPosters(movies: MiniMovie[], max = 10) {
  const missing = movies.filter((m) => !m.poster_url).slice(0, max);
  if (!missing.length) return;
  const { enrichPoster } = await import("./public-movies.server");
  await Promise.all(
    missing.map(async (m) => {
      const patch = await enrichPoster(m.id, m.title, m.year);
      if (patch) Object.assign(m, patch);
    }),
  );
}

const SERIES_QUERY_FILTERS = [
  "media_type.ilike.%tv%",
  "type.ilike.%series%",
  "title.ilike.%season%",
  "title.ilike.%complete series%",
  ...Array.from({ length: 30 }, (_, index) => {
    const season = index + 1;
    return `title.ilike.%S${String(season).padStart(2, "0")}%`;
  }),
  ...Array.from({ length: 9 }, (_, index) => `title.ilike.%S${index + 1}E%`),
];

export const miniAppFeed = createServerFn({ method: "GET" })
  .inputValidator((d: { q?: string; quality?: string; page?: number; section?: string }) => ({
    q: (d?.q ?? "").toString().slice(0, 80),
    quality: (d?.quality ?? "").toString().slice(0, 10),
    page: Math.max(1, Number(d?.page ?? 1) || 1),
    section: d?.section === "series" ? "series" : "movies",
  }))
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { groupSeriesCatalog, parseSeriesCatalogFile } =
      await import("./telegram/smart-parse.server");
    const perPage = data.section === "series" ? 120 : 24;
    const from = (data.page - 1) * perPage;

    let query = supabaseAdmin
      .from("movies")
      .select(COLS, { count: "exact" })
      .order("id", { ascending: false })
      .range(from, from + perPage - 1);

    const q = data.q.trim();
    if (data.section === "series") query = query.or(SERIES_QUERY_FILTERS.join(","));
    if (q.length >= 2) query = query.ilike("title", `%${q}%`);
    if (data.quality && data.section === "movies")
      query = query.ilike("quality", `%${data.quality}%`);

    const { data: rows, count } = await query;
    const catalogRows = (rows as MiniMovie[]) ?? [];

    if (data.section === "series") {
      const groups = groupSeriesCatalog(catalogRows);
      const representatives = groups
        .map((group) => group.files.find((entry) => entry.row.poster_url) ?? group.files[0])
        .filter((entry) => entry !== undefined)
        .map((entry) => entry.row);
      await fillPosters(representatives, 24);

      const series = groups.flatMap((group): MiniSeriesCard[] => {
        const representative = group.files.find((entry) => entry.row.poster_url) ?? group.files[0];
        if (!representative) return [];
        return [
          {
            id: representative.row.id,
            title: group.title,
            year: group.year,
            poster_url: representative.row.poster_url,
            backdrop_url: representative.row.backdrop_url,
            overview: representative.row.overview,
            tmdb_id: group.tmdb_id,
            file_count: group.files.length,
            seasons: [
              ...new Set(
                group.files
                  .map((entry) => entry.season)
                  .filter((season): season is number => season !== null),
              ),
            ].sort((a, b) => a - b),
          },
        ];
      });

      return {
        movies: [] as MiniMovie[],
        series,
        featured: [] as MiniMovie[],
        total: count ?? 0,
        page: data.page,
        perPage,
        botUsername: await activeBotUsername(),
      };
    }

    const movies = catalogRows.filter((movie) => !parseSeriesCatalogFile(movie));
    await fillPosters(movies);

    let featured: MiniMovie[] = [];
    if (data.page === 1 && !q && !data.quality) {
      const { data: hero } = await supabaseAdmin
        .from("movies")
        .select(COLS)
        .not("backdrop_url", "is", null)
        .order("id", { ascending: false })
        .limit(24);
      featured = ((hero as MiniMovie[]) ?? [])
        .filter((movie) => !parseSeriesCatalogFile(movie))
        .slice(0, 8);
    }

    return {
      movies,
      series: [] as MiniSeriesCard[],
      featured,
      total: count ?? 0,
      page: data.page,
      perPage,
      botUsername: await activeBotUsername(),
    };
  });

export const miniAppMovie = createServerFn({ method: "GET" })
  .inputValidator((d: { id: number }) => ({ id: Number(d?.id) }))
  .handler(async ({ data }) => {
    if (!Number.isFinite(data.id) || data.id <= 0) {
      return { movie: null, versions: [] as MiniMovie[], botUsername: "" };
    }
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: row } = await supabaseAdmin
      .from("movies")
      .select(COLS)
      .eq("id", data.id)
      .maybeSingle();

    const movie = (row as MiniMovie) ?? null;
    if (!movie) return { movie: null, versions: [] as MiniMovie[], botUsername: "" };

    if (!movie.poster_url) {
      const { enrichPoster } = await import("./public-movies.server");
      const patch = await enrichPoster(movie.id, movie.title, movie.year);
      if (patch) Object.assign(movie, patch);
    }

    const { data: siblings } = await supabaseAdmin
      .from("movies")
      .select(COLS)
      .ilike("title", movie.title)
      .neq("id", movie.id)
      .limit(12);

    return {
      movie,
      versions: (siblings as MiniMovie[]) ?? [],
      botUsername: await activeBotUsername(),
    };
  });

export const miniAppSeries = createServerFn({ method: "GET" })
  .inputValidator((d: { id: number }) => ({ id: Number(d?.id) }))
  .handler(async ({ data }) => {
    if (!Number.isSafeInteger(data.id) || data.id <= 0)
      return { series: null as MiniSeriesDetail | null };

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { groupSeriesCatalog, parseSeriesCatalogFile } =
      await import("./telegram/smart-parse.server");
    const { data: anchorData } = await supabaseAdmin
      .from("movies")
      .select(COLS)
      .eq("id", data.id)
      .maybeSingle();
    const anchor = (anchorData as MiniMovie) ?? null;
    const parsedAnchor = anchor ? parseSeriesCatalogFile(anchor) : null;
    if (!anchor || !parsedAnchor) return { series: null as MiniSeriesDetail | null };

    const escapedTitle = parsedAnchor.title.replace(/[\\%_]/g, "\\$&");
    const { data: matches } = await supabaseAdmin
      .from("movies")
      .select(COLS)
      .ilike("title", `%${escapedTitle}%`)
      .order("id", { ascending: false })
      .limit(1000);
    const rows = ((matches as MiniMovie[]) ?? []).some((movie) => movie.id === anchor.id)
      ? (matches as MiniMovie[])
      : [...((matches as MiniMovie[]) ?? []), anchor];
    const group = groupSeriesCatalog(rows).find((candidate) =>
      candidate.files.some((entry) => entry.row.id === anchor.id),
    );
    if (!group) return { series: null as MiniSeriesDetail | null };

    const representative = group.files.find((entry) => entry.row.poster_url) ?? group.files[0];
    if (!representative) return { series: null as MiniSeriesDetail | null };
    await fillPosters([representative.row]);

    const series: MiniSeriesDetail = {
      id: anchor.id,
      title: group.title,
      year: group.year,
      poster_url: representative.row.poster_url,
      backdrop_url: representative.row.backdrop_url,
      overview: representative.row.overview,
      tmdb_id: group.tmdb_id,
      file_count: group.files.length,
      seasons: [
        ...new Set(
          group.files
            .map((entry) => entry.season)
            .filter((season): season is number => season !== null),
        ),
      ].sort((a, b) => a - b),
      files: group.files.map((entry): MiniSeriesFile => ({
        ...entry.row,
        season: entry.season,
        episode_start: entry.episode_start,
        episode_end: entry.episode_end,
        combined: entry.combined,
      })),
    };
    return { series };
  });
