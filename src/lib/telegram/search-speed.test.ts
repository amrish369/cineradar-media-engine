/* eslint-disable @typescript-eslint/no-explicit-any -- test doubles for Supabase / Telegram */
import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc: { q: string; select: string | null }[] = [];
let slimError: { code: string; message: string } | null = null;
let onRpc: () => void = () => {};
const inserts: any[] = [];

vi.mock("@/integrations/supabase/client.server", () => {
  const row = { id: 1, title: "Dangal" };
  const table = (): any => {
    const q: any = {
      select: () => q,
      eq: () => q,
      limit: () => q,
      maybeSingle: async () => ({ data: null }),
      insert: async (rows: any) => {
        inserts.push(rows);
        return { error: null };
      },
    };
    return q;
  };
  return {
    supabaseAdmin: {
      from: table,
      rpc: (_: string, args: any) => {
        const call = { q: args.q, select: null as string | null };
        rpc.push(call);
        const answer = async () => {
          onRpc();
          return call.select && slimError
            ? { data: null, error: slimError }
            : { data: [row], error: null };
        };
        return {
          select: (cols: string) => {
            call.select = cols;
            return answer();
          },
          then: (ok: any, fail: any) => answer().then(ok, fail),
        };
      },
    },
  };
});

import { aiResolveTitles } from "./ai.server";
import { planSearch, searchQueriesFor } from "./bot/search/plan.server";
import { prefetchFor } from "./bot/middleware/prefetch.server";
import { clearSearchCache, fetchCandidatesFor, startPayloads } from "./db.server";
import { deferAfterReply, flushDeferred } from "./deferred";

beforeEach(() => {
  rpc.length = 0;
  inserts.length = 0;
  slimError = null;
  onRpc = () => {};
  clearSearchCache();
});

describe("candidate lookup", () => {
  it('"Dangal" and "dangal" are one database search', async () => {
    await fetchCandidatesFor(planSearch("Dangal").queries);
    expect(rpc.map((c) => c.q)).toEqual(["dangal"]);
  });
  it("leaves the long text columns in the database", async () => {
    await fetchCandidatesFor(["dangal"]);
    const cols = rpc[0].select!.split(",");
    expect(cols).toEqual(expect.arrayContaining(["file_id", "aliases", "storage_message_id"]));
    expect(cols).not.toContain("overview");
    expect(cols).not.toContain("search_text");
  });
  it("a search that was running during an upload is not cached", async () => {
    onRpc = () => clearSearchCache();
    await fetchCandidatesFor(["dangal"]);
    onRpc = () => {};
    await fetchCandidatesFor(["dangal"]);
    expect(rpc).toHaveLength(2);
  });
  it("falls back to full rows when the short column list fails", async () => {
    slimError = { code: "XX000", message: "nope" };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await fetchCandidatesFor(["dangal"])).toHaveLength(1);
    expect(rpc.map((c) => !!c.select)).toEqual([true, false]);
    warn.mockRestore();
  });
});

describe("prefetch", () => {
  const ctx = (text: string): any => {
    const update = {};
    return { update, message: { text }, chat: { type: "private" } };
  };
  it("starts each read once per update", async () => {
    const c = ctx("Dangal");
    const pre = prefetchFor(c, 5);
    expect(prefetchFor(c, 5)).toBe(pre);
    await pre.candidates;
    expect(rpc).toHaveLength(1);
    expect(await pre.banned).toBe(false);
  });
  it("commands, moods and random picks don't search", () => {
    for (const t of ["/help", "happy", "random movie", "ab"])
      expect(searchQueriesFor(t)).toBeNull();
    expect(prefetchFor(ctx("/help"), 5).candidates).toBeUndefined();
  });
});

describe("after the reply", () => {
  it("logs start only when the update is done, and flush waits for them", async () => {
    let state = "waiting";
    deferAfterReply("log", async () => {
      state = "started";
      await Promise.resolve();
      state = "saved";
    });
    expect(state).toBe("waiting");
    await flushDeferred();
    expect(state).toBe("saved");
  });
  it("button payloads get their keys at once and save in one insert", async () => {
    const { keys, saved } = startPayloads([{ a: 1 }, { a: 2 }]);
    expect(new Set(keys).size).toBe(2);
    await saved;
    expect(inserts).toHaveLength(1);
    expect(inserts[0].map((r: any) => r.key)).toEqual(keys);
  });
});

describe("AI title guess", () => {
  it("gives up after the time limit", async () => {
    vi.stubEnv("GROQ_API_KEY", "x");
    vi.stubGlobal("fetch", (_: string, init: RequestInit) => {
      return new Promise((_ok, fail) =>
        init.signal!.addEventListener("abort", () => fail(new Error("timeout"))),
      );
    });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await aiResolveTitles("wrestling film", 20)).toEqual([]);
    err.mockRestore();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
});
