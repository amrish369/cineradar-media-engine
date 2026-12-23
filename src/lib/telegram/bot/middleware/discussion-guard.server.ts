import { Bot } from "grammy";
import { isAdmin } from "@/lib/telegram/config.server";
import { getSettings } from "@/lib/telegram/settings.server";

export function registerDiscussionGuard(bot: Bot) {
  // Discussion group: bot kisi bhi message, command ya join par jawab nahi deta.
  // Sirf admin ka /setdiscussiongroup chalta hai; membership tracking chupchaap chalti hai.
  // Post ke 🔥/👍/👎 reaction buttons yahin handle hote hain (sirf popup toast, koi message nahi).
  // Group ke messages auto-delete queue mein bhi nahi jaate.
  bot.use(async (ctx, next) => {
    let discussionId: number | null = null;
    try {
      discussionId = (await getSettings()).discussion_group_id;
    } catch (e) {
      console.warn("[discussion settings]", (e as Error).message);
    }
    const { isDiscussionChat, allowedInDiscussionGroup, isDiscussionVoteCallback } =
      await import("@/lib/telegram/discussion-post");
    if (!isDiscussionChat(ctx.chat?.id, discussionId)) return next();
    if (ctx.update.chat_member) return next();
    if (allowedInDiscussionGroup(ctx.message?.text, isAdmin(ctx.from?.id))) return next();
    if (ctx.callbackQuery && isDiscussionVoteCallback(ctx.callbackQuery.data)) {
      const { handleDiscussionVote } = await import("@/lib/telegram/discussion-group.server");
      await handleDiscussionVote(ctx);
      return;
    }
    if (ctx.callbackQuery) await ctx.answerCallbackQuery().catch(() => {});
  });
}
