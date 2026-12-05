import { describe, expect, it } from "vitest";
import {
  classifyFileError,
  classifyStorageError,
  decideVerdict,
  findDuplicates,
  fillsReuploadSlot,
  fileAnswersRequest,
  planSeasonButtons,
  planEpisodeButtons,
  seriesRequestTitle,
  type DuplicateCandidate,
  type VerdictInput,
} from "./series-audit";
import { normalizeSeriesName } from "./smart-parse.server";

const base: VerdictInput = {
  fileCheck: "ok",
  storageCheck: null,
  hasStorageRef: true,
  placeable: true,
  metadataIssues: [],
  previousFailCount: 0,
};

describe("grouping keys", () => {
  it("merges title variations of the same show", () => {
    expect(normalizeSeriesName("Mirzapur")).toBe(normalizeSeriesName("mirzapur"));
    expect(normalizeSeriesName("Mirzapur")).toBe(normalizeSeriesName("Mirzapur."));
  });
  it("keeps unrelated shows apart", () => {
    expect(normalizeSeriesName("Panchayat")).not.toBe(normalizeSeriesName("Paatal Lok"));
  });
});

describe("Telegram error classification", () => {
  it("treats too-big files as valid", () => {
    expect(classifyFileError("Bad Request: file is too big", 400)).toBe("ok");
  });
  it("never treats network, rate-limit or server errors as file loss", () => {
    expect(classifyFileError("fetch failed")).toBe("temporary");
    expect(classifyFileError("Too Many Requests: retry after 5", 429)).toBe("temporary");
    expect(classifyFileError("Internal Server Error", 500)).toBe("temporary");
    expect(classifyFileError("Unauthorized", 401)).toBe("temporary");
  });
  it("flags invalid identifiers as permanent", () => {
    expect(classifyFileError("Bad Request: invalid file_id", 400)).toBe("permanent");
    expect(classifyFileError("Bad Request: wrong remote file identifier specified", 400)).toBe(
      "permanent",
    );
  });
  it("storage: missing message is permanent, rights problems are not", () => {
    expect(classifyStorageError("Bad Request: message to forward not found", 400)).toBe(
      "permanent",
    );
    expect(classifyStorageError("Forbidden: bot is not a member of the channel chat", 403)).toBe(
      "temporary",
    );
    expect(classifyStorageError("Bad Request: chat not found", 400)).toBe("temporary");
  });
});

describe("verification verdicts", () => {
  it("verifies a working file", () => {
    expect(decideVerdict(base).status).toBe("verified");
  });
  it("repairs from the storage copy when only file_id is broken", () => {
    const v = decideVerdict({ ...base, fileCheck: "permanent", storageCheck: "ok" });
    expect(v.status).toBe("verified");
    expect(v.repairFromStorage).toBe(true);
  });
  it("keeps unplaceable files in review", () => {
    expect(decideVerdict({ ...base, placeable: false }).status).toBe("unverified");
  });
  it("never invalidates on a temporary error, and does not count it as a failure", () => {
    const v = decideVerdict({ ...base, fileCheck: "temporary", previousFailCount: 5 });
    expect(v.status).toBe("unverified");
    expect(v.failCount).toBe(5);
  });
  it("needs two failed runs before a file is invalid", () => {
    const first = decideVerdict({ ...base, fileCheck: "permanent", storageCheck: "permanent" });
    expect(first.status).toBe("unverified");
    expect(first.failCount).toBe(1);
    const second = decideVerdict({
      ...base,
      fileCheck: "permanent",
      storageCheck: "permanent",
      previousFailCount: 1,
    });
    expect(second.status).toBe("invalid");
  });
  it("a temporary storage error blocks an invalid verdict", () => {
    const v = decideVerdict({
      ...base,
      fileCheck: "permanent",
      storageCheck: "temporary",
      previousFailCount: 3,
    });
    expect(v.status).toBe("unverified");
  });
});

describe("duplicates", () => {
  const row = (over: Partial<DuplicateCandidate>): DuplicateCandidate => ({
    movie_id: 1,
    series_key: "mirzapur",
    season: 1,
    episode_start: 1,
    episode_end: 1,
    combined: false,
    quality: "720p",
    language: "Hindi",
    file_size: 1000,
    file_id: null,
    status: "verified",
    archived: true,
    ...over,
  });
  it("keeps the best copy of the same file", () => {
    const d = findDuplicates([
      row({ movie_id: 1, archived: false, file_id: "A" }),
      row({ movie_id: 2, file_id: "A" }),
    ]);
    expect(d.get(1)).toBe(2);
    expect(d.has(2)).toBe(false);
  });
  it("matches same slot, quality and size", () => {
    const d = findDuplicates([row({ movie_id: 1 }), row({ movie_id: 2 })]);
    expect(d.get(2)).toBe(1);
  });
  it("does not merge different qualities, episodes or invalid rows", () => {
    expect(
      findDuplicates([row({ movie_id: 1 }), row({ movie_id: 2, quality: "1080p" })]).size,
    ).toBe(0);
    expect(
      findDuplicates([row({ movie_id: 1 }), row({ movie_id: 2, episode_start: 2, episode_end: 2 })])
        .size,
    ).toBe(0);
    expect(
      findDuplicates([row({ movie_id: 1 }), row({ movie_id: 2, status: "invalid" })]).size,
    ).toBe(0);
  });
});

