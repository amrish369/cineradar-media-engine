import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  nextPromoRecord,
  parsePromoGroups,
  promoCheckTarget,
  promoJoinUrl,
  promoKey,
  promoKeyPattern,
  promoPromptText,
  promoStats,
  upsertKnownChat,
  validChatId,
} from "./promo-join";

describe("promo force-join: settings parsing", () => {
  it("keeps valid groups, drops broken and duplicate ones", () => {
    const g = parsePromoGroups([
      { id: "a", title: "Updates", link: "https://t.me/upd", chat_id: "-1001", enabled: true },
      { id: "a", title: "dup", link: "https://t.me/x" },
      { id: "", link: "https://t.me/x" },
      { id: "b", title: "", link: "", chat_id: null },
      { id: "c", title: " ", link: "@promo", enabled: false },
      null,
    ]);
    expect(g.map((x) => x.id)).toEqual(["a", "c"]);
    expect(g[0].chat_id).toBe(-1001);
    expect(g[1].title).toBe("Promotion Group");
    expect(g[1].enabled).toBe(false);
    expect(parsePromoGroups("nope")).toEqual([]);
  });
  it("chat ids must be negative integers", () => {
    expect(validChatId("-1002233")).toBe(-1002233);
    expect(validChatId(123)).toBeNull();
    expect(validChatId("abc")).toBeNull();
    expect(validChatId("")).toBeNull();
  });
});

describe("promo force-join: links and targets", () => {
  it("builds join urls", () => {
    expect(promoJoinUrl("@promo")).toBe("https://t.me/promo");
    expect(promoJoinUrl("t.me/+abc")).toBe("https://t.me/+abc");
    expect(promoJoinUrl("https://t.me/+abc")).toBe("https://t.me/+abc");
    expect(promoJoinUrl("", "grp")).toBe("https://t.me/grp");
    expect(promoJoinUrl("")).toBeNull();
  });
  it("chat id wins, then public username, private link alone is not checkable", () => {
    expect(promoCheckTarget({ chat_id: -100, link: "@x1234" })).toBe(-100);
    expect(promoCheckTarget({ chat_id: null, link: "https://t.me/promo_grp" })).toBe("@promo_grp");
    expect(promoCheckTarget({ chat_id: null, link: "https://t.me/+invite" })).toBeNull();
  });
});

describe("promo force-join: stats and records", () => {
  it("counts joined vs not joined", () => {
    expect(promoStats(10, 4)).toEqual({ shown: 10, joined: 4, notJoined: 6, percent: 40 });
    expect(promoStats(0, 0).percent).toBe(0);
    expect(promoStats(3, 9).notJoined).toBe(0);
  });
  it("record keeps first shown time and joined time", () => {
    const u = { id: 7, username: "amit", first_name: "Amit" };
    const r1 = nextPromoRecord(null, u, false, { shown: true, now: "t1" });
    expect(r1).toMatchObject({
      status: "not_joined",
      first_shown_at: "t1",
      shown_count: 1,
      joined_at: null,
    });
    const r2 = nextPromoRecord(r1, u, true, { shown: false, now: "t2" });
    expect(r2).toMatchObject({
      status: "joined",
      first_shown_at: "t1",
      joined_at: "t2",
      shown_count: 1,
    });
    const r3 = nextPromoRecord(r2, u, false, { shown: false, now: "t3" });
    expect(r3.status).toBe("not_joined");
    expect(r3.joined_at).toBeNull();
  });
  it("one key per group + user, so a user is counted once", () => {
    expect(promoKey("g1", 5)).toBe("promo_join:g1:5");
    expect(promoKeyPattern("g1")).toBe("promo_join:g1:%");
  });
  it("known chats: newest first, left chats removed", () => {
    const a = {
      id: -1,
      title: "A",
      username: null,
      type: "supergroup",
      bot_status: "administrator",
      updated_at: "",
    };
    const b = { ...a, id: -2, title: "B" };
    let list = upsertKnownChat([], a);
    list = upsertKnownChat(list, b);
    expect(list.map((c) => c.id)).toEqual([-2, -1]);
    list = upsertKnownChat(list, { ...a, bot_status: "left" });
    expect(list.map((c) => c.id)).toEqual([-2]);
  });
  it("prompt text is Hinglish and lists groups", () => {
    const t = promoPromptText([{ title: "Updates" }, { title: "Memes" }], "@amit");
    expect(t).toContain("join karo");
    expect(t).toContain("• Updates");
    expect(t).toContain("@amit");
  });
});

describe("promo force-join: bot wiring", () => {
  const src = readFileSync(new URL("./bot.server.ts", import.meta.url), "utf8");
  it("force-join set commands are removed (dashboard only)", () => {
    for (const c of ["setforcejoin", "removeforcejoin", "setmaingroup", "setbackupgroup"])
      expect(src).not.toContain(`bot.command("${c}"`);
    expect(src).toContain('bot.command("setdiscussiongroup"');
  });
  it("promo gate runs after main/backup gate in group and private chats", () => {
    expect(src).toContain('ctx.callbackQuery?.data === "verify_promo"');
    expect(src.match(/if \(await promoBlocked\(\)\) return;/g)?.length).toBe(2);
  });
});
