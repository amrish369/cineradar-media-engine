import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { BOT_TOKEN } from "./config.server";
import {
  addOutcome,
  batchSizeFromEnv,
  buildSendRequests,
  classifyTelegramResult,
  isSubrequestLimit,
  finalOutcome,
  isParseError,
  pickNextBot,
  shouldPiggyback,
  withoutParseMode,
  subscriberStatusFor,
  sumCounters,
  type Counters,
  type SendOutcome,
  type TelegramResult,
} from "./broadcast";

// Every enabled bot sends each broadcast to ALL of its own subscribers (bot_subscribers).
// Progress is kept per bot in broadcast_job_bots; broadcast_jobs holds the totals.

export type BroadcastBotProgress = {
  id: number;
  job_id: number;
  bot_id: number;
  bot_username: string | null;
  status: "running" | "done" | "cancelled" | "error";
  cursor: number;
  total: number;
  processed: number;
  success: number;
  failed: number;
  blocked: number;
  deleted: number;
  rate_limited: number;
  last_error: string | null;
  lock_until: string;
  started_at: string;
  finished_at: string | null;
  updated_at: string;
};

export type BroadcastJob = {
  id: number;
  status: "running" | "done" | "cancelled";
  text: string;
  photo_url: string | null;
  parse_mode: "HTML" | "Markdown";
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
  notify_bot_id: number | null;
  started_at: string;
  finished_at: string | null;
  bots: BroadcastBotProgress[];
};

// New tables are not in the generated Supabase types yet.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = () => supabaseAdmin as any;
const LOCK_SECONDS = 25;
const TRANSIENT_RETRIES = 2;

type BotRow = { id: number; token: string; bot_username: string | null; name: string };

async function enabledBots(): Promise<BotRow[]> {
  const { data } = await db()
    .from("bot_tokens")
    .select("id,token,bot_username,name")
    .eq("enabled", true)
    .order("id");
  return (data ?? []) as BotRow[];
}

async function botToken(botId: number): Promise<string | null> {
  const { data } = await db().from("bot_tokens").select("token").eq("id", botId).maybeSingle();
  return (data?.token as string | undefined) ?? null;
}

/** Record that a user talked to a bot. Called from the bot on every update. */
export async function trackSubscriber(botId: number | null, telegramId: number): Promise<void> {
  if (!botId) return;
  const now = new Date().toISOString();
  await db()
    .from("bot_subscribers")
    .upsert(
      { bot_id: botId, telegram_id: telegramId, status: "active", source: "live", last_seen: now },
      { onConflict: "bot_id,telegram_id" },
    )
    .then(
      () => undefined,
      () => undefined,
    );
}

/** Find the bot_tokens row for a token (used by the legacy single webhook). */
export async function botIdForToken(token: string): Promise<number | null> {
  const { data } = await db().from("bot_tokens").select("id").eq("token", token).maybeSingle();
  return data?.id ? Number(data.id) : null;
}

async function loadJob(id: number): Promise<BroadcastJob | null> {
  const [{ data: job }, { data: bots }] = await Promise.all([
    db().from("broadcast_jobs").select("*").eq("id", id).maybeSingle(),
    db().from("broadcast_job_bots").select("*").eq("job_id", id).order("bot_id"),
  ]);
  if (!job) return null;
  return { ...(job as BroadcastJob), bots: (bots ?? []) as BroadcastBotProgress[] };
}

export const getBroadcastJob = loadJob;

export async function getRunningBroadcast(): Promise<BroadcastJob | null> {
  const { data } = await db()
    .from("broadcast_jobs")
    .select("id")
    .eq("status", "running")
    .order("id")
    .limit(1);
  return data?.[0] ? loadJob(Number(data[0].id)) : null;
}

