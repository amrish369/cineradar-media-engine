import { Bot, InlineKeyboard } from "grammy";
import { miniAppUrl, meName, miniAppKb, movieWebUrl } from "@/lib/telegram/bot/shared/links.server";
import { tempReply } from "@/lib/telegram/bot/shared/temp-reply.server";
import { isAdmin } from "@/lib/telegram/config.server";
import { fetchMovieById } from "@/lib/telegram/db.server";

export function registerAppCommands(bot: Bot) {
  // 🎬 Telegram Mini App — catalog inside Telegram
  bot.command("app", async (ctx) => {
    const url = await miniAppUrl();
    if (!url) {
      return ctx.reply(
        "⚠️ Movie App abhi set nahi hai. Admin: /settings me website link set karein.",
      );
    }
    if (ctx.chat?.type !== "private") {
      return ctx
        .reply("📱 Movie App bot ke DM me khulta hai.", {
          reply_markup: new InlineKeyboard().url(
            "🎬 Open Movie App",
            `https://t.me/${meName(ctx)}?start=app`,
          ),
        })
        .catch(() => {});
    }
    return ctx.reply(
      `📱 *CineRadar Movie App*\n\nPoster, search, quality filter — sab Telegram ke andar. File chunte hi seedha yahin deliver hogi.`,
      { parse_mode: "Markdown", reply_markup: (await miniAppKb()) ?? undefined },
    );
  });

  // Admin: chat ke menu button ko Movie App bana do (sab users ke liye)
  bot.command("setmenu", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("❌ Admin only.");
    const url = await miniAppUrl();
    if (!url) return ctx.reply("⚠️ Pehle /settings me public website link (https://…) set karein.");
    try {
      await ctx.api.setChatMenuButton({
        menu_button: { type: "web_app", text: "🎬 Movies", web_app: { url } },
      });
      return ctx.reply(`✅ Menu button set: ${url}`);
    } catch (e) {
      return ctx.reply(`❌ Set nahi hua: ${(e as Error).message}`);
    }
  });

  bot.command("link", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return;
    const arg = (ctx.match as string)?.trim();
    const id = Number(arg);
    if (!Number.isFinite(id) || id <= 0) {
      return tempReply(ctx, "Usage: /link &lt;movieId&gt;", { parse_mode: "HTML" });
    }
    const m = await fetchMovieById(id);
    if (!m) return tempReply(ctx, "❌ Movie ID nahi mili.");
    const url = await movieWebUrl(m.id);
    return tempReply(ctx, `🔗 <b>${m.title}</b>${m.year ? ` (${m.year})` : ""}\n${url}`, {
      parse_mode: "HTML",
      reply_markup: new InlineKeyboard().url("🔗 Open Link", url),
    });
  });
}
