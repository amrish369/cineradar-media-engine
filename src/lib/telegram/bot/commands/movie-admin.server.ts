import { Bot, InlineKeyboard } from "grammy";
import { escapeMarkdown } from "@/lib/telegram/bot/shared/text.server";
import { isAdmin } from "@/lib/telegram/config.server";
import {
  fetchMovieById,
  deleteMovie,
  clearPendingUpload,
  setPendingUpload,
} from "@/lib/telegram/db.server";

export function registerMovieAdminCommands(bot: Bot) {
  bot.command("delete", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("❌ Admin only.");
    const id = Number((ctx.message?.text ?? "").replace("/delete", "").trim());
    if (!Number.isFinite(id)) return ctx.reply("❌ Usage: /delete <movieId>");
    const m = await fetchMovieById(id);
    if (!m) return ctx.reply("❌ Movie not found.");
    await deleteMovie(id);
    await ctx.reply(`✅ Deleted: ${escapeMarkdown(m.title)}`, { parse_mode: "Markdown" });
  });

  bot.command("edit", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("❌ Admin only.");
    const arg = (ctx.message?.text ?? "").replace("/edit", "").trim();
    const id = Number(arg);
    if (!Number.isFinite(id)) {
      return ctx.reply(
        `✏️ *Edit Movie*\n\nUsage: \`/edit <movieId>\`\n\nUse /search to find IDs.`,
        { parse_mode: "Markdown" },
      );
    }
    const m = await fetchMovieById(id);
    if (!m) return ctx.reply("❌ Movie not found.");

    await clearPendingUpload(ctx.from!.id);
    await setPendingUpload(ctx.from!.id, { mode: "edit", id, step: "field" });

    const kb = new InlineKeyboard()
      .text("📝 Title", `edit_field_title`)
      .text("📅 Year", `edit_field_year`)
      .row()
      .text("🌐 Language", `edit_field_language`)
      .text("📺 Quality", `edit_field_quality`)
      .row()
      .text("❌ Cancel", "edit_cancel");
    return ctx.reply(
      `✏️ *Edit Movie \`${m.id}\`*\n\n` +
        `🎬 ${escapeMarkdown(m.title)}\n` +
        `📅 ${m.year ?? "—"}  |  🌐 ${m.language ?? "—"}  |  📺 ${m.quality ?? "—"} \n\n` +
        `Kaunsa field edit karna hai? *Neeche button dabao:*`,
      { parse_mode: "Markdown", reply_markup: kb },
    );
  });
}
