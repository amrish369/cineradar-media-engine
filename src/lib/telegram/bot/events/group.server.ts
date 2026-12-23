import { Bot } from "grammy";
import { tempReply } from "@/lib/telegram/bot/shared/temp-reply.server";
import { escapeMarkdown } from "@/lib/telegram/bot/shared/text.server";

export function registerGroupEvents(bot: Bot) {
  bot.on("message:new_chat_members", async (ctx) => {
    for (const member of ctx.message.new_chat_members) {
      if (member.id === ctx.me.id) continue;
      const firstName = escapeMarkdown(member.first_name);
      const welcomeMsg =
        `👋 Welcome ${firstName}\\!\n\n` +
        `🎬 *CineRadar AI* me aapka swagat hai\\.\n` +
        `📌 Movie paane ke liye bas movie ka naam type karein \\(minimum 3 letters\\)\\.\n` +
        `🔍 Example: *Krish*\n\n` +
        `💡 *Website visit karein daily 3x speed download ke liye\\!*\n\n` +
        `🔥 Enjoy HD Movies\\!`;
      await tempReply(ctx, welcomeMsg, { parse_mode: "MarkdownV2" });
    }
  });

  bot.on("my_chat_member", async (ctx) => {
    const newStatus = ctx.update.my_chat_member.new_chat_member.status;
    const oldStatus = ctx.update.my_chat_member.old_chat_member.status;
    // Dashboard → Promotion picker ke liye group/channel yaad rakho (koi command nahi chahiye).
    import("@/lib/telegram/promo-join.server")
      .then(({ rememberBotChat }) => rememberBotChat(ctx.update.my_chat_member))
      .catch((e) => console.error("[remember chat]", (e as Error).message));
    if (newStatus === "member" && oldStatus !== "member") {
      const helpText =
        `🤖 *CineRadar AI is now active in this group\\!*\n\n` +
        `🎬 *Available Commands:*\n` +
        `• Type movie name \\(min 3 letters\\) — Search & download\n` +
        `• /new — New Bollywood & South releases\n` +
        `• /upcoming — Upcoming Indian movies\n` +
        `• /myrequests — Track your requests\n` +
        `• /help — Show this message\n\n` +
        `📷 *Instagram:* amrish\\.369\n\n` +
        `📌 *This message is pinned for easy access\\.*\n` +
        `🔞 No 18\\+ content allowed\\.\n` +
        `👑 Admin: @cineradarai\\_admin`;
      try {
        const sent = await ctx.api.sendMessage(ctx.chat.id, helpText, { parse_mode: "MarkdownV2" });
        await ctx.api.pinChatMessage(ctx.chat.id, sent.message_id).catch(() => {});
      } catch (e) {
        console.error("bot added", (e as Error).message);
      }
    }
  });
}
