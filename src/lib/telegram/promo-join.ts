/* eslint-disable @typescript-eslint/no-explicit-any -- settings rows are untyped JSON */
/**
 * Promotion force-join: pure helpers (no DB / network) so they can be tested.
 *
 * Main + Backup groups ka gate alag hai (membership.server.ts). Ye extra
 * "promotion" groups/channels dashboard se add hote hain. User bot ko DM ya
 * kisi group mein message kare to pehle in groups ka join prompt dikhta hai,
 * aur har group ke liye kitne users ne join kiya / nahi kiya — ye track hota hai.
 */

export interface PromoGroup {
  id: string; // short stable id (dashboard generated)
  title: string; // button par dikhne wala naam
  link: string; // https://t.me/… ya @username (join button)
  chat_id: number | null; // -100… (private invite link ho to zaroori)
  enabled: boolean;
  created_at: string;
}

export interface KnownChat {
  id: number;
  title: string;
  username: string | null;
  type: string;
  bot_status: string;
  updated_at: string;
}

export type PromoJoinStatus = "joined" | "not_joined";

export interface PromoJoinRecord {
  status: PromoJoinStatus;
  user_id: number;
  username: string | null;
  first_name: string | null;
  first_shown_at: string;
  last_shown_at: string;
  joined_at: string | null;
  shown_count: number;
}

export const PROMO_VERIFY_CALLBACK = "verify_promo";
export const PROMO_KEY_PREFIX = "promo_join:";
/** payload_store rows normally expire in 24h; promo stats should stay. */
export const PROMO_RECORD_EXPIRES_AT = "2099-12-31T00:00:00.000Z";

export function promoKey(groupId: string, userId: number): string {
  return `${PROMO_KEY_PREFIX}${groupId}:${userId}`;
}

export function promoKeyPattern(groupId: string): string {
  return `${PROMO_KEY_PREFIX}${groupId}:%`;
}

/** Sanitise whatever is stored in bot_settings.promo_groups. */
export function parsePromoGroups(raw: unknown): PromoGroup[] {
  if (!Array.isArray(raw)) return [];
  const out: PromoGroup[] = [];
  const seen = new Set<string>();
  for (const g of raw as any[]) {
    if (!g || typeof g !== "object") continue;
    const id = typeof g.id === "string" ? g.id.trim() : "";
    const link = typeof g.link === "string" ? g.link.trim() : "";
    if (!id || seen.has(id) || (!link && !validChatId(g.chat_id))) continue;
    seen.add(id);
    out.push({
      id,
      title: (typeof g.title === "string" && g.title.trim()) || "Promotion Group",
      link,
      chat_id: validChatId(g.chat_id),
      enabled: g.enabled !== false,
      created_at: typeof g.created_at === "string" ? g.created_at : new Date(0).toISOString(),
    });
  }
  return out;
}

export function parseKnownChats(raw: unknown): KnownChat[] {
  if (!Array.isArray(raw)) return [];
  return (raw as any[])
    .filter((c) => c && validChatId(c.id))
    .map((c) => ({
      id: Number(c.id),
      title: String(c.title || c.username || c.id),
      username: typeof c.username === "string" && c.username ? c.username : null,
      type: String(c.type || "group"),
      bot_status: String(c.bot_status || "member"),
      updated_at: String(c.updated_at || new Date(0).toISOString()),
    }));
}

/** Keep the latest info per chat, newest first, max `limit`. Left/kicked chats are dropped. */
export function upsertKnownChat(list: KnownChat[], chat: KnownChat, limit = 100): KnownChat[] {
  const rest = list.filter((c) => c.id !== chat.id);
  if (chat.bot_status === "left" || chat.bot_status === "kicked") return rest;
  return [chat, ...rest].slice(0, limit);
}

export function validChatId(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isSafeInteger(n) && n < 0 ? n : null;
}

/** https://t.me/x, t.me/x, @x, t.me/+invite → https link for the join button. */
export function promoJoinUrl(link: string, username?: string | null): string | null {
  const s = (link || "").trim();
  if (s) {
    if (/^https?:\/\//i.test(s)) return s;
    if (/^t\.me\//i.test(s)) return `https://${s}`;
    if (s.startsWith("@")) return `https://t.me/${s.slice(1)}`;
    if (/^[A-Za-z0-9_]{4,}$/.test(s)) return `https://t.me/${s}`;
  }
  if (username) return `https://t.me/${username.replace(/^@/, "")}`;
  return null;
}

/** What getChatMember should be called with: chat id wins, then public @username. */
export function promoCheckTarget(g: Pick<PromoGroup, "chat_id" | "link">): string | number | null {
  if (g.chat_id) return g.chat_id;
  const s = (g.link || "").trim();
  if (s.startsWith("@")) return s;
  const m = s.match(/^(?:https?:\/\/)?t\.me\/([A-Za-z0-9_]{4,})\/?$/i);
  if (m) return `@${m[1]}`;
  if (/^[A-Za-z0-9_]{4,}$/.test(s)) return `@${s}`;
  return null; // private invite link without chat id
}

export function newPromoId(now = Date.now(), rand = Math.random()): string {
  return `${now.toString(36)}${Math.floor(rand * 1e6).toString(36)}`;
}

export interface PromoStats {
  shown: number;
  joined: number;
  notJoined: number;
  percent: number;
}

export function promoStats(shown: number, joined: number): PromoStats {
  const s = Math.max(0, shown);
  const j = Math.min(Math.max(0, joined), s);
  return { shown: s, joined: j, notJoined: s - j, percent: s ? Math.round((j / s) * 100) : 0 };
}

/** Merge a new check into a user's record (first time shown, joined later, etc.). */
export function nextPromoRecord(
  prev: PromoJoinRecord | null,
  user: { id: number; username?: string | null; first_name?: string | null },
  joined: boolean,
  opts: { shown: boolean; now?: string },
): PromoJoinRecord {
  const now = opts.now ?? new Date().toISOString();
  return {
    status: joined ? "joined" : "not_joined",
    user_id: user.id,
    username: user.username ?? prev?.username ?? null,
    first_name: user.first_name ?? prev?.first_name ?? null,
    first_shown_at: prev?.first_shown_at ?? now,
    last_shown_at: opts.shown ? now : (prev?.last_shown_at ?? now),
    joined_at: joined ? (prev?.joined_at ?? now) : null,
    shown_count: (prev?.shown_count ?? 0) + (opts.shown ? 1 : 0),
  };
}

/** Hinglish prompt shown before the bot answers. */
export function promoPromptText(
  groups: Array<Pick<PromoGroup, "title">>,
  name?: string | null,
): string {
  const who = name ? `${name}, ` : "";
  const list = groups.map((g) => `• ${g.title}`).join("\n");
  return (
    `📢 ${who}bot use karne se pehle ye group${groups.length > 1 ? "s" : ""} join karo:\n\n${list}\n\n` +
    `Join karne ke baad "✅ Join Kar Liya — Verify" button dabao, phir bot turant kaam karega.`
  );
}
