import { Bot } from "grammy";
import { tempReply } from "@/lib/telegram/bot/shared/temp-reply.server";
import { adminHelpText, userHelpText } from "@/lib/telegram/bot-copy";
import { isAdmin } from "@/lib/telegram/config.server";
import { getSettings } from "@/lib/telegram/settings.server";

export function registerHelpCommand(bot: Bot) {
  bot.command("help", async (ctx) => {
    // Users see only their guide; admin commands are shown to admins only.
    let helpText = userHelpText(await getSettings());
    if (isAdmin(ctx.from?.id)) helpText += `\n\n${adminHelpText()}`;
    await tempReply(ctx, helpText, { parse_mode: "HTML" });
  });
}
