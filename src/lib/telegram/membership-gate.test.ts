import { describe, expect, it } from "vitest";
import { buildGateStatus } from "./membership.server";

describe("group gate: only main + backup required", () => {
  it("passes when started + main + backup, even without the channel", () => {
    const st = buildGateStatus(true, true, true, false);
    expect(st.ok).toBe(true);
    expect(st.missing).toEqual([]);
  });

  it("never lists the channel as missing", () => {
    const st = buildGateStatus(true, false, false, false);
    expect(st.missing).toEqual(["main", "backup"]);
    expect(st.missing).not.toContain("channel" as any);
  });

  it("still needs bot start so files can reach the DM", () => {
    const st = buildGateStatus(false, true, true, true);
    expect(st.ok).toBe(false);
    expect(st.missing).toEqual(["start"]);
  });

  it("blocks when backup group is missing", () => {
    expect(buildGateStatus(true, true, false).missing).toEqual(["backup"]);
  });
});
