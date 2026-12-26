import { describe, expect, it } from "vitest";
import {
  exitCallback,
  exitCommentPrompt,
  parseExitCommentPrompt,
  isJoin,
  isSelfLeave,
  parseExitCallback,
  summarizeExits,
} from "./join-exit";

describe("exit callback data", () => {
  it("round-trips and stays under Telegram's 64 byte limit", () => {
    const d = exitCallback(123456789, "other_grp");
    expect(d.length).toBeLessThanOrEqual(64);
    expect(parseExitCallback(d)).toEqual({ id: 123456789, reason: "other_grp" });
  });
  it("rejects bad data", () => {
    expect(parseExitCallback("exfb:abc:nf")).toBeNull();
    expect(parseExitCallback("exfb:5:hack")).toBeNull();
    expect(parseExitCallback("verify_join")).toBeNull();
  });
});

describe("membership transitions", () => {
  it("only counts a self leave, not a ban", () => {
    expect(isSelfLeave({ status: "member" }, { status: "left" })).toBe(true);
    expect(isSelfLeave({ status: "member" }, { status: "kicked" })).toBe(false);
    expect(isSelfLeave({ status: "left" }, { status: "left" })).toBe(false);
    expect(isSelfLeave({ status: "restricted", is_member: true }, { status: "left" })).toBe(true);
  });
  it("detects joins, including restricted members", () => {
    expect(isJoin({ status: "left" }, { status: "member" })).toBe(true);
    expect(isJoin({ status: "left" }, { status: "restricted", is_member: true })).toBe(true);
    expect(isJoin({ status: "member" }, { status: "restricted", is_member: true })).toBe(false);
  });
});

describe("summarizeExits", () => {
  it("counts reasons, reach and rejoins", () => {
    const s = summarizeExits([
      { dm_status: "sent", reason: "nf", comment: null, rejoined_at: null },
      { dm_status: "sent", reason: "nf", comment: null, rejoined_at: "x" },
      { dm_status: "sent", reason: null, comment: null, rejoined_at: null },
      { dm_status: "not_started", reason: null, comment: null, rejoined_at: null },
    ]);
    expect(s).toMatchObject({ left: 4, asked: 3, answered: 2, rejoined: 1, unreachable: 1 });
    expect(s.byReason[0]).toMatchObject({ code: "nf", count: 2 });
  });
});

describe("comment prompt", () => {
  it("reads the feedback id only from the bot's own prompt", () => {
    const text = exitCommentPrompt(42);
    expect(parseExitCommentPrompt({ text, from: { is_bot: true } })).toBe(42);
    expect(parseExitCommentPrompt({ text, from: { is_bot: false } })).toBeNull();
    expect(parseExitCommentPrompt({ text: "Pushpa 2", from: { is_bot: true } })).toBeNull();
    expect(parseExitCommentPrompt(null)).toBeNull();
  });
});
