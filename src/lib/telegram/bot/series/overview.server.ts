import { type Context, InlineKeyboard } from "grammy";
import { movieRowLabel } from "@/lib/telegram/bot/search/labels.server";
import {
  type SeriesCatalogPayload,
  visibleSeriesRows,
  showSeriesView,
} from "@/lib/telegram/bot/series/shared.server";
import { escapeMarkdown } from "@/lib/telegram/bot/shared/text.server";
import { INSTAGRAM_URL } from "@/lib/telegram/config.server";
import type { MovieRow } from "@/lib/telegram/db.server";
import { planSeasonButtons } from "@/lib/telegram/series-audit";
import { groupSeriesCatalog, coveredSeriesEpisodes } from "@/lib/telegram/smart-parse.server";
import { tmdbTvReleasedSeasons } from "@/lib/telegram/tmdb.server";

export async function renderSeriesOverview(
  ctx: Context,
  key: string,
  payload: SeriesCatalogPayload,
  rows: MovieRow[],
  edit = false,
): Promise<void> {
  const seriesIds = new Set(payload.ids);
  const groupRows = visibleSeriesRows(rows.filter((row) => seriesIds.has(row.id)));
  const otherRows = rows.filter((row) => (payload.other_ids || []).includes(row.id));
  const group = groupSeriesCatalog(groupRows)[0];
  if (!group)
    return showSeriesView(ctx, "❌ Is series ki files abhi nahi mili.", new InlineKeyboard(), edit);
  const seasons = new Map<number | null, typeof group.files>();
  for (const entry of group.files) {
    const list = seasons.get(entry.season) || [];
    list.push(entry);
    seasons.set(entry.season, list);
  }
  const orderedSeasons = [...seasons.entries()].sort(
    ([a], [b]) => (a ?? Number.MAX_SAFE_INTEGER) - (b ?? Number.MAX_SAFE_INTEGER),
  );
  const label = `${group.title}${group.year ? ` (${group.year})` : ""}`;
  const tvId = payload.tmdb_id || group.tmdb_id || null;
  const released = tvId ? await tmdbTvReleasedSeasons(tvId).catch(() => [] as number[]) : [];
  const seasonPlan = planSeasonButtons(
    orderedSeasons.map(([season]) => season).filter((season): season is number => season !== null),
    released,
  );
  const missingCount = seasonPlan.filter((item) => !item.available).length;
  const text =
    `📺 *${escapeMarkdown(label)}*\n\n` +
    `📦 ${group.files.length} file(s) · ${seasonPlan.length - missingCount} season(s) available` +
    (missingCount ? ` · ${missingCount} abhi nahi` : "") +
    `\n` +
    `Season chunein:`;
  const keyboard = new InlineKeyboard();
  for (const item of seasonPlan) {
    if (!item.available) {
      keyboard
        .text(`❌ Season ${item.season} · Not Available — Request`, `sreq|${key}|${item.season}|-`)
        .row();
      continue;
    }
    const files = seasons.get(item.season) || [];
    const episodes = coveredSeriesEpisodes(files);
    const full = files.some((entry) => entry.combined && entry.episode_start === null);
    const countLabel = episodes.length
      ? `${episodes.length} episode(s)`
      : full
        ? "Combined"
        : `${files.length} file(s)`;
    keyboard
      .text(`📁 Season ${item.season} · ${countLabel}`, `ss|${key}|${item.season}|all|1`)
      .row();
  }
  const untagged = seasons.get(null);
  if (untagged?.length)
    keyboard.text(`📁 Season tag missing · ${untagged.length} file(s)`, `ss|${key}|x|all|1`).row();
  if (otherRows.length) {
    keyboard.row().text("🎬 Other matching files", "noop").row();
    otherRows
      .slice(0, 5)
      .forEach((movie) => keyboard.text(movieRowLabel(movie), `send_${movie.id}`).row());
  }
  keyboard.url("📷 Instagram", INSTAGRAM_URL);
  await showSeriesView(ctx, text, keyboard, edit);
}
