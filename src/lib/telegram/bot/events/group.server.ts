import { Bot } from "grammy";
import { tempReply } from "@/lib/telegram/bot/shared/temp-reply.server";
import { escapeMarkdownV2 } from "@/lib/telegram/bot/shared/text.server";

export function registerGroupEvents(bot: Bot) {
  bot.on("message:new_chat_members", async (ctx) => {
    for (const member of ctx.message.new_chat_members) {
      if (member.id === ctx.me.id) continue;
      const firstName = escapeMarkdownV2(member.first_name);
      const welcomeMsg =
        `👋 Welcome ${firstName}\\!\n\n` +
        `🎬 Movie ya series ka naam bhejo \\(kam se kam 3 letter\\) — jaise *Pushpa 2*\\.\n` +
        `📩 File bot ke DM mein aayegi — pehle bot ko DM mein *Start* kar lena\\.\n` +
        `🔒 Main aur Backup group mein bane rehna zaroori hai\\.\n` +
        `❓ Poori guide: /help`;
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
        `🤖 *CineRadar ab is group mein active hai\\!*\n\n` +
        `🔍 Movie/series ka naam bhejo \\(kam se kam 3 letter\\) — file bot ke DM mein aayegi\n` +
        `🆕 /new — nayi releases\n` +
        `🔮 /upcoming — aane wali movies\n` +
        `📋 /myrequests — apni requests\n` +
        `❓ /help — poori guide\n\n` +
        `🔒 File ke liye Main aur Backup group join rehna zaroori hai\\.\n` +
        `📷 *Instagram:* amrish\\.369\n` +
        `🔞 18\\+ content allowed nahi hai\\.\n` +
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
