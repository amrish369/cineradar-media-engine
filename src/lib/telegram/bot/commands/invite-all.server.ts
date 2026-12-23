import { Bot } from "grammy";
import { escapeMarkdown } from "@/lib/telegram/bot/shared/text.server";
import { isAdmin } from "@/lib/telegram/config.server";

export function registerInviteAllCommand(bot: Bot) {
  bot.command("inviteall", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("❌ Admin only.");
    const mode = (ctx.message?.text ?? "").toLowerCase().includes("remind") ? "remind" : "invite";
    await ctx.reply(`📣 ${mode === "remind" ? "Reminder" : "Invite"} campaign start ho raha hai…`);
    const { runInviteCampaign } = await import("@/lib/telegram/growth.server");
    const r = await runInviteCampaign(mode as "invite" | "remind");
    return ctx.reply(
      `📣 *Campaign Report*\n\n` +
        `👥 Target: ${r.total}\n✅ Sent: ${r.sent}\n❌ Failed: ${r.failed}\n` +
        `🚫 Blocked: ${r.blocked}\n⏭️ Skipped: ${r.skipped}` +
        (r.errors.length ? `\n\n⚠️ ${escapeMarkdown(r.errors.slice(0, 3).join(" | "))}` : ""),
      { parse_mode: "Markdown" },
    );
  });
}