export async function createBroadcastJob(input: {
  text: string;
  photo_url?: string | null;
  parse_mode?: "HTML" | "Markdown";
  admin_id?: number | null;
  admin_email?: string | null;
  notify_chat_id?: number | null;
  notify_bot_id?: number | null;
}): Promise<BroadcastJob> {
  const running = await getRunningBroadcast();
  if (running)
    throw new Error(`Broadcast #${running.id} is already running. Wait for it or cancel it first.`);
  const bots = await enabledBots();
  if (!bots.length) throw new Error("No enabled bots. Add/enable bots on the Bots page first.");

  const totals = await Promise.all(
    bots.map(async (b) => {
      const { count } = await db()
        .from("bot_subscribers")
        .select("telegram_id", { count: "exact", head: true })
        .eq("bot_id", b.id)
        .eq("status", "active");
      return count ?? 0;
    }),
  );

  const { data: job, error } = await db()
    .from("broadcast_jobs")
    .insert({
      text: input.text,
      photo_url: input.photo_url ?? null,
      parse_mode: input.parse_mode ?? "HTML",
      total: totals.reduce((a, b) => a + b, 0),
      admin_id: input.admin_id ?? null,
      admin_email: input.admin_email ?? null,
      notify_chat_id: input.notify_chat_id ?? null,
      notify_bot_id: input.notify_bot_id ?? null,
    })
    .select("id")
    .single();
  if (error) throw new Error(`Could not create broadcast: ${error.message}`);

  const { error: botErr } = await db()
    .from("broadcast_job_bots")
    .insert(
      bots.map((b, i) => ({
        job_id: job.id,
        bot_id: b.id,
        bot_username: b.bot_username || b.name,
        total: totals[i],
        status: totals[i] ? "running" : "done",
        finished_at: totals[i] ? null : new Date().toISOString(),
      })),
    );
  if (botErr) {
    await db()
      .from("broadcast_jobs")
      .update({ status: "cancelled", last_error: botErr.message })
      .eq("id", job.id);
    throw new Error(`Could not create broadcast: ${botErr.message}`);
  }
  await refreshJob(job.id);
  wakePiggyback();
  return (await loadJob(job.id))!;
}

export async function cancelBroadcastJob(id: number): Promise<BroadcastJob | null> {
  const now = new Date().toISOString();
  await db()
    .from("broadcast_job_bots")
    .update({ status: "cancelled", finished_at: now, updated_at: now })
    .eq("job_id", id)
    .eq("status", "running");
  await db()
    .from("broadcast_jobs")
    .update({ status: "cancelled", finished_at: now, updated_at: now })
    .eq("id", id)
    .eq("status", "running");
  const job = await loadJob(id);
  if (job) await writeLog(job);
  return job;
}

/** Recompute job totals from its bots; mark the job done when no bot is still running. */
async function refreshJob(id: number): Promise<{ finished: boolean }> {
  const { data: rows } = await db().from("broadcast_job_bots").select("*").eq("job_id", id);
  const bots = (rows ?? []) as BroadcastBotProgress[];
  const sums = sumCounters(bots);
  const finished = bots.every((b) => b.status !== "running");
  const errors = bots.filter((b) => b.last_error).map((b) => `@${b.bot_username}: ${b.last_error}`);
  const now = new Date().toISOString();
  const { data: changed } = await db()
    .from("broadcast_jobs")
    .update({
      ...sums,
      last_error: errors.length ? errors.join(" | ").slice(0, 500) : null,
      updated_at: now,
      ...(finished ? { status: "done", finished_at: now } : {}),
    })
    .eq("id", id)
    .eq("status", "running")
    .select("id");
  // Only the call that flips the job to done reports it.
  return { finished: finished && !!changed?.length };
}

/** Claim one bot of the job for one batch, so no two callers send the same batch. */
async function claimBot(jobId: number): Promise<BroadcastBotProgress | null> {
  const { data } = await db()
    .from("broadcast_job_bots")
    .select("*")
    .eq("job_id", jobId)
    .eq("status", "running");
  const now = new Date();
  // Try each ready bot in turn; another caller may win the race for one.
  const rows = [...((data ?? []) as BroadcastBotProgress[])];
  while (rows.length) {
    const next = pickNextBot(rows, now);
    if (!next) return null;
    const { data: claimed } = await db()
      .from("broadcast_job_bots")
      .update({
        lock_until: new Date(now.getTime() + LOCK_SECONDS * 1000).toISOString(),
        updated_at: now.toISOString(),
      })
      .eq("id", next.id)
      .eq("status", "running")
      .lt("lock_until", now.toISOString())
      .select("*");
    if (claimed?.[0]) return claimed[0] as BroadcastBotProgress;
    rows.splice(rows.indexOf(next), 1);
  }
  return null;
}

