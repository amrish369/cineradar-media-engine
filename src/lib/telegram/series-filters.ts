/** PostgREST filters that split the `movies` table into web-series files and movies. */
export const EPISODE_REGEX = "s[0-9][0-9]? ?e[0-9]";
/** Strong series markers: a title matching one of these is never shown as a movie. */
export const STRONG_SERIES_REGEX = ["season ?[0-9]"];
/**
 * Weaker markers ("S02", "Episode 5", "E05", "EP 05", "1x05", "complete series") catch
 * series files uploaded without a full SxxEyy tag. They only widen the series side:
 * the parser still decides, so a movie like "Star Wars Episode 4" stays a movie.
 * No commas or parentheses: PostgREST splits `or=` filters on them.
 */
export const WEAK_SERIES_REGEX = [
  "\\ms[0-9][0-9]?\\M",
  "\\mepisode ?[0-9]",
  "\\mep ?[0-9]",
  "\\me[0-9][0-9]?[0-9]?\\M",
  "\\m[0-9][0-9]?x[0-9][0-9]\\M",
  "complete series",
];
export const SERIES_TITLE_REGEXES = [EPISODE_REGEX, ...STRONG_SERIES_REGEX, ...WEAK_SERIES_REGEX];
export const SERIES_OR_FILTER = [
  "media_type.ilike.tv*",
  "media_type.ilike.*series*",
  ...SERIES_TITLE_REGEXES.map((re) => `title.imatch.${re}`),
  "title.ilike.*combined*",
].join(",");

/** Postgres regex (`\\m`/`\\M` word boundaries) to the JS equivalent, for tests and in-memory checks. */
export function seriesTitleLooksLikeSeries(title: string): boolean {
  return (
    SERIES_TITLE_REGEXES.some((re) => new RegExp(re.replace(/\\[mM]/g, "\\b"), "i").test(title)) ||
    /combined/i.test(title)
  );
}
