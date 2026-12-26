import type { Json } from "@/integrations/supabase/types";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

export interface MovieRow {
  id: number;
  title: string;
  file_id: string;
  file_kind: "video" | "document";
  language: string | null;
  quality: string | null;
  year: number | null;
  type: string | null;
  added_by: number | null;
  created_at: string;
  file_size: number | null;
  storage_chat_id: number | null;
  storage_message_id: number | null;
  tmdb_id?: number | null;
  imdb_id?: string | null;
  original_title?: string | null;
  poster_url?: string | null;
  backdrop_url?: string | null;
  overview?: string | null;
  genres?: string | null;
  runtime?: number | null;
  media_type?: string | null;
  aliases?: string[] | null;
  search_text?: string | null;
  tmdb_verified?: boolean | null;
  /** Web-series audit verdict (null = not audited). */
  audit_status?: string | null;
}

export async function fetchAllMovies(): Promise<MovieRow[]> {
  if (allCache && Date.now() - allCache.at < 60_000) return allCache.rows;
  const rows = await fetchAllMoviesRaw();
  allCache = { at: Date.now(), rows };
  return rows;
}

async function fetchAllMoviesRaw(): Promise<MovieRow[]> {
  let allMovies: MovieRow[] = [];
  let from = 0;
  const size = 1000;

  while (true) {
    const { data, error } = await supabaseAdmin
      .from("movies")
      .select("*")
      .order("id", { ascending: true })
      .range(from, from + size - 1);

    if (error) {
      console.error("[DB] fetchAllMovies", error.message);
      break;
    }

    if (!data || data.length === 0) break;

    allMovies = allMovies.concat(data as MovieRow[]);

    if (data.length < size) break;

    from += size;
  }

  return allMovies;
}

// ── Hot query cache: same search dobara aaye to database call nahi ──
const HOT_TTL_MS = 5 * 60 * 1000;
const HOT_MAX = 2000;
const hotCache = new Map<string, { at: number; rows: MovieRow[] }>();
/** Bumped by clearSearchCache so a search already running can't re-cache old rows. */
let cacheVersion = 0;

/**
 * Everything ranking, buttons and delivery use. Left out: overview, search_text,
 * backdrop_url — long text that no search screen reads.
 */
const CANDIDATE_COLUMNS =
  "id,title,file_id,file_kind,language,quality,year,type,added_by,created_at,file_size," +
  "storage_chat_id,storage_message_id,tmdb_id,imdb_id,original_title,poster_url,genres,runtime," +
  "media_type,aliases,tmdb_verified,audit_status";
/** Turned off when this database lacks one of the columns (older migration state). */
let slimCandidates = true;

async function searchCandidatesRpc(q: string, lim: number) {
  if (slimCandidates) {
    const slim = await supabaseAdmin
      .rpc("search_movie_candidates", { q, lim })
      .select(CANDIDATE_COLUMNS);
    if (!slim.error) return slim;
    if (slim.error.code === "42703") slimCandidates = false; // column missing: don't ask again
    console.warn("[DB] slim candidates failed, loading full rows:", slim.error.message);
  }
  return supabaseAdmin.rpc("search_movie_candidates", { q, lim });
}

/** Naya upload/edit hone par cache saaf karo taaki nayi file turant dikhe. */
export function clearSearchCache() {
  hotCache.clear();
  cacheVersion++;
  allCache = null;
}

/**
 * Indexed candidate fetch — 10 lakh files me se sirf matching rows lata hai.
 * Result bot memory me 5 min yaad rehta hai. RPC na mile to purane full-load par fallback.
 */
export async function fetchSearchCandidates(query: string, limit = 300): Promise<MovieRow[]> {
  const key = query.toLowerCase().replace(/\s+/g, " ").trim();
  if (!key) return [];
  const hit = hotCache.get(key);
  if (hit && Date.now() - hit.at < HOT_TTL_MS) return hit.rows;

  const version = cacheVersion;
  const { data, error } = await searchCandidatesRpc(key, limit);
  let rows: MovieRow[];
  if (error) {
    console.error("[DB] search_movie_candidates (fallback to full load)", error.message);
    rows = await fetchAllMovies();
  } else {
    rows = (data ?? []) as unknown as MovieRow[];
  }
  if (version !== cacheVersion) return rows;
  if (hotCache.size >= HOT_MAX) {
    const first = hotCache.keys().next().value;
    if (first !== undefined) hotCache.delete(first);
  }
  hotCache.set(key, { at: Date.now(), rows });
  return rows;
}

