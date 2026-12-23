import { type Context, InlineKeyboard } from "grammy";
import {
  type SeriesCatalogPayload,
  visibleSeriesRows,
  showSeriesView,
  seriesQualities,
  qualityCode,
  qualityForSeriesRow,
  SERIES_EPISODE_PAGE_SIZE,
  seasonKey,
  SERIES_COMBINED_MAX,
  seriesEntryButtonLabel,
  SERIES_EPISODE_COLUMNS,
} from "@/lib/telegram/bot/series/shared.server";
import { escapeMarkdown } from "@/lib/telegram/bot/shared/text.server";
import { INSTAGRAM_URL } from "@/lib/telegram/config.server";
import { fetchMoviesByIds, type MovieRow } from "@/lib/telegram/db.server";
import { planEpisodeButtons } from "@/lib/telegram/series-audit";
import {
  groupSeriesCatalog,
  missingSeriesEpisodes,
  coveredSeriesEpisodes,
  sortSeriesEntries,
  type SeriesCatalogEntry,
} from "@/lib/telegram/smart-parse.server";
import { tmdbTvSeasonInfo } from "@/lib/telegram/tmdb.server";

export async function renderSeriesSeasonView(
  ctx: Context,
  key: string,
  payload: SeriesCatalogPayload,
  season: number | null,
  quality: string,
  page: number,
  edit = true,
): Promise<void> {
  const rows = visibleSeriesRows(await fetchMoviesByIds(payload.ids));
  const group = groupSeriesCatalog(rows)[0];
  const entries = group?.files.filter((entry) => entry.season === season) ?? [];
  if (!entries.length) {
    const kb = new InlineKeyboard();
    if (season !== null)
      kb.text(`🙋 Season ${season} Request karein`, `sreq|${key}|${season}|-`).row();
    kb.text("⬅️ Seasons", `sgr|${key}`);
    return showSeriesView(
      ctx,
      `📺 *${escapeMarkdown(payload.title)}${payload.year ? ` (${payload.year})` : ""}*\n` +
        `❌ ${season === null ? "Is season" : `Season ${season}`} ki files abhi available nahi hain.`,
      kb,
      edit,
    );
  }

  const tvId = payload.tmdb_id || rows.find((row) => row.tmdb_id)?.tmdb_id || null;
  const seasonInfo =
    tvId && season !== null ? await tmdbTvSeasonInfo(tvId, season).catch(() => null) : null;
  const releasedEpisodes = seasonInfo
    ? seasonInfo.episodeNumbers.filter(
        (episode) => !seasonInfo.upcomingEpisodeNumbers.includes(episode),
      )
    : [];
  const missing = seasonInfo ? missingSeriesEpisodes(releasedEpisodes, entries) : [];
  const fullCombined = entries.some((entry) => entry.combined && entry.episode_start === null);
  const covered = coveredSeriesEpisodes(entries);
  const availableCount = seasonInfo ? releasedEpisodes.length - missing.length : covered.length;
  const seasonLabel = season === null ? "Season not tagged" : `Season ${season}`;
  const header =
    `📺 *${escapeMarkdown(group?.title || payload.title)}${payload.year ? ` (${payload.year})` : ""}*\n` +
    `📁 *${seasonLabel}* · ${entries.length} file(s)`;
  let status = "";
  if (seasonInfo?.episodeCount) {
    status = fullCombined
      ? `\n✅ Combined season file present · TMDB lists ${seasonInfo.episodeCount} episodes`
      : `\n✅ ${availableCount}/${releasedEpisodes.length} released episodes indexed`;
    if (!fullCombined && missing.length) {
      const missingText = missing
        .slice(0, 12)
        .map((episode) => `E${String(episode).padStart(2, "0")}`)
        .join(", ");
      status += `\n⚠️ Abhi catalog mein nahi: ${missingText}${missing.length > 12 ? ` +${missing.length - 12} aur` : ""}`;
    }
    if (seasonInfo.upcomingEpisodeNumbers.length) {
      status += `\n🗓️ ${seasonInfo.upcomingEpisodeNumbers.length} upcoming episode(s)`;
      if (seasonInfo.nextAirDate) status += ` · Agla: ${seasonInfo.nextAirDate}`;
    }
  } else if (fullCombined) {
    status = "\n✅ Combined season file available";
  } else if (covered.length) {
    status = `\n📺 ${covered.length} episode number(s) indexed`;
  }

  const qualities = seriesQualities(entries);
  const filtered =
    quality === "all"
      ? entries
      : entries.filter((entry) => qualityCode(qualityForSeriesRow(entry.row)) === quality);

  // Combined / full-season / range files first, then one button per episode in order.
  const combinedEntries = sortSeriesEntries(
    filtered.filter((entry) => entry.combined || entry.episode_start === null),
  );
  const byEpisode = new Map<number, SeriesCatalogEntry<MovieRow>[]>();
  for (const entry of filtered) {
    if (entry.combined || entry.episode_start === null) continue;
    const list = byEpisode.get(entry.episode_start) || [];
    list.push(entry);
    byEpisode.set(entry.episode_start, list);
  }
  const episodes = [...byEpisode.keys()].sort((a, b) => a - b);
  // Released-but-missing episodes get a Request button; a quality filter only shows what exists.
  const episodePlan = planEpisodeButtons(
    episodes,
    quality === "all" && season !== null ? releasedEpisodes : [],
    covered,
    fullCombined,
  );
  const totalPages = Math.max(1, Math.ceil(episodePlan.length / SERIES_EPISODE_PAGE_SIZE));
  const currentPage = Math.min(Math.max(1, page), totalPages);
  const shownEpisodes = episodePlan.slice(
    (currentPage - 1) * SERIES_EPISODE_PAGE_SIZE,
    currentPage * SERIES_EPISODE_PAGE_SIZE,
  );
  const sk = seasonKey(season);

  const keyboard = new InlineKeyboard();
  if (qualities.length > 1) {
    const qualityOptions = ["all", ...qualities.map(qualityCode)];
    qualityOptions.forEach((value, index) => {
      const label =
        value === "all"
          ? "All quality"
          : qualities.find((item) => qualityCode(item) === value) || value;
      keyboard.text(`${quality === value ? "✓ " : ""}${label}`, `ss|${key}|${sk}|${value}|1`);
      if ((index + 1) % 3 === 0) keyboard.row();
    });
    keyboard.row();
  }

  if (currentPage === 1 && combinedEntries.length) {
    keyboard.text("📦 Combined / Full season", "noop").row();
    // Saari combined files dikhao (pehle sirf 6 dikhti thi aur "+N" button kuch nahi kholta tha).
    // Telegram ek message mein 100 buttons tak allow karta hai; 40 ke baad quality filter se chhota karo.
    for (const entry of combinedEntries.slice(0, SERIES_COMBINED_MAX))
      keyboard.text(seriesEntryButtonLabel(entry), `send_${entry.row.id}`).row();
    if (combinedEntries.length > SERIES_COMBINED_MAX) {
      keyboard
        .text(`+${combinedEntries.length - SERIES_COMBINED_MAX} aur — upar quality chunein`, "noop")
        .row();
    }
  }

  if (shownEpisodes.length) {
    keyboard.text("🎞️ Episodes", "noop").row();
    shownEpisodes.forEach(({ episode, available }, index) => {
      const epLabel = `E${String(episode).padStart(2, "0")}`;
      if (!available) {
        keyboard.text(`❌${epLabel}`, `sreq|${key}|${sk}|${episode}`);
      } else {
        const files = byEpisode.get(episode) || [];
        const label = `${epLabel}${files.length > 1 ? ` (${files.length})` : ""}`;
        const only = files.length === 1 ? files[0] : undefined;
        keyboard.text(
          label,
          only ? `send_${only.row.id}` : `sep|${key}|${sk}|${episode}|${quality}|${currentPage}`,
        );
      }
      if ((index + 1) % SERIES_EPISODE_COLUMNS === 0) keyboard.row();
    });
    keyboard.row();
  }

  if (!combinedEntries.length && !episodePlan.length) {
    keyboard.text("Is quality mein file nahi mili", "noop").row();
  }

  if (totalPages > 1) {
    if (currentPage > 1)
      keyboard.text("⬅️ Previous", `ss|${key}|${sk}|${quality}|${currentPage - 1}`);
    keyboard.text(`📄 ${currentPage}/${totalPages}`, "noop");
    if (currentPage < totalPages)
      keyboard.text("Next ➡️", `ss|${key}|${sk}|${quality}|${currentPage + 1}`);
    keyboard.row();
  }
  if (episodes.length || combinedEntries.length)
    keyboard.text("📥 Poora season bhejo", `sall|${key}|${sk}|${quality}`).row();
  keyboard.text("⬅️ Seasons", `sgr|${key}`).url("📷 Instagram", INSTAGRAM_URL);
  const hasMissing = episodePlan.some((item) => !item.available);
  const hint =
    episodes.length || hasMissing
      ? `\n\nEpisode chunein (bracket mein = kai quality)${hasMissing ? "\n❌ = abhi nahi hai, dabakar request karein" : ""}:`
      : "\n\nFile chunein:";
  await showSeriesView(ctx, `${header}${status}${hint}`, keyboard, edit);
}
