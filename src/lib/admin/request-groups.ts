/**
 * Groups individual bot requests ("Pushpa 3" × 15 users) into one row per title,
 * so the dashboard shows what is most wanted. Pure — no DB / network.
 */
import { parseQualityRequest } from "@/lib/telegram/movie-catalog";
import { searchKey } from "@/lib/telegram/insights";

export type RequestKind = "movie" | "series" | "season" | "episode" | "quality";

export interface RawRequest {
  id: number;
  user_id: number;
  username: string | null;
  title: string;
  status: string;
  created_at: string;
  fulfilled_at?: string | null;
  kind?: string | null;
  series_key?: string | null;
  season?: number | null;
  episode?: number | null;
}

export interface RequestGroup {
  key: string;
  kind: RequestKind;
  title: string;
  /** Text to search the catalog with when picking a file. */
  searchTitle: string;
  year: number | null;
  season: number | null;
  episode: number | null;
  quality: string | null;
  users: number;
  pending: number;
  fulfilled: number;
  /** Pending request ids — these get the file when the admin sends one. */
  pendingIds: number[];
  requesters: { user_id: number; username: string | null; status: string; created_at: string }[];
  firstAt: string;
  lastAt: string;
}

const SEASON_TAG = /\s+S(\d{1,2})(?:E(\d{1,3}))?(?:\s*\(full season\))?\s*$/i;
const SERIES_PREFIX = /^\s*\[TV Series\]\s*/i;

interface Parsed {
  kind: RequestKind;
  base: string;
  year: number | null;
  season: number | null;
  episode: number | null;
  quality: string | null;
  seriesKey: string;
}

function takeYear(s: string): { text: string; year: number | null } {
  const m = /\s*\((\d{4})\)\s*$/.exec(s);
  if (!m) return { text: s.trim(), year: null };
  return { text: s.slice(0, m.index).trim(), year: Number(m[1]) };
}

export function parseRequest(r: RawRequest): Parsed {
  const raw = (r.title || "").trim();
  const q = parseQualityRequest(raw);
  if (q.quality) {
    const { text, year } = takeYear(q.title.replace(SERIES_PREFIX, ""));
    return {
      kind: "quality",
      base: text,
      year,
      season: null,
      episode: null,
      quality: q.quality,
      seriesKey: "",
    };
  }
  const tag = SEASON_TAG.exec(raw);
  const columnKind = r.kind === "season" || r.kind === "episode" ? r.kind : null;
  if (tag || columnKind) {
    const season = r.season ?? (tag ? Number(tag[1]) : null);
    const episode =
      columnKind === "season" ? null : (r.episode ?? (tag?.[2] ? Number(tag[2]) : null));
    const head = tag ? raw.slice(0, tag.index) : raw;
    const { text, year } = takeYear(head.replace(SERIES_PREFIX, ""));
    return {
      kind: episode === null ? "season" : "episode",
      base: text,
      year,
      season,
      episode,
      quality: null,
      seriesKey: r.series_key || searchKey(text),
    };
  }
  if (SERIES_PREFIX.test(raw)) {
    const { text, year } = takeYear(raw.replace(SERIES_PREFIX, ""));
    return {
      kind: "series",
      base: text,
      year,
      season: null,
      episode: null,
      quality: null,
      seriesKey: searchKey(text),
    };
  }
  const { text, year } = takeYear(raw);
  return {
    kind: "movie",
    base: text,
    year,
    season: null,
    episode: null,
    quality: null,
    seriesKey: "",
  };
}

function groupKey(p: Parsed): string {
  switch (p.kind) {
    case "quality":
      return `quality:${searchKey(p.base)}:${(p.quality || "").toLowerCase()}`;
    case "season":
      return `season:${p.seriesKey}:${p.season ?? "?"}`;
    case "episode":
      return `episode:${p.seriesKey}:${p.season ?? "?"}:${p.episode ?? "?"}`;
    case "series":
      return `series:${p.seriesKey}`;
    default:
      return `movie:${searchKey(p.base)}`;
  }
}

function pad(n: number | null): string {
  return n === null ? "?" : String(n).padStart(2, "0");
}

export function groupLabel(
  g: Pick<RequestGroup, "kind" | "title" | "year" | "season" | "episode" | "quality">,
): string {
  const base = `${g.title}${g.year ? ` (${g.year})` : ""}`;
  if (g.kind === "season") return `${base} — Season ${g.season ?? "?"}`;
  if (g.kind === "episode") return `${base} — S${pad(g.season)}E${pad(g.episode)}`;
  if (g.kind === "quality") return `${base} — ${g.quality}`;
  return base;
}

/** One row per title; most-requested first (unique users, then latest request). */
export function groupRequests(rows: RawRequest[]): RequestGroup[] {
  const map = new Map<
    string,
    { g: RequestGroup; titles: Map<string, number>; seen: Set<number> }
  >();
  for (const r of rows) {
    const p = parseRequest(r);
    if (!p.base) continue;
    const key = groupKey(p);
    let e = map.get(key);
    if (!e) {
      e = {
        g: {
          key,
          kind: p.kind,
          title: p.base,
          searchTitle: p.base,
          year: p.year,
          season: p.season,
          episode: p.episode,
          quality: p.quality,
          users: 0,
          pending: 0,
          fulfilled: 0,
          pendingIds: [],
          requesters: [],
          firstAt: r.created_at,
          lastAt: r.created_at,
        },
        titles: new Map(),
        seen: new Set(),
      };
      map.set(key, e);
    }
    const g = e.g;
    e.titles.set(p.base, (e.titles.get(p.base) ?? 0) + 1);
    if (!g.year && p.year) g.year = p.year;
    if (r.status === "fulfilled") g.fulfilled++;
    else {
      g.pending++;
      g.pendingIds.push(r.id);
    }
    if (!e.seen.has(r.user_id)) {
      e.seen.add(r.user_id);
      g.users++;
      g.requesters.push({
        user_id: r.user_id,
        username: r.username,
        status: r.status,
        created_at: r.created_at,
      });
    }
    if (r.created_at < g.firstAt) g.firstAt = r.created_at;
    if (r.created_at > g.lastAt) g.lastAt = r.created_at;
  }
  const out: RequestGroup[] = [];
  for (const { g, titles } of map.values()) {
    // Most common spelling wins as the display title.
    g.title = [...titles.entries()].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)[0][0];
    g.searchTitle = g.title;
    g.requesters.sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
    out.push(g);
  }
  return out.sort((a, b) => b.users - a.users || (a.lastAt < b.lastAt ? 1 : -1));
}

export function filterGroups(
  groups: RequestGroup[],
  opts: { kind?: RequestKind | "all"; search?: string; status?: "pending" | "fulfilled" | "all" },
): RequestGroup[] {
  const q = searchKey(opts.search || "");
  return groups.filter((g) => {
    if (opts.kind && opts.kind !== "all" && g.kind !== opts.kind) return false;
    if (opts.status === "pending" && g.pending === 0) return false;
    if (opts.status === "fulfilled" && g.pending > 0) return false;
    if (q && !searchKey(groupLabel(g)).includes(q)) return false;
    return true;
  });
}

export function kindCounts(groups: RequestGroup[]): Record<RequestKind | "all", number> {
  const c: Record<RequestKind | "all", number> = {
    all: groups.length,
    movie: 0,
    series: 0,
    season: 0,
    episode: 0,
    quality: 0,
  };
  for (const g of groups) c[g.kind]++;
  return c;
}
