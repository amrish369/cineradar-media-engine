import { Bot, InlineKeyboard } from "grammy";
import { sendJoinAllInDm } from "@/lib/telegram/bot/access/join-prompts.server";
import { sendMovieFile } from "@/lib/telegram/bot/delivery/send-file.server";
import { renderSearchResults } from "@/lib/telegram/bot/search/results.server";
import { meName, withBackupKb, miniAppKb } from "@/lib/telegram/bot/shared/links.server";
import { escapeMarkdown } from "@/lib/telegram/bot/shared/text.server";
import { trackUser, fetchMovieById } from "@/lib/telegram/db.server";
import { parseTitleStart, plainTitle } from "@/lib/telegram/new-title-post";
import { fetchTitleFiles } from "@/lib/telegram/new-title-post.server";

export function registerStartCommand(bot: Bot, botId: number | null) {
  bot.command("start", async (ctx) => {
    const uid = ctx.from!.id;
    const chatType = ctx.chat?.type;
    await trackUser(uid, ctx.from?.first_name, ctx.from?.username, botId);
    if (chatType === "private") {
      import("@/lib/telegram/growth.server")
        .then(({ upsertMembership }) => upsertMembership(uid, { started: true }))
        .catch(() => {});
    }
    if (chatType !== "private") {
      const kb = new InlineKeyboard().url(
        "🤖 Bot DM Mein Start Karein",
        `https://t.me/${meName(ctx)}?start=from_group`,
      );
      return ctx
        .reply(`Bot ko DM mein start karein taaki movies download kar sakein aur updates milein.`, {
          reply_markup: kb,
        })
        .catch(() => {});
    }
    const firstName = ctx.from?.first_name || "User";
    const startParam = ctx.match as string;

    // Deep-link: group se "Start & Join All" tap
    if (startParam === "join") {
      await sendJoinAllInDm(bot, uid);
      return;
    }

    // Deep-link: user tapped "Start Bot to Receive File" in a group
    // Deep-link: "Download Now" tapped on the public web page (/m/<id>)
    if (startParam?.startsWith("dl_")) {
      const mid = Number(startParam.slice(3));
      const m = Number.isFinite(mid) ? await fetchMovieById(mid) : null;
      if (m) {
        const caption =
          `🎬 *${escapeMarkdown(m.title)}* (${m.year || "?"})\n` +
          `🌐 ${m.language || "N/A"} | 📺 ${m.quality || "N/A"}\n\n` +
          `⏱️ *Auto-delete in few min — forward karke save karo.*`;
        try {
          await sendMovieFile(ctx.api, uid, m, {
            caption,
            parse_mode: "Markdown",
            reply_markup: await withBackupKb(null, m.id),
          });
        } catch {
          await ctx
            .reply("❌ File deliver nahi ho paayi. Admin ko contact karein.")
            .catch(() => {});
        }
        return;
      }
      await ctx.reply("❌ Ye movie ab database me nahi hai.").catch(() => {});
      return;
    }

    // Deep-link: "Get File" on a new-title post in the discussion group → all files of that title
    const title = parseTitleStart(startParam);
    if (title) {
      const files = await fetchTitleFiles(title.kind, title.tmdbId).catch(() => []);
      if (files[0]) await renderSearchResults(ctx, plainTitle(title.kind, files[0].title), files);
      else await ctx.reply("❌ Ye title ab database me nahi hai.").catch(() => {});
      return;
    }

    if (startParam?.startsWith("get_")) {
      const mid = Number(startParam.slice(4));
      const m = Number.isFinite(mid) ? await fetchMovieById(mid) : null;
      if (m) {
        const caption =
          `🎬 *${escapeMarkdown(m.title)}* (${m.year || "?"})\n` +
          `🌐 ${m.language || "N/A"} | 📺 ${m.quality || "N/A"}\n\n` +
          `⏱️ *Auto-delete in 5 min — forward karke save karo.*`;
        try {
          await sendMovieFile(ctx.api, uid, m, {
            caption,
            parse_mode: "Markdown",
            reply_markup: await withBackupKb(null, m.id),
          });
          // Outgoing API transformer queues the delivered file.
        } catch (e) {
          await ctx
            .reply("❌ File deliver nahi ho paayi. Admin ko contact karein.")
            .catch(() => {});
        }
        return;
      }
    }

    const appKb = await miniAppKb();

    const fromGroup = startParam?.includes("from_group") || startParam?.includes("ref");
    if (fromGroup) {
      return ctx
        .reply(
          `✅ *Bot Start Ho Gaya, ${escapeMarkdown(firstName)}!*\n\n` +
            `Ab aapko milega:\n` +
            `📢 Daily movie updates\n` +
            `📩 Download notifications\n` +
            `🗳️ Debate results\n` +
            `🎬 Direct movie DMs\n\n` +
            `👇 *Ab kya karo?*\n` +
            `Movie App kholo ya movie ka naam type karo.`,
          { parse_mode: "Markdown", reply_markup: appKb ?? undefined },
        )
        .catch(() => {});
    }
    return ctx.reply(
      `🎬 *Welcome to CineRadar AI, ${escapeMarkdown(firstName)}!*\n\n` +
        `━━━━━━━━━━━━━━━━━━━\n` +
        `📱 *Movie App* — poster ke saath poora catalog, niche button se kholo\n\n` +
        `🔍 *Movie Dhundho*\n` +
        `Movie ka naam type karo (min 3 letters)\n\n` +
        `🎭 *Mood Se Dhundho*\n` +
        `happy • sad • romantic • scary\n` +
        `funny • action • chill • mystery\n` +
        `Ya emoji bhejo: 😄 😢 ❤️ 😱 😂 💥\n\n` +
        `🎲 /random — Random movie\n` +
        `🆕 /new — Nayi releases\n` +
        `🔮 /upcoming — Aane wali movies\n` +
        `📋 /myrequests — Apni requests\n` +
        `❓ /help — Poori guide\n\n` +
        `━━━━━━━━━━━━━━━━━━━\n` +
        `⏱️ _Messages 5 min mein delete hote hain — forward karke save karo_\n` +
        `⚡ _3x Fast Download ke liye website visit karein ek baar_`,
      { parse_mode: "Markdown", reply_markup: appKb ?? undefined },
    );
  });
}
