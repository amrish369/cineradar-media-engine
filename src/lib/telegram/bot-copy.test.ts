import { describe, expect, it } from "vitest";
import {
  adminHelpText,
  chatDeleteNotice,
  fileDeleteNotice,
  formatDeleteAfter,
  joinChecklist,
  joinPromptText,
  mdSafe,
  userHelpText,
  welcomeText,
  withDeleteNotice,
} from "./bot-copy";
import { escapeMarkdown, escapeMarkdownV2 } from "./bot/shared/text.server";
import { readBotSource } from "./bot/read-source.testing";

const on = (sec: number) => ({ autodelete_status: true, autodelete_timer: sec });
const off = { autodelete_status: false, autodelete_timer: 300 };

describe("delete timer wording", () => {
  it("formats seconds, minutes and hours", () => {
    expect(formatDeleteAfter(10)).toBe("10 second");
    expect(formatDeleteAfter(60)).toBe("1 minute");
    expect(formatDeleteAfter(300)).toBe("5 minute");
    expect(formatDeleteAfter(7200)).toBe("2 ghante");
  });
  it("uses the Settings timer, and says nothing when auto-delete is off", () => {
    expect(fileDeleteNotice(on(300))).toContain("5 minute baad");
    expect(fileDeleteNotice(off)).toBe("");
    expect(chatDeleteNotice(off)).toBe("");
    expect(withDeleteNotice("HEAD", off)).toBe("HEAD");
    expect(withDeleteNotice("HEAD", on(120))).toContain("2 minute");
  });
  it("normal download caption no longer claims the file stays", () => {
    const src = readBotSource();
    expect(src).not.toContain("File aapke chat mein rahegi");
    expect(src).not.toContain("Auto-delete in 5 min");
  });
});

describe("join prompt", () => {
  it("shows exactly which group is missing", () => {
    const t = joinChecklist(["backup"]);
    expect(t).toContain("✅ Main group — joined");
    expect(t).toContain("❌ Backup group — join nahi kiya");
  });
  it("falls back to both required when state is unknown", () => {
    expect(joinChecklist()).toMatch(/Main group — join karna zaroori[\s\S]*Backup group/);
  });
  it("prompt mentions Verify", () => {
    expect(joinPromptText(["main", "backup"])).toContain("Verify");
  });
});

describe("help & welcome", () => {
  it("user help has no admin commands", () => {
    const h = userHelpText(on(300));
    expect(h).not.toContain("/ban");
    expect(h).not.toContain("/broadcast");
    expect(h).toContain("/myrequests");
    expect(h).toContain("Main aur Backup");
    expect(adminHelpText()).toContain("/broadcast");
  });
  it("help command adds admin section only for admins", () => {
    const src = readBotSource();
    expect(src).toMatch(/if \(isAdmin\(ctx\.from\?\.id\)\) helpText \+= /);
  });
  it("welcome is safe for names with Markdown characters", () => {
    const w = welcomeText("a_b*c", on(300), false);
    expect(w).toContain("a b c");
    expect(w).toContain("5 minute");
    expect(w).not.toContain("Movie App");
    expect(welcomeText("X", off, true)).toContain("Movie App");
  });
});

describe("markdown escaping", () => {
  it("legacy escape leaves - . ( ) alone", () => {
    expect(escapeMarkdown("Spider-Man (2002).")).toBe("Spider-Man (2002).");
    expect(escapeMarkdown("a_b*c")).toBe("a\\_b\\*c");
    expect(escapeMarkdownV2("a.b")).toBe("a\\.b");
    expect(mdSafe(" [Hindi]_x ")).toBe("Hindi x");
  });
});
