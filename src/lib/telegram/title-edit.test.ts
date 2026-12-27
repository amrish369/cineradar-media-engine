import { describe, expect, it } from "vitest";
import {
  isSeriesRow,
  parseTitleEditCallback,
  titleEditCallback,
  typedTitlePlan,
} from "./title-edit";
import { readBotSource } from "./bot/read-source.testing";

describe("title edit button", () => {
  it("round-trips the movie id and rejects junk", () => {
    expect(parseTitleEditCallback(titleEditCallback(2186))).toBe(2186);
    expect(parseTitleEditCallback("tmedit_abc")).toBeNull();
    expect(parseTitleEditCallback("tmedit_0")).toBeNull();
    expect(parseTitleEditCallback("tmfix_12")).toBeNull();
    expect(titleEditCallback(2186).length).toBeLessThanOrEqual(64);
  });

  it("replaces 'Jaisa hai waisa rakhein' under a no-match upload", () => {
    const src = readBotSource();
    expect(src).not.toContain("Jaisa hai waisa rakhein");
    expect(src).toContain('startsWith("tmedit_")');
  });
});

describe("typed title plan", () => {
  it("keeps the episode tag of the saved file for a series", () => {
    const cur = { title: "Dark Light and Shadow S03E06", media_type: "TV" };
    expect(typedTitlePlan("Dark", cur)).toEqual({
      query: "Dark",
      title: "Dark S03E06",
      isSeries: true,
    });
  });

  it("drops a tag the admin typed by habit from the TMDB query", () => {
    const cur = { title: "Dark the Origin S03E04", media_type: null };
    const plan = typedTitlePlan("Dark S03E04", cur);
    expect(plan.query).toBe("Dark");
    expect(plan.title).toBe("Dark S03E04");
    expect(plan.isSeries).toBe(true);
  });

  it("uses the typed name as-is for a movie", () => {
    const cur = { title: "Pushpa The Rule Part", media_type: "Movie" };
    expect(typedTitlePlan("  Pushpa 2   The Rule ", cur)).toEqual({
      query: "Pushpa 2 The Rule",
      title: "Pushpa 2 The Rule",
      isSeries: false,
    });
  });

  it("detects series rows by TMDB type or tag", () => {
    expect(isSeriesRow({ title: "Dark S03E05", media_type: null })).toBe(true);
    expect(isSeriesRow({ title: "Mirzapur", media_type: "TV" })).toBe(true);
    expect(isSeriesRow({ title: "Pushpa 2", media_type: "Movie" })).toBe(false);
  });
});
