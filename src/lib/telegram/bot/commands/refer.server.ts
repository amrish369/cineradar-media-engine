import { Bot, type Context } from "grammy";
import { meName } from "@/lib/telegram/bot/shared/links.server";
import { referralLink } from "@/lib/telegram/referral";

export function registerReferCommand(bot: Bot) {
  const referCommand = async (ctx: Context) => {
    const uid = ctx.from?.id;
    if (!uid) return;
    if (ctx.chat?.type !== "private") {
      return ctx
        .reply("Apna invite link lene ke liye bot ko DM mein /refer bhejein.")
        .catch(() => {});
    }
    const link = referralLink(meName(ctx), uid);
    let stats = { referred: 0, started: 0, joined_group: 0, active: 0 };
    try {
      const { referralStatsFor } = await import("@/lib/telegram/referral.server");
      stats = await referralStatsFor(uid);
    } catch (e) {
      console.error("[REFERRAL stats]", (e as Error).message);
    }
    return ctx
      .reply(
        `👥 <b>Aapka Invite Link</b>\n\n<code>${link}</code>\n\n` +
          `Is link se jo naya user bot start karega, wo aapke naam judega.\n\n` +
          `📊 <b>Aapke Stats</b>\n` +
          `• Invite kiye: ${stats.referred}\n` +
          `• Group join kiya: ${stats.joined_group}\n` +
          `• Active (7 din): ${stats.active}`,
        { parse_mode: "HTML", link_preview_options: { is_disabled: true } },
      )
      .catch(() => {});
  };

  bot.command(["refer", "invite"], referCommand);
}
