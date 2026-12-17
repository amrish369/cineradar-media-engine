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
  buildMovieEntries,
  fileMatchesRequestedQuality,
  movieFranchiseParts,
  movieQualityChoices,
  parseQualityRequest,
  qualityRequestTitle,
  flattenMovieFiles,
  movieFileButtonLabel,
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
  it("search results show every file as a direct button; quality requests still route via mg/mrq", () => {
    expect(src).toContain("const groups = groupMovieFiles(ranked);");
    expect(src).toContain("const items = flattenMovieFiles(groups);");
    expect(src).toContain("kb.text(movieFileButtonLabel(row, groups[group]), `send_${row.id}`)");
    expect(src).toContain("`mg|${key}|${gi}`");
    expect(src).toContain('data.startsWith("mrq|")');
    expect(src).toContain(
      'data.startsWith("mg|") || data.startsWith("mq|") || data.startsWith("ml|")',
    );
  });
  it("files from the grouped view still go through the normal delivery (force-join checked)", () => {
    expect(src).toContain("if (single) return deliverMovieById(single.id);");
    expect(src).toContain('return deliverMovieById(Number(data.slice("send_".length)));');
  });
});

describe("franchises", () => {
  it("splits sequel numbers, chapters and Roman parts", () => {
    expect(movieFranchiseParts("Baaghi 3")).toEqual({ base: "Baaghi", part: 3, numbered: true });
    expect(movieFranchiseParts("Stree 2: Sarkate Ka Aatank").base).toBe("Stree");
    expect(movieFranchiseParts("KGF Chapter 2")).toEqual({ base: "KGF", part: 2, numbered: true });
    expect(movieFranchiseParts("Rocky IV").part).toBe(4);
    expect(movieFranchiseParts("Baaghi")).toEqual({ base: "Baaghi", part: 1, numbered: false });
  });
  it("leaves titles that only contain a number alone", () => {
    for (const t of ["Article 15", "Section 375", "3 Idiots", "2 States", "Malcolm X", "Fast X"]) {
      expect(movieFranchiseParts(t).numbered).toBe(false);
    }
  });
  const rows = [
    { id: 1, title: "Baaghi 3 2020 Hindi 720p", year: 2020, language: "Hindi", quality: "720p" },
    { id: 2, title: "Baaghi 2016 Hindi 1080p", year: 2016, language: "Hindi", quality: "1080p" },
    { id: 3, title: "Baaghi 2 2018 Hindi 480p", year: 2018, language: "Hindi", quality: "480p" },
    { id: 4, title: "Don 1978 480p", year: 1978, language: "Hindi", quality: "480p" },
    { id: 5, title: "Don 2006 720p", year: 2006, language: "Hindi", quality: "720p" },
    { id: 6, title: "Baaghi 3 2020 Hindi 1080p", year: 2020, language: "Hindi", quality: "1080p" },
  ];
  it("puts Baaghi, Baaghi 2 and Baaghi 3 under one entry, in part order", () => {
    const groups = groupMovieFiles(rows);
    const entries = buildMovieEntries(groups);
    const f = entries.find((e) => e.kind === "franchise");
    expect(f && f.kind === "franchise" && f.title).toBe("Baaghi");
    expect(f && f.kind === "franchise" && f.groups.map((i) => groups[i].title)).toEqual([
      "Baaghi",
      "Baaghi 2",
      "Baaghi 3",
    ]);
  });
  it("keeps same-name movies of different years separate when there is no numbered sequel", () => {
    const entries = buildMovieEntries(groupMovieFiles(rows));
    expect(entries.filter((e) => e.kind === "movie")).toHaveLength(2);
    expect(entries).toHaveLength(3);
  });
  it("never puts web-series files into a franchise", () => {
    const groups = groupMovieFiles([
      { id: 7, title: "Mirzapur S01 Combined", year: 2018, language: "Hindi", quality: "720p" },
      { id: 8, title: "Mirzapur S02 Combined", year: 2020, language: "Hindi", quality: "720p" },
    ]);
    expect(buildMovieEntries(groups).every((e) => e.kind === "movie")).toBe(true);
  });
});

