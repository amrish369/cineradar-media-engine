import { describe, expect, it } from "vitest";
import { pickAvailable } from "./available-match";
import { parseQuery } from "./bot/search/query.server";
import { readBotSource } from "./bot/read-source.testing";
import type { MovieRow } from "./db.server";

const row = (id: number, title: string, year: number | null, extra: Partial<MovieRow> = {}) =>
  ({ id, title, year, language: "Telugu", quality: "720p", ...extra }) as MovieRow;

describe("already-available check before a request", () => {
  const rows = [
    row(1, "VRUSHAKARMA", 2026),
    row(2, "Vrushakarma", 2026, { language: "Multi Audio" }),
    row(3, "Dark Knight", 2008),
    row(4, "War 2", 2025),
  ];

  it("finds an uploaded title whatever its case", () => {
    expect(pickAvailable(rows, { title: "Vrushakarma", year: "2026" }).map((m) => m.id)).toEqual([
      1, 2,
    ]);
  });

  it("does not treat a longer or sequel title as the same movie", () => {
    expect(pickAvailable(rows, { title: "Dark", year: "" })).toEqual([]);
    expect(pickAvailable(rows, { title: "War", year: "2019" })).toEqual([]);
  });

  it("respects the year and matches by TMDB id", () => {
    expect(pickAvailable(rows, { title: "Vrushakarma", year: "2010" })).toEqual([]);
    const byId = [row(9, "Some Other Name", 2026, { tmdb_id: 555 })];
    expect(pickAvailable(byId, { title: "Vrushakarma", year: "2026", tmdbId: 555 })).toHaveLength(
      1,
    );
  });

  it("request confirm checks the catalog before asking the admin", () => {
    expect(readBotSource()).toContain("findAvailableFor({ title, year, tmdbId: stored.tmdbId })");
    expect(readBotSource()).not.toContain("Phir bhi Request Karein");
  });
});

describe("search ignores 'dubbed'", () => {
  it("Vrushakarma Hindi dubbed → vrushakarma + Hindi", () => {
    expect(parseQuery("Vrushakarma Hindi dubbed")).toEqual({
      movieName: "vrushakarma",
      year: null,
      language: "Hindi",
    });
    expect(parseQuery("pushpa 2 dub").movieName).toBe("pushpa 2");
  });
});
