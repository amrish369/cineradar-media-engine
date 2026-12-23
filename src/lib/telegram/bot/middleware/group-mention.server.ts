import { Bot } from "grammy";

export function registerGroupMention(bot: Bot) {
  // Group mein har reply us user ko tag kare jiski request hai (reply quote + naam mention).
  bot.use(async (ctx, next) => {
    const { mentionContextFor, tagGroupPayload } = await import("@/lib/telegram/group-mention");
    const mc = mentionContextFor(ctx);
    if (mc) {
      ctx.api.config.use((prev, method, payload, signal) =>
        prev(method, tagGroupPayload(method, payload, mc), signal),
      );
    }
    await next();
  });
}
