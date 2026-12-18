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

describe("wrong Telegram video size", () => {
  it("does not trust 360p for a big movie file (bitrate from Telegram duration)", () => {
    const d = detectQuality({
      width: 640,
      height: 360,
      duration: 150 * 60,
      fileSize: 2.32 * GB,
      name: "Chor Nikal Ke Bhaga 2 2026 Hindi",
    });
    expect(d.quality).toBe("1080p");
    expect(d.source).toBe("bitrate");
    expect(d.warning).toContain("640×360");
  });
  it("does not trust 360p for a >1.2 GB movie when no runtime is known", () => {
    const d = detectQuality({ width: 640, height: 360, fileSize: 1.54 * GB, name: "Movie Hindi" });
    expect(d.quality).toBe("1080p");
    expect(d.source).toBe("size");
  });
  it("uses the name tag when Telegram's size is contradicted", () => {
    const d = detectQuality({
      width: 480,
      height: 270,
      duration: 140 * 60,
      fileSize: 2.74 * GB,
      name: "Movie 2026 720p",
    });
    expect(d).toMatchObject({ quality: "720p", source: "name" });
  });
  it("still trusts a real small 360p/480p file", () => {
    expect(
      detectQuality({ width: 640, height: 360, duration: 150 * 60, fileSize: 400 * MB }),
    ).toMatchObject({ quality: "360p", source: "video", confidence: "high" });
    expect(
      detectQuality({ width: 854, height: 480, duration: 140 * 60, fileSize: 900 * MB }),
    ).toMatchObject({ quality: "480p", source: "video" });
    expect(
      detectQuality({ width: 1920, height: 1080, duration: 150 * 60, fileSize: 700 * MB }).quality,
    ).toBe("1080p");
  });
  it("does not judge series files by size alone", () => {
    const d = detectUploadQuality({
      width: 640,
      height: 360,
      fileSize: 1.5 * GB,
      name: "Show S01 Combined",
    });
    expect(d).toMatchObject({ quality: "360p", source: "video" });
  });
  it("fixes the 797 MB / 360p case by bitrate", () => {
    const d = detectQuality({ width: 640, height: 360, duration: 140 * 60, fileSize: 797 * MB });
    expect(d).toMatchObject({ quality: "720p", source: "bitrate" });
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
    expect(bot).toContain('"video_low"');
  });
  it("storage-channel auto-index uses the same detector", () => {
    expect(idx).toContain("detectUploadQuality(");
    expect(idx).toContain("width: msg.video.width ?? null");
  });
});
