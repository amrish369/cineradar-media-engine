import { describe, expect, it } from "vitest";
import {
  SERIES_OR_FILTER,
  SERIES_TITLE_REGEXES,
  seriesTitleLooksLikeSeries,
} from "./series-filters";

describe("series filters", () => {
  it("keeps every PostgREST or= condition free of commas and parentheses", () => {
    const parts = SERIES_OR_FILTER.split(",");
    expect(parts).toHaveLength(SERIES_TITLE_REGEXES.length + 3);
    for (const re of SERIES_TITLE_REGEXES) expect(re).not.toMatch(/[,()]/);
  });

  it.each([
    "Mirzapur S02E05 720p",
    "Panchayat S01 E03",
    "Farzi Season 1 Complete",
    "Asur S02 Hindi 1080p",
    "Kota Factory Episode 4",
    "Scam 1992 EP 07",
    "The Office E05 480p",
    "Friends 3x12",
    "Breaking Bad Complete Series",
    "Aspirants S01 01-05 Combined",
  ])("treats %s as a possible series file", (title) => {
    expect(seriesTitleLooksLikeSeries(title)).toBe(true);
  });

  it.each([
    "Jawan 2023 1080p",
    "Pathaan Hindi",
    "Interstellar 2014",
    "Pushpa 2 The Rule",
    "Dunki 720p x265",
  ])("leaves movie %s alone", (title) => {
    expect(seriesTitleLooksLikeSeries(title)).toBe(false);
  });
});
