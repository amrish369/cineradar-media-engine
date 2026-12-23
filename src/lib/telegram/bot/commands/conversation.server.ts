import { Bot } from "grammy";
import { keepMsg } from "@/lib/telegram/bot/shared/keep-messages.server";
import { escapeMarkdown } from "@/lib/telegram/bot/shared/text.server";
import { isAdmin } from "@/lib/telegram/config.server";
import { getActiveConvo, userDisplayName, setConvo, endConvo } from "@/lib/telegram/db.server";

export function registerConversationCommands(bot: Bot) {
  bot.command("dm", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("❌ Admin only.");
    const args = (ctx.message?.text ?? "").replace("/dm", "").trim();
    if (!args) return ctx.reply(`📤 Usage: /dm <userId> <message>`);
    const sp = args.indexOf(" ");
    if (sp === -1) return ctx.reply("❌ Message likhna zaroori hai.");
    const targetId = Number(args.slice(0, sp).trim());
    const dmMsg = args.slice(sp + 1).trim();
    if (!Number.isFinite(targetId)) return ctx.reply("❌ Valid userId dein.");
    try {
      await keepMsg(targetId, () =>
        ctx.api.sendMessage(
          targetId,
          `📣 *CineRadar AI — Admin Message*\n\n${escapeMarkdown(dmMsg)}\n\n— 👑 CineRadar Admin`,
          { parse_mode: "Markdown" },
        ),
      );
      await ctx.reply(`✅ Message Bheja to ${targetId}`);
    } catch (e) {
      await ctx.reply(`❌ Failed: ${(e as Error).message}`);
    }
  });

  bot.command("convo", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("❌ Admin only.");
    const targetId = Number((ctx.message?.text ?? "").replace("/convo", "").trim());
    if (!Number.isFinite(targetId)) {
      const active = await getActiveConvo();
      if (active) {
        const name = await userDisplayName(active.target_user_id);
        return ctx.reply(
          `💬 *Active Conversation*\n👤 ${escapeMarkdown(name)} (\`${active.target_user_id}\`)\n\n🛑 /endconvo se band karein`,
          { parse_mode: "Markdown" },
        );
      }
      return ctx.reply(`Usage: /convo <userId>`);
    }
    await setConvo(ctx.from!.id, targetId);
    await ctx.reply(`✅ Conversation started with ${targetId}`);
    try {
      await keepMsg(targetId, () =>
        ctx.api.sendMessage(
          targetId,
          `📣 *CineRadar Admin aapse baat karna chahte hain.*\n\nAap seedha yahan reply kar sakte hain.`,
          { parse_mode: "Markdown" },
        ),
      );
    } catch (e) {
      console.warn("[admin contact notify]", (e as Error).message);
    }
  });

  bot.command("endconvo", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("❌ Admin only.");
    await endConvo();
    await ctx.reply(`🛑 Conversation ended.`);
  });
}
