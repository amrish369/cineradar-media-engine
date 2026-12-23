import { Bot, InlineKeyboard } from "grammy";
import { searchMovies } from "@/lib/telegram/bot/search/query.server";
import { tempReply, tempPhoto } from "@/lib/telegram/bot/shared/temp-reply.server";
import { escapeMarkdown } from "@/lib/telegram/bot/shared/text.server";
import { INSTAGRAM_URL } from "@/lib/telegram/config.server";
import { fetchCandidatesFor, storePayload } from "@/lib/telegram/db.server";
import { getIndianMoviesByType } from "@/lib/telegram/tmdb.server";

export function registerReleaseCommands(bot: Bot) {
  bot.command("new", async (ctx) => {
    const loading = await ctx.reply(`🔄 TMDB se nayi Indian releases dhundh raha hoon...`);
    try {
      const list = await getIndianMoviesByType("new", 5);
      await ctx.api.deleteMessage(ctx.chat!.id, loading.message_id).catch(() => {});
      if (!list.length) return tempReply(ctx, "❌ No new Indian movies found.");
      const allMovies = await fetchCandidatesFor(list.map((movie) => movie.Title));
      for (const m of list) {
        const relDate =
          m._releaseDate && m._releaseDate !== "upcoming" ? `📅 Release: ${m._releaseDate}\n` : "";
        const langLine =
          m._language && m._language !== "N/A" ? `🌐 ${escapeMarkdown(m._language)}\n` : "";
        const caption =
          `🆕 *${escapeMarkdown(m.Title)}* (${m.Year})\n` +
          relDate +
          langLine +
          (m.imdbRating !== "N/A" ? `⭐ IMDb: ${m.imdbRating}/10\n` : "") +
          (m.Plot !== "N/A" ? `\n📖 ${escapeMarkdown(m.Plot.slice(0, 200))}\n` : "") +
          `\n⚡ *3x Fast Download ke liye website par ek baar visit karein!*`;
        const isUploaded = searchMovies(allMovies, m.Title).length > 0;
        const kb = new InlineKeyboard();
        if (!isUploaded) {
          const key = await storePayload({ title: m.Title, year: m.Year, language: m._language });
          kb.text(`📩 Request: ${m.Title} (${m.Year})`, `req_confirm_${key}`).row();
        }
        kb.url("📷 Instagram", INSTAGRAM_URL);
        await tempPhoto(ctx, m.Poster, { caption, parse_mode: "Markdown", reply_markup: kb });
      }
    } catch (e) {
      console.error("[/new]", (e as Error).message);
      await tempReply(ctx, "❌ Error fetching new movies. Thodi der baad try karo.");
    }
  });

  bot.command("upcoming", async (ctx) => {
    const loading = await ctx.reply(`🔄 TMDB se upcoming Indian movies dhundh raha hoon...`);
    try {
      const list = await getIndianMoviesByType("upcoming", 5);
      await ctx.api.deleteMessage(ctx.chat!.id, loading.message_id).catch(() => {});
      if (!list.length) return tempReply(ctx, "❌ No upcoming Indian movies found.");
      const allMovies = await fetchCandidatesFor(list.map((movie) => movie.Title));
      for (const m of list) {
        const relDate = m._releaseDate
          ? `📅 Release Date: *${escapeMarkdown(m._releaseDate)}*\n`
          : `📅 Coming Soon\n`;
        const langLine = m._language !== "N/A" ? `🌐 ${escapeMarkdown(m._language)}\n` : "";
        const caption =
          `🔮 *${escapeMarkdown(m.Title)}* (${m.Year})\n` +
          relDate +
          langLine +
          (m.imdbRating !== "N/A" ? `⭐ IMDb: ${m.imdbRating}/10\n` : "") +
          (m.Plot !== "N/A" ? `\n📖 ${escapeMarkdown(m.Plot.slice(0, 200))}\n` : "") +
          `\n⚡ *3x Fast Download ke liye website par ek baar visit karein!*`;
        const isUploaded = searchMovies(allMovies, m.Title).length > 0;
        const kb = new InlineKeyboard();
        if (!isUploaded) {
          const key = await storePayload({ title: m.Title, year: m.Year, language: m._language });
          kb.text(`📩 Request: ${m.Title} (${m.Year})`, `req_confirm_${key}`).row();
        }
        kb.url("📷 Instagram", INSTAGRAM_URL);
        await tempPhoto(ctx, m.Poster, { caption, parse_mode: "Markdown", reply_markup: kb });
      }
    } catch (e) {
      console.error("[/upcoming]", (e as Error).message);
      await tempReply(ctx, "❌ Error fetching upcoming movies. Thodi der baad try karo.");
    }
  });
}
