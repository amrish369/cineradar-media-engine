import { Bot, InlineKeyboard } from "grammy";
import { searchMovies } from "@/lib/telegram/bot/search/query.server";
import { tempReply } from "@/lib/telegram/bot/shared/temp-reply.server";
import { fetchCandidatesFor } from "@/lib/telegram/db.server";

export function registerAiCommand(bot: Bot) {
  bot.command("ai", async (ctx) => {
    const q = String(ctx.match || "").trim();
    if (!q)
      return tempReply(
        ctx,
        "🤖 Kuch bhi pucho: /ai movie kaise download karein?\nYa movie describe karo: /ai SRK hockey coach movie",
      );
    await ctx.replyWithChatAction("typing").catch(() => {});
    const { aiGuide, aiResolveTitles } = await import("@/lib/telegram/ai.server");
    const [answer, titles] = await Promise.all([aiGuide(q), aiResolveTitles(q)]);
    const all = await fetchCandidatesFor(titles);
    const kb = new InlineKeyboard();
    for (const t of titles) {
      const hit = searchMovies(all, t)[0];
      if (hit) kb.text(`⬇️ ${t}`.slice(0, 40), `send_${hit.id}`).row();
    }
    return tempReply(ctx, answer || "🤖 AI abhi busy hai, thodi der baad try karo.", {
      reply_markup: kb,
    });
  });
}
