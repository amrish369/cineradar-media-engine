import { Bot } from "grammy";
import { isAdmin } from "@/lib/telegram/config.server";
import { listAllUsers } from "@/lib/telegram/db.server";

export function registerExportUsersCommand(bot: Bot) {
  bot.command("export_users", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("⛔ Admin Only Command");
    const users = await listAllUsers();
    const buf = Buffer.from(JSON.stringify(users, null, 2), "utf8");
    try {
      await ctx.api.sendDocument(
        ctx.from!.id,
        new (await import("grammy")).InputFile(buf, `users-${Date.now()}.json`),
      );
      return ctx.reply(`✅ Exported ${users.length} users to your DM.`);
    } catch (e) {
      return ctx.reply(`❌ Export failed: ${(e as Error).message}`);
    }
  });
}
