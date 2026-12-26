/* eslint-disable @typescript-eslint/no-explicit-any -- test doubles for Supabase / Telegram */
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

// ── Supabase double: records calls, answers group_membership / tg_users lookups ──
const dbCalls: string[] = [];
const membershipRow: any = { telegram_id: 1, started: true, channel_joined: false };
vi.mock("@/integrations/supabase/client.server", () => {
  const chain = (table: string): any => {
    const q: any = {
      select: () => q,
      eq: () => q,
      maybeSingle: async () => {
        dbCalls.push(`read:${table}`);
        return { data: table === "group_membership" ? membershipRow : null };
      },
      upsert: () => ({
        then: (fn: any) => {
          dbCalls.push(`upsert:${table}`);
          return Promise.resolve(fn({ error: null }));
        },
      }),
    };
    return q;
  };
  return { supabaseAdmin: { from: (t: string) => chain(t) } };
});
vi.mock("./settings.server", () => ({
  getSettings: async () => ({
    main_group_id: -1001,
    main_group_link: null,
    backup_group_id: -1002,
    backup_group_link: null,
  }),
  normaliseChatRef: (s: string) => s || null,
}));

import { defer, flushDeferred, pendingDeferredCount } from "./deferred";
import {
  cachedBotInfo,
  cachedBotTokenRow,
  rememberBotInfo,
  resetWebhookCaches,
  TOKEN_CACHE_MS,
} from "./webhook-cache.server";
import { getUserGateStatus, invalidateGate } from "./membership.server";
import { readBotSource } from "./bot/read-source.testing";

describe("deferred background work", () => {
  it("starts immediately, doesn't block, and flush waits for it", async () => {
    let done = false;
    defer("t", async () => {
      await new Promise((r) => setTimeout(r, 20));
      done = true;
    });
    expect(done).toBe(false);
    expect(pendingDeferredCount()).toBe(1);
    await flushDeferred();
    expect(done).toBe(true);
    expect(pendingDeferredCount()).toBe(0);
  });
  it("a failing task is logged, never thrown into the reply", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    defer("boom", async () => {
      throw new Error("db down");
    });
    defer("sync boom", () => {
      throw new Error("sync");
    });
    await expect(flushDeferred()).resolves.toBeUndefined();
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });
});

describe("webhook caches", () => {
  beforeEach(() => resetWebhookCaches());
  it("bot token row is read once per 30 s, then re-read", async () => {
    const load = vi.fn(async () => ({ token: "t", enabled: true }));
    await cachedBotTokenRow(5, load, 1_000);
    await cachedBotTokenRow(5, load, 1_000 + TOKEN_CACHE_MS - 1);
    expect(load).toHaveBeenCalledTimes(1);
    await cachedBotTokenRow(5, load, 1_000 + TOKEN_CACHE_MS + 1);
    expect(load).toHaveBeenCalledTimes(2);
  });
  it("getMe result is reused per token", () => {
    expect(cachedBotInfo("t")).toBeUndefined();
    rememberBotInfo("t", { id: 1, is_bot: true, first_name: "B", username: "b" } as any);
    expect(cachedBotInfo("t")?.username).toBe("b");
    expect(cachedBotInfo("other")).toBeUndefined();
  });
});

describe("force-join stays live", () => {
  const api = (member: () => string) => ({
    getChatMember: vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 10));
      return { status: member() };
    }),
    sendChatAction: vi.fn(async () => true),
  });
  beforeEach(() => {
    dbCalls.length = 0;
    invalidateGate(1);
  });

  it("pre-check + gate at the same time ask Telegram only once", async () => {
    const a = api(() => "member");
    const [x, y] = await Promise.all([getUserGateStatus(a, 1), getUserGateStatus(a, 1)]);
    expect(x.ok).toBe(true);
    expect(y).toBe(x);
    expect(a.getChatMember).toHaveBeenCalledTimes(2); // main + backup, once each
  });

  it("user who left is blocked once the 5 s cache expires", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    let status = "member";
    const a = api(() => status);
    expect((await getUserGateStatus(a, 1)).ok).toBe(true);
    status = "left";
    vi.setSystemTime(Date.now() + 5_001);
    const after = await getUserGateStatus(a, 1);
    expect(after.ok).toBe(false);
    expect(after.missing).toContain("main");
    vi.useRealTimers();
  });

  it("verify button (fresh) always re-checks live", async () => {
    const a = api(() => "member");
    await getUserGateStatus(a, 1);
    await getUserGateStatus(a, 1, { fresh: true });
    expect(a.getChatMember).toHaveBeenCalledTimes(4);
  });

  it("stats save runs in the background", async () => {
    await getUserGateStatus(
      api(() => "member"),
      1,
    );
    await flushDeferred();
    expect(dbCalls).toContain("upsert:group_membership");
  });
});

describe("hot path wiring", () => {
  const bot = readBotSource();
  const route = readFileSync(
    new URL("../../routes/api/public/telegram/webhook.$botId.ts", import.meta.url),
    "utf8",
  );
  it("ban check is still awaited before anything runs", () => {
    expect(bot).toContain("if (await prefetchFor(ctx, uid).banned) {");
  });
  it("webhook flushes background work and reuses botInfo", () => {
    expect(route).toContain("flushDeferred()");
    expect(route).toContain("cachedBotInfo(token)");
  });
});
