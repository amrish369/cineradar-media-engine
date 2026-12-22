import { describe, expect, it } from "vitest";
import {
  filterGroups,
  groupLabel,
  groupRequests,
  kindCounts,
  parseRequest,
  type RawRequest,
} from "./request-groups";

let id = 0;
function req(title: string, user: number, extra: Partial<RawRequest> = {}): RawRequest {
  id++;
  return {
    id,
    user_id: user,
    username: null,
    title,
    status: "pending",
    created_at: `2026-12-1${id % 9}T10:00:00Z`,
    ...extra,
  };
}

describe("request groups", () => {
  it("puts the same movie from many users in one row", () => {
    const rows = [
      ...Array.from({ length: 15 }, (_, i) => req(i % 2 ? "Pushpa 3" : "Pushpa 3 (2026)", i + 1)),
      req("War 2", 99),
    ];
    const groups = groupRequests(rows);
    expect(groups[0].title).toBe("Pushpa 3");
    expect(groups[0].users).toBe(15);
    expect(groups[0].pendingIds).toHaveLength(15);
    expect(groups[0].year).toBe(2026);
    expect(groups[1].title).toBe("War 2");
  });

  it("counts a user once even if they asked twice", () => {
    const g = groupRequests([req("Dangal", 1), req("dangal", 1), req("Dangal", 2)])[0];
    expect(g.users).toBe(2);
    expect(g.pending).toBe(3);
  });

  it("detects season, episode, quality and series requests", () => {
    expect(parseRequest(req("Panchayat (2020) S03 (full season)", 1)).kind).toBe("season");
    const ep = parseRequest(req("Panchayat (2020) S03E05", 1));
    expect([ep.kind, ep.season, ep.episode, ep.base]).toEqual(["episode", 3, 5, "Panchayat"]);
    const q = parseRequest(req("Baaghi 2 (2018) [Quality: 1080p]", 1));
    expect([q.kind, q.quality, q.base]).toEqual(["quality", "1080p", "Baaghi 2"]);
    expect(parseRequest(req("[TV Series] Mirzapur (2018)", 1)).kind).toBe("series");
    expect(parseRequest(req("Kalki 2898 AD", 1)).kind).toBe("movie");
  });

  it("uses the season/episode columns when present", () => {
    const p = parseRequest(
      req("Panchayat S03E05", 1, {
        kind: "season",
        season: 3,
        episode: null,
        series_key: "panchayat",
      }),
    );
    expect([p.kind, p.season, p.episode, p.seriesKey]).toEqual(["season", 3, null, "panchayat"]);
  });

  it("filters by kind, status and search", () => {
    const groups = groupRequests([
      req("Pushpa 3", 1),
      req("Panchayat S03E05", 2),
      req("Baaghi 2 (2018) [Quality: 1080p]", 3),
      req("Dangal", 4, { status: "fulfilled" }),
    ]);
    expect(kindCounts(groups)).toMatchObject({ all: 4, movie: 2, episode: 1, quality: 1 });
    expect(filterGroups(groups, { kind: "episode" }).map((g) => g.title)).toEqual(["Panchayat"]);
    expect(filterGroups(groups, { status: "pending" })).toHaveLength(3);
    expect(filterGroups(groups, { status: "fulfilled" }).map((g) => g.title)).toEqual(["Dangal"]);
    expect(filterGroups(groups, { search: "push" }).map((g) => g.title)).toEqual(["Pushpa 3"]);
  });

  it("labels rows", () => {
    expect(
      groupLabel({
        kind: "episode",
        title: "Panchayat",
        year: 2020,
        season: 3,
        episode: 5,
        quality: null,
      }),
    ).toBe("Panchayat (2020) — S03E05");
    expect(
      groupLabel({
        kind: "quality",
        title: "Baaghi 2",
        year: 2018,
        season: null,
        episode: null,
        quality: "1080p",
      }),
    ).toBe("Baaghi 2 (2018) — 1080p");
  });
});
