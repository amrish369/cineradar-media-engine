import { Bot } from "grammy";
import { gateHealth } from "@/lib/telegram/bot/access/join-gate.server";
import { isAdmin } from "@/lib/telegram/config.server";
import { getSettings, setSetting } from "@/lib/telegram/settings.server";

export function registerSettingsCommands(bot: Bot) {
  bot.command("settings", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("⛔ Admin Only Command");
    const s = await getSettings(true);
    return ctx.reply(
      `⚙ *Bot Settings*\n\n` +
        `📤 Upload Mode: *${s.upload_mode === "fast" ? "FASTUPLOAD" : "NORMAL"}*\n` +
        `🗑 Auto Delete: *${s.autodelete_status ? "ON" : "OFF"}* (${s.autodelete_timer}s)\n` +
        `📢 Channel (optional, required nahi): *${s.force_join_link ?? "—"}*\n` +
        `📢 Main Group: ${s.main_group_link ?? "—"} (ID: ${s.main_group_id ?? "—"}) — ${await gateHealth(ctx, s.main_group_id, s.main_group_link)}\n` +
        `🗂️ Backup Group: ${s.backup_group_link ?? "—"} (ID: ${s.backup_group_id ?? "—"}) — ${await gateHealth(ctx, s.backup_group_id, s.backup_group_link)}\n` +
        `💾 Storage Channel: \`${s.storage_channel_id}\``,
      { parse_mode: "Markdown" },
    );
  });

  bot.command("autodelete", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("⛔ Admin Only Command");
    const parts = (ctx.message?.text ?? "").trim().split(/\s+/);
    const arg = (parts[1] || "").toLowerCase();
    if (arg !== "on" && arg !== "off") {
      const s = await getSettings(true);
      return ctx.reply(
        `Usage: \`/autodelete on\` or \`/autodelete off [seconds]\`\n\n` +
          `Current: *${s.autodelete_status ? "ON" : "OFF"}* · Timer: *${s.autodelete_timer}s*`,
        { parse_mode: "Markdown" },
      );
    }
    try {
      if (arg === "on") {
        await setSetting("autodelete_status", true);
        if (parts[2]) {
          const t = Number(parts[2]);
          if (Number.isFinite(t) && t >= 2 && t <= 600) await setSetting("autodelete_timer", t);
        }
        return ctx.reply("✅ Auto Delete Enabled");
      }
      await setSetting("autodelete_status", false);
      return ctx.reply("✅ Auto Delete Disabled");
    } catch (e) {
      console.error("[/autodelete]", (e as Error).message);
      return ctx.reply("❌ Operation Failed");
    }
  });

  // Force-join groups (main, backup, promotion) ab sirf Dashboard → Settings / Promotion se set hote hain.
  // /setforcejoin, /removeforcejoin, /setmaingroup, /setbackupgroup commands hata diye gaye.

  bot.command("setdiscussiongroup", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.reply("⛔ Admin Only Command");
    const raw = (ctx.message?.text ?? "").replace(/^\/setdiscussiongroup(?:@\w+)?/i, "").trim();
    const inGroup = ctx.chat?.type === "group" || ctx.chat?.type === "supergroup";
    if (!inGroup) {
      return ctx.reply(
        "Ye command *Discussion group ke andar* bhejo — bot group ki ID save kar lega.\n" +
          "Link bhi save karna ho to: `/setdiscussiongroup https://t.me/your_group`",
        { parse_mode: "Markdown" },
      );
    }
    try {
      const { normaliseGroupLink } = await import("@/lib/telegram/discussion-post");
      await setSetting("discussion_group_id", Number(ctx.chat!.id));
      const uname = ctx.chat?.username as string | undefined;
      const link = normaliseGroupLink(raw) ?? (uname ? `https://t.me/${uname}` : null);
      if (link) await setSetting("discussion_group_link", link);
      const s = await getSettings(true);
      return ctx.reply(
        `✅ Discussion Group Set\nChat ID: ${s.discussion_group_id}\nLink: ${s.discussion_group_link ?? "— (Dashboard → Settings mein link daalo)"}\n\n` +
          `Is group mein bot ab kisi bhi message ka jawab nahi dega (sirf post ke 🔥/👍/👎 reaction buttons chalenge). Posts Dashboard → Discussion se approve karke bhejo.`,
      );
    } catch {
      return ctx.reply("❌ Operation Failed");
    }
  });
}
