/**
 * Group reply tagging.
 *
 * Group mein bot ka har reply us user ko tag karta hai jiski request hai,
 * taaki sab ko pata chale kaunsa jawab kiske liye hai:
 *  - message par reply: Telegram "reply" (user ka message quote hota hai) + naam se mention
 *  - button press par: jo user ne button dabaya uska naam mention
 * Private chat, channels, bots aur anonymous admins par kuch nahi badalta.
 */

export interface MentionUser {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
  is_bot?: boolean;
}

/** Methods whose payload carries `text` (message body). */
const TEXT_SEND = new Set(["sendMessage"]);
/** Methods whose payload carries an optional `caption`. */
const CAPTION_SEND = new Set([
  "sendPhoto",
  "sendVideo",
  "sendDocument",
  "sendAnimation",
  "sendAudio",
  "sendVoice",
]);
/** Sends that can quote the user's message but have no text/caption to tag. */
const REPLY_ONLY_SEND = new Set(["sendSticker", "sendMediaGroup", "copyMessage"]);
const EDIT_TEXT = new Set(["editMessageText"]);
const EDIT_CAPTION = new Set(["editMessageCaption"]);

const TEXT_LIMIT = 4096;
const CAPTION_LIMIT = 1024;

export interface MessageEntityLike {
  type: string;
  offset: number;
  length: number;
  [key: string]: unknown;
}

export type ApiPayload = Record<string, unknown>;

export function isGroupChatType(type: string | undefined | null): boolean {
  return type === "group" || type === "supergroup";
}

export function displayName(u: MentionUser): string {
  const full = [u.first_name, u.last_name].filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
  const name = full || (u.username ? `@${u.username}` : "User");
  return [...name].slice(0, 40).join("");
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeMdV2(s: string): string {
  return s.replace(/[_*[\]()~`>#+\-=|{}.!\\]/g, "\\$&");
}

/** Legacy Markdown has no reliable escaping inside link text, so drop its control chars. */
function safeLegacyMd(s: string): string {
  return s.replace(/[_*`[\]()\\]/g, "").trim() || "User";
}

export function alreadyMentions(text: string, userId: number): boolean {
  return text.includes(`tg://user?id=${userId}`);
}

/**
 * Prefix `body` with a mention of `user`, matching the message's parse mode.
 * Returns null when the prefix would push the message over Telegram's limit.
 */
export function prefixMention(
  body: string,
  parseMode: string | undefined,
  entities: MessageEntityLike[] | undefined,
  user: MentionUser,
  limit: number,
): { body: string; entities?: MessageEntityLike[] } | null {
  const name = displayName(user);
  const mode = (parseMode || "").toLowerCase();
  let prefix: string;
  let visibleLen: number;
  if (mode === "html") {
    prefix = `👤 <a href="tg://user?id=${user.id}">${escapeHtml(name)}</a>\n`;
    visibleLen = `👤 ${name}\n`.length;
  } else if (mode === "markdownv2") {
    prefix = `👤 [${escapeMdV2(name)}](tg://user?id=${user.id})\n`;
    visibleLen = `👤 ${name}\n`.length;
  } else if (mode === "markdown") {
    const n = safeLegacyMd(name);
    prefix = `👤 [${n}](tg://user?id=${user.id})\n`;
    visibleLen = `👤 ${n}\n`.length;
  } else {
    // Plain text: mention via a text_mention entity (offsets are UTF-16, same as JS length).
    prefix = `👤 ${name}\n`;
    visibleLen = prefix.length;
    if (body.length + prefix.length > limit) return null;
    const shift = prefix.length;
    const mentionStart = "👤 ".length;
    const shifted = (entities || []).map((e) => ({ ...e, offset: e.offset + shift }));
    return {
      body: prefix + body,
      entities: [
        {
          type: "text_mention",
          offset: mentionStart,
          length: name.length,
          user: { id: user.id, is_bot: false, first_name: user.first_name || name },
        },
        ...shifted,
      ],
    };
  }
  // Rough limit check on the visible text (markup is stripped by Telegram).
  if (body.length + visibleLen > limit) return null;
  return { body: prefix + body };
}

export interface MentionContext {
  chatId: number;
  user: MentionUser;
  /** The user's own message to quote (message updates only). */
  replyToMessageId?: number;
}

/** Pure payload rewrite used by the API transformer. Returns the payload to send. */
export function tagGroupPayload<P>(method: string, payload: P, mc: MentionContext): P {
  if (!payload || typeof payload !== "object") return payload;
  const input = payload as ApiPayload;
  if (Number(input.chat_id) !== Number(mc.chatId)) return payload; // DM / other chats untouched
  const out: ApiPayload = { ...input };
  const isSend = TEXT_SEND.has(method) || CAPTION_SEND.has(method) || REPLY_ONLY_SEND.has(method);

  if (isSend && mc.replyToMessageId && !out.reply_parameters && !out.reply_to_message_id) {
    out.reply_parameters = { message_id: mc.replyToMessageId, allow_sending_without_reply: true };
  }

  if (TEXT_SEND.has(method) || EDIT_TEXT.has(method)) {
    const text = typeof out.text === "string" ? out.text : "";
    if (text && !alreadyMentions(text, mc.user.id)) {
      const r = prefixMention(
        text,
        out.parse_mode as string | undefined,
        out.entities as MessageEntityLike[] | undefined,
        mc.user,
        TEXT_LIMIT,
      );
      if (r) {
        out.text = r.body;
        if (r.entities) out.entities = r.entities;
      }
    }
  } else if (CAPTION_SEND.has(method) || EDIT_CAPTION.has(method)) {
    const cap = typeof out.caption === "string" ? out.caption : "";
    if (!alreadyMentions(cap, mc.user.id)) {
      const r = prefixMention(
        cap,
        out.parse_mode as string | undefined,
        out.caption_entities as MessageEntityLike[] | undefined,
        mc.user,
        CAPTION_LIMIT,
      );
      if (r) {
        out.caption = r.body.replace(/\n$/, "");
        if (r.entities) out.caption_entities = r.entities;
      }
    }
  }
  return out as P;
}

/** Who/what to tag for this update, or null when tagging doesn't apply. */
export function mentionContextFor(ctx: {
  chat?: { id: number; type?: string } | null;
  from?: MentionUser | null;
  message?: { message_id: number; sender_chat?: unknown } | null;
  callbackQuery?: unknown;
}): MentionContext | null {
  const chat = ctx.chat;
  const from = ctx.from;
  if (!chat || !from || !isGroupChatType(chat.type)) return null;
  if (from.is_bot) return null;
  if (ctx.message?.sender_chat) return null; // anonymous admin / channel posting
  if (ctx.message) return { chatId: chat.id, user: from, replyToMessageId: ctx.message.message_id };
  if (ctx.callbackQuery) return { chatId: chat.id, user: from };
  return null;
}
