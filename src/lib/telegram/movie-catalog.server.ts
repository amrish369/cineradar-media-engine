import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { onlyMovies } from "./series-catalog.server";
import { matchKey } from "./caption.server";
import {
  REQUESTABLE_QUALITIES,
  buildMovieEntries,
  groupMovieFiles,
  movieFranchiseParts,
  parseQualityRequest,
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

  // A→Z by franchise name, so Baaghi, Baaghi 2, Baaghi 3 sit together in part order.
  const groups = groupMovieFiles(rows).sort((x, y) => {
    const fx = movieFranchiseParts(x.title);
    const fy = movieFranchiseParts(y.title);
    return (
      fx.base.localeCompare(fy.base, "en", { sensitivity: "base", numeric: true }) ||
      fx.part - fy.part ||
      x.title.localeCompare(y.title, "en", { sensitivity: "base", numeric: true }) ||
      (x.year ?? 0) - (y.year ?? 0)
    );
  });
  const franchiseOf = new Map<number, { key: string; title: string; size: number }>();
  for (const e of buildMovieEntries(groups)) {
    if (e.kind !== "franchise") continue;
    for (const gi of e.groups)
      franchiseOf.set(gi, { key: e.key, title: e.title, size: e.groups.length });
  }
  const qualityRequests = await pendingQualityRequests();
  const requestsFor = (title: string, year: number | null) => {
    const counts = new Map<string, number>();
    const k = matchKey(title);
    for (const r of qualityRequests) {
      if (r.key !== k || (r.year && year && r.year !== year)) continue;
      counts.set(r.quality, (counts.get(r.quality) ?? 0) + 1);
    }
    return [...counts].map(([quality, count]) => ({ quality, count }));
  };
  const movies = groups.map((g, gi) => ({
    key: g.key,
    franchise: franchiseOf.get(gi) ?? null,
    missingQualities: REQUESTABLE_QUALITIES.filter(
      (q) => !movieQualityOptions(g.files).some((o) => o.quality === q),
    ) as string[],
    qualityRequests: requestsFor(g.title, g.year),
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

/** Pending "[Quality: …]" requests from users, for the dashboard's per-movie counts. */
async function pendingQualityRequests(): Promise<
  { key: string; year: number | null; quality: string }[]
> {
  const { data, error } = await supabaseAdmin
    .from("requests")
    .select("title")
    .eq("status", "pending")
    .ilike("title", "%[Quality:%")
    .limit(2000);
  if (error) return [];
  const out: { key: string; year: number | null; quality: string }[] = [];
  for (const r of (data ?? []) as { title: string }[]) {
    const parsed = parseQualityRequest(r.title);
    if (!parsed.quality) continue;
    const year = Number((parsed.title.match(/\((\d{4})\)/) || [])[1]) || null;
    out.push({ key: matchKey(parsed.title), year, quality: parsed.quality });
  }
  return out;
}
