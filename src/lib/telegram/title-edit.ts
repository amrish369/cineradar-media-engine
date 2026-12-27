import { seriesTagFromText, uploadIdentity, withSeriesTag } from "./smart-parse.server";

/** Callback data for the "✏️ Title edit karein" button under a no-TMDB-match upload. */
export const TITLE_EDIT_PREFIX = "tmedit_";
export const TITLE_EDIT_LABEL = "✏️ Title edit karein";

export function titleEditCallback(movieId: number): string {
  return `${TITLE_EDIT_PREFIX}${movieId}`;
}

export function parseTitleEditCallback(data: string): number | null {
  if (!data.startsWith(TITLE_EDIT_PREFIX)) return null;
  const id = Number(data.slice(TITLE_EDIT_PREFIX.length));
  return Number.isInteger(id) && id > 0 ? id : null;
}

/** A saved row is a web-series file when TMDB says TV or its title carries a season/episode tag. */
export function isSeriesRow(row: { title: string; media_type?: string | null }): boolean {
  return row.media_type === "TV" || !!seriesTagFromText(row.title);
}

/**
 * What the admin typed → the TMDB search query and the title to save when TMDB finds nothing.
 * For a series the season/episode tag of the saved file is kept ("Dark" on "Dark the Origin S03E04"
 * → "Dark S03E04"), and a tag the admin typed by habit ("Dark S03E04") is not sent to TMDB.
 */
export function typedTitlePlan(
  typed: string,
  current: { title: string; media_type?: string | null },
): { query: string; title: string; isSeries: boolean } {
  const clean = typed.replace(/\s+/g, " ").trim();
  const isSeries = isSeriesRow(current);
  if (!isSeries) return { query: clean, title: clean, isSeries };
  const ident = uploadIdentity(clean);
  const base = (ident.isSeries && ident.seriesTitle) || stripTag(clean) || clean;
  return { query: base, title: withSeriesTag(base, current.title), isSeries };
}

function stripTag(s: string): string {
  const tag = seriesTagFromText(s);
  if (!tag) return s;
  return s
    .replace(new RegExp(tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"), "")
    .replace(/\s+/g, " ")
    .trim();
}