/** Multiple queries ke candidates ek saath (dedupe by id). */
export async function fetchCandidatesFor(queries: string[]): Promise<MovieRow[]> {
  // Same normalisation as fetchSearchCandidates: "Dangal" and "dangal" are one query.
  const uniq = [
    ...new Set(
      queries.map((q) => q.toLowerCase().replace(/\s+/g, " ").trim()).filter((q) => q.length >= 2),
    ),
  ];
  const lists = await Promise.all(uniq.map((q) => fetchSearchCandidates(q)));
  const seen = new Map<number, MovieRow>();
  for (const l of lists) for (const m of l) seen.set(m.id, m);
  return [...seen.values()];
}

let allCache: { at: number; rows: MovieRow[] } | null = null;

export async function fetchMovieById(id: number): Promise<MovieRow | null> {
  const { data } = await supabaseAdmin.from("movies").select("*").eq("id", id).maybeSingle();
  return (data as MovieRow) ?? null;
}

/** Load only the selected season's files, never the full catalog. */
export async function fetchMoviesByIds(ids: number[]): Promise<MovieRow[]> {
  const uniqueIds = [...new Set(ids.filter((id) => Number.isSafeInteger(id) && id > 0))];
  if (!uniqueIds.length) return [];
  const batches: number[][] = [];
  for (let i = 0; i < uniqueIds.length; i += 200) batches.push(uniqueIds.slice(i, i + 200));
  const results = await Promise.all(
    batches.map(async (batch) => {
      const { data, error } = await supabaseAdmin.from("movies").select("*").in("id", batch);
      if (error) {
        console.error("[DB] fetchMoviesByIds", error.message);
        return [] as MovieRow[];
      }
      return (data ?? []) as MovieRow[];
    }),
  );
  return results.flat();
}

export async function insertMovie(
  m: Omit<MovieRow, "id" | "created_at">,
): Promise<{ movie: MovieRow | null; error: string | null }> {
  const { data, error } = await supabaseAdmin.from("movies").insert(m).select().single();
  clearSearchCache();
  if (error) {
    console.error("[DB] insertMovie", error.message);
    return { movie: null, error: error.message };
  }
  return { movie: data as MovieRow, error: null };
}

export async function updateMovie(
  id: number,
  patch: Partial<Omit<MovieRow, "id" | "created_at">>,
): Promise<{ movie: MovieRow | null; error: string | null }> {
  clearSearchCache();
  const { data, error } = await supabaseAdmin
    .from("movies")
    .update(patch)
    .eq("id", id)
    .select()
    .single();
  if (error) return { movie: null, error: error.message };
  return { movie: data as MovieRow, error: null };
}

export async function deleteMovie(id: number): Promise<void> {
  await supabaseAdmin.from("movies").delete().eq("id", id);
}

export interface UserRow {
  telegram_id: number;
  username: string | null;
  first_name: string | null;
  joined_at: string;
  last_seen: string;
  message_count: number;
}

export async function trackUser(
  userId: number,
  firstName?: string,
  username?: string,
  botId: number | null = null,
): Promise<void> {
  // Per-bot subscriber list for broadcasts (each bot messages its own users) —
  // saved alongside the user lookup instead of before it.
  const subscriberP = botId
    ? import("./broadcast.server").then(({ trackSubscriber }) => trackSubscriber(botId, userId))
    : Promise.resolve();
  const [{ data: existing }] = await Promise.all([
    supabaseAdmin
      .from("tg_users")
      .select("telegram_id, message_count, last_seen")
      .eq("telegram_id", userId)
      .maybeSingle(),
    subscriberP,
  ]);

  // Active-users graph: one row per user per IST day (only written on the first update of the day).
  const { istDay } = await import("./insights");
  const lastSeen = (existing as { last_seen?: string } | null)?.last_seen;
  if (!lastSeen || istDay(new Date(lastSeen)) !== istDay()) {
    const { markActiveToday } = await import("./insights.server");
    await markActiveToday(userId);
  }

  if (existing) {
    await supabaseAdmin
      .from("tg_users")
      .update({
        last_seen: new Date().toISOString(),
        message_count: (existing.message_count ?? 0) + 1,
        ...(firstName ? { first_name: firstName } : {}),
        ...(username ? { username } : {}),
      })
      .eq("telegram_id", userId);
  } else {
    await supabaseAdmin.from("tg_users").insert({
      telegram_id: userId,
      first_name: firstName || "User",
      username: username || null,
      message_count: 1,
    });
  }
}

