/**
 * Pure helpers for the dashboard insight logs (search report, downloads, daily activity).
 * No DB / network so they can be tested.
 */
import { parseSeriesCatalogFile } from "./smart-parse.server";

/** Lowercase, no year, no punctuation: "Pushpa 3 (2026) Hindi!!" → "pushpa 3 hindi". */
export function searchKey(query: string): string {
  return (query || "")
    .toLowerCase()
    .replace(/\(\s*(19|20)\d{2}\s*\)/g, " ")
    .replace(/\b(19|20)\d{2}\b/g, " ")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
}

/** Calendar day in India (YYYY-MM-DD) for a date — the dashboard graphs use IST days. */
export function istDay(d: Date = new Date()): string {
  return new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

export interface DownloadIdentity {
  title: string;
  title_key: string;
  media_type: "movie" | "series";
}

/** Series files are counted under the show name, movies under "Title (Year)". */
export function downloadIdentity(row: {
  title: string;
  year?: number | null;
  media_type?: string | null;
  type?: string | null;
}): DownloadIdentity {
  const series = parseSeriesCatalogFile({
    id: 0,
    title: row.title,
    media_type: row.media_type ?? null,
    type: row.type ?? null,
  });
  if (series) {
    const name = series.title.trim();
    return { title: name, title_key: `series:${searchKey(name)}`, media_type: "series" };
  }
  const title = row.year ? `${row.title} (${row.year})` : row.title;
  return {
    title,
    title_key: `movie:${searchKey(row.title)}${row.year ? `:${row.year}` : ""}`,
    media_type: "movie",
  };
}
