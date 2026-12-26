import type { Context } from "grammy";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { searchQueriesFor } from "@/lib/telegram/bot/search/plan.server";
import { sanitize } from "@/lib/telegram/bot/shared/text.server";
import type { NoteWaitRow } from "@/lib/telegram/bot/types.server";
import { isAdmin } from "@/lib/telegram/config.server";
import {
  fetchCandidatesFor,
  fetchMovieById,
  getActiveConvo,
  isBanned,
  type MovieRow,
} from "@/lib/telegram/db.server";

/**
 * Database reads one update is going to need, started together instead of one after
 * another. This only moves the *start* of each read: the ban check and the live
 * force-join check are still awaited first, and nothing read here is shown to a user
 * who fails them.
 *
 * Kept per update (WeakMap), never shared between requests.
 */
interface Prefetched {
  banned: Promise<boolean>;
  convo?: ReturnType<typeof getActiveConvo>;
  note?: Promise<NoteWaitRow | null>;
  candidates?: Promise<MovieRow[]>;
  movie?: { id: number; row: Promise<MovieRow | null> };
}

const byUpdate = new WeakMap<object, Prefetched>();

/** Avoid an unhandled rejection when the update ends before a read is awaited. */
function quiet<T>(p: Promise<T>): Promise<T> {
  p.catch(() => {});
  return p;
}

export async function readNoteWait(uid: number): Promise<NoteWaitRow | null> {
  const { data } = await supabaseAdmin
    .from("payload_store")
    .select("data, expires_at")
    .eq("key", `note_wait_${uid}`)
    .maybeSingle();
  return data;
}

/** Start this update's reads (once). Returns them so the caller can await what it needs. */
export function prefetchFor(ctx: Context, uid: number): Prefetched {
  const existing = byUpdate.get(ctx.update);
  if (existing) return existing;
  const pre: Prefetched = { banned: quiet(isBanned(uid)) };
  byUpdate.set(ctx.update, pre);

  const text = ctx.message?.text;
  if (text && !text.startsWith("/")) {
    const queries = isAdmin(uid) || text.length < 3 ? null : searchQueriesFor(sanitize(text));
    if (queries) pre.candidates = quiet(fetchCandidatesFor(queries));
    pre.convo = quiet(getActiveConvo());
    if (ctx.chat?.type === "private") pre.note = quiet(readNoteWait(uid));
  }

  const sendId = ctx.callbackQuery?.data?.match(/^send_(\d+)$/)?.[1];
  if (sendId) pre.movie = { id: Number(sendId), row: quiet(fetchMovieById(Number(sendId))) };
  return pre;
}

/** Reads already started for this update, if any. */
export function prefetched(ctx: Context): Prefetched | undefined {
  return byUpdate.get(ctx.update);
}
