import { Bot } from "grammy";
import { isAdmin } from "@/lib/telegram/config.server";

export function registerBroadcastCommands(bot: Bot, botId: number | null) {
  bot.command("broadcast", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("❌ Admin only.");
    const text = (ctx.message?.text ?? "").replace(/^\/broadcast(?:@\w+)?/i, "").trim();
    if (!text) return ctx.reply("Usage: /broadcast <message>");
    // Runs as a background job in small batches; a webhook request can't message every user itself.
    const { createBroadcastJob, processBroadcastBatch } =
      await import("@/lib/telegram/broadcast.server");
    const { escapeHtml } = await import("@/lib/telegram/broadcast");
    try {
      const job = await createBroadcastJob({
        text: `📢 <b>Announcement</b>\n\n${escapeHtml(text)}`,
        parse_mode: "HTML",
        admin_id: ctx.from!.id,
        notify_chat_id: ctx.chat!.id,
        notify_bot_id: botId,
      });
      const perBot = job.bots.map((b) => `• @${b.bot_username}: ${b.total} users`).join("\n");
      await ctx.reply(
        `📢 Broadcast #${job.id} started — har bot apne saare users ko bhejega:\n${perBot}\n\n` +
          `Pehle 10 users ko abhi bhej raha hoon. Baaki users ke liye dashboard → Broadcast page kholo, wahan apne aap batches mein chalega.\n` +
          `Khatam hone par yahin report aayegi. Rokne ke liye: /cancelbroadcast`,
      );
      await processBroadcastBatch(job.id, 10); // kick off a small first batch right away
    } catch (e) {
      await ctx.reply(`❌ ${(e as Error).message}`);
    }
  });

  bot.command("cancelbroadcast", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("❌ Admin only.");
    const { getRunningBroadcast, cancelBroadcastJob } =
      await import("@/lib/telegram/broadcast.server");
    const job = await getRunningBroadcast();
    if (!job) return ctx.reply("No broadcast is running.");
    const done = await cancelBroadcastJob(job.id);
    await ctx.reply(
      `🛑 Broadcast #${job.id} cancelled after ${done?.processed ?? job.processed}/${job.total} users (✅ ${done?.success ?? job.success}).`,
    );
  });
}
