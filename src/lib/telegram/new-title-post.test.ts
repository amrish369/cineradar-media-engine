import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildNewTitleCaption,
  formatRuntime,
  isSameUnverifiedTitle,
  parseTitleStart,
  titleStartParam,
  type NewTitleInfo,
} from "./new-title-post";

type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({
  db: {} as Record<string, Record<string, unknown>[]>,
  calls: [] as { method: string; body: Record<string, unknown> }[],
  reply: null as null | ((method: string) => unknown),
  tmdbUp: true,
  group: -1009 as number | null,
}));

vi.mock("@/integrations/supabase/client.server", () => {
  const read = (r: Row, col: string) => {
    const [a, b] = col.split("->>");
    return b ? (r[a] as Row | undefined)?.[b] : r[a];
  };
  class Query {
    private tests: ((r: Row) => boolean)[] = [];
    private one = false;
    private op: "select" | "insert" | "upsert" | "update" = "select";
    private value: Row = {};
    constructor(private table: string) {}
    select() {
      return this;
    }
    order() {
      return this;
    }
    limit() {
      return this;
    }
    insert(v: Row) {
      this.op = "insert";
      this.value = v;
      return this;
    }
    upsert(v: Row) {
      this.op = "upsert";
      this.value = v;
      return this;
    }
    update(v: Row) {
      this.op = "update";
      this.value = v;
      return this;
    }
    eq(c: string, v: unknown) {
      this.tests.push((r) => String(read(r, c)) === String(v));
      return this;
    }
    is(c: string, v: unknown) {
      this.tests.push((r) => (read(r, c) ?? null) === v);
      return this;
    }
    in(c: string, v: unknown[]) {
      this.tests.push((r) => v.map(String).includes(String(read(r, c))));
      return this;
    }
    lt(c: string, v: string) {
      this.tests.push((r) => String(read(r, c)) < v);
      return this;
    }
    like(c: string, v: string) {
      this.tests.push((r) => String(read(r, c)).startsWith(v.replace(/%$/, "")));
      return this;
    }
    ilike(c: string, v: string) {
      const start = v.replace(/%$/, "").toLowerCase();
      this.tests.push((r) => String(read(r, c)).toLowerCase().startsWith(start));
      return this;
    }
    maybeSingle() {
      this.one = true;
      return this;
    }
    async run() {
      await new Promise((r) => setTimeout(r, 0));
      const rows = (h.db[this.table] ??= []);
      if (this.op === "insert" || this.op === "upsert") {
        const old = rows.find((r) => r.key === this.value.key);
        if (old && this.op === "insert") return { data: null, error: { code: "23505" } };
        if (old) Object.assign(old, this.value);
        else rows.push(structuredClone(this.value));
        return { data: null, error: null };
      }
      const hit = rows.filter((r) => this.tests.every((t) => t(r)));
      if (this.op === "update") hit.forEach((r) => Object.assign(r, structuredClone(this.value)));
      const data = structuredClone(hit);
      return { data: this.one ? (data[0] ?? null) : data, error: null };
    }
    then(ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) {
      return this.run().then(ok, bad);
    }
  }
  return { supabaseAdmin: { from: (t: string) => new Query(t) } };
});
vi.mock("./settings.server", () => ({
  getSettings: async () => ({ discussion_group_id: h.group }),
}));
vi.mock("./telegram-file.server", () => ({
  activeBotToken: async () => "1:AA",
  tg: async (_t: string, method: string, body: Record<string, unknown>) => {
    if (method === "getMe") return { ok: true, result: { username: "cinebot" } };
    h.calls.push({ method, body });
    return h.reply?.(method) ?? { ok: true, result: { message_id: 500 } };
  },
}));
vi.mock("./tmdb.server", () => ({
  tmdbDiscussionMeta: async (kind: string, id: number) =>
    h.tmdbUp
      ? {
          kind,
          tmdbId: id,
          title: kind === "TV" ? "Panchayat" : "Haiwaan",
          year: 2026,
          releaseDate: "2026-09-11",
          rating: 4,
          genres: ["Crime", "Thriller"],
          posterUrl: "https://image.test/p.jpg",
        }
      : null,
  tmdbDiscussionExtras: async () => ({ trailerKey: "abcdefghijk", related: [] }),
  tmdbDetailById: async () => ({ runtime: 164 }),
  tmdbTvDetailById: async () => ({ runtime: null }),
}));

