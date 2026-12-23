import { Bot, type Context, InlineKeyboard } from "grammy";
import { isAdmin } from "@/lib/telegram/config.server";
import type { ScanProgress } from "@/lib/telegram/scanner.server";

export function registerScanCommands(bot: Bot) {
  // ── Channel Range Scanner: purani storage-channel files DB me import ──
  const runScanAndReport = async (ctx: Context, p: ScanProgress) => {
    const { runScanBatch } = await import("@/lib/telegram/scanner.server");
    const helper = Number(ctx.from?.id);
    const r = await runScanBatch(ctx.api, helper, p);
    const kb = r.running
      ? new InlineKeyboard().text("▶️ Aage Scan Karein", "scan_continue")
      : undefined;
    await ctx.reply(
      `🔎 <b>Channel Scan</b> (${r.from} → ${r.to})\n\n` +
        `📍 Ab tak: <b>${Math.min(r.next - 1, r.to)}</b>\n` +
        `✅ Naye add: <b>${r.inserted}</b>\n♻️ Update: <b>${r.updated}</b>\n` +
        `⏭ Pehle se the: <b>${r.skipped}</b>\n📭 Khali/non-file: <b>${r.empty}</b>\n❌ Error: <b>${r.errors}</b>\n\n` +
        (r.running
          ? `Aage badhne ke liye button dabayein ya /scan likhein.`
          : `🎉 Scan poora ho gaya!`),
      { parse_mode: "HTML", reply_markup: kb },
    );
  };

  bot.command("scan", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("⛔ Admin Only Command");
    if (ctx.chat?.type !== "private")
      return ctx.reply("Ye command bot ki private chat me chalayein.");
    const { getScanProgress, newScan } = await import("@/lib/telegram/scanner.server");
    const args = (ctx.message?.text ?? "").split(/\s+/).slice(1).map(Number);
    let p;
    if (args.length >= 2 && args[0] > 0 && args[1] >= args[0]) {
      p = newScan(args[0], args[1]);
      await ctx.reply(
        `🚀 Scan shuru: message ${args[0]} se ${args[1]} tak. Thoda intezaar karein…`,
      );
    } else {
      p = await getScanProgress();
      if (!p || !p.running || args[0] === 0) {
        const { latestChannelMessageId } = await import("@/lib/telegram/scanner.server");
        const last = await latestChannelMessageId(ctx.api);
        if (!last)
          return ctx.reply(
            "❌ Storage channel me bot post nahi kar pa raha. Bot ko channel admin (Post + Delete) banayein.",
          );
        p = newScan(1, last);
        await ctx.reply(
          `🚀 Auto Sync shuru: channel ke 1 se ${last} tak saare posts check honge.\nJo DB me nahi hai wo add honge, baaki skip.\nBackground me apne aap chalega — khatam hone par report milegi.`,
        );
      }
    }
    p.helper = Number(ctx.from?.id);
    p.auto = true;
    await runScanAndReport(ctx, p);
  });

  bot.callbackQuery("scan_continue", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.answerCallbackQuery({ text: "Admin only" });
    await ctx.answerCallbackQuery({ text: "Scan chal raha hai…" });
    const { getScanProgress } = await import("@/lib/telegram/scanner.server");
    const p = await getScanProgress();
    if (!p || !p.running)
      return ctx.reply("Koi scan chal nahi raha. /scan <start> <end> se shuru karein.");
    await runScanAndReport(ctx, p);
  });
}
