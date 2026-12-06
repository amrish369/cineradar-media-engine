import { describe, expect, test } from "vitest";
import { parseSmart, uploadIdentity } from "./smart-parse.server";
import { parseCaption } from "./caption.server";

describe("bracketed episode ranges keep their season", () => {
  test("S03 [E01 E04] COMBiNED is Season 3, episodes 1-4, combined", () => {
    const name = "Panchayat (2020) S03 [E01 E04] COMBiNED HINDI 1080p 10bit WE mkv";
    expect(parseSmart(name)).toMatchObject({
      title: "Panchayat",
      year: 2020,
      kind: "series",
      season: 3,
      episode_start: 1,
      episode_end: 4,
      combined: true,
      language: "Hindi",
      quality: "1080p",
    });
    expect(parseCaption(name).name).toBe("Panchayat S03E01-E04 Combined");
    expect(uploadIdentity(name)).toMatchObject({
      isSeries: true,
      seriesTitle: "Panchayat",
      season: 3,
    });
  });

  test("other bracket and spacing styles", () => {
    expect(parseCaption("Panchayat (2020) S03 [E05 E08] COMBiNED HINDI 1080p").name).toBe(
      "Panchayat S03E05-E08 Combined",
    );
    expect(parseCaption("Panchayat (2020) S01 [E01-E08] Hindi 720p").name).toBe(
      "Panchayat S01E01-E08 Combined",
    );
    expect(parseCaption("Panchayat S02 (EP01-08) Combined [Telly] 1080p").name).toBe(
      "Panchayat S02E01-E08 Combined",
    );
    expect(parseCaption("Mirzapur S01 E01 E09 720p").name).toBe("Mirzapur S01E01-E09 Combined");
  });

  test("single episodes and titles with the word We are unchanged", () => {
    expect(parseCaption("Panchayat S01E05 1080p Hindi").name).toBe("Panchayat S01E05");
    expect(parseSmart("What We Do in the Shadows S01E02 720p").title).toBe(
      "What We Do in the Shadows",
    );
    expect(parseSmart("We Are Family 2010 720p").title).toBe("We Are Family");
  });
});
