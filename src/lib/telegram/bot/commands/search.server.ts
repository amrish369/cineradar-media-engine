import { Bot } from "grammy";
import { searchMovies } from "@/lib/telegram/bot/search/query.server";
import { escapeMarkdown } from "@/lib/telegram/bot/shared/text.server";
import { isAdmin } from "@/lib/telegram/config.server";
import { fetchCandidatesFor } from "@/lib/telegram/db.server";

export function registerSearchCommand(bot: Bot) {
  bot.command("search", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("❌ Admin only.");
    const q = (ctx.message?.text ?? "").replace("/search", "").trim();
    if (!q) return ctx.reply("Usage: /search <name>");
    const candidates = await fetchCandidatesFor([q]);
    const res = searchMovies(candidates, q);
    if (!res.length) return ctx.reply("❌ No results.");
    let txt = `🔍 *${res.length} result(s) for "${escapeMarkdown(q)}"*\n\n`;
    res.slice(0, 15).forEach((m) => {
      txt += `\`${m.id}\` — ${escapeMarkdown(m.title)} (${m.year || "?"}) | ${m.language || "?"} | ${m.quality || "?"}\n`;
    });
    await ctx.reply(txt, { parse_mode: "Markdown" });
  });
}
