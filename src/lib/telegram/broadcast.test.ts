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
