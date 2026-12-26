import { type Context, InlineKeyboard } from "grammy";
import { startAndJoinKb } from "@/lib/telegram/bot/access/join-prompts.server";
import { sendMovieFile, isGateBlocked } from "@/lib/telegram/bot/delivery/send-file.server";
import { prefetched } from "@/lib/telegram/bot/middleware/prefetch.server";
import { withBackupKb, meName } from "@/lib/telegram/bot/shared/links.server";
import { tempReply } from "@/lib/telegram/bot/shared/temp-reply.server";
import { escapeMarkdown } from "@/lib/telegram/bot/shared/text.server";
import type { CallbackCtx } from "@/lib/telegram/bot/types.server";
import { INSTAGRAM_URL, PRIMARY_ADMIN } from "@/lib/telegram/config.server";
import { type MovieRow, logChat, fetchMovieById } from "@/lib/telegram/db.server";
import { deferAfterReply } from "@/lib/telegram/deferred";
import { mdSafe, withDeleteNotice } from "@/lib/telegram/bot-copy";
import { getSettings } from "@/lib/telegram/settings.server";

export async function deliverToUser(ctx: Context, m: MovieRow) {
  const uid = ctx.from!.id;
  const caption = withDeleteNotice(
    `🎉 *Ye movie available hai — file bhej di!*\n\n` +
      `🎬 *${mdSafe(m.title)}* (${m.year || "?"})\n` +
      `🌐 ${m.language || "N/A"} | 📺 ${m.quality || "N/A"}`,
    await getSettings(),
  );
  const kb = new InlineKeyboard().url("📷 Instagram", INSTAGRAM_URL);
  try {
    await sendMovieFile(ctx.api, uid, m, {
      caption,
      parse_mode: "Markdown",
      reply_markup: await withBackupKb(kb, m.id),
    });
    deferAfterReply("log auto-deliver", () =>
      logChat(uid, "bot", `[Auto-deliver on request] ${m.title}`),
    );
    if (ctx.chat?.type && ctx.chat.type !== "private") {
      await tempReply(
        ctx,
        `📩 ${m.title} available thi — file privately aapke DM mein bhej di!\n👉 CineRadar bot ko open karke check karein.`,
        {
          reply_markup: new InlineKeyboard().url(
            "🤖 CineRadar Bot Kholein",
            `https://t.me/${meName(ctx)}`,
          ),
        },
      );
    }
  } catch (e) {
    if (isGateBlocked(e)) {
      await tempReply(
        ctx,
        `🔒 File ke liye pehle Main aur Backup group join karo, phir Verify dabao.`,
        {
          reply_markup: startAndJoinKb(meName(ctx)),
        },
      );
      return;
    }
    const deepKb = new InlineKeyboard().url(
      "▶️ Start Bot to Receive File",
      `https://t.me/${meName(ctx)}?start=get_${m.id}`,
    );
    await tempReply(
      ctx,
      `📩 *${mdSafe(m.title)}* available hai! Pehle bot start karo, file automatically aa jayegi.`,
      { parse_mode: "Markdown", reply_markup: deepKb },
    );
  }
}

