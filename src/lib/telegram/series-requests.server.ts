/* eslint-disable @typescript-eslint/no-explicit-any -- new audit tables and Telegram API payloads are untyped JSON */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { findPendingRequest, insertRequest } from "./db.server";
import { normalizeSeriesName } from "./smart-parse.server";
import { seriesRequestTitle, fileAnswersRequest, type SlotRef } from "./series-audit";
import { linkUploadToReupload, slotOf } from "./series-audit.server";
import { activeBotToken, checkFileId } from "./telegram-file.server";

const db = supabaseAdmin as any;

export interface SeriesRequestRow {
  id: number;
  user_id: number;
  title: string;
  kind: string;
  series_key: string | null;
  tmdb_id: number | null;
  season: number | null;
  episode: number | null;
}

function missingColumn(message: string | undefined): boolean {
  return (
    !!message && /column .* does not exist|could not find .* column|schema cache/i.test(message)
  );
}

/**
 * Season- or episode-level request on top of the existing requests table.
 * One pending request per user per season/episode; falls back to a plain title
 * request when the database migration has not been applied yet.
 */
export async function createSeriesRequest(
  user: { id: number; username: string | null },
  show: { title: string; year: number | null; tmdb_id: number | null },
  season: number,
  episode: number | null,
): Promise<"created" | "exists" | "error"> {
  const series_key = normalizeSeriesName(show.title);
  const title = seriesRequestTitle(show.title, season, episode, show.year);

  let q = db
    .from("requests")
    .select("id")
    .eq("user_id", user.id)
    .eq("status", "pending")
    .eq("series_key", series_key)
    .eq("season", season);
  q = episode === null ? q.is("episode", null) : q.eq("episode", episode);
  const { data: existing, error } = await q.limit(1);
  if (error) {
    if (!missingColumn(error.message)) return "error";
    if (await findPendingRequest(user.id, title)) return "exists";
    return (await insertRequest(user.id, user.username, title)) ? "created" : "error";
  }
  if (existing && existing.length) return "exists";

  const { error: insErr } = await db.from("requests").insert({
    user_id: user.id,
    username: user.username,
    title,
    status: "pending",
    kind: episode === null ? "season" : "episode",
    series_key,
    tmdb_id: show.tmdb_id,
    season,
    episode,
  });
  if (insErr) return /duplicate key|unique/i.test(insErr.message) ? "exists" : "error";
  return "created";
}

/** Pending season/episode requests for the show and season of an uploaded file. */
export async function pendingSeriesRequestsFor(
  slot: SlotRef,
  tmdbId: number | null,
): Promise<SeriesRequestRow[]> {
  if (slot.season === null) return [];
  const filter = tmdbId
    ? `series_key.eq.${slot.series_key.replace(/[,()]/g, " ")},tmdb_id.eq.${tmdbId}`
    : null;
  let q = db
    .from("requests")
    .select("id,user_id,title,kind,series_key,tmdb_id,season,episode")
    .eq("status", "pending")
    .in("kind", ["season", "episode"])
    .eq("season", slot.season);
  q = filter ? q.or(filter) : q.eq("series_key", slot.series_key);
  const { data, error } = await q.limit(200);
  if (error) return [];
  return (data ?? []) as SeriesRequestRow[];
}

export interface IndexedSeriesFile {
  id: number;
  title: string;
  year?: number | null;
  tmdb_id?: number | null;
  media_type?: string | null;
  type?: string | null;
  quality?: string | null;
  language?: string | null;
  file_id?: string | null;
}

export interface SeriesUploadActions {
  /** Send the file to a user who asked for exactly this episode/season. */
  deliver: (userId: number, req: SeriesRequestRow) => Promise<boolean>;
  /** Tell a user that their requested season now has new episodes. */
  notifySeason: (userId: number, req: SeriesRequestRow) => Promise<boolean>;
  fulfil: (id: number) => Promise<unknown>;
}

/**
 * After a web-series file is saved: link it to re-upload slots, refresh an in-place
 * re-upload, and answer matching season/episode requests (one message per user).
 */
export async function handleSeriesFileIndexed(
  movie: IndexedSeriesFile,
  actions: SeriesUploadActions,
) {
  const slot = slotOf(movie as any);
  if (!slot) return { delivered: 0, notified: 0, linked: 0 };

  let linked = 0;
  try {
    linked = await linkUploadToReupload(movie);
    await refreshInPlaceReupload(movie);
  } catch (e) {
    console.error("[series upload] re-upload link", (e as Error).message);
  }

  let delivered = 0;
  let notified = 0;
  const requests = await pendingSeriesRequestsFor(slot, movie.tmdb_id ?? null);
  const seen = new Set<string>();
  for (const req of requests) {
    const outcome = fileAnswersRequest(req, { ...slot, tmdb_id: movie.tmdb_id ?? null });
    if (!outcome) continue;
    const userKey = `${req.user_id}|${outcome}`;
    if (seen.has(userKey)) {
      await actions.fulfil(req.id);
      continue;
    }
    seen.add(userKey);
    try {
      if (outcome === "deliver") {
        if (await actions.deliver(req.user_id, req)) {
          await actions.fulfil(req.id);
          delivered++;
        }
      } else if (await actions.notifySeason(req.user_id, req)) {
        // The season now shows up as available in the bot; the user opens it from the message.
        await actions.fulfil(req.id);
        notified++;
      }
    } catch (e) {
      console.error("[series upload] request", req.id, (e as Error).message);
    }
  }
  return { delivered, notified, linked };
}

/**
 * Auto-index refreshes an existing row with the same title/quality in place, which is
 * how a re-upload of an invalid record usually lands. Verify the new file and close the slot.
 */
async function refreshInPlaceReupload(movie: IndexedSeriesFile) {
  const { data: items, error } = await db
    .from("series_reupload")
    .select("id,file_ref")
    .eq("movie_id", movie.id)
    .in("status", ["pending", "uploaded"])
    .limit(1);
  if (error || !items?.length) return;
  const item = items[0];
  if (!movie.file_id || item.file_ref?.file_id === movie.file_id) return;
  const token = await activeBotToken();
  const check = await checkFileId(token, movie.file_id);
  if (check.check !== "ok") return;
  await supabaseAdmin
    .from("movies")
    .update({ audit_status: "verified" } as any)
    .eq("id", movie.id);
  await db
    .from("series_reupload")
    .update({
      status: "resolved",
      resolved_movie_id: movie.id,
      note: "file refreshed in place by upload",
      updated_at: new Date().toISOString(),
    })
    .eq("id", item.id);
}
