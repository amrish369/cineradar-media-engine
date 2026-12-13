import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  detectQuality,
  detectUploadQuality,
  qualityFromBitrate,
  qualityFromName,
  qualityFromResolution,
} from "./quality-detect";

const MB = 1024 * 1024;
const GB = 1024 * MB;

describe("real video resolution", () => {
  it("maps Telegram width × height to quality, cinemascope and portrait included", () => {
    expect(qualityFromResolution(3840, 1600)).toBe("4K");
    expect(qualityFromResolution(1920, 800)).toBe("1080p");
    expect(qualityFromResolution(1280, 534)).toBe("720p");
    expect(qualityFromResolution(854, 480)).toBe("480p");
    expect(qualityFromResolution(640, 360)).toBe("360p");
    expect(qualityFromResolution(1080, 1920)).toBe("1080p");
    expect(qualityFromResolution(0, 0)).toBeNull();
  });
  it("wins over a wrong name tag", () => {
    const d = detectQuality({ width: 854, height: 480, name: "Movie 2024 1080p" });
    expect(d).toMatchObject({ quality: "480p", source: "video", confidence: "high" });
  });
});

describe("name tag", () => {
  it("reads quality tags but not release-group words", () => {
    expect(qualityFromName("War 2019 2160p")).toBe("4K");
    expect(qualityFromName("Kalki 4K UHD")).toBe("4K");
    expect(qualityFromName("Panchayat DS4K SDR")).toBeNull();
    expect(qualityFromName("Movie AV1 OPUS")).toBeNull();
  });
  it("warns when the size/runtime looks very different", () => {
    const d = detectQuality({ name: "Movie 1080p", fileSize: 300 * MB, runtimeMinutes: 150 });
    expect(d.quality).toBe("1080p");
    expect(d.warning).toContain("480p");
  });
});

describe("size ÷ runtime", () => {
  it("is codec aware", () => {
    expect(qualityFromBitrate(9.6, "Movie x264")).toBe("720p");
    expect(qualityFromBitrate(9.6, "Movie HEVC")).toBe("1080p");
  });
  it("uses Telegram duration before TMDB runtime", () => {
    const d = detectQuality({ fileSize: 1.4 * GB, duration: 60 * 60, runtimeMinutes: 150 });
    expect(d.source).toBe("bitrate");
    expect(d.mbPerMin).toBeCloseTo(23.9, 1);
  });
  it("counts episodes in combined season files", () => {
    const d = detectUploadQuality({
      name: "Panchayat (2020) S03 [E01 E04] COMBiNED x264",
      fileSize: 2 * GB,
      runtimeMinutes: 35,
    });
    expect(d).toMatchObject({ quality: "1080p", source: "bitrate" });
  });
  it("does not guess a combined file with an unknown episode count", () => {
    expect(
      detectUploadQuality({ name: "Mirzapur S01 Combined", fileSize: 6 * GB, runtimeMinutes: 50 })
        .quality,
    ).toBeNull();
  });
  it("small HEVC episode is not mistaken for 480p", () => {
    const d = detectUploadQuality({
      name: "Mirzapur S01E05 x265",
      fileSize: 350 * MB,
      runtimeMinutes: 50,
    });
    expect(d.quality).toBe("1080p");
  });
  it("falls back to size only for movies, never for series episodes", () => {
    expect(detectUploadQuality({ name: "Baaghi 3", fileSize: 1.2 * GB })).toMatchObject({
      quality: "720p",
      source: "size",
      confidence: "low",
    });
    expect(detectUploadQuality({ name: "Show S01E02", fileSize: 900 * MB }).quality).toBeNull();
  });
});

describe("wiring", () => {
  const bot = readFileSync(new URL("./bot.server.ts", import.meta.url), "utf8");
  const idx = readFileSync(new URL("./autoindex.server.ts", import.meta.url), "utf8");
  it("admin upload passes Telegram width/height/duration and redoes estimates with TMDB runtime", () => {
    expect(bot).toContain("width: msg.video?.width ?? null");
    expect(bot).toContain("runtimeMinutes: verified?.runtime ?? null");
    expect(bot).toContain('pend.quality_source = "manual"');
  });
  it("storage-channel auto-index uses the same detector", () => {
    expect(idx).toContain("detectUploadQuality(");
    expect(idx).toContain("width: msg.video.width ?? null");
  });
});
