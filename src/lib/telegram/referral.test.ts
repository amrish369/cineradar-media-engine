import { describe, expect, test } from "vitest";
import {
  canCredit,
  parseReferralStart,
  referralLink,
  referralTotals,
  summarizeReferrals,
} from "./referral";

describe("referral start links", () => {
  test("reads the referrer id from /start ref_<id>", () => {
    expect(parseReferralStart("/start ref_123456789")).toBe(123456789);
    expect(parseReferralStart("/start@Cinedbot ref_987654")).toBe(987654);
  });
  test("ignores other start params and plain text", () => {
    for (const t of [
      "/start",
      "/start join",
      "/start from_group",
      "/start dl_55",
      "/start ref_",
      "/start ref_abc",
      "hello ref_123456",
      undefined,
    ]) {
      expect(parseReferralStart(t), String(t)).toBeNull();
    }
  });
  test("builds the user's link", () => {
    expect(referralLink("@Cinedbot", 42)).toBe("https://t.me/Cinedbot?start=ref_42");
  });
});

describe("crediting", () => {
  test("only new users with a known referrer, never self", () => {
    expect(canCredit(2, 1, false, true)).toBe(true);
    expect(canCredit(1, 1, false, true)).toBe(false);
    expect(canCredit(2, 1, true, true)).toBe(false);
    expect(canCredit(2, 1, false, false)).toBe(false);
  });
});

describe("referral analytics", () => {
  const now = new Date("2026-12-08T12:00:00Z");
  const recent = "2026-12-07T12:00:00Z";
  const old = "2026-11-01T12:00:00Z";
  const rows = [
    { referrer_id: 1, referred_id: 10, started: true, joined_group: true, last_seen: recent },
    { referrer_id: 1, referred_id: 11, started: true, joined_group: false, last_seen: old },
    { referrer_id: 1, referred_id: 12, started: false, joined_group: false, last_seen: null },
    { referrer_id: 2, referred_id: 20, started: true, joined_group: true, last_seen: recent },
  ];
  test("per-referrer counts sorted by invites", () => {
    const s = summarizeReferrals(rows, now);
    expect(s.map((x) => x.referrer_id)).toEqual([1, 2]);
    expect(s[0]).toMatchObject({
      referred: 3,
      started: 2,
      joined_group: 1,
      active: 1,
      conversion: 33,
    });
    expect(s[1]).toMatchObject({ referred: 1, joined_group: 1, active: 1, conversion: 100 });
  });
  test("totals", () => {
    expect(referralTotals(rows, now)).toEqual({
      referred: 4,
      referrers: 2,
      started: 3,
      joined_group: 2,
      active: 2,
      conversion: 50,
    });
    expect(referralTotals([], now).conversion).toBe(0);
  });
});
