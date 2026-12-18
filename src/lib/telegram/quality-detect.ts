import { uploadIdentity } from "./smart-parse.server";

/**
 * Quality detection for uploads. Admin rule: the file size decides, for movies and series alike:
 *   ≤ 450 MB → 360p · ≤ 850 MB → 480p · ≤ 1800 MB → 720p · ≤ 2800 MB → 1080p · above → 4K
 * (MB = 1024 × 1024 bytes, the same unit the bot shows.) Telegram's width × height, the name tag
 * and size ÷ runtime are used only when a file has no size. An admin's manual quality pick still wins.
 */

export type DetectedQuality = "360p" | "480p" | "540p" | "720p" | "1080p" | "1440p" | "4K";

export interface QualityEvidence {
  width?: number | null;
  height?: number | null;
  /** Video duration in seconds (Telegram `video.duration`). */
  duration?: number | null;
  fileSize?: number | null;
  /** File name / caption / admin-typed name. */
  name?: string | null;
  /** TMDB runtime in minutes (per episode for series). */
  runtimeMinutes?: number | null;
  isSeries?: boolean;
  /** Episodes inside the file (combined season files). */
  episodes?: number | null;
  /** Combined/full-season file: runtime × 1 would be wrong when the episode count is unknown. */
  combined?: boolean;
}

export interface QualityDetection {
  quality: DetectedQuality | null;
  source: "video" | "name" | "bitrate" | "size" | null;
  confidence: "high" | "medium" | "low";
  /** MB per minute used for the estimate, when runtime was known. */
  mbPerMin?: number;
  /** Human note when the name and the size/runtime disagree a lot. */
  warning?: string;
}

/** Real resolution → quality. Uses width too, so 1920×800 (cinemascope) is still 1080p. */
export function qualityFromResolution(
  width?: number | null,
  height?: number | null,
): DetectedQuality | null {
  const w = Number(width) || 0;
  const h = Number(height) || 0;
  if (w <= 0 && h <= 0) return null;
  // Portrait video: swap so the long side is width.
  const [W, H] = w >= h ? [w, h] : [h, w];
  const score = Math.max(H, Math.round((W * 9) / 16));
  if (score >= 1800) return "4K";
  if (score >= 1300) return "1440p";
  if (score >= 900) return "1080p";
  if (score >= 650) return "720p";
  if (score >= 520) return "540p";
  if (score >= 400) return "480p";
  return "360p";
}

/** Quality tag written in a name ("Movie 2024 1080p", "2160p", "4K UHD"). DS4K/AV1 tags are not tags. */
export function qualityFromName(name?: string | null): DetectedQuality | null {
  const s = (name || "").toLowerCase();
  if (!s) return null;
  if (/2160p|(?<![a-z0-9])4k(?![a-z0-9])|(?<![a-z0-9])uhd(?![a-z0-9])/.test(s)) return "4K";
  if (/1440p/.test(s)) return "1440p";
  if (/1080p|(?<![a-z0-9])fhd(?![a-z0-9])/.test(s)) return "1080p";
  if (/720p/.test(s)) return "720p";
  if (/540p/.test(s)) return "540p";
  if (/480p/.test(s)) return "480p";
  if (/360p|240p/.test(s)) return "360p";
  return null;
}

function efficientCodec(name?: string | null): boolean {
  return /(x265|h\.?265|hevc|av1|10\s?bit)/i.test(name || "");
}

/** MB-per-minute limits: below the first → 480p, then 720p, 1080p, above the last → 4K. */
const H264_LIMITS = [4.5, 10, 28];
const HEVC_LIMITS = [2.6, 6, 20];

export function qualityFromBitrate(mbPerMin: number, name?: string | null): DetectedQuality | null {
  if (!Number.isFinite(mbPerMin) || mbPerMin <= 0) return null;
  const [a, b, c] = efficientCodec(name) ? HEVC_LIMITS : H264_LIMITS;
  if (mbPerMin < a) return "480p";
  if (mbPerMin < b) return "720p";
  if (mbPerMin < c) return "1080p";
  return "4K";
}

