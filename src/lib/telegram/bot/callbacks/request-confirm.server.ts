import { InlineKeyboard } from "grammy";
import { findAvailableFor } from "@/lib/telegram/bot/search/available.server";
import { renderSearchResults } from "@/lib/telegram/bot/search/results.server";
import { keepMsg } from "@/lib/telegram/bot/shared/keep-messages.server";
import { releaseReason } from "@/lib/telegram/bot/shared/release-info.server";
import { tempReply } from "@/lib/telegram/bot/shared/temp-reply.server";
import { escapeMarkdown } from "@/lib/telegram/bot/shared/text.server";
import type { CallbackCtx } from "@/lib/telegram/bot/types.server";
import { ADMIN_IDS } from "@/lib/telegram/config.server";
import {
  consumePayload,
  findPendingRequest,
  insertRequest,
  startPayloads,
  userDisplayName,
} from "@/lib/telegram/db.server";
import { createSeriesRequest } from "@/lib/telegram/series-requests.server";

export async function handleRequestConfirm(ctx: CallbackCtx) {
  const data = ctx.callbackQuery.data;
  const uid = ctx.from.id;

  const key = data.slice("req_confirm_".length);
  const stored = await consumePayload(key);
  if (!stored) return ctx.answerCallbackQuery({ text: "❌ Request expired", show_alert: true });
  const title = stored.title ?? "";
  const year = stored.year || "";
  const lang = stored.language || "";
  const isSeries = stored.mediaType === "TV";
  const reqSeason =
    isSeries && Number.isSafeInteger(stored.season) && Number(stored.season) > 0
      ? Number(stored.season)
      : null;
  const reqEpisode =
    reqSeason !== null && Number.isSafeInteger(stored.episode) ? Number(stored.episode) : null;
  const seasonTag =
    reqSeason === null
      ? ""
      : reqEpisode === null
        ? ` · Season ${reqSeason}`
        : ` · S${String(reqSeason).padStart(2, "0")}E${String(reqEpisode).padStart(2, "0")}`;
  const displayName = (year && year !== "?" ? `${title} (${year})` : title) + seasonTag;
  const requestName = isSeries ? `[TV Series] ${displayName}` : displayName;
  if (reqSeason === null && !stored.force) {
    // File pehle se catalog mein hai (jaise "Hindi dubbed" likhne par search miss hua) →
    // request admin ko mat bhejo, seedha files dikhao.
    const available = await findAvailableFor({ title, year, tmdbId: stored.tmdbId });
    if (available.length > 0) {
      await ctx.answerCallbackQuery({ text: "✅ Yeh hamare paas available hai!" });
      await renderSearchResults(ctx, title, available, 1);
      // Agar user ko koi aur version/language chahiye to request ka raasta khula rahe.
      const { keys, saved } = startPayloads([{ ...stored, force: true }]);
      await tempReply(
        ctx,
        `✅ *${escapeMarkdown(displayName)}* hamare paas pehle se hai — upar file par tap karein.

_Aapki language/version nahi mili? Neeche se request bhejein._`,
        {
          parse_mode: "Markdown",
          reply_markup: new InlineKeyboard().text(
            "📩 Phir bhi Request Karein",
            `req_confirm_${keys[0]}`,
          ),
        },
      );
      await saved;
      return;
    }
  }
  let inserted: { id: number } | null = null;
  if (reqSeason !== null) {
    // Season/episode request: series_key + season columns, so upload hote hi user ko auto-notify.
    const result = await createSeriesRequest(
      { id: uid, username: ctx.from.username ?? null },
      { title, year: Number(year) || null, tmdb_id: Number(stored.tmdbId) || null },
      reqSeason,
      reqEpisode,
    );
    if (result === "exists")
      return ctx.answerCallbackQuery({
        text: `⚠️ "${displayName}" already requested!`,
        show_alert: true,
      });
    if (result === "error")
      return ctx.answerCallbackQuery({
        text: "⚠️ Request save nahi hui, thodi der baad try karein.",
        show_alert: true,
      });
  } else {
    const already = await findPendingRequest(uid, requestName);
    if (already)
      return ctx.answerCallbackQuery({
        text: `⚠️ "${displayName}" already requested!`,
        show_alert: true,
      });
    inserted = await insertRequest(uid, ctx.from.username || null, requestName);
  }
  await ctx.answerCallbackQuery({ text: `✅ Request sent: ${displayName.slice(0, 40)}` });
  const reason =
    stored.releaseDate !== undefined
      ? releaseReason(stored.releaseDate, isSeries ? "TV" : "Movie") + "\n"
      : "";
  const seriesInfo = isSeries
    ? `📺 Webseries${stored.seasonCount ? ` · ${stored.seasonCount} seasons` : ""}${stored.nextEpisodeDate ? ` · next episode ${stored.nextEpisodeDate}` : ""}\n`
    : "";
  const nkb = new InlineKeyboard();
  if (inserted) nkb.text("✍️ Apna Message / Note Likhein (Optional)", `req_note_${inserted.id}`);
  await tempReply(
    ctx,
    `✅ *Request Bhej Di!*\n\n${isSeries ? "📺" : "🎬"} *${escapeMarkdown(displayName)}*\n` +
      seriesInfo +
      (lang ? `🌐 ${escapeMarkdown(lang)}\n` : "") +
      reason +
      `\n📥 Upload hote hi file aapko automatically mil jayegi.\n📋 /myrequests se track karo.`,
    { parse_mode: "Markdown", reply_markup: nkb },
  );
  for (const adminId of ADMIN_IDS()) {
    const adminKb = new InlineKeyboard().text("💬 Custom Reply", `req_reply_${uid}`).row();
    if (inserted) adminKb.text(`✅ Fulfill #${inserted.id}`, `rdi_${inserted.id}`);
    const nm = await userDisplayName(uid);
    await keepMsg(adminId, () =>
      ctx.api.sendMessage(
        adminId,
        `📩 *New ${isSeries ? "Webseries" : "Movie"} Request*\n\n${isSeries ? "📺" : "🎬"} *${escapeMarkdown(displayName)}*\n` +
          seriesInfo +
          (lang ? `🌐 ${escapeMarkdown(lang)}\n` : "") +
          `👤 ${escapeMarkdown(nm)} (${uid})`,
        { parse_mode: "Markdown", reply_markup: adminKb },
      ),
    ).catch(() => {});
  }
  return;
}
