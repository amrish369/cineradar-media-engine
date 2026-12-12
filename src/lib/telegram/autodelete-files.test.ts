import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Files sent to users must go through the auto-delete transformer. keepMsg()
// marks a chat as "permanent" and skips auto-delete, so it must never wrap a
// file delivery.
describe("auto-delete covers delivered files", () => {
  const src = readFileSync(new URL("./bot.server.ts", import.meta.url), "utf8");

  it("never wraps sendMovieFile in keepMsg", () => {
    expect(src).not.toMatch(/keepMsg\([^)]*\)\s*=>\s*sendMovieFile/);
    expect(src).not.toMatch(/keepMsg\([^,]+,\s*\(\)\s*=>\s*sendMovieFile/);
  });

  it("still queues copyMessage / sendVideo / sendDocument for deletion", () => {
    for (const m of ["copyMessage", "sendVideo", "sendDocument"]) {
      expect(src).toContain(`"${m}"`);
    }
  });
});