/** Size table (upper limit in MB, inclusive) → quality. */
export const SIZE_QUALITY_LIMITS_MB: ReadonlyArray<readonly [number, DetectedQuality]> = [
  [450, "360p"],
  [850, "480p"],
  [1800, "720p"],
  [2800, "1080p"],
];

/** Quality from file size alone, using the admin's size table. */
export function qualityFromSizeOnly(bytes?: number | null): DetectedQuality | null {
  if (!bytes || bytes <= 0) return null;
  const mb = bytes / (1024 * 1024);
  for (const [limit, quality] of SIZE_QUALITY_LIMITS_MB) if (mb <= limit) return quality;
  return "4K";
}

/** Minutes of video in the file: Telegram duration first, else TMDB runtime × episodes. */
export function videoMinutes(e: QualityEvidence): number | null {
  if (e.duration && e.duration > 60) return e.duration / 60;
  const runtime = Number(e.runtimeMinutes) || 0;
  if (e.combined && !(Number(e.episodes) > 0)) return null;
  if (runtime > 0) return runtime * (e.isSeries ? Math.max(1, Number(e.episodes) || 1) : 1);
  return null;
}

export function detectQuality(e: QualityEvidence): QualityDetection {
  // The size table always decides when Telegram gives a file size.
  const bySize = qualityFromSizeOnly(e.fileSize);
  if (bySize) return { quality: bySize, source: "size", confidence: "medium" };

  // No size (rare): real resolution → name tag → size ÷ runtime.
  const byVideo = qualityFromResolution(e.width, e.height);
  if (byVideo) return { quality: byVideo, source: "video", confidence: "high" };
  const byName = qualityFromName(e.name);
  if (byName) return { quality: byName, source: "name", confidence: "medium" };
  return { quality: null, source: null, confidence: "low" };
}

export function detectionLabel(d: QualityDetection): string {
  if (!d.quality) return "detect nahi hui";
  const how =
    d.source === "video"
      ? "video resolution se"
      : d.source === "name"
        ? "file naam se"
        : d.source === "bitrate"
          ? `size ÷ runtime se (${d.mbPerMin} MB/min)`
          : "file size se";
  return `${d.quality} · ${how}`;
}

/** Episode count of a parsed series file ("S03E01-E04 Combined" → 4). */
export function episodeCount(start?: number | null, end?: number | null): number | null {
  if (!start) return null;
  if (!end || end < start) return 1;
  return end - start + 1;
}

/** detectQuality with series/combined/episode count read from the name ("Show S03E01-E04 Combined"). */
export function detectUploadQuality(
  e: Omit<QualityEvidence, "isSeries" | "episodes" | "combined">,
): QualityDetection {
  const name = e.name || "";
  const ident = uploadIdentity(name);
  // "S03 [E01 E04] COMBiNED" → 4 episodes, even where the name parser saw only E01.
  const range = /\bE(\d{1,3})\b[^\dE]{1,6}E?(\d{1,3})\b/i.exec(name);
  let start = ident.episode_start;
  let end = ident.episode_end;
  if (range && Number(range[2]) > Number(range[1])) {
    start = Number(range[1]);
    end = Number(range[2]);
  }
  const combinedWord = /\b(combined|complete|full\s*season|all\s*episodes?|batch)\b/i.test(name);
  const isCombined = ident.combined || combinedWord || (!!end && !!start && end > start);
  const single = start && !isCombined ? 1 : null;
  return detectQuality({
    ...e,
    isSeries: ident.isSeries,
    combined: ident.isSeries && (isCombined || (!start && ident.season !== null)),
    episodes: single ?? (isCombined && end === start ? null : episodeCount(start, end)),
  });
}
