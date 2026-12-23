import { Bot } from "grammy";
import { isAdmin } from "@/lib/telegram/config.server";
import {
  getMigrationDbStats,
  runMigration,
  getMigrationProgress,
  stopMigration,
} from "@/lib/telegram/storage.server";

export function registerMigrationCommands(bot: Bot) {
  bot.command("migrate_old_files", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("⛔ Admin Only Command");
    const arg = (ctx.message?.text ?? "").replace("/migrate_old_files", "").trim();
    const batch = Math.min(Math.max(Number(arg) || 15, 1), 25);
    const stats = await getMigrationDbStats();

    if (!stats.legacy) {
      return ctx.reply("✅ No legacy movies left — everything is already in storage channel.");
    }

    await ctx.reply(
      `🚚 <b>Migration batch started</b>\n\n` +
        `Total movies: <b>${stats.total}</b>\n` +
        `Old movies found: <b>${stats.legacy}</b>\n` +
        `This batch: <b>${batch}</b>\n\n` +
        `Please wait, I will send the result in this chat.`,
      { parse_mode: "HTML" },
    );

    try {
      const p = await runMigration(ctx.api, { batch });
      const after = await getMigrationDbStats();
      await ctx.reply(
        `📦 <b>Batch complete</b>\n\n` +
          `✅ Done (total): <b>${p.done}</b>\n` +
          `❌ Failed (total): <b>${p.failed}</b>\n` +
          `🕰 Remaining legacy: <b>${after.legacy}</b>\n` +
          (p.last_error
            ? `⚠️ Last error: <code>${String(p.last_error)
                .replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!)
                .slice(0, 800)}</code>\n`
            : ``) +
          `\n` +
          (after.legacy > 0
            ? `Run <code>/migrate_old_files</code> again to continue.`
            : `🎉 All movies are now mirrored to the storage channel.`),
        { parse_mode: "HTML" },
      );
    } catch (e) {
      console.error("[migrate] fatal", (e as Error).message);
      await ctx.reply(`❌ Migration error: ${(e as Error).message}`);
    }
  });

  bot.command("migrate_status", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("⛔ Admin Only Command");
    const p = await getMigrationProgress();
    const stats = await getMigrationDbStats();
    return ctx.reply(
      `📦 <b>Migration Status</b>\n\n` +
        `State: <b>${p.running ? "RUNNING" : "IDLE"}</b>\n` +
        `Total movies: <b>${stats.total}</b>\n` +
        `Archived: <b>${stats.archived}</b>\n` +
        `Old left: <b>${stats.legacy}</b>\n` +
        `Done counter: <b>${p.done}</b>\n` +
        `Failed counter: <b>${p.failed}</b>\n` +
        `Current id: <code>${p.current_id ?? "—"}</code>\n` +
        `Last id: <code>${p.last_id}</code>\n` +
        (p.last_error
          ? `Last error: <code>${String(p.last_error)
              .replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!)
              .slice(0, 800)}</code>\n`
          : ``) +
        (p.started_at ? `Started: ${p.started_at}` : ``),
      { parse_mode: "HTML" },
    );
  });

  bot.command("migrate_stop", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("⛔ Admin Only Command");
    await stopMigration();
    return ctx.reply("🛑 Migration stop requested. Will halt after current item.");
  });
}
