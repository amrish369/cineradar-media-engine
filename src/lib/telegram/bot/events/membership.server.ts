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
  });

  bot.on("chat_join_request", async (ctx) => {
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
}
