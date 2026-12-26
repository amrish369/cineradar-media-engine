import { Bot } from "grammy";
import { prefetchFor } from "@/lib/telegram/bot/middleware/prefetch.server";
import { getSettings } from "@/lib/telegram/settings.server";

export function registerSettingsLoader(bot: Bot) {
  // Load settings first so dashboard-managed admin IDs apply to this update.
  bot.use(async (ctx, next) => {
    // Private chat: these reads don't depend on the settings, so start them alongside.
    if (ctx.from && ctx.chat?.type === "private") prefetchFor(ctx, ctx.from.id);
    try {
      await getSettings();
    } catch (e) {
      console.warn("[settings load]", (e as Error).message);
    }
    await next();
  });
}
