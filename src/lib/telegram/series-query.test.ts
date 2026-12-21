import { describe, expect, it } from "vitest";
import { extractSeriesIntent } from "./series-query";
import type { MovieRow } from "./db.server";

describe("extractSeriesIntent", () => {
  it.each([
    ["Rangbaaz season 1", "rangbaaz", 1, null],
    ["Panchayat S3", "panchayat", 3, null],
    ["panchayat season 4", "panchayat", 4, null],
    ["Mirzapur s02e05", "mirzapur", 2, 5],
    ["mirzapur S2 E5", "mirzapur", 2, 5],
    ["Panchayat season 2 episode 3", "panchayat", 2, 3],
    ["panchayat 2nd season", "panchayat", 2, null],
    ["Panchayat pehla season", "panchayat", 1, null],
    ["rangbaaz seson 1", "rangbaaz", 1, null],
    ["Farzi 1x04", "farzi", 1, 4],
    ["Panchayat web series", "panchayat", null, null],
    ["Rangbaaz all episodes", "rangbaaz", null, null],
    ["Asur ep 3", "asur", null, 3],
  ])("%s", (q, base, season, episode) => {
    const r = extractSeriesIntent(q);
    expect(r).toMatchObject({ base, season, episode, isSeries: true });
  });

  it("leaves plain movie names alone", () => {
    expect(extractSeriesIntent("Dangal")).toEqual({
      base: "dangal",
      season: null,
      episode: null,
      isSeries: false,
    });
    expect(extractSeriesIntent("Golmaal 3")).toEqual({
      base: "golmaal 3",
      season: null,
      episode: null,
      isSeries: false,
    });
    expect(extractSeriesIntent("Stree 2")).toMatchObject({ base: "stree 2", isSeries: false });
  });
});

describe("season query finds the stored series", () => {
  it("'Rangbaaz season 1' and 'Panchayat S3' hit the show rows", async () => {
    const { smartSearch } = await import("./search.server");
    const { groupSeriesCatalog } = await import("./smart-parse.server");
    const rows = [
      { id: 1, title: "Rangbaaz S01 Combined 720p", year: 2018, media_type: "TV", tmdb_id: 10 },
      { id: 2, title: "Rangbaaz S04E01 720p", year: 2018, media_type: "TV", tmdb_id: 10 },
      { id: 3, title: "Panchayat S03E01 1080p", year: 2020, media_type: "TV", tmdb_id: 20 },
      { id: 4, title: "Panchayat S03E02 1080p", year: 2020, media_type: "TV", tmdb_id: 20 },
      { id: 5, title: "Dangal 2016 720p", year: 2016, media_type: "Movie" },
    ] as unknown as MovieRow[];
    for (const [q, season, ids] of [
      ["Rangbaaz season 1", 1, [1, 2]],
      ["Panchayat S3", 3, [3, 4]],
    ] as const) {
      expect(smartSearch(rows, q)).toHaveLength(0); // old behaviour: full text found nothing
      const intent = extractSeriesIntent(q);
      expect(intent.season).toBe(season);
      const hits = smartSearch(rows, intent.base);
      expect(hits.map((h) => h.id).sort()).toEqual([...ids]);
      const groups = groupSeriesCatalog(hits);
      expect(groups).toHaveLength(1);
      expect(groups[0]!.files.some((f) => f.season === season)).toBe(true);
    }
  });
});
