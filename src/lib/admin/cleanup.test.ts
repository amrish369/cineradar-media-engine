import { describe, expect, it } from "vitest";
import { cleanupJobOk, cleanupSummary, parseCleanupJobs } from "./cleanup";

describe("cleanup helpers", () => {
  it("sums removed rows and drops empty tables", () => {
    const s = cleanupSummary({
      delete_queue: 5,
      convos: 0,
      broadcast_jobs: 2,
      payload_store: "12",
    });
    expect(s.total).toBe(19);
    expect(s.tables.map((t) => t.name)).toEqual([
      "payload_store",
      "delete_queue",
      "broadcast_jobs",
    ]);
    expect(cleanupSummary(null)).toEqual({ total: 0, tables: [] });
  });

  it("parses cleanup_status output safely", () => {
    expect(parseCleanupJobs(null)).toEqual([]);
    const jobs = parseCleanupJobs([
      {
        name: "cleanup-extra-data-daily",
        schedule: "37 3 * * *",
        active: true,
        last_run: null,
        last_status: null,
      },
      { schedule: "x" },
      "bad",
    ]);
    expect(jobs).toHaveLength(1);
    expect(jobs[0].last_run).toBeNull();
  });

  it("flags paused, failed, stale and never-run jobs", () => {
    const now = Date.parse("2026-12-18T12:00:00Z");
    const base = {
      name: "j",
      schedule: "",
      active: true,
      last_run: "2026-12-18T03:17:00Z",
      last_status: "succeeded",
    };
    expect(cleanupJobOk(base, now)).toBe(true);
    expect(cleanupJobOk({ ...base, active: false }, now)).toBe(false);
    expect(cleanupJobOk({ ...base, last_status: "failed" }, now)).toBe(false);
    expect(cleanupJobOk({ ...base, last_run: "2026-12-15T03:17:00Z" }, now)).toBe(false);
    expect(cleanupJobOk({ ...base, last_run: null, last_status: null }, now)).toBe(false);
  });
});
