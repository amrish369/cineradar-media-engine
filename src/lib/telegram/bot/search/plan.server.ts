import { cleanQuery, parseQuery } from "@/lib/telegram/bot/search/query.server";
import { detectMood } from "@/lib/telegram/mood";
import { extractSeriesIntent } from "@/lib/telegram/series-query";

/** "random" / "random movie" text → random pick instead of a search. */
export function isRandomRequest(rawQuery: string): boolean {
  const q = rawQuery.toLowerCase();
  return q.trim() === "random" || q.includes("random movie");
}

/** Everything the search needs from the typed text, worked out once. */
export function planSearch(rawQuery: string) {
  const { movieName: parsedName, year: parsedYear, language: parsedLang } = parseQuery(rawQuery);
  const cleanedPre = parseQuery(cleanQuery(rawQuery)).movieName;
  // "Rangbaaz season 1" / "Panchayat S3" → show name "rangbaaz" + season 1.
  const seriesIntent = extractSeriesIntent(parsedName);
  const seriesBase =
    seriesIntent.isSeries &&
    seriesIntent.base.length >= 2 &&
    seriesIntent.base !== parsedName.toLowerCase()
      ? seriesIntent.base
      : null;
  const queries = seriesBase
    ? [parsedName, cleanedPre, rawQuery, seriesBase]
    : [parsedName, cleanedPre, rawQuery];
  return { parsedName, parsedYear, parsedLang, cleanedPre, seriesIntent, seriesBase, queries };
}

/** Candidate queries for a message that will end in a catalog search, else null. */
export function searchQueriesFor(rawQuery: string): string[] | null {
  if (rawQuery.length < 3 || rawQuery.startsWith("/")) return null;
  if (detectMood(rawQuery) || isRandomRequest(rawQuery)) return null;
  return planSearch(rawQuery).queries;
}
