import { Bot } from "grammy";
import { tempReply } from "@/lib/telegram/bot/shared/temp-reply.server";

export function registerHelpCommand(bot: Bot) {
  bot.command("help", async (ctx) => {
    const helpText =
      `🎬 <b>CineRadar AI — Commands</b>\n\n` +
      `🔍 <b>Search:</b> Just type movie name (min 3 chars)\n` +
      `📺 <b>Filters:</b> Year / Language / Quality buttons appear after search\n` +
      `📩 <b>Request:</b> Button appears if movie not found\n\n` +
      `🎭 <b>Mood Search:</b> Type your mood and get instant suggestion!\n` +
      `   happy • sad • romantic • scary • funny • action • chill • mystery\n` +
      `   Ya emoji bhejo: 😄 😢 ❤️ 😱 😂 💥 😌 🔍\n\n` +
      `🎲 /random — Database se random movie\n` +
      `   Ya sirf "random" type karo\n\n` +
      `🆕 /new — New Bollywood &amp; South Indian releases\n` +
      `🔮 /upcoming — Upcoming Indian movies\n` +
      `📋 /myrequests — Track your requests\n\n` +
      `⚡ <b>3x Fast Download:</b> Website par ek baar visit karein\n\n` +
      `👑 <b>Admin only</b>\n` +
      `• Uploads: /upload, /fastupload on|off, /edit &lt;id&gt;\n` +
      `• Library: /search, /seriesstatus &lt;name&gt;, /delete &lt;id&gt;, /random\n` +
      `• Requests: /pending, /reply &lt;reqId&gt; &lt;msg&gt;\n` +
      `• Users: /stats, /ban &lt;id&gt;, /unban &lt;id&gt;, /dm &lt;id&gt; &lt;msg&gt;, /convo &lt;id&gt;, /endconvo, /export_users\n` +
      `• Broadcast: /broadcast &lt;msg&gt;, /cancelbroadcast, /promote &lt;msg&gt;, /promotion (wizard)\n` +
      `• Settings: /settings, /autodelete on|off [sec], /setdiscussiongroup\n` +
      `• Force-join &amp; promotion groups: Dashboard → Settings / Promotion\n` +
      `• Storage: /storage, /setstoragechannel &lt;-100…&gt;, /migrate_old_files, /migrate_status, /migrate_stop`;
    await tempReply(ctx, helpText, { parse_mode: "HTML" });
  });
}
