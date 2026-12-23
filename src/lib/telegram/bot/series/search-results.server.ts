import { type Context, InlineKeyboard } from "grammy";
import { movieRowLabel } from "@/lib/telegram/bot/search/labels.server";
import { renderSearchResults } from "@/lib/telegram/bot/search/results.server";
import { renderSeriesEpisodeView } from "@/lib/telegram/bot/series/episode-view.server";
import { renderSeriesOverview } from "@/lib/telegram/bot/series/overview.server";
import { renderSeriesSeasonView } from "@/lib/telegram/bot/series/season-view.server";
import {
  type SeriesCatalogPayload,
  visibleSeriesRows,
} from "@/lib/telegram/bot/series/shared.server";
import { tempReply } from "@/lib/telegram/bot/shared/temp-reply.server";
import { INSTAGRAM_URL } from "@/lib/telegram/config.server";
import { type MovieRow, storePayload } from "@/lib/telegram/db.server";
import { type SeriesCatalogGroup, groupSeriesCatalog } from "@/lib/telegram/smart-parse.server";

export async function renderSeriesSearchResults(
  ctx: Context,
  query: string,
  groups: SeriesCatalogGroup<MovieRow>[],
  otherRows: MovieRow[] = [],
): Promise<void> {
  const selectedGroups = groups.slice(0, 8);
  const stored = await Promise.all(
    selectedGroups.map(async (group) => {
      const payload: SeriesCatalogPayload = {
        kind: "series_catalog",
        query,
        title: group.title,
        year: group.year,
        tmdb_id: group.tmdb_id,
        ids: group.files.map((entry) => entry.row.id),
        other_ids: otherRows.map((row) => row.id),
      };
      return { key: await storePayload(payload), payload, group };
    }),
  );
  if (stored.length === 1) {
    const one = stored[0];
    if (one)
      return renderSeriesOverview(ctx, one.key, one.payload, [
        ...one.group.files.map((entry) => entry.row),
        ...otherRows,
      ]);
  }
  const keyboard = new InlineKeyboard();
  for (const item of stored) {
    const label = `${item.payload.title}${item.payload.year ? ` (${item.payload.year})` : ""}`;
    keyboard
      .text(`📺 ${label} · ${item.group.files.length} file(s)`.slice(0, 64), `sgr|${item.key}`)
      .row();
  }
  if (otherRows.length) {
    keyboard.row().text("🎬 Other matching files", "noop").row();
    otherRows
      .slice(0, 5)
      .forEach((movie) => keyboard.text(movieRowLabel(movie), `send_${movie.id}`).row());
  }
  keyboard.url("📷 Instagram", INSTAGRAM_URL);
  await tempReply(ctx, `📺 *Webseries mil gayi!*\n\nSahi series chunein:`, {
    parse_mode: "Markdown",
    reply_markup: keyboard,
  });
}

/**
 * Search text named a season/episode ("Rangbaaz season 1"): open that season
 * (or episode) straight away when exactly one series matched; otherwise show
 * the normal series list for the show name.
 */
export async function renderSeriesIntentResults(
  ctx: Context,
  query: string,
  ranked: MovieRow[],
  season: number | null,
  episode: number | null,
): Promise<void> {
  const rows = visibleSeriesRows(ranked);
  const groups = groupSeriesCatalog(rows);
  const group = groups[0];
  if (groups.length !== 1 || !group || season === null) {
    await renderSearchResults(ctx, query, ranked, 1);
    return;
  }
  const seriesIds = new Set(group.files.map((entry) => entry.row.id));
  const payload: SeriesCatalogPayload = {
    kind: "series_catalog",
    query,
    title: group.title,
    year: group.year,
    tmdb_id: group.tmdb_id,
    ids: [...seriesIds],
    other_ids: rows.filter((row) => !seriesIds.has(row.id)).map((row) => row.id),
  };
  const key = await storePayload(payload);
  const hasEpisode =
    episode !== null &&
    group.files.some(
      (entry) => entry.season === season && !entry.combined && entry.episode_start === episode,
    );
  if (hasEpisode) return renderSeriesEpisodeView(ctx, key, payload, season, episode!, "all", 1);
  // Missing seasons show their own "Not available — Request" button.
  return renderSeriesSeasonView(ctx, key, payload, season, "all", 1, false);
}
