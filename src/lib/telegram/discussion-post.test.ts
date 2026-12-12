import { describe, expect, it } from "vitest";
import {
  CAPTION_LIMIT,
  buildDiscussionCaption,
  buildHashtags,
  captionProblem,
  normaliseGroupLink,
  titleHashtag,
  type DiscussionMeta,
} from "./discussion-post";

const NOW = new Date("2026-12-13T00:00:00Z");

const base: DiscussionMeta = {
  kind: "Movie",
  tmdbId: 1,
  title: "Jailer 2",
  year: 2026,
  releaseDate: "2027-06-12",
  languageCode: "ta",
  languageName: "Tamil",
  genres: ["Action", "Thriller", "Drama", "Crime"],
  rating: 0,
  overview: "Muthuvel Pandian returns.",
  cast: ["Rajinikanth", "A", "B", "C", "D", "E"],
  director: "Nelson Dilipkumar",
  posterUrl: "https://image.tmdb.org/t/p/w500/x.jpg",
  providers: [],
};

describe("titleHashtag", () => {
  it.each([
    ["Jailer 2", "#Jailer2"],
    ["Love & War", "#LoveAndWar"],
    ["Rowdy Janardhana", "#RowdyJanardhana"],
    ["Toxic: A Fairy Tale for Grown-ups", "#ToxicAFairyTaleForGrownUps"],
    ["रामायण", null],
    ["1917", null],
  ])("%s → %s", (title, tag) => expect(titleHashtag(title)).toBe(tag));
});

describe("buildHashtags", () => {
  it("tags upcoming South movies", () => {
    expect(buildHashtags(base, NOW)).toEqual([
      "#Jailer2",
      "#UpcomingMovies",
      "#OfficialTrailer",
      "#Kollywood",
      "#SouthCinema",
      "#PanIndia",
      "#HindiDubbed",
    ]);
  });

  it("tags recent Bollywood releases with box office", () => {
    const t = buildHashtags(
      { ...base, title: "King", languageCode: "hi", releaseDate: "2026-11-20" },
      NOW,
    );
    expect(t).toEqual([
      "#King",
      "#MovieReview",
      "#BoxOffice",
      "#Bollywood",
      "#HindiMovies",
      "#BollywoodNews",
    ]);
  });

  it("tags web series with OTT platforms and no duplicates", () => {
    const t = buildHashtags(
      {
        ...base,
        kind: "TV",
        title: "Panchayat",
        languageCode: "hi",
        releaseDate: "2026-11-01",
        providers: ["Amazon Prime Video", "Netflix"],
      },
      NOW,
    );
    expect(t).toEqual([
      "#Panchayat",
      "#WebSeries",
      "#OTTReleases",
      "#OTTUpdates",
      "#NewOnOTT",
      "#Bollywood",
      "#HindiMovies",
      "#BollywoodNews",
      "#PrimeVideoIN",
      "#NetflixIndia",
    ]);
    expect(new Set(t.map((x) => x.toLowerCase())).size).toBe(t.length);
  });

  it("tags Hollywood titles", () => {
    expect(
      buildHashtags({ ...base, title: "Dune", languageCode: "en", releaseDate: "2021-09-15" }, NOW),
    ).toEqual(["#Dune", "#MovieReview", "#Hollywood", "#HollywoodHindi"]);
  });
});

describe("buildDiscussionCaption", () => {
  it("includes cast, director, question and hashtags without bot or upload wording", () => {
    const c = buildDiscussionCaption(base, NOW);
    expect(c).toContain("🎬 Jailer 2 (2026)");
    expect(c).toContain("👥 Cast: Rajinikanth, A, B, C, D");
    expect(c).not.toContain("E\n");
    expect(c).toContain("🎬 Director: Nelson Dilipkumar");
    expect(c).toContain("📅 Release: 2027-06-12");
    expect(c).toContain("Trailer dekha?");
    expect(c).toContain("#Jailer2");
    expect(captionProblem(c)).toBeNull();
  });

  it("always fits the Telegram photo caption limit", () => {
    const c = buildDiscussionCaption({ ...base, overview: "word ".repeat(600) }, NOW);
    expect(c.length).toBeLessThanOrEqual(CAPTION_LIMIT);
    expect(c).toContain("…");
    expect(c.trim().endsWith("#HindiDubbed")).toBe(true);
  });

  it("omits missing rating and overview", () => {
    const c = buildDiscussionCaption({ ...base, overview: "", rating: null }, NOW);
    expect(c).not.toContain("⭐");
    expect(c).not.toContain("📝");
  });
});

describe("captionProblem", () => {
  it("blocks bot links, bot usernames and download wording", () => {
    expect(captionProblem("Dekho https://t.me/Cinedbot")).toMatch(/link/);
    expect(captionProblem("Search karo @Cinedbot par")).toMatch(/bot/);
    expect(captionProblem("Movie upload ho gayi hai")).toMatch(/download/);
    expect(captionProblem("Free download")).toMatch(/download/);
    expect(captionProblem("")).toMatch(/khali/);
    expect(captionProblem("x".repeat(CAPTION_LIMIT + 1))).toMatch(/lamba/);
  });

  it("allows the configured discussion group link", () => {
    expect(captionProblem("Join: https://t.me/+AbC123", "https://t.me/+AbC123")).toBeNull();
    expect(captionProblem("Join: t.me/+AbC123/", "https://t.me/+AbC123")).toBeNull();
    expect(captionProblem("Join: https://t.me/other", "https://t.me/+AbC123")).toMatch(/link/);
  });
});

describe("normaliseGroupLink", () => {
  it.each([
    ["@cinetalk", "https://t.me/cinetalk"],
    ["t.me/+AbC-12_x", "https://t.me/+AbC-12_x"],
    ["https://t.me/cinetalk/", "https://t.me/cinetalk"],
    ["https://example.com/x", null],
    ["", null],
  ])("%s → %s", (raw, out) => expect(normaliseGroupLink(raw)).toBe(out));
});
