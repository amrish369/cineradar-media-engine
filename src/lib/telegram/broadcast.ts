// Pure helpers for batched broadcasts (unit-tested).

export type SendOutcome = "success" | "blocked" | "deleted" | "failed" | "rate_limited";

export type TelegramResult = {
  ok: boolean;
  description?: string;
  error_code?: number;
  parameters?: { retry_after?: number };
};

export function classifyTelegramResult(j: TelegramResult | null | undefined): SendOutcome {
  if (j?.ok) return "success";
  if (j?.error_code === 429) return "rate_limited";
  const d = (j?.description ?? "").toLowerCase();
  if (d.includes("blocked")) return "blocked";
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

export function addOutcome(c: Counters, o: Exclude<SendOutcome, "rate_limited">): Counters {
  return { ...c, [o]: c[o] + 1 };
}

export function batchSizeFromEnv(raw: string | undefined, fallback = 35): number {
  const n = Number(raw);
  return Number.isFinite(n) && n >= 1 ? Math.min(Math.floor(n), 900) : fallback;
}
