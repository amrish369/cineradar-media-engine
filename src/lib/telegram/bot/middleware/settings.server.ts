import { Bot } from "grammy";
import { getSettings } from "@/lib/telegram/settings.server";

export function registerSettingsLoader(bot: Bot) {
  // Load settings first so dashboard-managed admin IDs apply to this update.
  bot.use(async (_ctx, next) => {
    try {
      await getSettings();
    } catch (e) {
      console.warn("[settings load]", (e as Error).message);
    }
    await next();
  });
}
