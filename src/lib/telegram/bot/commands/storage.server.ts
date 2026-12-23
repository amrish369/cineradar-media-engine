import { Bot } from "grammy";
import { isAdmin } from "@/lib/telegram/config.server";
import { getSettings, setSetting } from "@/lib/telegram/settings.server";
import { getMigrationDbStats } from "@/lib/telegram/storage.server";

export function registerStorageCommands(bot: Bot) {
  bot.command("storage", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("⛔ Admin Only Command");
    const s = await getSettings(true);
    const { total, archived, legacy } = await getMigrationDbStats();
    let chatTitle = "—";
    try {
      const info = await ctx.api.getChat(s.storage_channel_id);
      chatTitle = info?.title || info?.username || String(s.storage_channel_id);
    } catch (e) {
      chatTitle = `⚠️ inaccessible (${(e as Error).message})`;
    }
    return ctx.reply(
      `💾 <b>Storage Status</b>\n\n` +
        `Channel: <code>${s.storage_channel_id}</code>\n` +
        `Title: ${String(chatTitle).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!)}\n\n` +
        `🎬 Total movies: <b>${total}</b>\n` +
        `✅ Archived: <b>${archived}</b>\n` +
        `🕰 Legacy (file_id only): <b>${legacy}</b>\n\n` +
        `Run /migrate_old_files to mirror legacy files.`,
      { parse_mode: "HTML" },
    );
  });

  bot.command("setstoragechannel", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("⛔ Admin Only Command");
    const raw = (ctx.message?.text ?? "").replace("/setstoragechannel", "").trim();
    const id = Number(raw);
    if (!Number.isFinite(id) || !raw) {
      return ctx.reply("Usage: `/setstoragechannel -100xxxxxxxxxx`", { parse_mode: "Markdown" });
    }
    await setSetting("storage_channel_id", id);
    return ctx.reply(`✅ Storage channel set to \`${id}\``, { parse_mode: "Markdown" });
  });
}
