import { describe, expect, it } from "vitest";
import {
  classifyTelegramResult,
  finalOutcome,
  pickNextBot,
  subscriberStatusFor,
  sumCounters,
} from "./broadcast";

describe("classifyTelegramResult (per-bot cases)", () => {
  it("treats a user who never started this bot as blocked for this bot", () => {
    expect(
      classifyTelegramResult({
        ok: false,
        error_code: 403,
        description: "Forbidden: bot can't initiate conversation with a user",
      }),
    ).toBe("blocked");
  });
  it("flags a revoked token as a bot error", () => {
    expect(
      classifyTelegramResult({ ok: false, error_code: 401, description: "Unauthorized" }),
    ).toBe("bot_error");
    expect(classifyTelegramResult({ ok: false, error_code: 404, description: "Not Found" })).toBe(
      "bot_error",
    );
  });
  it("retries Telegram server errors", () => {
    expect(classifyTelegramResult({ ok: false, error_code: 502, description: "Bad Gateway" })).toBe(
      "transient",
    );
  });
  it("keeps 429 as rate limited", () => {
    expect(
      classifyTelegramResult({ ok: false, error_code: 429, parameters: { retry_after: 7 } }),
    ).toBe("rate_limited");
  });
});

describe("finalOutcome / subscriberStatusFor", () => {
  it("counts exhausted retries as failed", () => {
    expect(finalOutcome("transient")).toBe("failed");
    expect(finalOutcome("bot_error")).toBe("failed");
    expect(finalOutcome("blocked")).toBe("blocked");
  });
  it("only marks blocked/deleted subscribers", () => {
    expect(subscriberStatusFor("blocked")).toBe("blocked");
    expect(subscriberStatusFor("deleted")).toBe("deleted");
    expect(subscriberStatusFor("failed")).toBeNull();
    expect(subscriberStatusFor("success")).toBeNull();
  });
});

describe("pickNextBot", () => {
  const now = new Date("2026-12-11T12:00:00Z");
  const row = (
    id: number,
    o: Partial<{ status: string; lock_until: string; updated_at: string }>,
  ) => ({
    id,
    status: "running",
    lock_until: "1970-01-01T00:00:00Z",
    updated_at: "2026-12-11T11:00:00Z",
    ...o,
  });
  it("alternates by picking the least recently updated bot", () => {
    const a = row(1, { updated_at: "2026-12-11T11:59:00Z" });
    const b = row(2, { updated_at: "2026-12-11T11:58:00Z" });
    expect(pickNextBot([a, b], now)?.id).toBe(2);
  });
  it("skips a rate-limited bot so the other keeps sending", () => {
    const limited = row(1, {
      lock_until: "2026-12-11T12:00:30Z",
      updated_at: "2026-12-11T10:00:00Z",
    });
    const ok = row(2, {});
    expect(pickNextBot([limited, ok], now)?.id).toBe(2);
  });
  it("skips finished bots and returns null when none are ready", () => {
    expect(pickNextBot([row(1, { status: "done" }), row(2, { status: "error" })], now)).toBeNull();
  });
});

describe("sumCounters", () => {
  it("adds both bots so a user of both counts twice", () => {
    const c = { total: 10, processed: 10, success: 8, failed: 1, blocked: 1, deleted: 0 };
    const d = { total: 5, processed: 3, success: 2, failed: 0, blocked: 0, deleted: 1 };
    expect(sumCounters([c, d])).toEqual({
      total: 15,
      processed: 13,
      success: 10,
      failed: 1,
      blocked: 1,
      deleted: 1,
    });
  });
});