async function sendOne(
  token: string,
  chatId: number,
  job: { text: string; photo_url: string | null; parse_mode: string },
  plain = false,
): Promise<{
  outcome: SendOutcome;
  retryAfter: number;
  error: string | null;
  parseError?: boolean;
}> {
  let outcome: SendOutcome = "failed";
  let error: string | null = null;
  const reqs = buildSendRequests(chatId, job);
  for (const req of plain ? withoutParseMode(reqs) : reqs) {
    for (let attempt = 0; attempt <= TRANSIENT_RETRIES; attempt++) {
      let j: TelegramResult | null = null;
      try {
        const res = await fetch(`https://api.telegram.org/bot${token}/${req.method}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(req.body),
        });
        j = (await res.json().catch(() => null)) as TelegramResult | null;
        outcome = classifyTelegramResult(j);
        error = outcome === "success" ? null : (j?.description ?? `HTTP ${res.status}`);
      } catch (e) {
        outcome = "transient";
        error = (e as Error).message;
      }
      if (outcome === "rate_limited")
        return { outcome, retryAfter: j?.parameters?.retry_after ?? 5, error };
      if (outcome !== "transient") break;
      await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
    }
    if (outcome !== "success") break;
  }
  // Bad HTML (e.g. "<" or "&" typed on the dashboard) made Telegram refuse EVERY message before:
  // send it once more as plain text instead of failing the whole broadcast.
  if (!plain && outcome === "failed" && isParseError(error)) {
    const r = await sendOne(token, chatId, job, true);
    return { ...r, parseError: true };
  }
  return { outcome, retryAfter: 0, error };
}

/**
 * Sends one batch for one bot of a running job. Safe to call repeatedly (dashboard
 * loop, run-broadcast hook); bots take turns, and a rate-limited bot waits on its own
 * while the other keeps sending.
 */
export async function processBroadcastBatch(
  id: number,
  batchSize = batchSizeFromEnv(process.env.BROADCAST_BATCH_SIZE),
): Promise<BroadcastJob | null> {
  const job = await loadJob(id);
  if (!job || job.status !== "running") return job;
  const prog = await claimBot(id);
  if (!prog) return job; // every bot is busy, rate-limited or finished

  const now = () => new Date().toISOString();
  const token = (await botToken(prog.bot_id)) ?? (prog.bot_id ? null : BOT_TOKEN());
  if (!token) {
    await db()
      .from("broadcast_job_bots")
      .update({
        status: "error",
        last_error: "Bot token not found",
        finished_at: now(),
        lock_until: "epoch",
      })
      .eq("id", prog.id);
    return finish(id);
  }

  const { data: subs, error } = await db()
    .from("bot_subscribers")
    .select("telegram_id")
    .eq("bot_id", prog.bot_id)
    .eq("status", "active")
    .gt("telegram_id", prog.cursor)
    .order("telegram_id", { ascending: true })
    .limit(batchSize);
  if (error) {
    await db()
      .from("broadcast_job_bots")
      .update({ last_error: error.message.slice(0, 500), lock_until: "epoch", updated_at: now() })
      .eq("id", prog.id);
    return loadJob(id);
  }

  let counters: Counters = {
    success: prog.success,
    failed: prog.failed,
    blocked: prog.blocked,
    deleted: prog.deleted,
  };
  let cursor = Number(prog.cursor);
  let processed = prog.processed;
  let rateLimited = prog.rate_limited;
  let lastError: string | null = null;
  let retryAfter = 0;
  let botBroken = false;
  const statusUpdates: Record<"blocked" | "deleted", number[]> = { blocked: [], deleted: [] };
  let plain = false;
  let stoppedEarly = false;

  for (const s of (subs ?? []) as { telegram_id: number | string }[]) {
    const chatId = Number(s.telegram_id);
    const r = await sendOne(token, chatId, job, plain);
    if (r.parseError) plain = true; // rest of this batch goes straight out as plain text
    if (r.outcome === "transient" && isSubrequestLimit(r.error)) {
      stoppedEarly = true;
      break; // this Worker request ran out of subrequests: retry this user on the next call, don't count them failed
    }
    if (r.outcome === "rate_limited") {
      retryAfter = r.retryAfter;
      rateLimited++;
      break; // this same user is retried after the wait
    }
    if (r.outcome === "bot_error") {
      botBroken = true;
      lastError = r.error;
      break;
    }
    if (r.error && r.outcome !== "blocked" && r.outcome !== "deleted") lastError = r.error;
    const st = subscriberStatusFor(r.outcome);
    if (st) statusUpdates[st].push(chatId);
    counters = addOutcome(counters, finalOutcome(r.outcome));
    cursor = chatId;
    processed++;
  }

  for (const st of ["blocked", "deleted"] as const) {
    if (statusUpdates[st].length)
      await db()
        .from("bot_subscribers")
        .update({ status: st })
        .eq("bot_id", prog.bot_id)
        .in("telegram_id", statusUpdates[st]);
  }

  const done = !retryAfter && !botBroken && !stoppedEarly && (subs?.length ?? 0) < batchSize;
  const t = new Date();
  const patch: Record<string, unknown> = {
    ...counters,
    cursor,
    processed,
    rate_limited: rateLimited,
    updated_at: t.toISOString(),
    lock_until: retryAfter ? new Date(t.getTime() + retryAfter * 1000).toISOString() : "epoch",
  };
  if (lastError) patch.last_error = lastError.slice(0, 500);
  if (botBroken) {
    patch.status = "error";
    patch.finished_at = t.toISOString();
  } else if (done) {
    patch.status = "done";
    patch.finished_at = t.toISOString();
  }
  await db().from("broadcast_job_bots").update(patch).eq("id", prog.id).eq("status", "running");
  return finish(id);
}

async function finish(id: number): Promise<BroadcastJob | null> {
  const { finished } = await refreshJob(id);
  const job = await loadJob(id);
  if (finished && job) {
    await writeLog(job);
    await notifyAdmin(job);
  }
  return job;
}

async function writeLog(job: BroadcastJob) {
  const time_ms = Math.min(2_000_000_000, Date.now() - new Date(job.started_at).getTime());
  const perBot = job.bots.map((b) => `@${b.bot_username}: ${b.success}/${b.total}`).join(", ");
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
      message: `${job.status === "cancelled" ? "[cancelled] " : ""}[${perBot}] ${job.text}`.slice(
        0,
        1000,
      ),
    });
}

async function notifyAdmin(job: BroadcastJob) {
  if (!job.notify_chat_id) return;
  const secs = ((Date.now() - new Date(job.started_at).getTime()) / 1000).toFixed(0);
  const lines = job.bots
    .map(
      (b) =>
        `🤖 <b>@${b.bot_username}</b>${b.status === "error" ? " ⚠️ stopped" : ""}\n` +
        `✅ ${b.success}  ❌ ${b.failed}  🚫 ${b.blocked}  🗑 ${b.deleted}  (of ${b.total})`,
    )
    .join("\n\n");
  const text =
    `📢 <b>Broadcast #${job.id} completed</b>\n\n${lines}\n\n` +
    `<b>Total</b>: ✅ ${job.success}  ❌ ${job.failed}  🚫 ${job.blocked}  🗑 ${job.deleted}\n⏱ Time: <b>${secs}s</b>`;
  const token = (job.notify_bot_id ? await botToken(job.notify_bot_id) : null) || BOT_TOKEN();
  await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: job.notify_chat_id, text, parse_mode: "HTML" }),
  }).catch(() => {});
}

