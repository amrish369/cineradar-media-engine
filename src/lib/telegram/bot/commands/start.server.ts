import { Bot, InlineKeyboard } from "grammy";
import { sendJoinAllInDm } from "@/lib/telegram/bot/access/join-prompts.server";
import { sendMovieFile } from "@/lib/telegram/bot/delivery/send-file.server";
import { renderSearchResults } from "@/lib/telegram/bot/search/results.server";
import { meName, withBackupKb, miniAppKb } from "@/lib/telegram/bot/shared/links.server";
import { trackUser, fetchMovieById } from "@/lib/telegram/db.server";
import { parseTitleStart, plainTitle } from "@/lib/telegram/new-title-post";
import { fetchTitleFiles } from "@/lib/telegram/new-title-post.server";
import { getSettings } from "@/lib/telegram/settings.server";
import {
  FILE_SEND_FAILED,
  TITLE_GONE,
  mdSafe,
  startedFromGroupText,
  welcomeText,
  withDeleteNotice,
} from "@/lib/telegram/bot-copy";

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
        .reply(`📩 Files bot ke DM mein aati hain. Neeche button dabao aur DM mein Start karo.`, {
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
        const caption = withDeleteNotice(
          `🎬 *${mdSafe(m.title)}* (${m.year || "?"})\n` +
            `🌐 ${m.language || "N/A"} | 📺 ${m.quality || "N/A"}`,
          await getSettings(),
        );
        try {
          await sendMovieFile(ctx.api, uid, m, {
            caption,
            parse_mode: "Markdown",
            reply_markup: await withBackupKb(null, m.id),
          });
        } catch {
          await ctx.reply(FILE_SEND_FAILED).catch(() => {});
        }
        return;
      }
      await ctx.reply(TITLE_GONE).catch(() => {});
      return;
    }

    // Deep-link: "Get File" on a new-title post in the discussion group → all files of that title
    const title = parseTitleStart(startParam);
    if (title) {
      const files = await fetchTitleFiles(title.kind, title.tmdbId).catch(() => []);
      if (files[0]) await renderSearchResults(ctx, plainTitle(title.kind, files[0].title), files);
      else await ctx.reply(TITLE_GONE).catch(() => {});
      return;
    }

    if (startParam?.startsWith("get_")) {
      const mid = Number(startParam.slice(4));
      const m = Number.isFinite(mid) ? await fetchMovieById(mid) : null;
      if (m) {
        const caption = withDeleteNotice(
          `🎬 *${mdSafe(m.title)}* (${m.year || "?"})\n` +
            `🌐 ${m.language || "N/A"} | 📺 ${m.quality || "N/A"}`,
          await getSettings(),
        );
        try {
          await sendMovieFile(ctx.api, uid, m, {
            caption,
            parse_mode: "Markdown",
            reply_markup: await withBackupKb(null, m.id),
          });
          // Outgoing API transformer queues the delivered file.
        } catch (e) {
          await ctx.reply(FILE_SEND_FAILED).catch(() => {});
        }
        return;
      }
    }

    const appKb = await miniAppKb();

    const fromGroup = startParam?.includes("from_group") || startParam?.includes("ref");
    if (fromGroup) {
      return ctx
        .reply(startedFromGroupText(firstName), {
          parse_mode: "Markdown",
          reply_markup: appKb ?? undefined,
        })
        .catch(() => {});
    }
    return ctx.reply(welcomeText(firstName, await getSettings(), Boolean(appKb)), {
      parse_mode: "Markdown",
      reply_markup: appKb ?? undefined,
    });
  });
}
