import type { MovieRow } from "@/lib/telegram/db.server";
import { type SearchOptions, smartSearch, fuzzySuggest } from "@/lib/telegram/search.server";

export function langOk(ml: string | null, want: string): boolean {
  const a = (ml || "").toLowerCase(),
    b = want.toLowerCase();
  return a === b || (b === "hindi" && (!a || /dual|multi/.test(a)));
}

export function searchMovies(
  list: MovieRow[],
  query: string,
  filters: SearchOptions = {},
): MovieRow[] {
  return smartSearch(list, query, {
    language: filters.language ?? null,
    quality: filters.quality ?? null,
    year: filters.year ?? null,
    limit: 100,
  });
}

export function fuzzyMatchMultiple(list: MovieRow[], query: string, limit = 5): MovieRow[] {
  return fuzzySuggest(list, query, limit);
}

const KNOWN_LANGUAGES = [
  "hindi",
  "english",
  "tamil",
  "telugu",
  "malayalam",
  "kannada",
  "dual audio",
  "multi audio",
  "punjabi",
  "bengali",
  "marathi",
];

export function parseQuery(raw: string) {
  const query = raw.toLowerCase().trim();
  const yearMatch = query.match(/\b(19\d{2}|20\d{2})\b/);
  const year = yearMatch ? yearMatch[0] : null;
  let namePart = query.replace(/\b(19\d{2}|20\d{2})\b/, "").trim();
  let language: string | null = null;
  const sortedLangs = [...KNOWN_LANGUAGES].sort((a, b) => b.length - a.length);
  for (const lang of sortedLangs) {
    const regex = new RegExp(`\\b${lang}\\b`, "i");
    if (regex.test(namePart)) {
      language = lang.charAt(0).toUpperCase() + lang.slice(1);
      namePart = namePart.replace(regex, "").trim();
      break;
    }
  }
  // "Vrushakarma Hindi dubbed" → "vrushakarma": "dubbed" is never part of the file title.
  const undubbed = namePart
    .replace(/\b(?:dubbed|dubbing|dub)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (undubbed.length >= 2) namePart = undubbed;
  let movieName = namePart.replace(/\s+/g, " ").trim();
  if (!movieName) movieName = query;
  return { movieName, year, language };
}

// Hinglish filler words jo users movie naam ke saath likhte hain ("dangal movie hindi me").
const FILLER_WORDS = [
  "download",
  "downloads",
  "downloading",
  "kaise",
  "karein",
  "kare",
  "karo",
  "kro",
  "krdo",
  "karna",
  "bhejo",
  "bhej",
  "bhejdo",
  "bhejde",
  "dena",
  "dedo",
  "de",
  "dijiye",
  "chahiye",
  "chaiye",
  "chahie",
  "link",
  "links",
  "movie",
  "movies",
  "moviee",
  "muvi",
  "muvie",
  "film",
  "films",
  "picture",
  "pictures",
  "pic",
  "full",
  "hd",
  "print",
  "watch",
  "online",
  "free",
  "quality",
  "wali",
  "wala",
  "wale",
  "me",
  "mein",
  "mai",
  "main",
  "ka",
  "ki",
  "ke",
  "se",
  "hai",
  "he",
  "hoga",
  "hogi",
  "chahta",
  "chahti",
  "hu",
  "hoon",
  "please",
  "pls",
  "plz",
  "send",
  "kardo",
  "kar",
  "naam",
  "name",
];

/** Rule-based query cleaner — "dangal movie hindi me" → "dangal" (0 sec, no AI call). */
export function cleanQuery(raw: string): string {
  let s = (raw || "").toLowerCase();
  s = s.replace(/[^\p{L}\p{N}\s]/gu, " ");
  const words = s.split(/\s+/).filter((w) => w && !FILLER_WORDS.includes(w));
  return words.join(" ").trim();
}