export async function getUser(userId: number): Promise<UserRow | null> {
  const { data } = await supabaseAdmin
    .from("tg_users")
    .select("*")
    .eq("telegram_id", userId)
    .maybeSingle();
  return (data as UserRow) ?? null;
}

export async function userDisplayName(userId: number): Promise<string> {
  const u = await getUser(userId);
  if (u?.username) return `@${u.username}`;
  return u?.first_name || `User ${userId}`;
}

export async function isBanned(userId: number): Promise<boolean> {
  const { data } = await supabaseAdmin
    .from("banned")
    .select("telegram_id")
    .eq("telegram_id", userId)
    .maybeSingle();
  return !!data;
}

export async function banUser(userId: number, reason?: string): Promise<void> {
  await supabaseAdmin
    .from("banned")
    .upsert({ telegram_id: userId, reason: reason || null }, { onConflict: "telegram_id" });
}

export async function unbanUser(userId: number): Promise<void> {
  await supabaseAdmin.from("banned").delete().eq("telegram_id", userId);
}

export interface RequestRow {
  id: number;
  user_id: number;
  username: string | null;
  title: string;
  status: string;
  created_at: string;
  fulfilled_at: string | null;
}

export async function getUserRequests(userId: number): Promise<RequestRow[]> {
  const { data } = await supabaseAdmin
    .from("requests")
    .select("*")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(50);
  return (data as RequestRow[]) ?? [];
}

export async function findPendingRequest(
  userId: number,
  title: string,
): Promise<RequestRow | null> {
  const { data } = await supabaseAdmin
    .from("requests")
    .select("*")
    .eq("user_id", userId)
    .ilike("title", title)
    .eq("status", "pending")
    .maybeSingle();
  return (data as RequestRow) ?? null;
}

export async function insertRequest(
  userId: number,
  username: string | null,
  title: string,
): Promise<RequestRow | null> {
  const { data, error } = await supabaseAdmin
    .from("requests")
    .insert({ user_id: userId, username, title, status: "pending" })
    .select()
    .single();
  if (error) {
    console.error("[DB] insertRequest", error.message);
    return null;
  }
  return data as RequestRow;
}

export async function listPendingRequests(): Promise<RequestRow[]> {
  const { data } = await supabaseAdmin
    .from("requests")
    .select("*")
    .eq("status", "pending")
    .order("created_at", { ascending: false })
    .limit(100);
  return (data as RequestRow[]) ?? [];
}

export async function fulfillRequest(id: number): Promise<RequestRow | null> {
  const { data } = await supabaseAdmin
    .from("requests")
    .update({ status: "fulfilled", fulfilled_at: new Date().toISOString() })
    .eq("id", id)
    .select()
    .single();
  return (data as RequestRow) ?? null;
}

export async function logChat(userId: number, role: "user" | "bot", text: string): Promise<void> {
  await supabaseAdmin.from("chat_logs").insert({
    user_id: userId,
    role,
    text: (text ?? "").slice(0, 1000),
  });
}

export async function listAllUsers(): Promise<UserRow[]> {
  const { data } = await supabaseAdmin.from("tg_users").select("*").limit(5000);
  return (data as UserRow[]) ?? [];
}

// payload store (callback button data)
/**
 * Start saving button payloads (one insert for all) and return their keys at once, so the
 * message can be sent while they save. Always await `saved` before finishing the update.
 */
export function startPayloads(items: unknown[]): { keys: string[]; saved: Promise<void> } {
  const expires_at = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  const rows = items.map((data) => ({
    key: Buffer.from(crypto.getRandomValues(new Uint8Array(12))).toString("base64url"),
    data: data as NonNullable<Json>,
    expires_at,
  }));
  const save = async () => {
    if (!rows.length) return;
    try {
      const { error } = await supabaseAdmin.from("payload_store").insert(rows);
      if (error) console.error("[DB] storePayload", error.message);
    } catch (e) {
      console.error("[DB] storePayload", (e as Error).message);
    }
  };
  return { keys: rows.map((r) => r.key), saved: save() };
}

