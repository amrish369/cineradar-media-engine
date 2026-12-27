import { matchKey } from "./caption.server";
import type { MovieRow } from "./db.server";

export interface WantedTitle {
  title: string;
  year?: string | number | null;
  tmdbId?: number | string | null;
}

/**
 * Catalog files that are the same title the user is about to request.
 * Same TMDB id wins; otherwise the cleaned title (or original title / alias) must be
 * identical and the year, when both sides have one, within one year.
 */
export function pickAvailable(rows: MovieRow[], wanted: WantedTitle): MovieRow[] {
  const tmdbId = Number(wanted.tmdbId) || null;
  const key = matchKey(wanted.title || "");
  const year = Number(wanted.year) || null;
  if (!key && !tmdbId) return [];
  return rows.filter((m) => {
    if (tmdbId && m.tmdb_id && Number(m.tmdb_id) === tmdbId) return true;
    if (!key) return false;
    if (year && m.year && Math.abs(Number(m.year) - year) > 1) return false;
    const names = [m.title, m.original_title || "", ...(m.aliases || [])].filter(Boolean);
    return names.some((n) => matchKey(n) === key);
  });
}
