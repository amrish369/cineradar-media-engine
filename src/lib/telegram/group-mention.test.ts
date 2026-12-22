/* eslint-disable @typescript-eslint/no-explicit-any -- Telegram payload fixtures */
import { describe, expect, it } from "vitest";
import { mentionContextFor, tagGroupPayload, displayName } from "./group-mention";

const user = { id: 42, first_name: "Rahul", last_name: "Kumar", username: "rk" };
const group = { id: -100123, type: "supergroup" };

describe("mentionContextFor", () => {
  it("tags the sender of a group message and quotes it", () => {
    expect(mentionContextFor({ chat: group, from: user, message: { message_id: 7 } })).toEqual({
      chatId: -100123,
      user,
      replyToMessageId: 7,
    });
  });
  it("tags the user who pressed a button in a group", () => {
    expect(mentionContextFor({ chat: group, from: user, callbackQuery: {} })).toEqual({
      chatId: -100123,
      user,
    });
  });
  it("skips private chats, bots and anonymous admins", () => {
    expect(
      mentionContextFor({
        chat: { id: 42, type: "private" },
        from: user,
        message: { message_id: 1 },
      }),
    ).toBeNull();
    expect(
      mentionContextFor({
        chat: group,
        from: { ...user, is_bot: true },
        message: { message_id: 1 },
      }),
    ).toBeNull();
    expect(
      mentionContextFor({
        chat: group,
        from: user,
        message: { message_id: 1, sender_chat: { id: -1 } },
      }),
    ).toBeNull();
  });
});

describe("tagGroupPayload", () => {
  const mc = { chatId: -100123, user, replyToMessageId: 7 };

  it("adds reply + Markdown mention to a group search reply", () => {
    const out: any = tagGroupPayload(
      "sendMessage",
      { chat_id: -100123, text: "🎬 *Results*", parse_mode: "Markdown" },
      mc,
    );
    expect(out.text).toBe("👤 [Rahul Kumar](tg://user?id=42)\n🎬 *Results*");
    expect(out.reply_parameters).toEqual({ message_id: 7, allow_sending_without_reply: true });
  });

  it("uses an HTML link in HTML messages, escaping the name", () => {
    const out: any = tagGroupPayload(
      "sendMessage",
      { chat_id: -100123, text: "<b>Hi</b>", parse_mode: "HTML" },
      { ...mc, user: { id: 5, first_name: "A<b>" } },
    );
    expect(out.text).toBe('👤 <a href="tg://user?id=5">A&lt;b&gt;</a>\n<b>Hi</b>');
  });

  it("escapes MarkdownV2 names", () => {
    const out: any = tagGroupPayload(
      "sendMessage",
      { chat_id: -100123, text: "x", parse_mode: "MarkdownV2" },
      { ...mc, user: { id: 5, first_name: "Mr.X" } },
    );
    expect(out.text).toBe("👤 [Mr\\.X](tg://user?id=5)\nx");
  });

  it("uses a text_mention entity for plain text and shifts existing entities", () => {
    const out: any = tagGroupPayload(
      "sendMessage",
      { chat_id: -100123, text: "hello", entities: [{ type: "bold", offset: 0, length: 5 }] },
      mc,
    );
    expect(out.text).toBe("👤 Rahul Kumar\nhello");
    expect(out.entities[0]).toMatchObject({
      type: "text_mention",
      offset: 3,
      length: 11,
      user: { id: 42 },
    });
    expect(out.entities[1]).toEqual({ type: "bold", offset: 15, length: 5 });
  });

  it("tags photo captions, even empty ones", () => {
    const out: any = tagGroupPayload(
      "sendPhoto",
      { chat_id: -100123, photo: "p", parse_mode: "Markdown" },
      mc,
    );
    expect(out.caption).toBe("👤 [Rahul Kumar](tg://user?id=42)");
    expect(out.reply_parameters.message_id).toBe(7);
  });

  it("tags button-press edits without adding a reply", () => {
    const out: any = tagGroupPayload(
      "editMessageText",
      { chat_id: -100123, message_id: 9, text: "Page 2", parse_mode: "Markdown" },
      { chatId: -100123, user },
    );
    expect(out.text.startsWith("👤 [Rahul Kumar](tg://user?id=42)\n")).toBe(true);
    expect(out.reply_parameters).toBeUndefined();
  });

  it("never touches DMs (files sent privately) or other chats", () => {
    const p = { chat_id: 42, text: "file" };
    expect(tagGroupPayload<any>("sendMessage", p, mc)).toBe(p);
  });

  it("does not double-tag or override an explicit reply", () => {
    const p = {
      chat_id: -100123,
      text: "[R](tg://user?id=42) hi",
      parse_mode: "Markdown",
      reply_parameters: { message_id: 3 },
    };
    const out = tagGroupPayload<any>("sendMessage", p, mc);
    expect(out.text).toBe(p.text);
    expect(out.reply_parameters).toEqual({ message_id: 3 });
  });

  it("skips the mention when the message is already at Telegram's limit", () => {
    const text = "a".repeat(4096);
    const out = tagGroupPayload<any>("sendMessage", { chat_id: -100123, text }, mc);
    expect(out.text).toBe(text);
    expect(out.reply_parameters.message_id).toBe(7);
  });

  it("falls back to username or 'User' for the visible name", () => {
    expect(displayName({ id: 1, username: "abc" })).toBe("@abc");
    expect(displayName({ id: 1 })).toBe("User");
  });
});

describe("grammY wiring", () => {
  it("tags ctx.reply in a group but leaves the bot's DM sends alone", async () => {
    const { Bot } = await import("grammy");
    const sent: { method: string; payload: any }[] = [];
    const bot = new Bot("1:x", {
      botInfo: { id: 1, is_bot: true, first_name: "B", username: "b" } as any,
    });
    bot.api.config.use(async (_prev, method, payload) => {
      sent.push({ method, payload });
      return { ok: true, result: { message_id: 99 } } as any;
    });
    bot.use(async (ctx, next) => {
      const mc = mentionContextFor(ctx as any);
      if (mc)
        ctx.api.config.use((prev, m, p, s) => prev(m, tagGroupPayload(m as string, p, mc), s));
      await next();
    });
    bot.on("message", async (ctx) => {
      await ctx.reply("Results", { parse_mode: "Markdown" });
      await ctx.api.sendMessage(42, "file in DM");
    });
    await bot.handleUpdate({
      update_id: 1,
      message: {
        message_id: 7,
        date: 0,
        chat: { id: -100123, type: "supergroup", title: "G" },
        from: { id: 42, is_bot: false, first_name: "Rahul" },
        text: "pushpa",
      },
    } as any);
    expect(sent[0].payload.text).toBe("👤 [Rahul](tg://user?id=42)\nResults");
    expect(sent[0].payload.reply_parameters.message_id).toBe(7);
    expect(sent[1].payload.text).toBe("file in DM");
    // A later update must not inherit the previous user's tag.
    await bot.handleUpdate({
      update_id: 2,
      message: {
        message_id: 8,
        date: 0,
        chat: { id: 42, type: "private", first_name: "Rahul" },
        from: { id: 42, is_bot: false, first_name: "Rahul" },
        text: "hi",
      },
    } as any);
    expect(sent[2].payload.text).toBe("Results");
  });
});
