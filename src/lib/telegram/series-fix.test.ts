import { describe, expect, it } from "vitest";
import { groupSeriesCatalog, planSeriesFix } from "./smart-parse.server";

describe("series catalog repair", () => {
  it("rewrites messy episode titles to a canonical tag and marks them TV", () => {
    const plan = planSeriesFix({
      id: 1,
      title: "Mirzapur.S01.E03.720p.Hindi",
      year: null,
      media_type: null,
    });
    expect(plan.action).toBe("fix");
    expect(plan.patch).toMatchObject({
      title: "Mirzapur S01E03",
      media_type: "TV",
      quality: "720p",
      language: "Hindi",
    });
  });

  it("leaves an already clean TV row alone", () => {
    const plan = planSeriesFix({
      id: 2,
      title: "Panchayat S02E01",
      year: 2022,
      media_type: "TV",
      quality: "720p",
      language: "Hindi",
    });
    expect(plan.action).toBe("ok");
  });

  it("puts an episode without a season into Season 1 only when no other season exists", () => {
    expect(planSeriesFix({ id: 3, title: "Dupahiya E05", media_type: "TV" }, []).patch?.title).toBe(
      "Dupahiya S01E05",
    );
    expect(planSeriesFix({ id: 4, title: "Dupahiya E05", media_type: "TV" }, [1, 2]).action).toBe(
      "manual",
    );
  });

  it("flags TV files without any season or episode tag for manual fixing", () => {
    expect(planSeriesFix({ id: 5, title: "Kota Factory", media_type: "TV" }).action).toBe("manual");
  });

  it("skips movies", () => {
    expect(planSeriesFix({ id: 6, title: "War 2019 1080p", media_type: "Movie" }).action).toBe(
      "skip",
    );
  });

  it("merges files missing a year into the same show and fills Season 1", () => {
    const groups = groupSeriesCatalog([
      { id: 1, title: "Kota Factory S01E01", year: 2019, media_type: "TV" },
      { id: 2, title: "Kota Factory E02", year: null, media_type: "TV" },
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.files.map((f) => [f.row.id, f.season])).toEqual([
      [1, 1],
      [2, 1],
    ]);
  });
});

describe("movie titles with episode words", () => {
  it("does not treat a TMDB movie like 'Star Wars Episode 4' as a series", () => {
    expect(planSeriesFix({ id: 7, title: "Star Wars Episode 4", media_type: "Movie" }).action).toBe(
      "skip",
    );
    expect(
      groupSeriesCatalog([{ id: 7, title: "Star Wars Episode 4", media_type: "Movie" }]),
    ).toHaveLength(0);
  });
});
