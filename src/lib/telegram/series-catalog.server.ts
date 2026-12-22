import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  groupSeriesCatalog,
  type SeriesCatalogEntry,
  type SeriesCatalogRow,
} from "./smart-parse.server";
import { EPISODE_REGEX, SERIES_OR_FILTER, STRONG_SERIES_REGEX } from "./series-filters";

export { SERIES_OR_FILTER, SERIES_TITLE_REGEXES } from "./series-filters";
export const MOVIE_OR_FILTER =
  "media_type.is.null,and(media_type.not.ilike.tv*,media_type.not.ilike.*series*)";

export function onlyMovies<
  Q extends { or: (f: string) => Q; not: (c: string, op: string, v: string) => Q },
>(q: Q): Q {
  let out = q
    .or(MOVIE_OR_FILTER)
    .not("title", "imatch", EPISODE_REGEX)
    .not("title", "ilike", "%combined%");
  for (const re of STRONG_SERIES_REGEX) out = out.not("title", "imatch", re);
  return out;
}

type CatalogRow = SeriesCatalogRow & { storage_message_id?: number | null };

const COLUMNS =
  "id,title,year,language,quality,file_size,media_type,type,tmdb_id,storage_message_id";
const MAX_PAGES = 25;

function fileLabel(e: SeriesCatalogEntry<CatalogRow>): string {
  if (e.combined || (e.episode_start === null && e.season !== null)) return "Combined";
  if (e.episode_start === null) return "—";
  const a = `E${String(e.episode_start).padStart(2, "0")}`;
  if (e.episode_end !== null && e.episode_end !== e.episode_start)
    return `${a}-E${String(e.episode_end).padStart(2, "0")}`;
  return a;
}

/** Load series files, group them show → season → files and return one page of shows. */
export async function listSeriesCatalog(search: string, offset: number, limit: number) {
  const rows: CatalogRow[] = [];
  let cursor = 0;
  let truncated = false;
  for (let page = 0; page < MAX_PAGES; page++) {
    let q = supabaseAdmin
      .from("movies")
      .select(COLUMNS)
      .or(SERIES_OR_FILTER)
      .gt("id", cursor)
      .order("id", { ascending: true })
      .limit(1000);
    if (search.trim()) q = q.ilike("title", `%${search.trim()}%`);
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    const batch = (data ?? []) as unknown as CatalogRow[];
    rows.push(...batch);
    if (batch.length < 1000) break;
    cursor = batch[batch.length - 1].id;
    if (page === MAX_PAGES - 1) truncated = true;
  }

  // A→Z (case-insensitive, numbers in natural order) so the admin list reads alphabetically.
  const groups = groupSeriesCatalog(rows).sort(
    (x, y) =>
      x.title.localeCompare(y.title, "en", { sensitivity: "base", numeric: true }) ||
      (x.year ?? 0) - (y.year ?? 0),
  );
  const shows = groups.slice(offset, offset + limit).map((g) => {
    const bySeason = new Map<number | null, SeriesCatalogEntry<CatalogRow>[]>();
    for (const f of g.files) {
      const list = bySeason.get(f.season) ?? [];
      list.push(f);
      bySeason.set(f.season, list);
    }
    const seasons = [...bySeason.entries()]
      .sort(([a], [b]) => (a ?? 999) - (b ?? 999))
      .map(([season, files]) => ({
        season,
        label: season === null ? "Season ?" : `Season ${season}`,
        episodes: new Set(files.filter((f) => f.episode_start !== null).map((f) => f.episode_start))
          .size,
        hasCombined: files.some((f) => fileLabel(f) === "Combined"),
        files: files.map((f) => ({
          id: f.row.id,
          title: f.row.title,
          label: fileLabel(f),
          quality: f.row.quality ?? null,
          language: f.row.language ?? null,
          year: f.row.year ?? null,
          archived: !!f.row.storage_message_id,
        })),
      }));
    return {
      key: g.key,
      title: g.title,
      year: g.year,
      tmdb_id: g.tmdb_id,
      fileCount: g.files.length,
      seasons,
    };
  });

  return { shows, totalShows: groups.length, totalFiles: rows.length, truncated };
}
