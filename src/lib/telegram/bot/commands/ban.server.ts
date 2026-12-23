import { Bot } from "grammy";
import { isAdmin } from "@/lib/telegram/config.server";
import { banUser, unbanUser } from "@/lib/telegram/db.server";

export function registerBanCommands(bot: Bot) {
  bot.command("ban", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("❌ Admin only.");
    const id = Number((ctx.message?.text ?? "").replace("/ban", "").trim());
    if (!Number.isFinite(id)) return ctx.reply("Usage: /ban <userId>");
    await banUser(id);
    await ctx.reply(`✅ Banned: ${id}`);
  });

  bot.command("unban", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("❌ Admin only.");
    const id = Number((ctx.message?.text ?? "").replace("/unban", "").trim());
    if (!Number.isFinite(id)) return ctx.reply("Usage: /unban <userId>");
    await unbanUser(id);
    await ctx.reply(`✅ Unbanned: ${id}`);
  });
}
