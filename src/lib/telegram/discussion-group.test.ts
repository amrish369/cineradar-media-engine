import { describe, expect, it } from "vitest";
import {
  ASK_NEXT_UPLOAD,
  AVAILABLE_MSG,
  UPCOMING_MSG,
  buildFollowUpText,
  discussionAvailability,
  formatReleaseDate,
  isDiscussionVoteCallback,
  matchCatalog,
  parseVoteCallback,
  reactionRow,
  tallyVotes,
  trailerUrl,
  voteCallbackData,
  voteKey,
  votePrefix,
  voteToast,
  type CatalogHit,
} from "./discussion-post";
import { readBotOrder, readBotSource } from "./bot/read-source.testing";

const meta = {
  kind: "Movie" as const,
  tmdbId: 101,
  title: "Jailer 2",
  year: 2026,
  releaseDate: "2026-06-12",
};

describe("discussion availability", () => {
  const rows: CatalogHit[] = [
    { id: 1, title: "Jailer", year: 2023, tmdb_id: 55, media_type: "Movie" },
    { id: 2, title: "Jailer 2", year: 2026, tmdb_id: null, media_type: null },
    { id: 3, title: "Something", year: 2026, tmdb_id: 101, media_type: "TV" },
  ];
  it("matches by TMDB id of the same kind first", () => {
    expect(
      matchCatalog(meta, [
        ...rows,
        { id: 9, title: "X", year: 1, tmdb_id: 101, media_type: "Movie" },
      ])?.id,
    ).toBe(9);
  });
  it("falls back to title + year, ignoring a TV row with the same id", () => {
    expect(matchCatalog(meta, rows)?.id).toBe(2);
    expect(matchCatalog({ ...meta, year: 2019 }, rows)).toBeNull();
    expect(matchCatalog({ ...meta, kind: "TV" }, rows)?.id).toBe(3);
  });
  it("classifies available / upcoming / unavailable", () => {
    const now = new Date("2026-01-01T00:00:00Z");
    expect(discussionAvailability(meta, rows[1], now)).toBe("available");
    expect(discussionAvailability(meta, null, now)).toBe("upcoming");
    expect(discussionAvailability({ releaseDate: "2020-01-01" }, null, now)).toBe("unavailable");
  });
  it("uses the exact requested messages and asks for the next upload", () => {
    const a = buildFollowUpText(meta, "available", []);
    expect(a.startsWith(AVAILABLE_MSG)).toBe(true);
    const u = buildFollowUpText(meta, "upcoming", [
      { tmdbId: 5, kind: "Movie", title: "Vikram", year: 2022, catalogId: 7 },
    ]);
    expect(u.startsWith(UPCOMING_MSG)).toBe(true);
    expect(u).toContain("📅 Release Date: 12 Jun 2026");
    expect(u).toContain("✅ Vikram (2022) — CineRadar par available");
    expect(u.endsWith(ASK_NEXT_UPLOAD)).toBe(true);
    expect(
      buildFollowUpText(meta, "unavailable", [
        { tmdbId: 6, kind: "Movie", title: "Leo", year: 2023 },
      ]),
    ).toContain("• Leo (2023)");
  });
  it("formats dates and trailer links", () => {
    expect(formatReleaseDate("2026-12-05")).toBe("5 Dec 2026");
    expect(formatReleaseDate("bad")).toBeNull();
    expect(trailerUrl("abc123XYZ_-", meta)).toBe("https://www.youtube.com/watch?v=abc123XYZ_-");
    expect(trailerUrl(null, meta)).toContain("youtube.com/results?search_query=Jailer%202%202026");
  });
});

describe("discussion reactions", () => {
  it("round-trips callback data", () => {
    const d = voteCallbackData("interested", "TV", 1399);
    expect(d).toBe("dv:i:T:1399");
    expect(parseVoteCallback(d)).toEqual({ reaction: "interested", kind: "TV", tmdbId: 1399 });
    expect(isDiscussionVoteCallback("dv:x:M:1")).toBe(false);
    expect(isDiscussionVoteCallback("rand_any")).toBe(false);
  });
  it("builds the three buttons with counts", () => {
    const row = reactionRow("Movie", 7, { excited: 2, interested: 0, not: 1 });
    expect(row.map((b) => b.text)).toEqual([
      "🔥 Excited (2)",
      "👍 Interested",
      "👎 Not Interested (1)",
    ]);
  });
  it("one vote key per user and title", () => {
    expect(voteKey("Movie", 7, 42)).toBe("dvote:M:7:42");
    expect(voteKey("Movie", 7, 42).startsWith(votePrefix("Movie", 7))).toBe(true);
    expect(
      tallyVotes([{ reaction: "excited" }, { reaction: "not" }, { reaction: "excited" }, {}]),
    ).toEqual({ excited: 2, interested: 0, not: 1 });
  });
  it("toasts are Hinglish and explain duplicates and changes", () => {
    expect(voteToast("interested", "interested", true)).toContain("pehle hi");
    expect(voteToast("interested", "not", false)).toContain("Vote badal gaya");
    expect(voteToast(null, "excited", true)).toContain("DM mein bata dega");
  });
});

describe("vote buttons reach the handler in the silent group", () => {
  it("guard routes dv: callbacks to handleDiscussionVote", async () => {
    const src = readBotSource();
    const guard = src.indexOf("isDiscussionChat(ctx.chat?.id, discussionId)");
    const vote = src.indexOf("handleDiscussionVote(ctx)");
    expect(guard).toBeGreaterThan(0);
    expect(vote).toBeGreaterThan(guard);
    const order = readBotOrder();
    expect(order.indexOf("registerDiscussionGuard")).toBeGreaterThan(-1);
    expect(order.indexOf("registerDiscussionGuard")).toBeLessThan(
      order.indexOf("registerCallbackHandler"),
    );
  });
});