import { announceNewTitle, markScannedFile, retryNewTitlePosts } from "./new-title-post.server";

const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
const add = (id: number, o: Row = {}) => {
  h.db.movies.push({
    id,
    title: "Haiwaan",
    year: 2026,
    language: "Hindi",
    quality: "720p",
    media_type: "Movie",
    tmdb_id: 77,
    tmdb_verified: true,
    created_at: ago(0),
    ...o,
  });
  return announceNewTitle(id);
};
const posts = () => h.calls.filter((c) => c.method.startsWith("send"));
const lastText = () => String(h.calls.at(-1)?.body.caption ?? h.calls.at(-1)?.body.text);

beforeEach(() => {
  h.db = { movies: [], payload_store: [], movie_backups: [] };
  h.calls = [];
  h.reply = null;
  h.tmdbUp = true;
  h.group = -1009;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("new title post", () => {
  it("sends one poster with title details and Get File / Trailer buttons", async () => {
    expect(await add(1)).toBe("posted");
    expect(posts()).toHaveLength(1);
    const { method, body } = posts()[0];
    expect(method).toBe("sendPhoto");
    expect(body.chat_id).toBe(-1009);
    expect(body.photo).toBe("https://image.test/p.jpg");
    for (const t of ["#Movies", "11 Sep 2026", "4.0/10", "2h 44m", "720p", "Hindi"])
      expect(body.caption).toContain(t);
    expect(JSON.stringify(body.reply_markup)).toContain("t.me/cinebot?start=title_m_77");
  });

  it("10 files uploaded one by one: one poster, updated in place", async () => {
    for (let i = 1; i <= 10; i++) await add(i, { quality: i % 2 ? "1080p" : "480p" });
    expect(posts()).toHaveLength(1);
    expect(h.calls.filter((c) => c.method === "editMessageCaption")).toHaveLength(9);
    expect(h.calls.at(-1)?.body.message_id).toBe(500);
    expect(lastText()).toContain("480p, 1080p");
    expect(lastText()).toContain("Total Files:</i> 10");
  });

  it("10 files at the same moment: still one poster, with the final count", async () => {
    await Promise.all(Array.from({ length: 10 }, (_, i) => add(i + 1)));
    expect(posts()).toHaveLength(1);
    expect(lastText()).toContain("Total Files:</i> 10");
  });

  it("episodes of one series share one post", async () => {
    for (const e of [1, 2, 3])
      await add(e, { title: `Panchayat S01E0${e}`, media_type: "TV", tmdb_id: 9 });
    await add(4, { title: "Panchayat S02E01", media_type: "TV", tmdb_id: 9 });
    expect(posts()).toHaveLength(1);
    expect(lastText()).toContain("#Series");
    expect(lastText()).toContain("Season:</i> 1, 2");
  });

  it("a movie and a series with the same TMDB number are different titles", async () => {
    await add(1);
    await add(2, { title: "Panchayat S01E01", media_type: "TV" });
    expect(posts()).toHaveLength(2);
  });
});

describe("no post", () => {
  it("title already in the database", async () => {
    h.db.movies.push({ id: 1, tmdb_id: 77, media_type: "Movie", created_at: ago(48) });
    await add(2, { quality: "1080p" });
    expect(h.calls).toHaveLength(0);
  });
  it("older file of the title without a TMDB match", async () => {
    h.db.movies.push({
      id: 1,
      title: "Haiwaan 2026 480p Hindi",
      year: 2026,
      tmdb_id: null,
      media_type: null,
      created_at: ago(48),
    });
    await add(2);
    expect(h.calls).toHaveLength(0);
  });
  it("not verified, or an old file verified only now", async () => {
    await add(1, { tmdb_verified: false });
    await add(2, { created_at: ago(48) });
    expect(h.calls).toHaveLength(0);
  });
  it("title brought in by a channel scan", async () => {
    await markScannedFile(1);
    await add(1);
    await add(2, { quality: "1080p" });
    expect(h.calls).toHaveLength(0);
  });
  it("series file removed earlier and uploaded again", async () => {
    h.db.movie_backups.push({
      action: "remove",
      row_data: { tmdb_id: 9, media_type: "TV", created_at: ago(500) },
    });
    await add(1, { title: "Panchayat S01E01", media_type: "TV", tmdb_id: 9 });
    expect(h.calls).toHaveLength(0);
  });
  it("discussion group not set", async () => {
    h.group = null;
    await add(1);
    expect(h.calls).toHaveLength(0);
  });
});

describe("failures", () => {
  it("rate limit: the minute job posts it later, once", async () => {
    h.reply = () => ({ ok: false, error_code: 429, description: "Too Many Requests" });
    expect(await add(1)).toBe("retry");
    h.reply = null;
    await Promise.all([retryNewTitlePosts(), retryNewTitlePosts()]);
    await retryNewTitlePosts();
    expect(posts()).toHaveLength(2); // the refused one + the real one
  });
  it("TMDB down: posted by the minute job", async () => {
    h.tmdbUp = false;
    expect(await add(1)).toBe("retry");
    h.tmdbUp = true;
    await retryNewTitlePosts();
    expect(posts()).toHaveLength(1);
  });
  it("timeout: may have been posted, so never sent again", async () => {
    h.reply = () => ({ ok: false, error_code: 0, description: "network: timeout" });
    expect(await add(1)).toBe("failed");
    h.reply = null;
    await retryNewTitlePosts();
    await add(2);
    expect(posts()).toHaveLength(1);
  });
  it("a refused edit is repeated by the minute job", async () => {
    await add(1);
    h.reply = () => ({ ok: false, error_code: 429, description: "Too Many Requests" });
    await add(2, { quality: "1080p" });
    h.reply = null;
    await retryNewTitlePosts();
    expect(posts()).toHaveLength(1);
    expect(lastText()).toContain("Total Files:</i> 2");
    const n = h.calls.length;
    await retryNewTitlePosts();
    expect(h.calls).toHaveLength(n);
  });
  it("poster URL refused: text post instead", async () => {
    h.reply = (m) =>
      m === "sendPhoto"
        ? { ok: false, error_code: 400, description: "Bad Request: failed to get HTTP URL content" }
        : null;
    expect(await add(1)).toBe("posted");
    await add(2);
    expect(h.calls.map((c) => c.method)).toEqual(["sendPhoto", "sendMessage", "editMessageText"]);
  });
});

describe("helpers", () => {
  const info: NewTitleInfo = {
    kind: "Movie",
    tmdbId: 1,
    title: "Love & <War>",
    year: null,
    releaseDate: null,
    rating: null,
    genres: [],
    runtime: null,
    trailer: "x",
  };
  it("escapes HTML and leaves unknown details out", () => {
    const c = buildNewTitleCaption(info, [
      { id: 1, title: "x", year: null, language: null, quality: null, media_type: null },
    ]);
    expect(c).toContain("Love &amp; &lt;War&gt;");
    expect(c).not.toMatch(/Rating|Release|Genre|Runtime|Audio|Quality|null|N\/A/);
  });
  it("start link round trip", () => {
    expect(parseTitleStart(titleStartParam("TV", 12))).toEqual({ kind: "TV", tmdbId: 12 });
    for (const bad of ["title_x_1", "title_m_0", "dl_1", "", null])
      expect(parseTitleStart(bad)).toBeNull();
  });
  it("same name, different movie", () => {
    const don = { kind: "Movie" as const, title: "Don", year: 2006 };
    expect(isSameUnverifiedTitle(don, { title: "Don", year: 1978, media_type: null })).toBe(false);
    expect(isSameUnverifiedTitle(don, { title: "Don 2", year: 2006, media_type: null })).toBe(
      false,
    );
    expect(isSameUnverifiedTitle(don, { title: "Don", year: 2006, media_type: null })).toBe(true);
  });
  it("runtime", () => {
    expect([119, 60, 22, 0, null].map(formatRuntime)).toEqual(["1h 59m", "1h", "22m", null, null]);
  });
});
