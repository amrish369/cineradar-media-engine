/* eslint-disable @typescript-eslint/no-explicit-any -- insight tables are not in the generated Supabase types yet */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { downloadIdentity, istDay, searchKey } from "./insights";

const db = supabaseAdmin as any;

// Before the dashboard-insights migration runs these tables don't exist; log once and keep the bot working.
const warned = new Set<string>();
function warn(where: string, message: string | undefined) {
  if (!message || warned.has(where)) return;
  warned.add(where);
  console.error(`[insights] ${where}: ${message}`);
}

/** Save one user search and how many files it found (0 = "nahi mila" report). */
export async function logSearch(
  userId: number,
  query: string,
  resultCount: number,
  chatType: string | null | undefined,
): Promise<void> {
  const key = searchKey(query);
  if (!key || key.length < 2) return;
  try {
    const { error } = await db.from("search_logs").insert({
      user_id: userId,
      query: query.slice(0, 200),
      query_key: key,
      result_count: Math.max(0, Math.floor(resultCount || 0)),
      chat_type: chatType ?? null,
    });
    if (error) warn("search", error.message);
  } catch (e) {
    warn("search", (e as Error).message);
  }
}

/** Save one file delivered to a user (downloads graph + top downloads). */
export async function logDownload(
  userId: number,
  movie: {
    id: number;
    title: string;
    year?: number | null;
    media_type?: string | null;
    type?: string | null;
  },
): Promise<void> {
  if (!Number.isFinite(userId) || userId <= 0) return;
  try {
    const ident = downloadIdentity(movie);
    const { error } = await db.from("download_logs").insert({
      user_id: userId,
      movie_id: movie.id,
      title: ident.title.slice(0, 200),
      title_key: ident.title_key.slice(0, 200),
      media_type: ident.media_type,
    });
    if (error) warn("download", error.message);
  } catch (e) {
    warn("download", (e as Error).message);
  }
}

/** Mark the user active today (one row per user per IST day). */
export async function markActiveToday(userId: number): Promise<void> {
  try {
    const { error } = await db
      .from("user_daily_activity")
      .upsert(
        { day: istDay(), telegram_id: userId },
        { onConflict: "day,telegram_id", ignoreDuplicates: true },
      );
    if (error) warn("activity", error.message);
  } catch (e) {
    warn("activity", (e as Error).message);
  }
}
