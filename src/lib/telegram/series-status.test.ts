import { describe, expect, it } from "vitest";
import { formatSeasonStatusLine, type SeasonStatus } from "./series-status.server";

const base: SeasonStatus = {
  season: 1,
  label: "S01",
  fileCount: 3,
  taggedEpisodes: 3,
  combinedSeason: false,
  releasedEpisodes: null,
  missingEpisodes: [],
  upcomingEpisodes: 0,
  nextAirDate: null,
  status: "unknown",
};

describe("series status formatting", () => {
  it("reports tagged episodes when TMDB data is unavailable", () => {
    expect(formatSeasonStatusLine(base)).toBe("• S01: 3 tagged episode(s) · 3 file(s)");
  });

  it("asks for tags on files without a season", () => {
    expect(
      formatSeasonStatusLine({
        ...base,
        season: null,
        label: "Season tag missing",
        taggedEpisodes: 0,
        status: "untagged",
      }),
    ).toBe("• Season tag missing: episode tags needed · 3 file(s)");
  });

  it("lists catalog gaps and upcoming episodes", () => {
    expect(
      formatSeasonStatusLine({
        ...base,
        releasedEpisodes: 8,
        missingEpisodes: [2, 5],
        upcomingEpisodes: 2,
        status: "partial",
      }),
    ).toBe("• S01: 6/8 released episode(s) · catalog gap: E02, E05 · 2 upcoming");
  });

  it("treats a combined season file as complete", () => {
    expect(
      formatSeasonStatusLine({
        ...base,
        releasedEpisodes: 8,
        combinedSeason: true,
        status: "complete",
      }),
    ).toBe("• S01: combined season present");
  });
});
