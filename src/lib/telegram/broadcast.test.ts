import { describe, expect, it } from "vitest";
import {
  addOutcome,
  batchSizeFromEnv,
  buildSendRequests,
  classifyTelegramResult,
  escapeHtml,
  CAPTION_LIMIT,
} from "./broadcast";

describe("classifyTelegramResult", () => {
  it("maps Telegram responses", () => {
    expect(classifyTelegramResult({ ok: true })).toBe("success");
    expect(
      classifyTelegramResult({
        ok: false,
        error_code: 403,
        description: "Forbidden: bot was blocked by the user",
      }),
    ).toBe("blocked");
    expect(
      classifyTelegramResult({
        ok: false,
        error_code: 403,
        description: "Forbidden: user is deactivated",
      }),
    ).toBe("deleted");
    expect(
      classifyTelegramResult({
        ok: false,
        error_code: 400,
        description: "Bad Request: chat not found",
      }),
    ).toBe("deleted");
    expect(
      classifyTelegramResult({
        ok: false,
        error_code: 429,
        description: "Too Many Requests: retry after 7",
        parameters: { retry_after: 7 },
      }),
    ).toBe("rate_limited");
    expect(
      classifyTelegramResult({
        ok: false,
        error_code: 400,
        description: "Bad Request: can't parse entities",
      }),
    ).toBe("failed");
    expect(classifyTelegramResult(null)).toBe("transient");
  });
});

describe("buildSendRequests", () => {
  const job = { text: "Hi <b>all</b>", photo_url: null, parse_mode: "HTML" };
  it("sends text messages", () => {
    expect(buildSendRequests(5, job)).toEqual([
      { method: "sendMessage", body: { chat_id: 5, parse_mode: "HTML", text: "Hi <b>all</b>" } },
    ]);
  });
  it("uses a caption for short photo broadcasts", () => {
    const r = buildSendRequests(5, { ...job, photo_url: "https://x/p.jpg" });
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({
      method: "sendPhoto",
      body: { photo: "https://x/p.jpg", caption: job.text },
    });
  });
  it("splits photo + long text beyond caption limit", () => {
    const r = buildSendRequests(5, {
      ...job,
      text: "a".repeat(CAPTION_LIMIT + 1),
      photo_url: "https://x/p.jpg",
    });
    expect(r.map((x) => x.method)).toEqual(["sendPhoto", "sendMessage"]);
  });
});

describe("helpers", () => {
  it("counts outcomes immutably", () => {
    const c = { success: 1, failed: 0, blocked: 0, deleted: 0 };
    expect(addOutcome(c, "blocked")).toEqual({ success: 1, failed: 0, blocked: 1, deleted: 0 });
    expect(c.blocked).toBe(0);
  });
  it("parses batch size safely", () => {
    expect(batchSizeFromEnv(undefined)).toBe(35);
    expect(batchSizeFromEnv("abc")).toBe(35);
    expect(batchSizeFromEnv("0")).toBe(35);
    expect(batchSizeFromEnv("200")).toBe(200);
    expect(batchSizeFromEnv("5000")).toBe(900);
  });
  it("escapes HTML", () => expect(escapeHtml("a<b>&")).toBe("a&lt;b&gt;&amp;"));
});

import {
  dbLimitMbFromEnv,
  dbUsageSummary,
  formatBytes,
  isParseError,
  isSubrequestLimit,
  shouldPiggyback,
  withoutParseMode,
} from "./broadcast";

describe("broadcast delivery fixes", () => {
  it("detects Telegram formatting errors", () => {
    expect(
      isParseError(
        'Bad Request: can\'t parse entities: Unsupported start tag "3" at byte offset 4',
      ),
    ).toBe(true);
    expect(
      isParseError("Bad Request: can't find end of the entity starting at byte offset 10"),
    ).toBe(true);
    expect(isParseError("Forbidden: bot was blocked by the user")).toBe(false);
    expect(isParseError(null)).toBe(false);
  });

  it("resends without parse_mode but keeps text and photo", () => {
    const reqs = buildSendRequests(7, { text: "a < b & c", photo_url: null, parse_mode: "HTML" });
    const plain = withoutParseMode(reqs);
    expect(plain[0].body).toEqual({ chat_id: 7, text: "a < b & c" });
    expect(reqs[0].body).toHaveProperty("parse_mode", "HTML"); // original untouched
    const photo = withoutParseMode(
      buildSendRequests(7, { text: "x", photo_url: "https://p/x.jpg", parse_mode: "HTML" }),
    );
    expect(photo[0].body).toEqual({ chat_id: 7, photo: "https://p/x.jpg", caption: "x" });
  });

  it("recognises the Worker subrequest limit", () => {
    expect(isSubrequestLimit("Too many subrequests.")).toBe(true);
    expect(isSubrequestLimit("fetch failed")).toBe(false);
  });

  it("throttles webhook piggyback", () => {
    expect(shouldPiggyback(10_000, 0, 0)).toBe(true);
    expect(shouldPiggyback(10_000, 8_000, 0)).toBe(false); // tried 2s ago
    expect(shouldPiggyback(10_000, 0, 20_000)).toBe(false); // no job known for a while
  });
});

describe("database usage", () => {
  it("computes used, free and percent", () => {
    const u = dbUsageSummary(125 * 1024 * 1024, 500);
    expect(u.percent).toBe(25);
    expect(u.free_bytes).toBe(375 * 1024 * 1024);
    expect(u.level).toBe("ok");
    expect(dbUsageSummary(400 * 1024 * 1024, 500).level).toBe("warn");
    expect(dbUsageSummary(480 * 1024 * 1024, 500).level).toBe("error");
    const over = dbUsageSummary(600 * 1024 * 1024, 500);
    expect(over.percent).toBe(100);
    expect(over.free_bytes).toBe(0);
  });

  it("reads the limit from env", () => {
    expect(dbLimitMbFromEnv(undefined)).toBe(500);
    expect(dbLimitMbFromEnv("8192")).toBe(8192);
    expect(dbLimitMbFromEnv("abc")).toBe(500);
  });

  it("formats sizes", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(2048)).toBe("2 KB");
    expect(formatBytes(125 * 1024 * 1024)).toBe("125.0 MB");
    expect(formatBytes(2 * 1024 ** 3)).toBe("2.00 GB");
  });
});
