import { renderSeriesEpisodeView } from "@/lib/telegram/bot/series/episode-view.server";
import { renderSeriesOverview } from "@/lib/telegram/bot/series/overview.server";
import { renderSeriesSeasonView } from "@/lib/telegram/bot/series/season-view.server";
import { deliverSeriesSeason } from "@/lib/telegram/bot/series/send-season.server";
import { type SeriesCatalogPayload, seasonFromKey } from "@/lib/telegram/bot/series/shared.server";
import type { CallbackCtx } from "@/lib/telegram/bot/types.server";
import { getPayload, fetchMoviesByIds } from "@/lib/telegram/db.server";
import { createSeriesRequest } from "@/lib/telegram/series-requests.server";

export async function handleSeriesOverview(ctx: CallbackCtx) {
  const data = ctx.callbackQuery.data;

  const key = data.split("|")[1];
  const payload = key ? await getPayload(key) : null;
  if (!payload || payload.kind !== "series_catalog" || !Array.isArray(payload.ids)) {
    return ctx.answerCallbackQuery({
      text: "⌛ Series list expire ho gayi. Dobara search karein.",
      show_alert: true,
    });
  }
  await ctx.answerCallbackQuery();
  const rows = await fetchMoviesByIds([...payload.ids, ...(payload.other_ids || [])]);
  return renderSeriesOverview(ctx, key, payload as SeriesCatalogPayload, rows, true);
}

export async function handleSeriesSeason(ctx: CallbackCtx) {
  const data = ctx.callbackQuery.data;

  const parts = data.split("|");
  const key = parts[1];
  const requestedSeason = parts[2];
  const quality = parts[3] || "all";
  const page = Math.max(1, Number(parts[4]) || 1);
  const payload = key ? await getPayload(key) : null;
  if (
    !key ||
    requestedSeason === undefined ||
    !payload ||
    payload.kind !== "series_catalog" ||
    !Array.isArray(payload.ids)
  ) {
    return ctx.answerCallbackQuery({
      text: "⌛ Season list expire ho gayi. Dobara search karein.",
      show_alert: true,
    });
  }
  await ctx.answerCallbackQuery();
  return renderSeriesSeasonView(
    ctx,
    key,
    payload as SeriesCatalogPayload,
    seasonFromKey(requestedSeason),
    quality,
    page,
  );
}

export async function handleSeriesEpisode(ctx: CallbackCtx) {
  const data = ctx.callbackQuery.data;

  const parts = data.split("|");
  const key = parts[1];
  const requestedSeason = parts[2];
  const episode = Number(parts[3]);
  const quality = parts[4] || "all";
  const page = Math.max(1, Number(parts[5]) || 1);
  const payload = key ? await getPayload(key) : null;
  if (
    !key ||
    requestedSeason === undefined ||
    !Number.isSafeInteger(episode) ||
    !payload ||
    payload.kind !== "series_catalog" ||
    !Array.isArray(payload.ids)
  ) {
    return ctx.answerCallbackQuery({
      text: "⌛ Season list expire ho gayi. Dobara search karein.",
      show_alert: true,
    });
  }
  await ctx.answerCallbackQuery();
  return renderSeriesEpisodeView(
    ctx,
    key,
    payload as SeriesCatalogPayload,
    seasonFromKey(requestedSeason),
    episode,
    quality,
    page,
  );
}

export async function handleSeriesRequest(ctx: CallbackCtx) {
  const data = ctx.callbackQuery.data;
  const uid = ctx.from.id;

  const parts = data.split("|");
  const key = parts[1];
  const season = Number(parts[2]);
  const episode = parts[3] && parts[3] !== "-" ? Number(parts[3]) : null;
  const payload = key ? await getPayload(key) : null;
  if (
    !key ||
    !Number.isSafeInteger(season) ||
    season < 1 ||
    (episode !== null && !Number.isSafeInteger(episode)) ||
    !payload ||
    payload.kind !== "series_catalog"
  ) {
    return ctx.answerCallbackQuery({
      text: "⌛ Series list expire ho gayi. Dobara search karein.",
      show_alert: true,
    });
  }
  const p = payload as SeriesCatalogPayload;
  const result = await createSeriesRequest(
    { id: uid, username: ctx.from?.username ?? null },
    { title: p.title, year: p.year, tmdb_id: p.tmdb_id },
    season,
    episode,
  );
  const what =
    episode === null
      ? `Season ${season}`
      : `S${String(season).padStart(2, "0")}E${String(episode).padStart(2, "0")}`;
  const text =
    result === "created"
      ? `✅ ${p.title} ${what} request ho gaya. Upload hote hi aapko bhej denge.`
      : result === "exists"
        ? `⏳ ${what} ki request pehle se hai. Upload hote hi bhej denge.`
        : "⚠️ Request save nahi hui, thodi der baad try karein.";
  return ctx.answerCallbackQuery({ text, show_alert: true });
}

export async function handleSeriesSendAll(ctx: CallbackCtx) {
  const data = ctx.callbackQuery.data;

  const parts = data.split("|");
  const key = parts[1];
  const requestedSeason = parts[2];
  const quality = parts[3] || "all";
  const payload = key ? await getPayload(key) : null;
  if (
    !key ||
    requestedSeason === undefined ||
    !payload ||
    payload.kind !== "series_catalog" ||
    !Array.isArray(payload.ids)
  ) {
    return ctx.answerCallbackQuery({
      text: "⌛ Season list expire ho gayi. Dobara search karein.",
      show_alert: true,
    });
  }
  return deliverSeriesSeason(
    ctx,
    payload as SeriesCatalogPayload,
    seasonFromKey(requestedSeason),
    quality,
  );
}
