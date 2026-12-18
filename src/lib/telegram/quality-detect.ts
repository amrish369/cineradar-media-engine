import { uploadIdentity } from "./smart-parse.server";

/**
 * Quality detection for uploads, strongest evidence first:
 *  1. The real picture size Telegram reports for a video (width × height) — exact, like MediaInfo/ffprobe.
 *  2. A quality tag in the file name ("1080p", "2160p", "4K").
 *  3. Bitrate: file size ÷ runtime (Telegram video duration, else TMDB runtime), codec-aware (HEVC/AV1 are smaller).
 *  4. Last resort for movies only: file size alone.
 * A low picture size (≤540p) that the file size clearly contradicts is treated as wrong metadata
 * (see lowQualityContradiction) and the next evidence is used instead.
 * Documents (.mkv sent as file) carry no width/height in Telegram, and a Cloudflare bot cannot download
 * files over 20 MB, so for those the bitrate estimate is the best available evidence.
 */

export type DetectedQuality = "360p" | "480p" | "540p" | "720p" | "1080p" | "1440p" | "4K";
const LADDER: DetectedQuality[] = ["360p", "480p", "540p", "720p", "1080p", "1440p", "4K"];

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

/** Old size-only rule, kept as the last resort for full movies. */
export function qualityFromSizeOnly(bytes?: number | null): DetectedQuality | null {
  if (!bytes || bytes <= 0) return null;
  const mb = bytes / (1024 * 1024);
  if (mb < 1) return null;
  if (mb <= 800) return "480p";
  if (mb <= 1331) return "720p";
  if (mb <= 2560) return "1080p";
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

/** Biggest movie file that is still believable at this quality when no runtime is known (MiB). */
const MAX_PLAUSIBLE_MOVIE_MB: Partial<Record<DetectedQuality, number>> = {
  "360p": 1200,
  "480p": 1600,
  "540p": 2000,
};

/**
 * Telegram's width × height is whatever the uploader's app wrote into the video attributes; re-uploads
 * and some tools write a thumbnail-like size (e.g. 640×360) for a full HD file. A low picture size that
 * the file size clearly contradicts is a metadata error, not the real resolution.
 * Returns the reason when `quality` is not believable for this file, else null.
 */
export function lowQualityContradiction(
  quality: DetectedQuality,
  e: QualityEvidence,
): string | null {
  const rung = LADDER.indexOf(quality);
  if (rung < 0 || rung >= LADDER.indexOf("720p")) return null;
  const mb = e.fileSize && e.fileSize > 0 ? e.fileSize / (1024 * 1024) : 0;
  if (!mb) return null;
  const minutes = videoMinutes(e);
  if (minutes) {
    const mbPerMin = mb / minutes;
    const byRate = qualityFromBitrate(mbPerMin, e.name);
    // 360p must look like 720p+ by bitrate; 480p/540p must look like 1080p+ (a rich 480p encode is normal).
    const needs = quality === "360p" ? "720p" : "1080p";
    if (byRate && LADDER.indexOf(byRate) >= LADDER.indexOf(needs)) {
      return `${Math.round(mbPerMin * 10) / 10} MB/min ${quality} ke liye bahut zyada hai`;
    }
    return null;
  }
  const limit = MAX_PLAUSIBLE_MOVIE_MB[quality];
  if (!e.isSeries && limit && mb > limit) return `${fmtMb(mb)} ki file ${quality} nahi ho sakti`;
  return null;
}

function fmtMb(mb: number): string {
  return mb >= 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${Math.round(mb)} MB`;
}

export function detectQuality(e: QualityEvidence): QualityDetection {
  const byVideo = qualityFromResolution(e.width, e.height);
  let videoDoubt: string | null = null;
  if (byVideo) {
    videoDoubt = lowQualityContradiction(byVideo, e);
    if (!videoDoubt) return { quality: byVideo, source: "video", confidence: "high" };
  }
  const withDoubt = (d: QualityDetection): QualityDetection =>
    videoDoubt && byVideo
      ? {
          ...d,
          warning:
            `Telegram ne video size ${Number(e.width) || 0}×${Number(e.height) || 0} (${byVideo}) bataya, ` +
            `par ${videoDoubt}, isliye ${d.quality ?? byVideo} maana.` +
            (d.warning ? ` ${d.warning}` : ""),
        }
      : d;

  const minutes = videoMinutes(e);
  const mb = e.fileSize && e.fileSize > 0 ? e.fileSize / (1024 * 1024) : 0;
  const mbPerMin = minutes && mb ? Math.round((mb / minutes) * 10) / 10 : undefined;
  const byRate = mbPerMin !== undefined ? qualityFromBitrate(mbPerMin, e.name) : null;

  const byName = qualityFromName(e.name);
  if (byName) {
    const out: QualityDetection = {
      quality: byName,
      source: "name",
      confidence: "medium",
      mbPerMin,
    };
    if (byRate && Math.abs(LADDER.indexOf(byRate) - LADDER.indexOf(byName)) >= 2) {
      out.warning = `Naam mein ${byName} likha hai, par size/runtime ke hisaab se yeh ~${byRate} jaisi file lagti hai.`;
    }
    return withDoubt(out);
  }
  if (byRate)
    return withDoubt({ quality: byRate, source: "bitrate", confidence: "medium", mbPerMin });

  // Series episodes vary too much in length for a size-only guess.
  if (!e.isSeries) {
    const bySize = qualityFromSizeOnly(e.fileSize);
    if (bySize) return withDoubt({ quality: bySize, source: "size", confidence: "low" });
  }
  if (byVideo) return withDoubt({ quality: byVideo, source: "video", confidence: "low" });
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
          : "sirf size se (andaaza)";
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
