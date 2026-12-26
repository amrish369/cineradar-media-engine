import { Bot } from "grammy";
import { INSTAGRAM_URL } from "@/lib/telegram/config.server";

export function registerMembershipTracking(bot: Bot) {
  // ── Group/channel membership tracking (real-time) ───────────────────
  bot.on("chat_member", async (ctx) => {
    try {
      const { trackChatMemberUpdate } = await import("@/lib/telegram/growth.server");
      await trackChatMemberUpdate(ctx.update.chat_member);
    } catch (e) {
      console.error("[chat_member track]", (e as Error).message);
    }
    try {
      const { trackPromoChatMember } = await import("@/lib/telegram/promo-join.server");
      await trackPromoChatMember(ctx.update.chat_member);
    } catch (e) {
      console.error("[promo chat_member]", (e as Error).message);
    }
    // Join & Exit: leave → "kyun chhoda?" DM, rejoin tracking, optional mute-until-Start.
    try {
      const { handleJoinExitMember } = await import("@/lib/telegram/join-exit.server");
      await handleJoinExitMember(ctx.api, ctx.update.chat_member, ctx.me.username);
    } catch (e) {
      console.error("[join-exit chat_member]", (e as Error).message);
    }
  });

  bot.on("chat_join_request", async (ctx) => {
    // Join & Exit: jisne bot Start nahi kiya uski request tab tak rukegi jab tak woh Start na kare.
    try {
      const { holdJoinRequest } = await import("@/lib/telegram/join-exit.server");
      if (await holdJoinRequest(ctx.api, ctx.update.chat_join_request, ctx.me.username)) return;
    } catch (e) {
      console.error("[join-exit hold]", (e as Error).message);
    }
    try {
      await ctx.approveChatJoinRequest(ctx.from.id);
      await bot.api
        .sendMessage(
          ctx.from.id,
          `🎉 *Welcome to CineRadar AI!*\n\n` +
            `✅ Aapki join request accept ho gayi!\n\n` +
            `🎬 Ab aap bot use kar sakte hain:\n` +
            `• Movie ka naam type karo\n` +
            `• /random — random movie\n` +
            `• /debate — live voting\n` +
            `• Mood type karo: happy, sad, action...\n\n` +
            `📷 *Instagram follow karein:* ${INSTAGRAM_URL}`,
          { parse_mode: "Markdown" },
        )
        .catch(() => {});
    } catch (e) {
      console.error("[JOIN REQUEST]", (e as Error).message);
    }
  });

  // Before the access gate: exit-survey answers come from users who just left the
  // groups, and /start must release held join requests before the gate checks them.
  bot.use(async (ctx, next) => {
    const data = ctx.callbackQuery?.data;
    if (data?.startsWith("exfb:")) {
      const { handleExitCallback } = await import("@/lib/telegram/join-exit.server");
      if (await handleExitCallback(ctx).catch(() => false)) return;
    }
    if (ctx.chat?.type === "private" && ctx.from && ctx.message?.text) {
      const text = ctx.message.text;
      if (/^\/start(\s|@|$)/.test(text)) {
        try {
          const { upsertMembership } = await import("@/lib/telegram/growth.server");
          await upsertMembership(ctx.from.id, { started: true });
          const { releaseOnStart, sendReleasedNotice } =
            await import("@/lib/telegram/join-exit.server");
          const opened = await releaseOnStart(ctx.api, ctx.from.id);
          await sendReleasedNotice(ctx.api, ctx.from.id, opened);
        } catch (e) {
          console.error("[join-exit start]", (e as Error).message);
        }
      } else if (ctx.message.reply_to_message?.from?.is_bot) {
        const { captureExitComment } = await import("@/lib/telegram/join-exit.server");
        if (await captureExitComment(ctx).catch(() => false)) return;
      }
    }
    return next();
  });
}
