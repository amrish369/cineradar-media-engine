import { describe, expect, it } from "vitest";
import { allowedInDiscussionGroup, isDiscussionChat } from "./discussion-post";
import { readBotOrder, readBotSource } from "./bot/read-source.testing";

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
    expect(readBotSource()).toContain("isDiscussionChat(ctx.chat?.id, discussionId)");
    const order = readBotOrder();
    const guard = order.indexOf("registerDiscussionGuard");
    expect(guard).toBeGreaterThan(-1);
    for (const later of [
      "registerAutoDeleteIncoming",
      "registerAccessGate",
      "registerStartCommand",
      "registerGroupEvents",
      "registerMessageHandler",
      "registerCallbackHandler",
    ]) {
      expect(order.indexOf(later), later).toBeGreaterThan(guard);
    }
    // Everything a user can trigger is registered after the guard; only passive steps come before.
    expect(order.slice(0, guard)).toEqual([
      "registerAutoDeleteOutgoing",
      "registerGroupMention",
      "registerSettingsLoader",
    ]);
  });
});