describe("quality requests", () => {
  it("lists missing standard qualities as requestable (count 0)", () => {
    const choices = movieQualityChoices([
      { id: 1, title: "X 720p", year: 2020, language: "Hindi", quality: "720p" },
    ]);
    expect(choices).toEqual([
      { quality: "480p", count: 0 },
      { quality: "720p", count: 1 },
      { quality: "1080p", count: 0 },
      { quality: "4K", count: 0 },
    ]);
  });
  it("round-trips the request title and matches only the requested quality", () => {
    const t = qualityRequestTitle("Baaghi 2", 2018, "1080p");
    expect(t).toBe("Baaghi 2 (2018) [Quality: 1080p]");
    expect(parseQualityRequest(t)).toEqual({ title: "Baaghi 2 (2018)", quality: "1080p" });
    expect(fileMatchesRequestedQuality({ title: "Baaghi 2", quality: "1080p" }, t)).toBe(true);
    expect(fileMatchesRequestedQuality({ title: "Baaghi 2", quality: "720p" }, t)).toBe(false);
    expect(
      fileMatchesRequestedQuality({ title: "Baaghi 2", quality: "720p" }, "Baaghi 2 (2018)"),
    ).toBe(true);
    expect(parseQualityRequest(qualityRequestTitle("Kalki", null, "4K")).quality).toBe("4K");
  });
  it("auto-delivery, verify and admin Fulfil all check the requested quality", () => {
    const src = readFileSync(new URL("./bot.server.ts", import.meta.url), "utf8");
    expect(src.match(/fileMatchesRequestedQuality\(/g)?.length).toBeGreaterThanOrEqual(3);
    expect(src).toContain("findPendingRequest(uid, title)");
  });
});

describe("one-tap movie results", () => {
  const GB = 1024 ** 3;
  const rows: MovieCatalogRow[] = [
    {
      id: 1,
      title: "Baaghi 2",
      year: 2018,
      language: "Hindi",
      quality: "1080p",
      file_size: 2.5 * GB,
    },
    { id: 2, title: "Baaghi", year: 2016, language: "Hindi", quality: "720p", file_size: 1.2 * GB },
    {
      id: 3,
      title: "Baaghi 2",
      year: 2018,
      language: "Hindi",
      quality: "480p",
      file_size: 450 * 1024 ** 2,
    },
    {
      id: 4,
      title: "Baaghi 3",
      year: 2020,
      language: "Hindi + English",
      quality: "4K",
      file_size: 8 * GB,
    },
    { id: 5, title: "Baaghi", year: 2016, language: null, quality: null, file_size: null },
  ];

  it("lists every file of every movie, franchise parts in order and files by quality", () => {
    const items = flattenMovieFiles(groupMovieFiles(rows));
    expect(items.map((i) => i.row.id)).toEqual([2, 5, 3, 1, 4]);
    expect(items).toHaveLength(rows.length);
  });

  it("labels a file as size · language · quality · name (year)", () => {
    const groups = groupMovieFiles(rows);
    const g = groups.find((x) => x.title === "Baaghi 2")!;
    expect(movieFileButtonLabel(g.files[1], g)).toBe("📁 2.50GB · Hindi · 1080p · Baaghi 2 (2018)");
    expect(movieFileButtonLabel(g.files[0], g)).toBe("📁 450MB · Hindi · 480p · Baaghi 2 (2018)");
    const g3 = groups.find((x) => x.title === "Baaghi 3")!;
    expect(movieFileButtonLabel(g3.files[0], g3)).toBe(
      "📁 8.00GB · Hindi+English · 4K · Baaghi 3 (2020)",
    );
  });

  it("leaves out unknown size, language and quality", () => {
    const groups = groupMovieFiles(rows);
    const g = groups.find((x) => x.title === "Baaghi")!;
    expect(movieFileButtonLabel(g.files.find((f) => f.id === 5)!, g)).toBe("📁 Baaghi (2016)");
  });

  it("shortens only the name so the details stay visible", () => {
    const label = movieFileButtonLabel(
      { id: 9, title: "x", year: 2023, language: "Hindi", quality: "1080p", file_size: 2 * GB },
      { title: "A Very Long Movie Title That Keeps Going And Going Forever", year: 2023 },
    );
    expect(label.length).toBeLessThanOrEqual(64);
    expect(label.startsWith("📁 2.00GB · Hindi · 1080p · A Very")).toBe(true);
    expect(label.endsWith("… (2023)")).toBe(true);
  });
});
