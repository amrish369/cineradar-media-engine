import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { BOT_TOKEN } from "./config.server";
import {
  addOutcome,
  batchSizeFromEnv,
  buildSendRequests,
  classifyTelegramResult,
  type Counters,
  type TelegramResult,
} from "./broadcast";

export type BroadcastJob = {
  id: number;
  status: "running" | "done" | "cancelled";
  text: string;
  photo_url: string | null;
  parse_mode: "HTML" | "Markdown";
  cursor: number;
  total: number;
  processed: number;
  success: number;
  failed: number;
  blocked: number;
  deleted: number;
  last_error: string | null;
  admin_id: number | null;
  admin_email: string | null;
  notify_chat_id: number | null;
  lock_until: string;
  started_at: string;
  finished_at: string | null;
};

// broadcast_jobs is not in the generated Supabase types yet.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = () => supabaseAdmin as any;
const LOCK_SECONDS = 25;

async function activeToken(): Promise<string> {
  const { data } = await db()
    .from("bot_tokens")
    .select("token")
    .eq("is_active", true)
    .eq("enabled", true)
    .maybeSingle();
  return (data?.token as string | undefined) || BOT_TOKEN();
}

export async function createBroadcastJob(input: {
  text: string;
  photo_url?: string | null;
  parse_mode?: "HTML" | "Markdown";
  admin_id?: number | null;
  admin_email?: string | null;
  notify_chat_id?: number | null;
}): Promise<BroadcastJob> {
  const { data: running } = await db()
    .from("broadcast_jobs")
    .select("id")
    .eq("status", "running")
    .limit(1);
  if (running?.length)
    throw new Error(
      `Broadcast #${running[0].id} is already running. Wait for it or cancel it first.`,
    );
  const { count } = await db()
    .from("tg_users")
    .select("telegram_id", { count: "exact", head: true });
  const { data, error } = await db()
    .from("broadcast_jobs")
    .insert({
      text: input.text,
      photo_url: input.photo_url ?? null,
      parse_mode: input.parse_mode ?? "HTML",
      total: count ?? 0,
      admin_id: input.admin_id ?? null,
      admin_email: input.admin_email ?? null,
      notify_chat_id: input.notify_chat_id ?? null,
    })
    .select("*")
    .single();
  if (error) throw new Error(`Could not create broadcast: ${error.message}`);
  return data as BroadcastJob;
}

export async function getBroadcastJob(id: number): Promise<BroadcastJob | null> {
  const { data } = await db().from("broadcast_jobs").select("*").eq("id", id).maybeSingle();
  return (data as BroadcastJob) ?? null;
}

export async function getRunningBroadcast(): Promise<BroadcastJob | null> {
  const { data } = await db()
    .from("broadcast_jobs")
    .select("*")
    .eq("status", "running")
    .order("id")
    .limit(1);
  return (data?.[0] as BroadcastJob) ?? null;
}

export async function cancelBroadcastJob(id: number): Promise<BroadcastJob | null> {
  await db()
    .from("broadcast_jobs")
    .update({
      status: "cancelled",
      finished_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("status", "running");
  const job = await getBroadcastJob(id);
  if (job) await writeLog(job);
  return job;
}

/** Claim the job for one batch so two callers (dashboard loop, hook) never send the same batch twice. */
async function claim(id: number): Promise<BroadcastJob | null> {
  const now = new Date();
  const { data } = await db()
    .from("broadcast_jobs")
    .update({
      lock_until: new Date(now.getTime() + LOCK_SECONDS * 1000).toISOString(),
      updated_at: now.toISOString(),
    })
    .eq("id", id)
    .eq("status", "running")
    .lt("lock_until", now.toISOString())
    .select("*");
  return (data?.[0] as BroadcastJob) ?? null;
}

async function writeLog(job: BroadcastJob) {
  const time_ms = Math.min(2_000_000_000, Date.now() - new Date(job.started_at).getTime());
  await db()
    .from("broadcast_logs")
    .insert({
      total: job.processed,
      success: job.success,
      failed: job.failed,
      blocked: job.blocked,
      deleted: job.deleted,
      time_ms,
      admin_id: job.admin_id,
      message: `${job.status === "cancelled" ? "[cancelled] " : ""}${job.text}`.slice(0, 1000),
    });
}

async function notifyAdmin(token: string, job: BroadcastJob) {
  if (!job.notify_chat_id) return;
  const secs = ((Date.now() - new Date(job.started_at).getTime()) / 1000).toFixed(0);
  const text =
    `📢 <b>Broadcast #${job.id} completed</b>\n\n` +
    `✅ Success: <b>${job.success}</b>\n❌ Failed: <b>${job.failed}</b>\n` +
    `🚫 Blocked Bot: <b>${job.blocked}</b>\n🗑 Deleted Accounts: <b>${job.deleted}</b>\n⏱ Time: <b>${secs}s</b>`;
  await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: job.notify_chat_id, text, parse_mode: "HTML" }),
  }).catch(() => {});
}

