import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { allowedInDiscussionGroup, isDiscussionChat } from "./discussion-post";

describe("discussion group silence", () => {
  it("matches only the configured discussion group", () => {
    expect(isDiscussionChat(-1001234, -1001234)).toBe(true);
    expect(isDiscussionChat("-1001234", -1001234)).toBe(true);
    expect(isDiscussionChat(-1009999, -1001234)).toBe(false);
    expect(isDiscussionChat(-1001234, null)).toBe(false);
    expect(isDiscussionChat(undefined, -1001234)).toBe(false);
  });

  it("lets only an admin's /setdiscussiongroup through", () => {
    expect(allowedInDiscussionGroup("/setdiscussiongroup", true)).toBe(true);
    expect(allowedInDiscussionGroup("/setdiscussiongroup@Cinedbot https://t.me/x", true)).toBe(
      true,
    );
    expect(allowedInDiscussionGroup("/setdiscussiongroup", false)).toBe(false);
    expect(allowedInDiscussionGroup("/start", true)).toBe(false);
    expect(allowedInDiscussionGroup("/help", false)).toBe(false);
    expect(allowedInDiscussionGroup("Jailer 2", true)).toBe(false);
    expect(allowedInDiscussionGroup("/setdiscussiongroupx", true)).toBe(false);
    expect(allowedInDiscussionGroup(undefined, true)).toBe(false);
  });

  it("guard runs before auto-delete, ban, force-join, commands and welcome handlers", () => {
    const src = readFileSync(new URL("./bot.server.ts", import.meta.url), "utf8");
    const guard = src.indexOf("isDiscussionChat(ctx.chat?.id, discussionId)");
    expect(guard).toBeGreaterThan(0);
    for (const later of [
      "// Incoming messages (user + admin, private + group) bhi delete queue me.",
      'await ctx.reply("🚫 You are banned.")',
      "pehle ye poora karo",
      'bot.command("start"',
      'bot.on("message:new_chat_members"',
      'bot.on("my_chat_member"',
      'bot.on("message", async',
      'bot.on("callback_query:data"',
    ]) {
      const at = src.indexOf(later);
      expect(at, later).toBeGreaterThan(guard);
    }
  });
});
