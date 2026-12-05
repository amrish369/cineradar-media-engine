/**
 * Pure decision logic for the web-series audit, re-upload and request flows.
 * No I/O here so every rule is unit-tested; the *.server.ts modules do the calls.
 */

export type FileCheck = "ok" | "storage_ok" | "suspect" | "permanent" | "temporary" | "skipped";
export type AuditStatus = "verified" | "duplicate" | "unverified" | "invalid";

/** Classify a Telegram getFile error for a stored file_id. */
export function classifyFileError(
  description: string | null | undefined,
  code?: number | null,
): Exclude<FileCheck, "storage_ok" | "skipped"> {
  const d = `${description || ""}`.toLowerCase();
  // Files over 20 MB cannot be downloaded via getFile, but the id is valid.
  if (d.includes("file is too big")) return "ok";
  if (code === 429 || (code ?? 0) >= 500 || code === 401 || code === 404) return "temporary";
  if (
    /timeout|timed out|network|fetch failed|econn|socket|too many requests|internal server/.test(d)
  )
    return "temporary";
  if (d.includes("temporarily unavailable")) return "suspect";
  if (
    /invalid file_id|wrong remote file identifier|wrong file identifier|file_id_invalid|wrong type of the web page content|can't use file of type/.test(
      d,
    )
  ) {
    return "permanent";
  }
  if (code === 400) return "suspect";
  return "temporary";
}

/** Classify a forwardMessage error when probing the storage-channel backup copy. */
export function classifyStorageError(
  description: string | null | undefined,
  code?: number | null,
): "permanent" | "temporary" {
  const d = `${description || ""}`.toLowerCase();
  if (/message to forward not found|message_id_invalid|message not found/.test(d))
    return "permanent";
  // chat not found / not a member / rights problems are bot configuration issues, never file loss.
  return "temporary";
}

export interface VerdictInput {
  fileCheck: Exclude<FileCheck, "storage_ok" | "skipped">;
  /** Result of probing the storage message; null when there is no storage reference or it was not probed. */
  storageCheck: "ok" | "permanent" | "temporary" | null;
  hasStorageRef: boolean;
  /** File can be placed in a season/episode slot. */
  placeable: boolean;
  metadataIssues: string[];
  /** Consecutive failed checks recorded by earlier audit runs. */
  previousFailCount: number;
}

export interface Verdict {
  status: Exclude<AuditStatus, "duplicate">;
  fileCheck: FileCheck;
  failCount: number;
  reasons: string[];
  /** Fresh file_id should be taken from the storage copy. */
  repairFromStorage: boolean;
}

/**
 * A record becomes "invalid" only when the file is permanently unreachable through
 * BOTH the file_id and the storage copy, on two separate audit runs. Temporary
 * errors never count towards invalid.
 */
export function decideVerdict(input: VerdictInput): Verdict {
  const reasons = [...input.metadataIssues];
  const fileOk = input.fileCheck === "ok";
  const storageOk = input.storageCheck === "ok";

  if (fileOk || storageOk) {
    const repair = !fileOk && storageOk;
    if (repair) reasons.push("file_id invalid for active bot, storage copy OK (file_id refreshed)");
    if (!input.placeable) {
      return {
        status: "unverified",
        fileCheck: repair ? "storage_ok" : "ok",
        failCount: 0,
        reasons: [...reasons, "season/episode could not be determined"],
        repairFromStorage: repair,
      };
    }
    return {
      status: "verified",
      fileCheck: repair ? "storage_ok" : "ok",
      failCount: 0,
      reasons,
      repairFromStorage: repair,
    };
  }

  const temporary = input.fileCheck === "temporary" || input.storageCheck === "temporary";
  if (temporary) {
    return {
      status: "unverified",
      fileCheck: "temporary",
      failCount: input.previousFailCount,
      reasons: [...reasons, "Telegram/network error, retry later"],
      repairFromStorage: false,
    };
  }

  const failCount = input.previousFailCount + 1;
  const why = input.hasStorageRef
    ? `file_id ${input.fileCheck === "permanent" ? "invalid" : "unavailable"} and storage message missing`
    : `file_id ${input.fileCheck === "permanent" ? "invalid" : "unavailable"}, no storage backup`;
  if (failCount >= 2) {
    return {
      status: "invalid",
      fileCheck: input.fileCheck,
      failCount,
      reasons: [...reasons, why, `failed ${failCount} audit runs`],
      repairFromStorage: false,
    };
  }
  return {
    status: "unverified",
    fileCheck: input.fileCheck,
    failCount,
    reasons: [...reasons, why, "failed once, will be rechecked"],
    repairFromStorage: false,
  };
}

export interface DuplicateCandidate {
  movie_id: number;
  series_key: string;
  season: number | null;
  episode_start: number | null;
  episode_end: number | null;
  combined: boolean;
  quality: string | null;
  language: string | null;
  file_size: number | null;
  file_id: string | null;
  status: AuditStatus;
  archived: boolean;
}

