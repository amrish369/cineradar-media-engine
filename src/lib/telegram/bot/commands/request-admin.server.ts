import { Bot, InlineKeyboard } from "grammy";
import { keepMsg } from "@/lib/telegram/bot/shared/keep-messages.server";
import { cleanRequestTitle } from "@/lib/telegram/bot/shared/release-info.server";
import { escapeMarkdown } from "@/lib/telegram/bot/shared/text.server";
import { isAdmin } from "@/lib/telegram/config.server";
import { listPendingRequests } from "@/lib/telegram/db.server";

export function registerRequestAdminCommands(bot: Bot) {
  bot.command("pending", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("❌ Admin only.");
    const pend = await listPendingRequests();
    if (!pend.length) return ctx.reply("✅ No pending requests.");
    const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    let txt = `📩 <b>Pending Requests — ${pend.length} total</b>\n\n`;
    const kb = new InlineKeyboard();
    pend.slice(0, 20).forEach((r, i) => {
      const date = new Date(r.created_at).toLocaleDateString("en-IN");
      const user = r.username ? `@${esc(r.username)}` : String(r.user_id);
      txt += `<b>${i + 1}.</b> 🎬 ${esc(r.title)}\n   👤 ${user}  |  🆔 <code>${r.user_id}</code>\n   📅 ${esc(date)}\n\n`;
      kb.text(`✅ Fulfill #${i + 1}`, `rdi_${r.id}`).row();
    });
    try {
      await keepMsg(ctx.chat!.id, () => ctx.reply(txt, { parse_mode: "HTML", reply_markup: kb }));
    } catch (e) {
      await ctx.reply(`❌ Error showing pending: ${(e as Error).message}`);
    }
  });

  bot.command("reply", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("❌ Admin only.");
    const args = (ctx.message?.text ?? "").replace("/reply", "").trim();
    const sp = args.indexOf(" ");
    if (sp === -1)
      return ctx.reply("Usage: `/reply <requestId> <message>`", { parse_mode: "Markdown" });
    const reqId = Number(args.slice(0, sp).trim());
    const message = args.slice(sp + 1).trim();
    if (!Number.isFinite(reqId) || !message) return ctx.reply("❌ Valid requestId + message dein.");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: req } = await supabaseAdmin
      .from("requests")
      .select("*")
      .eq("id", reqId)
      .maybeSingle();
    if (!req) return ctx.reply("❌ Request not found.");
    try {
      await keepMsg(req.user_id, () =>
        ctx.api.sendMessage(
          req.user_id,
          `📩 *Admin Reply* — aapki request: _${escapeMarkdown(cleanRequestTitle(req.title))}_\n\n${escapeMarkdown(message)}`,
          { parse_mode: "Markdown" },
        ),
      );
      return ctx.reply(`✅ Reply bhej di to ${req.user_id} (${escapeMarkdown(req.title)})`, {
        parse_mode: "Markdown",
      });
    } catch (e) {
      return ctx.reply(`❌ Failed: ${(e as Error).message}`);
    }
  });
}
