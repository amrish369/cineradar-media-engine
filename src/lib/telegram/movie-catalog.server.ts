import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { onlyMovies } from "./series-catalog.server";
import {
  groupMovieFiles,
  movieLanguageOptions,
  movieLanguages,
  movieQualityOptions,
  qualityBucket,
  type MovieCatalogRow,
} from "./movie-catalog";

type Row = MovieCatalogRow & { storage_message_id?: number | null; type?: string | null };

const COLUMNS =
  "id,title,year,language,quality,file_size,media_type,type,tmdb_id,storage_message_id";
const MAX_PAGES = 25;

/** Load every movie file, group one card per movie, sorted A→Z (no pagination). */
export async function listMovieCatalog(search: string) {
  const rows: Row[] = [];
  let cursor = 0;
  let truncated = false;
  for (let page = 0; page < MAX_PAGES; page++) {
    let q = onlyMovies(supabaseAdmin.from("movies").select(COLUMNS))
      .gt("id", cursor)
      .order("id", { ascending: true })
      .limit(1000);
    if (search.trim()) q = q.ilike("title", `%${search.trim()}%`);
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    const batch = (data ?? []) as unknown as Row[];
    rows.push(...batch);
    if (batch.length < 1000) break;
    cursor = batch[batch.length - 1].id;
    if (page === MAX_PAGES - 1) truncated = true;
  }

  const groups = groupMovieFiles(rows).sort(
    (x, y) =>
      x.title.localeCompare(y.title, "en", { sensitivity: "base", numeric: true }) ||
      (x.year ?? 0) - (y.year ?? 0),
  );
  const movies = groups.map((g) => ({
    key: g.key,
    title: g.title,
    year: g.year,
    tmdb_id: g.tmdb_id,
    fileCount: g.files.length,
    qualities: movieQualityOptions(g.files),
    languages: movieLanguageOptions(g.files).map((o) => o.language),
    files: g.files.map((f) => ({
      id: f.id,
      title: f.title,
      bucket: qualityBucket(f),
      quality: f.quality ?? null,
      language: f.language ?? null,
      languages: movieLanguages(f),
      year: f.year ?? null,
      type: f.type ?? null,
      file_size: f.file_size ?? null,
      archived: !!f.storage_message_id,
    })),
  }));
  return { movies, totalMovies: movies.length, totalFiles: rows.length, truncated };
}
