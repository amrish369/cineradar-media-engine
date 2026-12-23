import { Bot } from "grammy";
import { isAdmin } from "@/lib/telegram/config.server";
import { getSettings, setSetting } from "@/lib/telegram/settings.server";

export function registerAutoIndexCommand(bot: Bot) {
  // ─── ADMIN COMMANDS ───
  bot.command("autoindex", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("❌ Admin only.");
    const arg = (ctx.message?.text ?? "").replace("/autoindex", "").trim().toLowerCase();
    const s = await getSettings(true);
    if (arg !== "on" && arg !== "off") {
      return ctx.reply(
        `🗂️ Auto-index: *${s.auto_index ? "ON" : "OFF"}*\n` +
          `Storage channel: \`${s.storage_channel_id}\`\n\n` +
          `Usage: \`/autoindex on\` ya \`/autoindex off\`\n` +
          `ON hone par storage channel me post ki gayi har file khud DB me add ho jayegi.`,
        { parse_mode: "Markdown" },
      );
    }
    await setSetting("auto_index", arg === "on");
    return ctx.reply(`✅ Auto-index ab *${arg.toUpperCase()}* hai.`, { parse_mode: "Markdown" });
  });
}
