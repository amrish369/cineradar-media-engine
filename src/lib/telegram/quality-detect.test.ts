import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  detectQuality,
  detectUploadQuality,
  qualityFromSizeOnly,
  qualityFromName,
  qualityFromResolution,
} from "./quality-detect";
import { readBotSource } from "./bot/read-source.testing";

const MB = 1024 * 1024;
const GB = 1024 * MB;

describe("size table decides", () => {
  it("maps sizes to the admin table, boundaries included", () => {
    expect(qualityFromSizeOnly(1 * MB)).toBe("360p");
    expect(qualityFromSizeOnly(450 * MB)).toBe("360p");
    expect(qualityFromSizeOnly(451 * MB)).toBe("480p");
    expect(qualityFromSizeOnly(850 * MB)).toBe("480p");
    expect(qualityFromSizeOnly(851 * MB)).toBe("720p");
    expect(qualityFromSizeOnly(1800 * MB)).toBe("720p");
    expect(qualityFromSizeOnly(1801 * MB)).toBe("1080p");
    expect(qualityFromSizeOnly(2800 * MB)).toBe("1080p");
    expect(qualityFromSizeOnly(2801 * MB)).toBe("4K");
    expect(qualityFromSizeOnly(0)).toBeNull();
    expect(qualityFromSizeOnly(null)).toBeNull();
  });
  it("fixes the screenshot files (Telegram said 360p)", () => {
    const at = (gb: number) =>
      detectQuality({
        width: 640,
        height: 360,
        duration: 150 * 60,
        fileSize: gb * GB,
        name: "Chor Nikal Ke Bhaga 2 2026 Hindi",
      }).quality;
    expect(at(2.32)).toBe("1080p");
    expect(at(797 / 1024)).toBe("480p");
    expect(at(3.27)).toBe("4K");
    expect(at(2.74)).toBe("4K"); // 2.74 GB = 2806 MB > 2800
    expect(at(1.54)).toBe("720p");
  });
  it("ignores Telegram resolution and the name tag when a size exists", () => {
    expect(
      detectQuality({ width: 1920, height: 1080, fileSize: 700 * MB, name: "Movie 1080p" }),
    ).toMatchObject({ quality: "480p", source: "size" });
  });
  it("applies to series episodes and combined files too", () => {
    expect(detectUploadQuality({ name: "Mirzapur S01E05 x265", fileSize: 350 * MB }).quality).toBe(
      "360p",
    );
    expect(detectUploadQuality({ name: "Mirzapur S01 Combined", fileSize: 6 * GB }).quality).toBe(
      "4K",
    );
  });
  it("falls back to resolution, then name tag, when there is no size", () => {
    expect(detectQuality({ width: 1280, height: 720 })).toMatchObject({
      quality: "720p",
      source: "video",
    });
    expect(detectQuality({ name: "War 2019 2160p" })).toMatchObject({
      quality: "4K",
      source: "name",
    });
    expect(detectQuality({}).quality).toBeNull();
  });
});

describe("helpers", () => {
  it("maps Telegram width × height, cinemascope and portrait included", () => {
    expect(qualityFromResolution(3840, 1600)).toBe("4K");
    expect(qualityFromResolution(1920, 800)).toBe("1080p");
    expect(qualityFromResolution(640, 360)).toBe("360p");
    expect(qualityFromResolution(1080, 1920)).toBe("1080p");
    expect(qualityFromResolution(0, 0)).toBeNull();
  });
  it("reads quality tags but not release-group words", () => {
    expect(qualityFromName("Kalki 4K UHD")).toBe("4K");
    expect(qualityFromName("Panchayat DS4K SDR")).toBeNull();
  });
});

describe("wiring", () => {
  const bot = readBotSource();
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
