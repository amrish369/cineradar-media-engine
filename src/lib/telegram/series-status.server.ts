import {
  coveredSeriesEpisodes,
  groupSeriesCatalog,
  missingSeriesEpisodes,
  type SeriesCatalogEntry,
  type SeriesCatalogGroup,
} from "./smart-parse.server";
import { tmdbTvSeasonInfo } from "./tmdb.server";
import type { MovieRow } from "./db.server";

export type SeasonStatusKind = "complete" | "partial" | "untagged" | "unknown";

export interface SeasonStatus {
  season: number | null;
  label: string;
  fileCount: number;
  taggedEpisodes: number;
  combinedSeason: boolean;
  releasedEpisodes: number | null;
  missingEpisodes: number[];
  upcomingEpisodes: number;
  nextAirDate: string | null;
  status: SeasonStatusKind;
}

export interface SeriesStatus {
  key: string;
  title: string;
  year: number | null;
  tmdbId: number | null;
  fileCount: number;
  seasons: SeasonStatus[];
}

export function seasonLabel(season: number | null): string {
  return season === null ? "Season tag missing" : `S${String(season).padStart(2, "0")}`;
}

export function episodeLabelShort(episode: number): string {
  return `E${String(episode).padStart(2, "0")}`;
}

/**
 * Per-season availability for one indexed series group, shared by the bot's
 * /seriesstatus command and the admin web panel so both report the same gaps.
 */
export async function buildSeriesStatus<T extends MovieRow>(
  group: SeriesCatalogGroup<T>,
  maxSeasons = 12,
): Promise<SeriesStatus> {
  const bySeason = new Map<number | null, SeriesCatalogEntry<T>[]>();
  for (const entry of group.files) {
    const files = bySeason.get(entry.season) || [];
    files.push(entry);
    bySeason.set(entry.season, files);
  }

  const seasons = await Promise.all(
    [...bySeason.entries()]
      .slice(0, maxSeasons)
      .map(async ([season, entries]): Promise<SeasonStatus> => {
        const covered = coveredSeriesEpisodes(entries);
        const combinedSeason = entries.some(
          (entry) => entry.combined && entry.episode_start === null,
        );
        const base: SeasonStatus = {
          season,
          label: seasonLabel(season),
          fileCount: entries.length,
          taggedEpisodes: covered.length,
          combinedSeason,
          releasedEpisodes: null,
          missingEpisodes: [],
          upcomingEpisodes: 0,
          nextAirDate: null,
          status: season === null ? "untagged" : combinedSeason ? "complete" : "unknown",
        };
        if (season === null || !group.tmdb_id) return base;

        const info = await tmdbTvSeasonInfo(group.tmdb_id, season).catch(() => null);
        if (!info?.episodeCount) return base;

        const released = info.episodeNumbers.filter(
          (episode) => !info.upcomingEpisodeNumbers.includes(episode),
        );
        const missing = missingSeriesEpisodes(released, entries);
        return {
          ...base,
          releasedEpisodes: released.length,
          missingEpisodes: missing,
          upcomingEpisodes: info.upcomingEpisodeNumbers.length,
          nextAirDate: info.nextAirDate,
          status: combinedSeason || missing.length === 0 ? "complete" : "partial",
        };
      }),
  );

  return {
    key: group.key,
    title: group.title,
    year: group.year,
    tmdbId: group.tmdb_id,
    fileCount: group.files.length,
    seasons,
  };
}

/** Group candidate rows into series and build status for the top matches. */
export async function seriesStatusForRows<T extends MovieRow>(
  rows: T[],
  maxGroups = 3,
): Promise<SeriesStatus[]> {
  const groups = groupSeriesCatalog(rows).slice(0, maxGroups);
  return Promise.all(groups.map((group) => buildSeriesStatus(group)));
}

/** One-line Telegram summary for a season, used by /seriesstatus. */
export function formatSeasonStatusLine(s: SeasonStatus): string {
  if (s.season === null || s.releasedEpisodes === null) {
    return `• ${s.label}: ${s.taggedEpisodes ? `${s.taggedEpisodes} tagged episode(s)` : "episode tags needed"} · ${s.fileCount} file(s)`;
  }
  const gapText = s.missingEpisodes.length
    ? ` · catalog gap: ${s.missingEpisodes.slice(0, 8).map(episodeLabelShort).join(", ")}${s.missingEpisodes.length > 8 ? ` +${s.missingEpisodes.length - 8}` : ""}`
    : "";
  const futureText = s.upcomingEpisodes ? ` · ${s.upcomingEpisodes} upcoming` : "";
  const coverage = s.combinedSeason
    ? "combined season present"
    : `${s.releasedEpisodes - s.missingEpisodes.length}/${s.releasedEpisodes} released episode(s)`;
  return `• ${s.label}: ${coverage}${gapText}${futureText}`;
}
