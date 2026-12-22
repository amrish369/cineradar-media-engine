import { describe, expect, it } from "vitest";
import { downloadIdentity, istDay, searchKey } from "./insights";

describe("insights helpers", () => {
  it("normalises search text", () => {
    expect(searchKey("Pushpa 3 (2026) Hindi!!")).toBe("pushpa 3 hindi");
    expect(searchKey("  KGF   2  ")).toBe("kgf 2");
  });

  it("uses India days", () => {
    expect(istDay(new Date("2026-12-17T19:00:00Z"))).toBe("2026-12-18");
    expect(istDay(new Date("2026-12-17T18:00:00Z"))).toBe("2026-12-17");
  });

  it("counts series episodes under the show name", () => {
    const a = downloadIdentity({ title: "Panchayat S03E01 720p", media_type: "tv" });
    const b = downloadIdentity({ title: "Panchayat S03E02 1080p", media_type: "tv" });
    expect(a.media_type).toBe("series");
    expect(a.title_key).toBe(b.title_key);
    const m = downloadIdentity({ title: "Dangal", year: 2016 });
    expect(m).toEqual({
      title: "Dangal (2016)",
      title_key: "movie:dangal:2016",
      media_type: "movie",
    });
  });
});
