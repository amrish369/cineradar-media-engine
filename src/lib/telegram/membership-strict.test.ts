import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  isMemberNow,
  isNotMemberError,
  isTransientError,
  passes,
  resolveGateTarget,
} from "./membership";
import { readBotSource } from "./bot/read-source.testing";

describe("strict force-join: member status", () => {
  it("members, admins and owner pass", () => {
    for (const status of ["member", "administrator", "creator"])
      expect(isMemberNow({ status })).toBe(true);
  });
  it("users who left or were kicked fail", () => {
    expect(isMemberNow({ status: "left" })).toBe(false);
    expect(isMemberNow({ status: "kicked" })).toBe(false);
    expect(isMemberNow(null)).toBe(false);
  });
  it("restricted passes only while still inside the group", () => {
    expect(isMemberNow({ status: "restricted", is_member: true })).toBe(true);
    expect(isMemberNow({ status: "restricted", is_member: false })).toBe(false);
    expect(isMemberNow({ status: "restricted" })).toBe(false);
  });
});

describe("strict force-join: which chat to check", () => {
  it("chat id wins over the link", () => {
    expect(resolveGateTarget(-1001234, "https://t.me/+abc")).toEqual({
      target: -1001234,
      required: true,
    });
  });
  it("public @username and numeric links are checkable", () => {
    expect(resolveGateTarget(null, "@cinegroup")).toEqual({ target: "@cinegroup", required: true });
    expect(resolveGateTarget(null, "-100999")).toEqual({ target: -100999, required: true });
  });
  it("private invite link without id is required but unverifiable", () => {
    expect(resolveGateTarget(null, "https://t.me/+abc")).toEqual({ target: null, required: true });
  });
  it("nothing configured → not required", () => {
    expect(resolveGateTarget(null, null)).toEqual({ target: null, required: false });
  });
});

describe("strict force-join: errors never let the user through", () => {
  it("only joined / not_required pass", () => {
    expect(passes("joined")).toBe(true);
    expect(passes("not_required")).toBe(true);
    expect(passes("not_joined")).toBe(false);
    expect(passes("unverifiable")).toBe(false);
  });
  it("classifies Telegram errors", () => {
    expect(isNotMemberError("Bad Request: user not found")).toBe(true);
    expect(isNotMemberError("Bad Request: PARTICIPANT_ID_INVALID")).toBe(true);
    expect(isNotMemberError("Bad Request: chat not found")).toBe(false);
    expect(isTransientError("Too Many Requests: retry after 3")).toBe(true);
    expect(isTransientError("fetch failed")).toBe(true);
    expect(isTransientError("Bad Request: member list is inaccessible")).toBe(false);
  });
});

describe("strict force-join: wiring", () => {
  const bot = readBotSource();
  const mem = readFileSync(new URL("./membership.server.ts", import.meta.url), "utf8");
  it("every file send checks the gate first", () => {
    const i = bot.indexOf("async function sendMovieFile(");
    expect(bot.slice(i, i + 200)).toContain("await assertCanReceiveFile(api, chatId);");
  });
  it("no long membership cache and no fail-open", () => {
    expect(mem).not.toContain("10 * 60 * 1000");
    expect(mem).toContain("LIVE_CACHE_MS = 5_000");
    expect(mem).not.toMatch(/catch[^}]*return true;/);
  });
});