export type BotSubscriberStats = {
  bot_id: number;
  bot_username: string;
  active: number;
  blocked: number;
  deleted: number;
};

/** Per-bot subscriber counts for the dashboard. */
export async function botSubscriberStats(): Promise<BotSubscriberStats[]> {
  const bots = await enabledBots();
  const count = async (botId: number, status: string) => {
    const { count: c } = await db()
      .from("bot_subscribers")
      .select("telegram_id", { count: "exact", head: true })
      .eq("bot_id", botId)
      .eq("status", status);
    return c ?? 0;
  };
  return Promise.all(
    bots.map(async (b) => {
      const [active, blocked, deleted] = await Promise.all([
        count(b.id, "active"),
        count(b.id, "blocked"),
        count(b.id, "deleted"),
      ]);
      return { bot_id: b.id, bot_username: b.bot_username || b.name, active, blocked, deleted };
    }),
  );
}

let lastPiggybackAt = 0;
let noJobUntil = 0;

/**
 * Called after every Telegram webhook update: if a broadcast is running, send one small batch.
 * Before this, a broadcast only moved while the dashboard page stayed open (no scheduler was set
 * up), so a /broadcast from Telegram stopped after its first 10 users.
 */
export async function piggybackBroadcast(batchSize = 8): Promise<void> {
  const now = Date.now();
  if (!shouldPiggyback(now, lastPiggybackAt, noJobUntil)) return;
  lastPiggybackAt = now;
  try {
    const job = await getRunningBroadcast();
    if (!job) {
      noJobUntil = now + 30_000; // nothing running: don't ask the DB again for 30s
      return;
    }
    await processBroadcastBatch(job.id, batchSize);
  } catch (e) {
    console.error("[broadcast piggyback]", (e as Error).message);
  }
}

/** A new broadcast was just created in this isolate: let piggyback pick it up at once. */
export function wakePiggyback(): void {
  noJobUntil = 0;
}

/** Hook entry: advance whichever broadcast is running. */
export async function runPendingBroadcasts(): Promise<void> {
  const job = await getRunningBroadcast();
  if (job) await processBroadcastBatch(job.id);
}
