import { Bot } from "grammy";
import { isAdmin } from "@/lib/telegram/config.server";
import { fetchAllMovies, listAllUsers, listPendingRequests } from "@/lib/telegram/db.server";

export function registerStatsCommand(bot: Bot) {
  bot.command("stats", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("❌ Admin only.");
    const movies = await fetchAllMovies();
    const users = await listAllUsers();
    const pending = await listPendingRequests();
    const { count: bannedCount } = await (
      await import("@/integrations/supabase/client.server")
    ).supabaseAdmin
      .from("banned")
      .select("*", { count: "exact", head: true });
    const txt =
      `📊 *CineRadar AI — Statistics*\n\n` +
      `🎬 *Movies:* ${movies.length}\n` +
      `👥 *Total Users:* ${users.length}\n` +
      `📩 *Pending Requests:* ${pending.length}\n` +
      `🚫 *Banned:* ${bannedCount ?? 0}\n`;
    await ctx.reply(txt, { parse_mode: "Markdown" });
  });
}
