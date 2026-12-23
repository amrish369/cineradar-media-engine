import { InlineKeyboard } from "grammy";
import { sendMovieFile } from "@/lib/telegram/bot/delivery/send-file.server";
import { escapeMarkdown } from "@/lib/telegram/bot/shared/text.server";
import type { CallbackCtx } from "@/lib/telegram/bot/types.server";
import { isAdmin, CHANNEL } from "@/lib/telegram/config.server";
import { fetchMovieById } from "@/lib/telegram/db.server";
import { parseSeriesCatalogFile } from "@/lib/telegram/smart-parse.server";

export async function handlePostToChannel(ctx: CallbackCtx) {
  const data = ctx.callbackQuery.data;
  const uid = ctx.from.id;

  if (!isAdmin(uid)) return ctx.answerCallbackQuery({ text: "❌ Admin only" });
  const id = Number(data.slice("post_to_channel_".length));
  const m = await fetchMovieById(id);
  if (!m) return ctx.answerCallbackQuery({ text: "❌ Movie not found" });
  try {
    const isSeriesFile = !!parseSeriesCatalogFile(m);
    await sendMovieFile(ctx.api, CHANNEL(), m, {
      caption:
        (isSeriesFile ? `📺 *New Web Series Added!*\n\n` : `🎬 *New Movie Added!*\n\n`) +
        `${escapeMarkdown(m.title)} (${m.year || "?"})\n` +
        `🌐 ${m.language || "N/A"} | 📺 ${m.quality || "N/A"}\n\n📥 Use the bot to download!\n` +
        `⚡ *3x Fast Download ke liye website par ek baar visit karein!*`,
      parse_mode: "Markdown",
    });
    try {
      await ctx.editMessageReplyMarkup({
        reply_markup: new InlineKeyboard().text("✅ Posted to Channel", "noop"),
      });
    } catch {
      // Buttons already changed or message too old to edit — nothing to do.
    }
    return ctx.answerCallbackQuery({ text: "✅ Posted to channel!" });
  } catch (e) {
    return ctx.answerCallbackQuery({
      text: `❌ Failed: ${(e as Error).message}`,
      show_alert: true,
    });
  }
}

export async function handleDismiss(ctx: CallbackCtx) {
  try {
    await ctx.editMessageReplyMarkup({ reply_markup: new InlineKeyboard() });
  } catch {
    // Buttons already changed or message too old to edit — nothing to do.
  }
  return ctx.answerCallbackQuery();
}
