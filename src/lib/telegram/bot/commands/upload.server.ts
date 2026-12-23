import { Bot } from "grammy";
import { isAdmin } from "@/lib/telegram/config.server";
import { clearPendingUpload } from "@/lib/telegram/db.server";
import { getSettings, setSetting } from "@/lib/telegram/settings.server";

export function registerUploadCommands(bot: Bot) {
  bot.command("upload", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("❌ Admin only.");
    await clearPendingUpload(ctx.from!.id);
    return ctx.reply(
      `📤 *Upload Ready*\n\n` +
        `Video/document bhejo, phir bot step-by-step title/year/language lega.\n\n` +
        `⚡ Fast save ke liye caption ke saath bhejo:\n` +
        `\`War 2019 720p Hindi\`\n\n` +
        `Quality aur file size auto-detect hoga.`,
      { parse_mode: "Markdown" },
    );
  });

  bot.command("fastupload", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("⛔ Admin Only Command");
    const arg = (ctx.message?.text ?? "").replace("/fastupload", "").trim().toLowerCase();
    if (arg !== "on" && arg !== "off") {
      const s = await getSettings(true);
      return ctx.reply(
        `Usage: \`/fastupload on\` or \`/fastupload off\`\n\nCurrent: *${s.upload_mode === "fast" ? "FAST" : "NORMAL"}*`,
        { parse_mode: "Markdown" },
      );
    }
    try {
      if (arg === "on") {
        await setSetting("upload_mode", "fast");
        return ctx.reply("✅ Fast Upload Enabled");
      }
      await setSetting("upload_mode", "normal");
      return ctx.reply("✅ Fast Upload Disabled\n\n📋 Normal Upload Mode Enabled");
    } catch (e) {
      console.error("[/fastupload]", (e as Error).message);
      return ctx.reply("❌ Operation Failed");
    }
  });
}