describe("re-upload matching", () => {
  const slot = {
    series_key: "mirzapur",
    season: 2,
    episode_start: 5,
    episode_end: 5,
    combined: false,
  };
  it("a matching episode or covering range fills the slot", () => {
    expect(fillsReuploadSlot(slot, { ...slot })).toBe(true);
    expect(
      fillsReuploadSlot(slot, { ...slot, episode_start: 1, episode_end: 10, combined: true }),
    ).toBe(true);
  });
  it("other episodes, seasons or shows do not", () => {
    expect(fillsReuploadSlot(slot, { ...slot, episode_start: 6, episode_end: 6 })).toBe(false);
    expect(fillsReuploadSlot(slot, { ...slot, season: 3 })).toBe(false);
    expect(fillsReuploadSlot(slot, { ...slot, series_key: "panchayat" })).toBe(false);
  });
  it("a full-season slot needs a full-season file", () => {
    const full = { ...slot, episode_start: null, episode_end: null, combined: true };
    expect(fillsReuploadSlot(full, full)).toBe(true);
    expect(fillsReuploadSlot(full, slot)).toBe(false);
  });
});

describe("season/episode requests", () => {
  const file = {
    series_key: "mirzapur",
    season: 2,
    episode_start: 5,
    episode_end: 5,
    combined: false,
    tmdb_id: 67744,
  };
  it("delivers an episode file to its episode request", () => {
    expect(
      fileAnswersRequest(
        { kind: "episode", series_key: "mirzapur", tmdb_id: null, season: 2, episode: 5 },
        file,
      ),
    ).toBe("deliver");
    expect(
      fileAnswersRequest(
        { kind: "episode", series_key: "mirzapur", tmdb_id: null, season: 2, episode: 6 },
        file,
      ),
    ).toBe(null);
  });
  it("matches by TMDB id even if the title differs", () => {
    expect(
      fileAnswersRequest(
        { kind: "episode", series_key: "mirzapur s", tmdb_id: 67744, season: 2, episode: 5 },
        file,
      ),
    ).toBe("deliver");
  });
  it("season requests: full season delivers, an episode notifies", () => {
    const req = { kind: "season", series_key: "mirzapur", tmdb_id: null, season: 2, episode: null };
    expect(fileAnswersRequest(req, file)).toBe("season_progress");
    expect(
      fileAnswersRequest(req, { ...file, episode_start: null, episode_end: null, combined: true }),
    ).toBe("deliver");
    expect(fileAnswersRequest({ ...req, season: 3 }, file)).toBe(null);
  });
  it("builds readable request titles", () => {
    expect(seriesRequestTitle("Mirzapur", 2, 5, 2018)).toBe("Mirzapur (2018) S02E05");
    expect(seriesRequestTitle("Mirzapur", 3, null)).toBe("Mirzapur S03 (full season)");
  });
});

describe("navigation planning", () => {
  it("shows every released season in order, marking missing ones", () => {
    expect(planSeasonButtons([1, 3], [1, 2, 3, 4])).toEqual([
      { season: 1, available: true },
      { season: 2, available: false },
      { season: 3, available: true },
      { season: 4, available: false },
    ]);
  });
  it("keeps indexed seasons TMDB does not know about", () => {
    expect(planSeasonButtons([5], [])).toEqual([{ season: 5, available: true }]);
  });
  it("lists episodes numerically with request buttons for gaps", () => {
    expect(planEpisodeButtons([3, 1], [1, 2, 3, 4], [1, 3], false)).toEqual([
      { episode: 1, available: true },
      { episode: 2, available: false },
      { episode: 3, available: true },
      { episode: 4, available: false },
    ]);
  });
  it("does not ask for episodes covered by a range or a full-season file", () => {
    expect(planEpisodeButtons([], [1, 2, 3], [1, 2], false)).toEqual([
      { episode: 3, available: false },
    ]);
    expect(planEpisodeButtons([], [1, 2, 3], [], true)).toEqual([]);
  });
});
