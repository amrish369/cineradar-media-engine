import { Bot } from "grammy";
import { escapeMarkdown } from "@/lib/telegram/bot/shared/text.server";
import { isAdmin } from "@/lib/telegram/config.server";
import { fetchCandidatesFor } from "@/lib/telegram/db.server";
import { seriesStatusForRows, formatSeasonStatusLine } from "@/lib/telegram/series-status.server";

export function registerSeriesStatusCommand(bot: Bot) {
  bot.command("seriesstatus", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("❌ Admin only.");
    const query = (ctx.message?.text ?? "").replace(/^\/seriesstatus(?:@\w+)?/i, "").trim();
    if (!query) return ctx.reply("Usage: /seriesstatus <webseries name>");
    const candidates = await fetchCandidatesFor([query]);
    const statuses = await seriesStatusForRows(candidates, 3);
    if (!statuses.length) return ctx.reply("❌ Is naam ki indexed webseries nahi mili.");

    const sections = statuses.map(
      (status) =>
        `🎬 *${escapeMarkdown(status.title)}${status.year ? ` (${status.year})` : ""}*\n${status.seasons.slice(0, 8).map(formatSeasonStatusLine).join("\n")}`,
    );
    await ctx.reply(`📊 *Webseries availability*\n\n${sections.join("\n\n")}`, {
      parse_mode: "Markdown",
    });
  });
}
