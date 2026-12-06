import { describe, expect, test } from "vitest";
import { seriesCoreTitle, uploadIdentity, withSeriesTag } from "./smart-parse.server";

describe("uploadIdentity", () => {
  test("combined season packs are web series with a clean show name", () => {
    for (const name of [
      "Mirzapur S01 COMBINED 720p 10bit AMZN WEBRip x265 HEVC Hindi AAC mp4",
      "Mirzapur DS4K AAC5 S01 Combined",
      "Mirzapur mkvCinema S01 Combined",
      "Mirzapur.S01.COMBINED.720p.mkv",
    ]) {
      const id = uploadIdentity(name);
      expect(id.isSeries, name).toBe(true);
      expect(id.seriesTitle, name).toBe("Mirzapur");
      expect(id.season, name).toBe(1);
      expect(id.combined, name).toBe(true);
    }
  });

  test("episode files are web series", () => {
    const id = uploadIdentity("Panchayat S03E02 1080p Hindi");
    expect(id).toMatchObject({
      isSeries: true,
      seriesTitle: "Panchayat",
      season: 3,
      episode_start: 2,
    });
  });

  test("movies stay movies", () => {
    expect(uploadIdentity("War 2019 720p Hindi").isSeries).toBe(false);
    // Episode number without a season is ambiguous: keep the old movie+TV search.
    expect(uploadIdentity("Star Wars Episode 4 1080p").isSeries).toBe(false);
  });

  test("stored title is show name + season tag, without release tags", () => {
    const name = "Mirzapur DS4K AAC5 S01 Combined";
    expect(withSeriesTag(uploadIdentity(name).seriesTitle!, name)).toBe("Mirzapur S01 Combined");
  });

  test("uploader tags are cut but real multi-word names survive", () => {
    expect(seriesCoreTitle("Mirzapur mkvCinema").title).toBe("Mirzapur");
    expect(seriesCoreTitle("Mirzapur vegamovies").title).toBe("Mirzapur");
    expect(seriesCoreTitle("The Family Man").title).toBe("The Family Man");
    expect(seriesCoreTitle("Made in Heaven").title).toBe("Made in Heaven");
  });
});