export async function storePayload(data: unknown): Promise<string> {
  const { keys, saved } = startPayloads([data]);
  await saved;
  return keys[0];
}

/** Callback-button data saved by storePayload. Shape depends on `kind`; callers validate fields. */
export interface StoredPayload {
  kind?: string;
  ids?: number[];
  other_ids?: number[];
  mediaType?: string;
  tmdbId?: number | null;
  season?: number | null;
  episode?: number | null;
  releaseDate?: string | null;
  seasonCount?: number | null;
  nextEpisodeDate?: string | null;
  query?: string;
  title?: string;
  year?: string | number | null;
  language?: string | null;
  [key: string]: unknown;
}

export async function getPayload(key: string): Promise<StoredPayload | null> {
  const { data } = await supabaseAdmin
    .from("payload_store")
    .select("data")
    .eq("key", key)
    .maybeSingle();
  return (data?.data ?? null) as StoredPayload | null;
}

export async function consumePayload(key: string): Promise<StoredPayload | null> {
  const val = await getPayload(key);
  if (val !== null) {
    await supabaseAdmin.from("payload_store").delete().eq("key", key);
  }
  return val;
}

export async function cleanupExpiredPayloads(): Promise<number> {
  const { data } = await supabaseAdmin
    .from("payload_store")
    .delete()
    .lt("expires_at", new Date().toISOString())
    .select("key");
  return data?.length ?? 0;
}

// pending uploads (admin multi-step)
/** In-progress admin upload/edit/promotion flow, stored as JSON in pending_uploads.payload. */
export interface PendingUpload {
  mode?: string;
  step?: string;
  id?: number;
  name?: string;
  language?: string | null;
  quality?: string | null;
  quality_source?: string | null;
  year?: string | number | null;
  file_id?: string;
  file_kind?: "video" | "document";
  file_name?: string | null;
  file_size?: number | null;
  width?: number | null;
  height?: number | null;
  duration?: number | null;
  field?: string;
  desc?: string;
  [key: string]: unknown;
}

export async function getPendingUpload(adminId: number): Promise<PendingUpload | null> {
  const { data } = await supabaseAdmin
    .from("pending_uploads")
    .select("payload")
    .eq("admin_id", adminId)
    .maybeSingle();
  return (data?.payload ?? null) as PendingUpload | null;
}

export async function setPendingUpload(adminId: number, payload: PendingUpload): Promise<void> {
  await supabaseAdmin.from("pending_uploads").upsert(
    {
      admin_id: adminId,
      payload: payload as NonNullable<Json>,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "admin_id" },
  );
}

export async function clearPendingUpload(adminId: number): Promise<void> {
  await supabaseAdmin.from("pending_uploads").delete().eq("admin_id", adminId);
}

// convo state
export async function getActiveConvo(): Promise<{
  admin_id: number;
  target_user_id: number;
} | null> {
  const { data } = await supabaseAdmin.from("convos").select("*").limit(1).maybeSingle();
  return data
    ? { admin_id: Number(data.admin_id), target_user_id: Number(data.target_user_id) }
    : null;
}

export async function setConvo(adminId: number, targetUserId: number): Promise<void> {
  await supabaseAdmin.from("convos").delete().neq("admin_id", -1); // clear all
  await supabaseAdmin.from("convos").insert({ admin_id: adminId, target_user_id: targetUserId });
}

export async function endConvo(): Promise<void> {
  await supabaseAdmin.from("convos").delete().neq("admin_id", -1);
}

// ── broadcast logs ──

// ── daily TMDB poster dedupe ──
export async function getSentTmdbIds(): Promise<Set<number>> {
  const { data } = await supabaseAdmin.from("daily_sent_movies").select("tmdb_id");
  return new Set((data ?? []).map((r) => Number(r.tmdb_id)));
}

export async function markTmdbSent(ids: { tmdb_id: number; kind: string }[]): Promise<void> {
  if (!ids.length) return;
  await supabaseAdmin.from("daily_sent_movies").upsert(ids, { onConflict: "tmdb_id" });
}