export async function deliverMovieById(ctx: CallbackCtx, id: number) {
  const uid = ctx.from.id;
  const chatId = ctx.callbackQuery.message?.chat?.id;

  const early = prefetched(ctx)?.movie;
  const m = await (early?.id === id ? early.row : fetchMovieById(id));
  if (!m) return ctx.answerCallbackQuery({ text: "❌ Movie not found", show_alert: true });

  deferAfterReply("log download", () => logChat(uid, "bot", `[Download] ${m.title}`));
  // Normal downloads ARE auto-deleted — the caption says so, with the Settings timer.
  const caption = withDeleteNotice(
    `🎬 *${mdSafe(m.title)}* (${m.year || "?"})\n` +
      `🌐 ${m.language || "N/A"} | 📺 ${m.quality || "N/A"}`,
    await getSettings(),
  );

  const kb = new InlineKeyboard().url("📷 Instagram", INSTAGRAM_URL);
  const deliveryKb = await withBackupKb(kb, m.id);

  try {
    const chatType = ctx.chat?.type;
    const inGroup = chatType && chatType !== "private";

    if (inGroup) {
      // 🛡️ Copyright: NEVER deliver file in group. Always DM the user.
      try {
        await sendMovieFile(ctx.api, uid, m, {
          caption,
          parse_mode: "Markdown",
          reply_markup: deliveryKb,
        });
        // Outgoing API transformer queues the delivered file.
        await ctx.answerCallbackQuery({
          text: "📩 File privately aapke DM mein bhej di gayi hai!\n\n👉 CineRadar bot ko open karke check karein.",
          show_alert: true,
        });
        await tempReply(
          ctx,
          `📩 *${mdSafe(m.title)}* — file aapke personal DM mein bhej di gayi hai!\n👉 CineRadar bot ko open karke check karein.`,
          {
            parse_mode: "Markdown",
            reply_markup: new InlineKeyboard().url(
              "🤖 CineRadar Bot Kholein",
              `https://t.me/${meName(ctx)}`,
            ),
          },
        );
      } catch (dmErr) {
        if (isGateBlocked(dmErr)) {
          await ctx.api
            .sendMessage(
              chatId!,
              `🔒 File ke liye pehle *Main* aur *Backup* group join karo, phir dobara button dabao.`,
              { parse_mode: "Markdown", reply_markup: startAndJoinKb(meName(ctx)) },
            )
            .catch(() => {});
          return ctx.answerCallbackQuery({
            text: "🔒 Pehle Main aur Backup group join karein!",
            show_alert: true,
          });
        }
        // User hasn't started the bot → deep-link them
        const deepKb = new InlineKeyboard().url(
          "▶️ Open & Start CineRadar Bot",
          `https://t.me/${meName(ctx)}?start=get_${m.id}`,
        );
        await ctx.api
          .sendMessage(
            chatId!,
            `📩 *${mdSafe(m.title)}* — file aapko privately bheji jayegi.\n` +
              `👉 Pehle CineRadar bot ko open karke *Start* karein, file turant mil jayegi!`,
            { parse_mode: "Markdown", reply_markup: deepKb },
          )
          .catch(() => {});
        await ctx.answerCallbackQuery({
          text: "▶️ Pehle CineRadar bot ko open karke Start karein — file turant mil jayegi!",
          show_alert: true,
        });
      }
      return;
    }

    // Private chat — deliver directly
    await sendMovieFile(ctx.api, uid, m, {
      caption,
      parse_mode: "Markdown",
      reply_markup: deliveryKb,
    });
    // Outgoing API transformer queues the delivered file.
    return ctx.answerCallbackQuery({ text: `📥 ${m.title} deliver ho rahi hai!` });
  } catch (e) {
    if (isGateBlocked(e)) {
      return ctx.answerCallbackQuery({
        text: "🔒 Pehle Main aur Backup group join karein!",
        show_alert: true,
      });
    }
    const err = e as { description?: string; message?: string } | null;
    const desc = err?.description || err?.message || String(e);
    console.error("[send_] movie_id=", m.id, "storage_chat=", m.storage_chat_id, "err=", desc);
    try {
      await ctx.api.sendMessage(
        PRIMARY_ADMIN(),
        `⚠️ Send failed\nmovie #${m.id} — ${m.title}\nto chat: ${chatId ?? uid}\nerror: ${desc}`,
      );
    } catch (e) {
      console.warn("[send-failed admin alert]", (e as Error).message);
    }
    return ctx.answerCallbackQuery({
      text: "❌ File abhi nahi bhej paaye. Thodi der baad dobara try karo.",
      show_alert: true,
    });
  }
}