/**
 * Sends one batch of a running job. Safe to call repeatedly from anywhere
 * (dashboard loop, run-broadcast hook). Each call does at most `batchSize` sends
 * so it fits inside a single Worker invocation.
 */
export async function processBroadcastBatch(
  id: number,
  batchSize = batchSizeFromEnv(process.env.BROADCAST_BATCH_SIZE),
): Promise<BroadcastJob | null> {
  const job = await claim(id);
  if (!job) return getBroadcastJob(id); // finished, cancelled, or another worker holds this batch

  const token = await activeToken();
  const { data: users, error } = await db()
    .from("tg_users")
    .select("telegram_id")
    .gt("telegram_id", job.cursor)
    .order("telegram_id", { ascending: true })
    .limit(batchSize);
  if (error) {
    await db()
      .from("broadcast_jobs")
      .update({ last_error: error.message, lock_until: "epoch" })
      .eq("id", id);
    return getBroadcastJob(id);
  }

  let counters: Counters = {
    success: job.success,
    failed: job.failed,
    blocked: job.blocked,
    deleted: job.deleted,
  };
  let cursor = Number(job.cursor);
  let processed = job.processed;
  let lastError: string | null = null;
  let retryAfter = 0;

  for (const u of (users ?? []) as { telegram_id: number | string }[]) {
    const chatId = Number(u.telegram_id);
    let outcome: ReturnType<typeof classifyTelegramResult> = "failed";
    for (const req of buildSendRequests(chatId, job)) {
      try {
        const res = await fetch(`https://api.telegram.org/bot${token}/${req.method}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(req.body),
        });
        const j = (await res.json().catch(() => null)) as TelegramResult | null;
        outcome = classifyTelegramResult(j);
        if (outcome === "rate_limited") retryAfter = j?.parameters?.retry_after ?? 5;
        else if (outcome === "failed") lastError = j?.description ?? `HTTP ${res.status}`;
      } catch (e) {
        outcome = "failed";
        lastError = (e as Error).message;
      }
      if (outcome !== "success") break;
    }
    if (outcome === "rate_limited") break; // retry this same user next batch
    counters = addOutcome(counters, outcome);
    cursor = chatId;
    processed++;
  }

  const done = !retryAfter && (users?.length ?? 0) < batchSize;
  const now = new Date();
  const patch: Record<string, unknown> = {
    ...counters,
    cursor,
    processed,
    updated_at: now.toISOString(),
    lock_until: retryAfter ? new Date(now.getTime() + retryAfter * 1000).toISOString() : "epoch",
  };
  if (lastError) patch.last_error = lastError.slice(0, 500);
  if (done) {
    patch.status = "done";
    patch.finished_at = now.toISOString();
  }
  await db().from("broadcast_jobs").update(patch).eq("id", id).eq("status", "running");

  const updated = await getBroadcastJob(id);
  if (done && updated) {
    await writeLog(updated);
    await notifyAdmin(token, updated);
  }
  return updated;
}

/** Hook entry: advance whichever broadcast is running. */
export async function runPendingBroadcasts(): Promise<void> {
  const job = await getRunningBroadcast();
  if (job) await processBroadcastBatch(job.id);
}
