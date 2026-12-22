// Pure helpers for batched broadcasts (unit-tested).

export type SendOutcome =
  | "success"
  | "blocked"
  | "deleted"
  | "failed"
  | "rate_limited"
  | "transient" // network error / Telegram 5xx: worth retrying
  | "bot_error"; // token revoked or invalid: stop this bot only

export type TelegramResult = {
  ok: boolean;
  description?: string;
  error_code?: number;
  parameters?: { retry_after?: number };
};

export function classifyTelegramResult(j: TelegramResult | null | undefined): SendOutcome {
  if (j?.ok) return "success";
  if (!j) return "transient";
  if (j.error_code === 429) return "rate_limited";
  if (j.error_code === 401 || (j.error_code === 404 && /^not found$/i.test(j.description ?? "")))
    return "bot_error";
  if ((j.error_code ?? 0) >= 500) return "transient";
  const d = (j.description ?? "").toLowerCase();
  // "bot was blocked by the user" or "bot can't initiate conversation with a user"
  // (user never started this bot): both mean this bot cannot reach this user.
  if (d.includes("blocked") || d.includes("can't initiate conversation")) return "blocked";
  if (d.includes("deactivated") || d.includes("chat not found") || d.includes("user not found"))
    return "deleted";
  return "failed";
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Telegram caption limit is 1024; longer photo broadcasts send photo + text separately. */
export const CAPTION_LIMIT = 1024;

export function buildSendRequests(
  chatId: number,
  job: { text: string; photo_url: string | null; parse_mode: string },
) {
  const base = { chat_id: chatId, parse_mode: job.parse_mode };
  if (!job.photo_url) return [{ method: "sendMessage", body: { ...base, text: job.text } }];
  if (job.text.length <= CAPTION_LIMIT)
    return [{ method: "sendPhoto", body: { ...base, photo: job.photo_url, caption: job.text } }];
  return [
    { method: "sendPhoto", body: { chat_id: chatId, photo: job.photo_url } },
    { method: "sendMessage", body: { ...base, text: job.text } },
  ];
}

export type Counters = { success: number; failed: number; blocked: number; deleted: number };

export type FinalOutcome = keyof Counters;

export function addOutcome(c: Counters, o: FinalOutcome): Counters {
  return { ...c, [o]: c[o] + 1 };
}

/** Outcome after retries are exhausted: anything not final counts as failed. */
export function finalOutcome(o: SendOutcome): FinalOutcome {
  return o === "success" || o === "blocked" || o === "deleted" ? o : "failed";
}

/** Subscriber status to store after a send, or null to leave it unchanged. */
export function subscriberStatusFor(o: SendOutcome): "blocked" | "deleted" | null {
  return o === "blocked" || o === "deleted" ? o : null;
}

/** Sum per-bot counters into the job totals. */
export function sumCounters<T extends Counters & { processed: number; total: number }>(rows: T[]) {
  return rows.reduce(
    (a, r) => ({
      total: a.total + r.total,
      processed: a.processed + r.processed,
      success: a.success + r.success,
      failed: a.failed + r.failed,
      blocked: a.blocked + r.blocked,
      deleted: a.deleted + r.deleted,
    }),
    { total: 0, processed: 0, success: 0, failed: 0, blocked: 0, deleted: 0 },
  );
}

/** Pick the next bot to work on: running, not locked/rate-limited, least recently updated. */
export function pickNextBot<T extends { status: string; lock_until: string; updated_at: string }>(
  rows: T[],
  now: Date,
): T | null {
  const ready = rows
    .filter((r) => r.status === "running" && new Date(r.lock_until).getTime() < now.getTime())
    .sort((a, b) => new Date(a.updated_at).getTime() - new Date(b.updated_at).getTime());
  return ready[0] ?? null;
}

export function batchSizeFromEnv(raw: string | undefined, fallback = 35): number {
  const n = Number(raw);
  return Number.isFinite(n) && n >= 1 ? Math.min(Math.floor(n), 900) : fallback;
}

/** Telegram rejected the message's HTML/Markdown (e.g. a bare "<" or "&" typed on the dashboard). */
export function isParseError(description: string | null | undefined): boolean {
  return /can't parse entities|can't find end of the entity|unsupported start tag|unclosed start tag/i.test(
    description ?? "",
  );
}

/** Same requests without formatting, so a formatting mistake never stops the whole broadcast. */
export function withoutParseMode<T extends { method: string; body: Record<string, unknown> }>(
  reqs: T[],
): T[] {
  return reqs.map((r) => {
    const { parse_mode: _drop, ...body } = r.body;
    return { ...r, body };
  });
}

/** Should this webhook request also push the running broadcast forward? (cheap in-memory throttle) */
export function shouldPiggyback(
  now: number,
  lastTryAt: number,
  noJobUntil: number,
  minGapMs = 4000,
): boolean {
  return now >= noJobUntil && now - lastTryAt >= minGapMs;
}

export type DbUsage = {
  used_bytes: number;
  limit_bytes: number;
  free_bytes: number;
  percent: number;
  level: "ok" | "warn" | "error";
};

/** Used / free database storage against the plan limit (Supabase Free = 500 MB). */
export function dbUsageSummary(usedBytes: number, limitMb: number): DbUsage {
  const limit_bytes = Math.max(1, Math.round(limitMb * 1024 * 1024));
  const used = Math.max(0, Math.round(usedBytes));
  const percent = Math.min(100, Math.round((used / limit_bytes) * 1000) / 10);
  return {
    used_bytes: used,
    limit_bytes,
    free_bytes: Math.max(0, limit_bytes - used),
    percent,
    level: percent >= 90 ? "error" : percent >= 75 ? "warn" : "ok",
  };
}

export function dbLimitMbFromEnv(raw: string | undefined, fallback = 500): number {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function formatBytes(n: number): string {
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(2)} GB`;
  if (n >= 1024 ** 2) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${n} B`;
}

/** Cloudflare refused more fetches in this request; the send never happened. */
export function isSubrequestLimit(error: string | null | undefined): boolean {
  return /too many subrequests/i.test(error ?? "");
}
