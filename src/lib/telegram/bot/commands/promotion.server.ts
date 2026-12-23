import { Bot, InlineKeyboard } from "grammy";
import { keepMsg } from "@/lib/telegram/bot/shared/keep-messages.server";
import { meName } from "@/lib/telegram/bot/shared/links.server";
import { escapeMarkdown } from "@/lib/telegram/bot/shared/text.server";
import { isAdmin, CHANNEL, BACKUP_CHANNEL, INSTAGRAM_URL } from "@/lib/telegram/config.server";
import { clearPendingUpload, setPendingUpload } from "@/lib/telegram/db.server";

export function registerPromotionCommands(bot: Bot) {
  bot.command("promotion", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("⛔ Admin Only Command");
    const uid = ctx.from!.id;
    await clearPendingUpload(uid);
    await setPendingUpload(uid, { mode: "promotion", step: "desc" });
    return ctx.reply("📣 *Step 1 of 2:* Send Promotion Description", { parse_mode: "Markdown" });
  });

  bot.command("promote", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("❌ Admin only.");
    const text = (ctx.message?.text ?? "").replace("/promote", "").trim();
    if (!text) {
      return ctx.reply(
        `Usage: \`/promote <message>\`\n\nMessage main + backup group dono mein post hoga.`,
        { parse_mode: "Markdown" },
      );
    }
    const targets = [CHANNEL(), BACKUP_CHANNEL()];
    const kb = new InlineKeyboard()
      .url("🎬 Movies Bot — Start", `https://t.me/${meName(ctx)}?start=promo`)
      .row()
      .url("📷 Instagram", INSTAGRAM_URL);
    let ok = 0;
    const fail: string[] = [];
    for (const ch of targets) {
      try {
        await keepMsg(ch, () =>
          ctx.api.sendMessage(
            ch,
            `📣 *Promotion*\n\n${escapeMarkdown(text)}\n\n— 🎬 CineRadar AI`,
            { parse_mode: "Markdown", reply_markup: kb },
          ),
        );
        ok++;
      } catch (e) {
        fail.push(`${ch}: ${(e as Error).message}`);
      }
    }
    return ctx.reply(
      `✅ Posted to ${ok}/${targets.length}` + (fail.length ? `\n❌ ${fail.join("\n")}` : ""),
    );
  });
}
