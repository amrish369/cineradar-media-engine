import type { Database } from "@/integrations/supabase/types";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  parseSmart,
  parseSeriesCatalogFile,
  planSeriesFix,
  type SeriesFixPlan,
} from "./smart-parse.server";
import { buildSearchText } from "./search.server";

// Cloudflare Workers cap subrequests per invocation, so every batch keeps its
// database writes small and hands a cursor back to the admin page.
const MAX_WRITES_PER_CALL = 35;
const MAX_SIBLING_LOOKUPS = 20;

export const FIX_COLUMNS =
  "id,title,year,language,quality,media_type,type,tmdb_id,original_title,overview,genres,aliases";

export type FixRow = {
  id: number;
  title: string;
  year: number | null;
  language: string | null;
  quality: string | null;
  media_type: string | null;
  type: string | null;
  tmdb_id: number | null;
  original_title: string | null;
  overview: string | null;
  genres: string | null;
  aliases: string[] | null;
};

export interface ManualFixItem {
  id: number;
  title: string;
  year: number | null;
  quality: string | null;
  language: string | null;
  reason: string;
}

function needsSiblings(row: FixRow): boolean {
  const parsed = parseSmart(row.title);
  return (
    parsed.kind === "series" &&
    parsed.season === null &&
    parsed.episode_start !== null &&
    parsed.title.length >= 2
  );
}

