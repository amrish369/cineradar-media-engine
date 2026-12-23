import { type Context, InlineKeyboard } from "grammy";
import {
  type SeriesCatalogPayload,
  visibleSeriesRows,
  qualityForSeriesRow,
  qualityCode,
  seasonKey,
  showSeriesView,
  seriesEntryButtonLabel,
} from "@/lib/telegram/bot/series/shared.server";
import { escapeMarkdown } from "@/lib/telegram/bot/shared/text.server";
import { fetchMoviesByIds, type MovieRow } from "@/lib/telegram/db.server";
import { groupSeriesCatalog, type SeriesCatalogEntry } from "@/lib/telegram/smart-parse.server";

/** All files of one episode (different quality / language), best quality first. */
export async function renderSeriesEpisodeView(
  ctx: Context,
  key: string,
  payload: SeriesCatalogPayload,
  season: number | null,
  episode: number,
  quality: string,
  page: number,
): Promise<void> {
  const rows = visibleSeriesRows(await fetchMoviesByIds(payload.ids));
  const group = groupSeriesCatalog(rows)[0];
  const order = ["4K", "2K", "1080p", "720p", "540p", "480p", "360p"];
  const rank = (entry: SeriesCatalogEntry<MovieRow>) => {
    const r = order.indexOf(qualityForSeriesRow(entry.row));
    return r < 0 ? 99 : r;
  };
  const files = (group?.files ?? [])
    .filter(
      (entry) => entry.season === season && !entry.combined && entry.episode_start === episode,
    )
    .filter((entry) => quality === "all" || qualityCode(qualityForSeriesRow(entry.row)) === quality)
    .sort((a, b) => rank(a) - rank(b) || a.row.id - b.row.id);
  const sk = seasonKey(season);
  const back = new InlineKeyboard().text("⬅️ Episodes", `ss|${key}|${sk}|${quality}|${page}`);
  if (!files.length) return showSeriesView(ctx, "❌ Is episode ki file nahi mili.", back, true);
  const tag = `${season === null ? "" : `S${String(season).padStart(2, "0")}`}E${String(episode).padStart(2, "0")}`;
  const keyboard = new InlineKeyboard();
  for (const entry of files.slice(0, 10))
    keyboard.text(seriesEntryButtonLabel(entry), `send_${entry.row.id}`).row();
  keyboard
    .text("⬅️ Episodes", `ss|${key}|${sk}|${quality}|${page}`)
    .text("⬅️ Seasons", `sgr|${key}`);
  const title = group?.title || payload.title;
  await showSeriesView(
    ctx,
    `📺 *${escapeMarkdown(title)}${payload.year ? ` (${payload.year})` : ""}*\n🎞️ *${tag}* · ${files.length} file(s)\n\nQuality chunein:`,
    keyboard,
    true,
  );
}
