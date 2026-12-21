/**
 * Series intent in a user's search text.
 *
 * Users type "Rangbaaz season 1", "Panchayat S3", "mirzapur s02e05" or
 * "panchayat web series" — while the database stores the show as "Rangbaaz"
 * with season/episode as separate fields. This pulls the season/episode out
 * so the bot searches the show's real name and opens the right season.
 */
export interface SeriesQueryIntent {
  /** Query with season/episode/series words removed (lowercase). */
  base: string;
  season: number | null;
  episode: number | null;
  /** True when the text clearly asks for a web series (season/episode or series words). */
  isSeries: boolean;
}

const SEASON = "(?:seasons?|seson|sesion|sason|seasn|sezon|saison|sizan)";
const EPISODE = "(?:episodes?|epi|ep)";

const ORDINALS: Record<string, number> = {
  first: 1,
  second: 2,
  third: 3,
  fourth: 4,
  fifth: 5,
  sixth: 6,
  seventh: 7,
  eighth: 8,
  ninth: 9,
  tenth: 10,
  pehla: 1,
  pahla: 1,
  pehli: 1,
  dusra: 2,
  doosra: 2,
  dusri: 2,
  teesra: 3,
  tisra: 3,
  teesri: 3,
  chautha: 4,
  chotha: 4,
};
const ORD_WORDS = Object.keys(ORDINALS).join("|");

const SERIES_WORDS = new RegExp(
  `\\b(?:web\\s*series|webseries|tv\\s*series|tv\\s*show|series|all\\s+${EPISODE}|complete|combined|full\\s+${SEASON}|${SEASON}|${EPISODE})\\b`,
  "gi",
);

type Rule = { re: RegExp; map: (m: RegExpMatchArray) => [number | null, number | null] };

const RULES: Rule[] = [
  // s01e05 / s1 e5 / s01ep05
  { re: /\bs(\d{1,2})\s*(?:e|ep|episode)\s*(\d{1,3})\b/i, map: (m) => [+m[1], +m[2]] },
  // season 1 episode 5 / season 1 ep 5 / season 1 e5
  {
    re: new RegExp(`\\b${SEASON}\\s*(\\d{1,2})\\s*(?:${EPISODE}|e)\\s*(\\d{1,3})\\b`, "i"),
    map: (m) => [+m[1], +m[2]],
  },
  // 1x05
  { re: /\b(\d{1,2})x(\d{1,3})\b/i, map: (m) => [+m[1], +m[2]] },
  // season 1 / season01
  { re: new RegExp(`\\b${SEASON}\\s*(\\d{1,2})\\b`, "i"), map: (m) => [+m[1], null] },
  // 2nd season / 2 season
  {
    re: new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s*${SEASON}\\b`, "i"),
    map: (m) => [+m[1], null],
  },
  // first season / pehla season
  {
    re: new RegExp(`\\b(${ORD_WORDS})\\s*${SEASON}\\b`, "i"),
    map: (m) => [ORDINALS[m[1].toLowerCase()] ?? null, null],
  },
  // s3 / s03
  { re: /\bs(\d{1,2})\b/i, map: (m) => [+m[1], null] },
  // episode 5 / ep 5 / e05
  { re: new RegExp(`\\b(?:${EPISODE}\\s*|e)(\\d{1,3})\\b`, "i"), map: (m) => [null, +m[1]] },
];

export function extractSeriesIntent(raw: string): SeriesQueryIntent {
  let s = ` ${(raw || "").toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ")} `.replace(/\s+/g, " ");
  let season: number | null = null;
  let episode: number | null = null;
  let isSeries = false;

  for (const rule of RULES) {
    const m = s.match(rule.re);
    if (!m) continue;
    const [se, ep] = rule.map(m);
    if (se !== null && (se < 0 || se > 60)) continue;
    if (season === null && se !== null) season = se;
    if (episode === null && ep !== null) episode = ep;
    isSeries = true;
    s = s.replace(m[0], " ");
  }

  if (SERIES_WORDS.test(s)) isSeries = true;
  SERIES_WORDS.lastIndex = 0;
  s = s.replace(SERIES_WORDS, " ");
  const base = s.replace(/\s+/g, " ").trim();
  return { base, season, episode, isSeries };
}
