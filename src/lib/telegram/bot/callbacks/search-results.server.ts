import { InlineKeyboard } from "grammy";
import { movieBtnLabel } from "@/lib/telegram/bot/search/labels.server";
import { searchMovies } from "@/lib/telegram/bot/search/query.server";
import { renderSearchResults, buildFilterKeyboard } from "@/lib/telegram/bot/search/results.server";
import { renderSeriesSearchResults } from "@/lib/telegram/bot/series/search-results.server";
import { mergeKeyboards } from "@/lib/telegram/bot/shared/links.server";
import type { CallbackCtx } from "@/lib/telegram/bot/types.server";
import { INSTAGRAM_URL } from "@/lib/telegram/config.server";
import {
  getPayload,
  fetchMoviesByIds,
  type MovieRow,
  fetchCandidatesFor,
} from "@/lib/telegram/db.server";
import type { SearchOptions } from "@/lib/telegram/search.server";
import { groupSeriesCatalog } from "@/lib/telegram/smart-parse.server";

export async function handleSearchPage(ctx: CallbackCtx) {
  const data = ctx.callbackQuery.data;

  const [, key, pageStr] = data.split("|");
  const page = Math.max(1, Number(pageStr) || 1);
  const payload = await getPayload(key);
  if (!payload || payload.kind !== "search" || !Array.isArray(payload.ids)) {
    return ctx.answerCallbackQuery({
      text: "⌛ Search expired — please search again.",
      show_alert: true,
    });
  }
  const selectedRows = await fetchMoviesByIds(payload.ids as number[]);
  const byId = new Map(selectedRows.map((m) => [m.id, m]));
  const ranked = (payload.ids as number[]).map((id) => byId.get(id)).filter(Boolean) as MovieRow[];
  await ctx.answerCallbackQuery();
  await renderSearchResults(ctx, payload.query || "", ranked, page, key);
  return;
}

export async function handleSearchFilter(ctx: CallbackCtx) {
  const data = ctx.callbackQuery.data;

  const parts = data.split("|");
  if (parts.length < 4) return ctx.answerCallbackQuery();
  const [, q, type, val] = parts;
  const candidates = await fetchCandidatesFor([q || ""]);
  const filters: SearchOptions = {};
  if (type === "lang") filters.language = val;
  if (type === "qual") filters.quality = val;
  if (type === "year") filters.year = val;
  const results =
    type === "all" ? searchMovies(candidates, q || "") : searchMovies(candidates, q || "", filters);
  if (!results.length) return ctx.answerCallbackQuery({ text: "No results", show_alert: true });
  const seriesGroups = groupSeriesCatalog(results);
  const seriesFileCount = seriesGroups.reduce((total, group) => total + group.files.length, 0);
  if (seriesFileCount > 0 && seriesFileCount * 2 >= results.length) {
    await ctx.answerCallbackQuery({ text: `${seriesFileCount} series file(s)` });
    const seriesIds = new Set(
      seriesGroups.flatMap((group) => group.files.map((entry) => entry.row.id)),
    );
    const otherRows = results.filter((movie) => !seriesIds.has(movie.id));
    return renderSeriesSearchResults(ctx, q || "", seriesGroups, otherRows);
  }
  const kb = new InlineKeyboard();
  results.forEach((m) => kb.text(movieBtnLabel(m), `send_${m.id}`).row());
  kb.url("📷 Instagram", INSTAGRAM_URL);
  const fkb = buildFilterKeyboard(q, results);
  try {
    await ctx.editMessageReplyMarkup({ reply_markup: mergeKeyboards(kb, fkb) });
  } catch {
    // Buttons already changed or message too old to edit — nothing to do.
  }
  return ctx.answerCallbackQuery({ text: `${results.length} result(s)` });
}