function normQ(value: string | null): string {
  return `${value || ""}`.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/**
 * Same file_id, or the same slot + quality + language + byte size, is a duplicate.
 * The kept copy is verified first, then archived, then the oldest id.
 * Returns duplicate movie_id → kept movie_id.
 */
export function findDuplicates(rows: DuplicateCandidate[]): Map<number, number> {
  const rank = (r: DuplicateCandidate) =>
    (r.status === "verified" ? 0 : r.status === "unverified" ? 2 : 4) + (r.archived ? 0 : 1);
  const buckets = new Map<string, DuplicateCandidate[]>();
  const push = (key: string, row: DuplicateCandidate) => {
    const list = buckets.get(key) || [];
    list.push(row);
    buckets.set(key, list);
  };
  for (const row of rows) {
    if (row.status === "invalid") continue;
    if (row.file_id) push(`fid|${row.file_id}`, row);
    if (row.file_size && row.season !== null) {
      push(
        `slot|${row.series_key}|${row.season}|${row.combined ? "c" : ""}${row.episode_start ?? "x"}-${row.episode_end ?? "x"}|${normQ(row.quality)}|${normQ(row.language)}|${row.file_size}`,
        row,
      );
    }
  }
  const out = new Map<number, number>();
  for (const list of buckets.values()) {
    const unique = [...new Map(list.map((r) => [r.movie_id, r])).values()];
    if (unique.length < 2) continue;
    unique.sort((a, b) => rank(a) - rank(b) || a.movie_id - b.movie_id);
    const keep = out.get(unique[0].movie_id) ?? unique[0].movie_id;
    for (const dup of unique.slice(1))
      if (dup.movie_id !== keep && !out.has(dup.movie_id)) out.set(dup.movie_id, keep);
  }
  return out;
}

export interface SlotRef {
  series_key: string;
  season: number | null;
  episode_start: number | null;
  episode_end: number | null;
  combined: boolean;
  quality?: string | null;
  language?: string | null;
}

/** A newly indexed file fills a re-upload slot when the series, season and episodes match. */
export function fillsReuploadSlot(item: SlotRef, file: SlotRef): boolean {
  if (item.series_key !== file.series_key || item.season !== file.season) return false;
  const itemFull = item.combined && item.episode_start === null;
  const fileFull = file.combined && file.episode_start === null;
  if (itemFull) return fileFull;
  if (item.episode_start === null) return false;
  if (fileFull) return false;
  if (file.episode_start === null) return false;
  const fileEnd = file.episode_end ?? file.episode_start;
  const itemEnd = item.episode_end ?? item.episode_start;
  return file.episode_start <= item.episode_start && fileEnd >= itemEnd;
}

export interface SeriesRequestRef {
  kind: string;
  series_key: string | null;
  tmdb_id: number | null;
  season: number | null;
  episode: number | null;
}

/** Whether an uploaded file answers a pending season/episode request directly. */
export function fileAnswersRequest(
  req: SeriesRequestRef,
  file: SlotRef & { tmdb_id?: number | null },
): "deliver" | "season_progress" | null {
  const sameShow =
    (req.tmdb_id && file.tmdb_id && req.tmdb_id === file.tmdb_id) ||
    (req.series_key && req.series_key === file.series_key);
  if (!sameShow || req.season === null || req.season !== file.season) return null;
  const fileFull = file.combined && file.episode_start === null;
  if (req.kind === "episode" && req.episode !== null) {
    if (fileFull) return "deliver";
    if (file.episode_start === null) return null;
    const end = file.episode_end ?? file.episode_start;
    return file.episode_start <= req.episode && end >= req.episode ? "deliver" : null;
  }
  if (req.kind === "season") return fileFull ? "deliver" : "season_progress";
  return null;
}

export interface SeasonButton {
  season: number;
  available: boolean;
}

/** Seasons 1..N in order: every TMDB-released season plus any season we hold files for. */
export function planSeasonButtons(
  indexedSeasons: number[],
  releasedSeasons: number[],
): SeasonButton[] {
  const indexed = new Set(indexedSeasons.filter((s) => Number.isSafeInteger(s) && s > 0));
  const all = new Set([
    ...indexed,
    ...releasedSeasons.filter((s) => Number.isSafeInteger(s) && s > 0),
  ]);
  return [...all]
    .sort((a, b) => a - b)
    .map((season) => ({ season, available: indexed.has(season) }));
}

export interface EpisodeButton {
  episode: number;
  available: boolean;
}

/**
 * Episode buttons in numeric order: indexed single episodes plus released episodes
 * that are not covered (a combined or ranged file covers its episodes, so those
 * are not offered as requests).
 */
export function planEpisodeButtons(
  indexedEpisodes: number[],
  releasedEpisodes: number[],
  coveredEpisodes: number[],
  fullSeasonFile: boolean,
): EpisodeButton[] {
  const indexed = new Set(indexedEpisodes);
  const covered = new Set(coveredEpisodes);
  const out = new Map<number, EpisodeButton>();
  for (const e of indexed) out.set(e, { episode: e, available: true });
  if (!fullSeasonFile) {
    for (const e of releasedEpisodes)
      if (!out.has(e) && !covered.has(e)) out.set(e, { episode: e, available: false });
  }
  return [...out.values()].sort((a, b) => a.episode - b.episode);
}

/** Request title shown to admins in the existing requests list. */
export function seriesRequestTitle(
  title: string,
  season: number,
  episode: number | null,
  year?: number | null,
): string {
  const s = `S${String(season).padStart(2, "0")}`;
  const tag = episode === null ? `${s} (full season)` : `${s}E${String(episode).padStart(2, "0")}`;
  return `${title}${year ? ` (${year})` : ""} ${tag}`;
}
