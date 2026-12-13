import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  filesForLanguage,
  filesForQuality,
  groupMovieFiles,
  movieCoreTitle,
  movieLanguageOptions,
  movieLanguages,
  movieQualityOptions,
  qualityBucket,
  type MovieCatalogRow,
} from "./movie-catalog";

let id = 0;
const row = (p: Partial<MovieCatalogRow>): MovieCatalogRow => ({
  id: ++id,
  title: "Pushpa 2 The Rule",
  year: 2024,
  language: "Hindi",
  quality: "720p",
  file_size: 1,
  tmdb_id: null,
  ...p,
});

describe("movie quality buckets", () => {
  it("maps quality text to 480p/720p/1080p/4K", () => {
    expect(qualityBucket({ quality: "480p", title: "" })).toBe("480p");
    expect(qualityBucket({ quality: "720p HEVC", title: "" })).toBe("720p");
    expect(qualityBucket({ quality: "1080p", title: "" })).toBe("1080p");
    expect(qualityBucket({ quality: "2160p", title: "" })).toBe("4K");
    expect(qualityBucket({ quality: "4K HDR", title: "" })).toBe("4K");
    expect(qualityBucket({ quality: null, title: "War 2 2025 1080p" })).toBe("1080p");
    expect(qualityBucket({ quality: "HDRip", title: "Saiyaara" })).toBe("Other");
  });
});

describe("movie languages", () => {
  it("splits multi-language files and normalises short names", () => {
    expect(movieLanguages({ language: "Hindi" })).toEqual(["Hindi"]);
    expect(movieLanguages({ language: "Hin + Tam" })).toEqual(["Hindi", "Tamil"]);
    expect(movieLanguages({ language: "Dual Audio [Hindi-English]" })).toEqual([
      "Hindi",
      "English",
    ]);
    expect(movieLanguages({ language: "Dual Audio" })).toEqual(["Dual Audio"]);
    expect(movieLanguages({ language: null })).toEqual(["Unknown"]);
  });
});

describe("movie grouping", () => {
  it("cleans release tags from names", () => {
    expect(movieCoreTitle("Pushpa 2 The Rule 2024 Hindi 1080p HEVC")).toBe("Pushpa 2 The Rule");
    expect(movieCoreTitle("3 Idiots")).toBe("3 Idiots");
    expect(movieCoreTitle("Stree 2")).toBe("Stree 2");
  });

  it("puts 7 files of one movie into one group", () => {
    const rows = [
      row({ quality: "480p" }),
      row({ quality: "720p" }),
      row({ quality: "1080p" }),
      row({ quality: "2160p" }),
      row({ quality: "720p", language: "Telugu" }),
      row({ title: "Pushpa 2 The Rule 2024 Hindi 1080p HEVC", year: null }),
      row({ quality: "480p", tmdb_id: 857598 }),
    ];
    const groups = groupMovieFiles(rows);
    expect(groups).toHaveLength(1);
    expect(groups[0].files).toHaveLength(7);
    expect(movieQualityOptions(groups[0].files).map((o) => o.quality)).toEqual([
      "480p",
      "720p",
      "1080p",
      "4K",
    ]);
  });

  it("keeps different movies with the same name apart", () => {
    const groups = groupMovieFiles([
      row({ title: "Don", year: 1978 }),
      row({ title: "Don", year: 2006 }),
      row({ title: "Stree", year: 2018, tmdb_id: 1 }),
      row({ title: "Stree", year: 2018, tmdb_id: 2 }),
    ]);
    expect(groups).toHaveLength(4);
  });

  it("merges files that share a TMDB id even when names differ", () => {
    const groups = groupMovieFiles([
      row({ title: "KGF Chapter 2", tmdb_id: 7 }),
      row({ title: "K.G.F Chapter 2", tmdb_id: 7, year: 2022 }),
    ]);
    expect(groups).toHaveLength(1);
  });

  it("never merges web-series files into a movie", () => {
    const groups = groupMovieFiles([row({ title: "Mirzapur" }), row({ title: "Mirzapur S01E01" })]);
    expect(groups).toHaveLength(2);
  });

  it("keeps the order of the best-ranked file", () => {
    const groups = groupMovieFiles([
      row({ title: "War 2", year: 2025 }),
      row({ title: "Stree 2" }),
      row({ title: "War 2", year: 2025 }),
    ]);
    expect(groups.map((g) => g.title)).toEqual(["War 2", "Stree 2"]);
  });

  it("filters by quality, then language", () => {
    const files = [
      row({ quality: "720p" }),
      row({ quality: "720p", language: "Hindi + Tamil" }),
      row({ quality: "720p", language: "Telugu" }),
      row({ quality: "1080p" }),
    ];
    const q = filesForQuality(files, "720p");
    expect(q).toHaveLength(3);
    expect(movieLanguageOptions(q)).toEqual([
      { language: "Hindi", count: 2 },
      { language: "Tamil", count: 1 },
      { language: "Telugu", count: 1 },
    ]);
    expect(filesForLanguage(q, "Tamil")).toHaveLength(1);
    expect(filesForLanguage(q, "*")).toHaveLength(3);
  });
});

describe("bot wiring", () => {
  const src = readFileSync(new URL("./bot.server.ts", import.meta.url), "utf8");
  it("search results show one button per movie and route mg/mq/ml callbacks", () => {
    expect(src).toContain("const groups = groupMovieFiles(ranked);");
    expect(src).toContain("`mg|${key}|${start + i}`");
    expect(src).toContain(
      'data.startsWith("mg|") || data.startsWith("mq|") || data.startsWith("ml|")',
    );
  });
  it("files from the grouped view still go through the normal delivery (force-join checked)", () => {
    expect(src).toContain("if (single) return deliverMovieById(single.id);");
    expect(src).toContain('return deliverMovieById(Number(data.slice("send_".length)));');
  });
});
