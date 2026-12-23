import { Bot } from "grammy";
import { sendRandomMovie } from "@/lib/telegram/bot/search/random-movie.server";
import { trackUser } from "@/lib/telegram/db.server";

export function registerRandomCommand(bot: Bot, botId: number | null) {
  bot.command("random", async (ctx) => {
    await trackUser(ctx.from!.id, ctx.from?.first_name, ctx.from?.username, botId);
    await sendRandomMovie(ctx);
  });
}
