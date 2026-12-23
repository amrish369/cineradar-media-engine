import { Bot } from "grammy";
import { isSeriesRequest, cleanRequestTitle } from "@/lib/telegram/bot/shared/release-info.server";
import { tempReply } from "@/lib/telegram/bot/shared/temp-reply.server";
import { escapeMarkdown } from "@/lib/telegram/bot/shared/text.server";
import { getUserRequests } from "@/lib/telegram/db.server";

export function registerMyRequestsCommand(bot: Bot) {
  bot.command("myrequests", async (ctx) => {
    const reqs = await getUserRequests(ctx.from!.id);
    if (!reqs.length)
      return tempReply(
        ctx,
        "📭 Abhi tak koi request nahi ki.\n\nMovie search karo aur Request button dabao.",
      );
    const emoji: Record<string, string> = { pending: "⏳", fulfilled: "✅", rejected: "❌" };
    let txt = `📩 *Aapki Requests (${reqs.length})*\n\n`;
    reqs.slice(0, 15).forEach((r) => {
      const e = emoji[r.status] || "⏳";
      const date = new Date(r.created_at).toLocaleDateString("en-IN", {
        day: "2-digit",
        month: "short",
      });
      txt += `${e} ${isSeriesRequest(r.title) ? "📺" : "🎬"} *${escapeMarkdown(cleanRequestTitle(r.title))}*\n   ${r.status} — ${date}\n\n`;
    });
    await tempReply(ctx, txt, { parse_mode: "Markdown" });
  });
}
