import { type Context, InlineKeyboard } from "grammy";
import { createBot } from "@/lib/telegram/bot.server";
import { sendMovieFile, isGateBlocked } from "@/lib/telegram/bot/delivery/send-file.server";
import { keepMsg } from "@/lib/telegram/bot/shared/keep-messages.server";
import { withBackupKb } from "@/lib/telegram/bot/shared/links.server";
import { cleanRequestTitle } from "@/lib/telegram/bot/shared/release-info.server";
import { fmtSize, escapeMarkdown } from "@/lib/telegram/bot/shared/text.server";
import { BOT_TOKEN, INSTAGRAM_URL } from "@/lib/telegram/config.server";
import { fetchMovieById, fulfillRequest } from "@/lib/telegram/db.server";
import { flushDeferred } from "@/lib/telegram/deferred";
import { parseSeriesCatalogFile } from "@/lib/telegram/smart-parse.server";

export interface RequesterDeliveryResult {
  sent: number;
  joinPending: number;
  failed: { user_id: number; reason: string }[];
  fulfilledIds: number[];
}

/**
 * Send one catalog file to every user behind the given pending requests and mark
 * their requests fulfilled. Each user gets the file from a bot they started
 * (active bot first). Users who left Main/Backup get the join prompt and their
 * request stays pending; it is delivered automatically after they verify.
 */
export async function deliverFileToRequesters(
  movieId: number,
  requestIds: number[],
): Promise<RequesterDeliveryResult> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const movie = await fetchMovieById(movieId);
  if (!movie) throw new Error("File nahi mili (movie id galat hai).");
  const ids = [...new Set(requestIds.map(Number).filter((n) => Number.isFinite(n) && n > 0))];
  const out: RequesterDeliveryResult = { sent: 0, joinPending: 0, failed: [], fulfilledIds: [] };
  if (!ids.length) return out;

  const { data: reqRows } = await supabaseAdmin
    .from("requests")
    .select("id,user_id,title,status")
    .in("id", ids)
    .eq("status", "pending");
  const byUser = new Map<number, { ids: number[]; title: string }>();
  for (const r of (reqRows ?? []) as { id: number; user_id: number; title: string }[]) {
    const e = byUser.get(r.user_id) ?? { ids: [], title: r.title };
    e.ids.push(r.id);
    byUser.set(r.user_id, e);
  }
  if (!byUser.size) return out;

  // Bots: active first, then other enabled ones. A user can only get messages from a bot they started.
  const { data: botRows } = await supabaseAdmin
    .from("bot_tokens")
    .select("id,token,is_active,enabled")
    .eq("enabled", true)
    .order("id");
  const bots = ((botRows ?? []) as { id: number; token: string; is_active: boolean }[]).sort(
    (a, b) => Number(b.is_active) - Number(a.is_active),
  );
  const userIds = [...byUser.keys()];
  const subs = new Map<number, Set<number>>();
  try {
    const { data } = await supabaseAdmin
      .from("bot_subscribers")
      .select("bot_id,telegram_id")
      .in("telegram_id", userIds)
      .eq("status", "active");
    for (const s of (data ?? []) as { bot_id: number; telegram_id: number }[]) {
      const set = subs.get(Number(s.telegram_id)) ?? new Set<number>();
      set.add(Number(s.bot_id));
      subs.set(Number(s.telegram_id), set);
    }
  } catch {
    /* bot_subscribers not migrated yet → active bot for everyone */
  }

  const apis = new Map<string, Context["api"]>();
  const apiFor = (token: string, botId: number | null) => {
    let api = apis.get(token);
    if (!api) {
      api = createBot(token, botId).api as Context["api"];
      apis.set(token, api);
    }
    return api;
  };
  const fallbackToken = bots[0]?.token || BOT_TOKEN();
  const sizeLabel = fmtSize(movie.file_size);
  const kb = await withBackupKb(new InlineKeyboard().url("📷 Instagram", INSTAGRAM_URL), movie.id);

  for (const [uid, info] of byUser) {
    const mine = subs.get(uid);
    const bot = (mine && bots.find((b) => mine.has(b.id))) || bots[0] || null;
    const api = apiFor(bot?.token || fallbackToken, bot?.id ?? null);
    try {
      await keepMsg(uid, () =>
        sendMovieFile(api, uid, movie, {
          caption:
            `🎉 *Aapki Requested Movie Ready Hai!*\n\n` +
            `${parseSeriesCatalogFile(movie) ? "📺" : "🎬"} *${escapeMarkdown(movie.title)}* (${movie.year || "?"})\n` +
            `🌐 ${movie.language || "N/A"} | 📺 ${movie.quality || "N/A"}` +
            (sizeLabel ? ` | 💾 ${sizeLabel}` : "") +
            `\n\n` +
            `📩 Aapne request kiya tha: _${escapeMarkdown(cleanRequestTitle(info.title))}_`,
          parse_mode: "Markdown",
          reply_markup: kb,
        }),
      );
      for (const id of info.ids) {
        await fulfillRequest(id);
        out.fulfilledIds.push(id);
      }
      out.sent++;
    } catch (e) {
      if (isGateBlocked(e)) {
        out.joinPending++;
        continue;
      }
      const msg = (e as Error).message || "unknown";
      const reason = /blocked by the user/i.test(msg)
        ? "User ne bot block kiya hai"
        : /chat not found|initiate conversation/i.test(msg)
          ? "User ne bot start nahi kiya"
          : msg.slice(0, 140);
      out.failed.push({ user_id: uid, reason });
    }
  }
  // Sent files were queued for auto-delete in the background — finish that before returning.
  await flushDeferred();
  return out;
}
