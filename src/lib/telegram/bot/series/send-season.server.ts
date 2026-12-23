import { type Context, InlineKeyboard } from "grammy";
import { sendMovieFile, isGateBlocked } from "@/lib/telegram/bot/delivery/send-file.server";
import {
  type SeriesCatalogPayload,
  visibleSeriesRows,
  qualityForSeriesRow,
} from "@/lib/telegram/bot/series/shared.server";
import { meName, withBackupKb } from "@/lib/telegram/bot/shared/links.server";
import { tempReply } from "@/lib/telegram/bot/shared/temp-reply.server";
import { escapeMarkdown } from "@/lib/telegram/bot/shared/text.server";
import { INSTAGRAM_URL } from "@/lib/telegram/config.server";
import { fetchMoviesByIds } from "@/lib/telegram/db.server";
import {
  groupSeriesCatalog,
  sortSeriesEntries,
  chooseSeriesDeliveryEntries,
  parseSeriesCatalogFile,
  seriesTag,
} from "@/lib/telegram/smart-parse.server";

export async function deliverSeriesSeason(
  ctx: Context,
  payload: SeriesCatalogPayload,
  season: number | null,
  quality: string,
): Promise<void> {
  const rows = visibleSeriesRows(await fetchMoviesByIds(payload.ids));
  const group = groupSeriesCatalog(rows)[0];
  const entries = sortSeriesEntries(
    (group?.files ?? []).filter((entry) => entry.season === season),
  );
  const files = chooseSeriesDeliveryEntries(entries, quality);
  if (!files.length) {
    await ctx.answerCallbackQuery({
      text: "Is quality mein episodes nahi mile.",
      show_alert: true,
    });
    return;
  }

  const userId = ctx.from?.id;
  if (!userId) {
    await ctx.answerCallbackQuery({ text: "User nahi mila.", show_alert: true });
    return;
  }
  const groupChat = ctx.chat?.type !== "private";
  const title = group?.title || payload.title;
  const seasonLabel = season === null ? "Season" : `Season ${season}`;
  try {
    await ctx.api.sendMessage(
      userId,
      `📥 *${escapeMarkdown(title)} · ${seasonLabel}*\n${files.length} file(s) bhejna shuru kar raha hoon.`,
      { parse_mode: "Markdown" },
    );
  } catch {
    if (groupChat) {
      await tempReply(
        ctx,
        `▶️ *Pehle CineRadar bot ko Start karein*, phir yahi button dobara dabayein.`,
        {
          parse_mode: "Markdown",
          reply_markup: new InlineKeyboard().url(
            "🤖 Bot kholein",
            `https://t.me/${meName(ctx)}?start=from_group`,
          ),
        },
      );
      await ctx.answerCallbackQuery({
        text: "Pehle bot ko DM mein Start karein.",
        show_alert: true,
      });
      return;
    }
    await ctx.answerCallbackQuery({
      text: "DM nahi khul paayi. Bot ko /start bhej kar try karein.",
      show_alert: true,
    });
    return;
  }

  await ctx.answerCallbackQuery({ text: `${files.length} file(s) DM mein bheji ja rahi hain.` });
  let sent = 0;
  let failed = 0;
  for (const [index, entry] of files.entries()) {
    const movie = entry.row;
    const parsed = parseSeriesCatalogFile(movie);
    const tag = parsed
      ? seriesTag({
          title: parsed.title,
          content_kind: "series",
          season: parsed.season,
          episode_start: parsed.episode_start,
          episode_end: parsed.episode_end,
          is_combined: parsed.combined,
        })
      : null;
    const caption =
      `📺 *${escapeMarkdown(title)}*${payload.year ? ` (${payload.year})` : ""}\n` +
      `${tag ? `🎞️ ${escapeMarkdown(tag)}\n` : ""}` +
      `🌐 ${escapeMarkdown(movie.language || "N/A")} | 📺 ${escapeMarkdown(qualityForSeriesRow(movie))}`;
    const keyboard = await withBackupKb(
      new InlineKeyboard().url("📷 Instagram", INSTAGRAM_URL),
      movie.id,
    );
    try {
      await sendMovieFile(ctx.api, userId, movie, {
        caption,
        parse_mode: "Markdown",
        reply_markup: keyboard,
      });
      sent++;
    } catch (error) {
      if (isGateBlocked(error)) {
        failed += files.length - index;
        break;
      }
      failed++;
      console.error("[series send all] file", movie.id, (error as Error).message);
    }
    if (index < files.length - 1) await new Promise<void>((resolve) => setTimeout(resolve, 1050));
  }
  await ctx.api
    .sendMessage(
      userId,
      `✅ *${escapeMarkdown(title)} · ${seasonLabel}*\n📥 Bheji gayi: ${sent}/${files.length}` +
        (failed ? `\n⚠️ ${failed} file(s) nahi bhej paayi.` : ""),
      { parse_mode: "Markdown" },
    )
    .catch((error) => console.error("[series send all] summary", (error as Error).message));
  if (groupChat) {
    await tempReply(
      ctx,
      `📩 ${escapeMarkdown(title)} — ${sent}/${files.length} file(s) DM mein bhej di.`,
      {
        parse_mode: "Markdown",
        reply_markup: new InlineKeyboard().url(
          "🤖 CineRadar Bot Kholein",
          `https://t.me/${meName(ctx)}`,
        ),
      },
    );
  }
}