/** Season numbers already indexed for the same show name (one cached lookup per show). */
async function siblingSeasonsFor(
  row: FixRow,
  cache: Map<string, number[] | null>,
  budget: { left: number },
): Promise<number[] | null> {
  const name = parseSmart(row.title).title;
  const cacheKey = name.toLowerCase();
  if (cache.has(cacheKey)) return cache.get(cacheKey) ?? null;
  if (budget.left <= 0) return null;
  budget.left--;
  const pattern = `${name.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
  const { data, error } = await supabaseAdmin
    .from("movies")
    .select("id,title,media_type,type")
    .ilike("title", pattern)
    .limit(300);
  if (error) {
    cache.set(cacheKey, null);
    return null;
  }
  const seasons = new Set<number>();
  for (const sibling of (data ?? []) as Array<{
    id: number;
    title: string;
    media_type: string | null;
    type: string | null;
  }>) {
    const entry = parseSeriesCatalogFile(sibling);
    if (entry && entry.season !== null && entry.title.toLowerCase() === cacheKey)
      seasons.add(entry.season);
  }
  const list = [...seasons];
  cache.set(cacheKey, list);
  return list;
}

export async function planFor(
  row: FixRow,
  cache: Map<string, number[] | null>,
  budget: { left: number },
): Promise<SeriesFixPlan> {
  if (!needsSiblings(row)) return planSeriesFix(row);
  const siblings = await siblingSeasonsFor(row, cache, budget);
  // Without a sibling lookup we cannot prove the show has one season: leave it for an admin.
  if (siblings === null) return { action: "manual", patch: null, reason: "Season number missing" };
  return planSeriesFix(row, siblings);
}

export function applyPatchFields(row: FixRow, patch: NonNullable<SeriesFixPlan["patch"]>) {
  const update: Record<string, unknown> = { ...patch };
  if (patch.title) {
    update.search_text = buildSearchText({
      title: patch.title,
      original_title: row.original_title,
      overview: row.overview,
      genres: row.genres,
      aliases: row.aliases,
    });
  }
  return update;
}

/** Repair one slice of the catalog, starting after `afterId`. */
export async function fixSeriesBatch(afterId: number, pageSize = 200) {
  const { data, error } = await supabaseAdmin
    .from("movies")
    .select(FIX_COLUMNS)
    .gt("id", afterId)
    .order("id", { ascending: true })
    .limit(pageSize);
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as unknown as FixRow[];

  const cache = new Map<string, number[] | null>();
  const budget = { left: MAX_SIBLING_LOOKUPS };
  let writes = 0;
  let lastId = afterId;
  let fixed = 0;
  let manual = 0;
  let clean = 0;
  let failed = 0;

  for (const row of rows) {
    if (writes >= MAX_WRITES_PER_CALL || (needsSiblings(row) && budget.left <= 0)) break;
    const plan = await planFor(row, cache, budget);
    if (plan.action === "fix" && plan.patch) {
      writes++;
      const { error: updateError } = await supabaseAdmin
        .from("movies")
        .update(
          applyPatchFields(row, plan.patch) as Database["public"]["Tables"]["movies"]["Update"],
        )
        .eq("id", row.id);
      if (updateError) {
        failed++;
        console.error("[series fix] update", row.id, updateError.message);
      } else {
        fixed++;
      }
    } else if (plan.action === "manual") {
      manual++;
    } else if (plan.action === "ok") {
      clean++;
    }
    lastId = row.id;
  }

  const { count } = await supabaseAdmin
    .from("movies")
    .select("id", { count: "exact", head: true })
    .gt("id", lastId);
  return {
    lastId,
    processed: rows.length ? rows.findIndex((row) => row.id === lastId) + 1 : 0,
    fixed,
    manual,
    clean,
    failed,
    remaining: count ?? 0,
  };
}

/** Collect series files that cannot be repaired automatically. */
export async function listSeriesNeedingFix(afterId: number, want = 50) {
  const cache = new Map<string, number[] | null>();
  const budget = { left: MAX_SIBLING_LOOKUPS };
  const items: ManualFixItem[] = [];
  let pendingAuto = 0;
  let cursor = afterId;
  let done = false;

  for (let pageIndex = 0; pageIndex < 5 && items.length < want; pageIndex++) {
    const { data, error } = await supabaseAdmin
      .from("movies")
      .select(FIX_COLUMNS)
      .gt("id", cursor)
      .order("id", { ascending: true })
      .limit(1000);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as unknown as FixRow[];
    if (!rows.length) {
      done = true;
      break;
    }
    for (const row of rows) {
      const plan = await planFor(row, cache, budget);
      if (plan.action === "manual") {
        items.push({
          id: row.id,
          title: row.title,
          year: row.year,
          quality: row.quality,
          language: row.language,
          reason: plan.reason || "Manual fix",
        });
      } else if (plan.action === "fix") {
        pendingAuto++;
      }
      cursor = row.id;
      if (items.length >= want) break;
    }
    if (rows.length < 1000 && items.length < want) {
      done = true;
      break;
    }
  }

  return { items, pendingAuto, nextAfterId: done ? null : cursor };
}

/** Save an admin's corrected title; rejects titles that still cannot be read as a series file. */
export async function fixSeriesTitle(id: number, title: string) {
  const { data, error } = await supabaseAdmin
    .from("movies")
    .select(FIX_COLUMNS)
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("File nahi mili");
  const row = { ...(data as unknown as FixRow), title: title.trim() };
  const cache = new Map<string, number[] | null>();
  const plan = await planFor(row, cache, { left: 1 });
  if (plan.action === "manual" || plan.action === "skip") {
    throw new Error(
      plan.reason ||
        'Title mein season/episode tag chahiye, jaise "Name S01E05" ya "Name S01 Combined"',
    );
  }
  const patch = { ...(plan.patch ?? {}), title: plan.patch?.title ?? row.title };
  const { error: updateError } = await supabaseAdmin
    .from("movies")
    .update(applyPatchFields(row, patch) as Database["public"]["Tables"]["movies"]["Update"])
    .eq("id", id);
  if (updateError) throw new Error(updateError.message);
  return { title: patch.title };
}

/** Mark a file that was wrongly tagged as TV as a movie so it leaves the fix list. */
export async function markAsMovie(id: number) {
  const { error } = await supabaseAdmin.from("movies").update({ media_type: "Movie" }).eq("id", id);
  if (error) throw new Error(error.message);
  return { ok: true };
}
