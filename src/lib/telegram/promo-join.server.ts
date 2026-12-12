/* eslint-disable @typescript-eslint/no-explicit-any -- Telegram API payloads are untyped JSON */
/**
 * Promotion force-join (server side).
 *
 * Reuses existing tables only:
 *  - bot_settings   → `promo_groups` (dashboard managed list) + `known_chats`
 *                     (groups/channels the bot was added to, for the dashboard picker)
 *  - payload_store  → one row per (promo group, user): joined / not joined, so the
 *                     dashboard can show kitne users ne join kiya aur kitne nahi.
 *
 * Main + Backup group gate (membership.server.ts) is untouched; this runs after it.
 * A promo group the bot cannot verify (bot not admin, private link without chat id)
 * never blocks users — dashboard shows a warning instead.
 */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { getSettings, setSetting } from "./settings.server";
import { isMemberNow, isNotMemberError } from "./membership";
import {
  PROMO_RECORD_EXPIRES_AT,
  PROMO_VERIFY_CALLBACK,
  nextPromoRecord,
  parseKnownChats,
  parsePromoGroups,
  promoCheckTarget,
  promoJoinUrl,
  promoKey,
  promoKeyPattern,
  promoPromptText,
  promoStats,
  upsertKnownChat,
  type KnownChat,
  type PromoGroup,
  type PromoJoinRecord,
  type PromoStats,
} from "./promo-join";

interface TgApi {
  getChatMember: (
    chatId: string | number,
    userId: number,
  ) => Promise<{ status: string; is_member?: boolean }>;
}

type Check = "joined" | "not_joined" | "unverifiable";

const JOINED_CACHE_MS = 10 * 60_000;
const NOT_JOINED_CACHE_MS = 5_000;
const checkCache = new Map<string, { at: number; check: Check }>();
const lastStatus = new Map<string, PromoJoinRecord["status"]>();
const promptAt = new Map<string, number>();

const warned = new Map<string, number>();
function warnOnce(key: string, msg: string) {
  const last = warned.get(key) || 0;
  if (Date.now() - last < 10 * 60_000) return;
  warned.set(key, Date.now());
  console.error(msg);
}

export async function getPromoGroups(): Promise<PromoGroup[]> {
  return parsePromoGroups((await getSettings()).promo_groups);
}

export async function getEnabledPromoGroups(): Promise<PromoGroup[]> {
  return (await getPromoGroups()).filter((g) => g.enabled);
}

async function checkOne(api: TgApi, g: PromoGroup, userId: number, fresh: boolean): Promise<Check> {
  const target = promoCheckTarget(g);
  if (target === null) {
    warnOnce(
      `promo-private-${g.id}`,
      `[promo] "${g.title}" private link hai aur chat ID nahi — Dashboard → Promotion mein chat ID daalo. Users block nahi honge.`,
    );
    return "unverifiable";
  }
  const key = `${g.id}:${userId}`;
  const hit = checkCache.get(key);
  if (!fresh && hit) {
    const ttl = hit.check === "joined" ? JOINED_CACHE_MS : NOT_JOINED_CACHE_MS;
    if (Date.now() - hit.at < ttl) return hit.check;
  }
  let check: Check;
  try {
    const m = await api.getChatMember(target, userId);
    check = isMemberNow(m) ? "joined" : "not_joined";
  } catch (e) {
    const msg = (e as Error).message || "";
    if (isNotMemberError(msg)) check = "not_joined";
    else {
      warnOnce(
        `promo-err-${g.id}`,
        `[promo] "${g.title}" (${target}) verify nahi ho paya: ${msg}. Bot ko wahan admin banao. Users block nahi honge.`,
      );
      check = "unverifiable";
    }
  }
  checkCache.set(key, { at: Date.now(), check });
  if (checkCache.size > 20000) {
    const cutoff = Date.now() - JOINED_CACHE_MS;
    for (const [k, v] of checkCache) if (v.at < cutoff) checkCache.delete(k);
  }
  return check;
}

async function readRecord(groupId: string, userId: number): Promise<PromoJoinRecord | null> {
  const { data } = await supabaseAdmin
    .from("payload_store")
    .select("data")
    .eq("key", promoKey(groupId, userId))
    .maybeSingle();
  return ((data as any)?.data as PromoJoinRecord) ?? null;
}

/** Writes only when the status changes or the prompt was shown (keeps DB writes low). */
async function recordStatus(
  g: PromoGroup,
  user: { id: number; username?: string | null; first_name?: string | null },
  joined: boolean,
  shown: boolean,
) {
  const key = promoKey(g.id, user.id);
  const status = joined ? "joined" : "not_joined";
  if (!shown && lastStatus.get(key) === status) return;
  const prev = await readRecord(g.id, user.id);
  if (!shown && prev?.status === status) {
    lastStatus.set(key, status);
    return;
  }
  // Users who were already members before ever seeing the prompt are not counted —
  // stats only cover users the promo prompt actually reached.
  if (!prev && !shown) {
    lastStatus.set(key, status);
    return;
  }
  const rec = nextPromoRecord(prev, user, joined, { shown });
  const { error } = await supabaseAdmin
    .from("payload_store")
    .upsert({ key, data: rec as any, expires_at: PROMO_RECORD_EXPIRES_AT }, { onConflict: "key" });
  if (error) console.error("[promo] save", error.message);
  else lastStatus.set(key, status);
  if (lastStatus.size > 50000) lastStatus.clear();
}

/** Promo groups this user still has to join (unverifiable groups never block). */
export async function missingPromoGroups(
  api: TgApi,
  user: { id: number; username?: string | null; first_name?: string | null },
  opts: { fresh?: boolean } = {},
): Promise<PromoGroup[]> {
  const groups = await getEnabledPromoGroups();
  if (!groups.length) return [];
  const checks = await Promise.all(groups.map((g) => checkOne(api, g, user.id, !!opts.fresh)));
  const missing: PromoGroup[] = [];
  await Promise.all(
    groups.map(async (g, i) => {
      if (checks[i] === "unverifiable") return;
      const joined = checks[i] === "joined";
      if (!joined) missing.push(g);
      await recordStatus(g, user, joined, false).catch(() => {});
    }),
  );
  return groups.filter((g) => missing.includes(g));
}

export function promoKeyboard(groups: PromoGroup[]) {
  const rows: Array<Array<{ text: string; url?: string; callback_data?: string }>> = [];
  for (const g of groups) {
    const url = promoJoinUrl(g.link);
    if (url) rows.push([{ text: `📢 ${g.title} — Join Karein`.slice(0, 64), url }]);
  }
  rows.push([{ text: "✅ Join Kar Liya — Verify", callback_data: PROMO_VERIFY_CALLBACK }]);
  return { inline_keyboard: rows };
}

/**
 * Show the promo join prompt (max once a minute per user per chat) and record
 * that these users saw it. Returns true when the prompt was sent.
 */
export async function showPromoPrompt(ctx: any, groups: PromoGroup[]): Promise<boolean> {
  const from = ctx.from;
  const chatId = ctx.chat?.id ?? ctx.callbackQuery?.message?.chat?.id;
  if (!from || !chatId || !groups.length) return false;
  const k = `${chatId}:${from.id}`;
  const last = promptAt.get(k) || 0;
  if (Date.now() - last < 60_000) return false;
  promptAt.set(k, Date.now());
  if (promptAt.size > 20000) promptAt.clear();
  const name =
    ctx.chat?.type === "private" ? null : from.username ? `@${from.username}` : from.first_name;
  await ctx.api
    .sendMessage(chatId, promoPromptText(groups, name), { reply_markup: promoKeyboard(groups) })
    .catch((e: Error) => console.error("[promo prompt]", e.message));
  await Promise.all(groups.map((g) => recordStatus(g, from, false, true).catch(() => {})));
  return true;
}

/** "✅ Join Kar Liya — Verify" on the promo prompt. */
export async function handlePromoVerify(ctx: any): Promise<boolean> {
  const from = ctx.from;
  if (!from) return false;
  const missing = await missingPromoGroups(ctx.api, from, { fresh: true });
  if (missing.length) {
    await ctx
      .answerCallbackQuery({
        text: `❌ Abhi ye join karna baaki hai:\n• ${missing.map((g) => g.title).join("\n• ")}`.slice(
          0,
          190,
        ),
        show_alert: true,
      })
      .catch(() => {});
    return false;
  }
  await ctx.editMessageReplyMarkup({ reply_markup: { inline_keyboard: [] } }).catch(() => {});
  await ctx.answerCallbackQuery({ text: "✅ Verified! Ab bot use kar sakte ho." }).catch(() => {});
  await ctx
    .reply("✅ Shukriya join karne ke liye! Ab movie ka naam likho, bot turant reply karega.")
    .catch(() => {});
  return true;
}

/** chat_member update: user joined / left a promo group → update their record. */
export async function trackPromoChatMember(update: any) {
  const user = update?.new_chat_member?.user;
  const chat = update?.chat;
  if (!user || user.is_bot || !chat) return;
  const groups = await getPromoGroups();
  const uname = String(chat.username || "").toLowerCase();
  const joined = isMemberNow(update.new_chat_member);
  for (const g of groups) {
    const t = promoCheckTarget(g);
    const match =
      (typeof t === "number" && t === Number(chat.id)) ||
      (typeof t === "string" && t.slice(1).toLowerCase() === uname && !!uname);
    if (!match) continue;
    checkCache.set(`${g.id}:${user.id}`, {
      at: Date.now(),
      check: joined ? "joined" : "not_joined",
    });
    await recordStatus(g, user, joined, false).catch(() => {});
  }
}

/** my_chat_member: remember groups/channels the bot is in, for the dashboard picker. */
export async function rememberBotChat(update: any) {
  const chat = update?.chat;
  if (!chat || chat.type === "private") return;
  const s = await getSettings();
  const list = parseKnownChats(s.known_chats);
  const next = upsertKnownChat(list, {
    id: Number(chat.id),
    title: String(chat.title || chat.username || chat.id),
    username: chat.username || null,
    type: String(chat.type),
    bot_status: String(update?.new_chat_member?.status || "member"),
    updated_at: new Date().toISOString(),
  } as KnownChat);
  await setSetting("known_chats", next as any);
}

async function countKeys(groupId: string, joinedOnly: boolean): Promise<number> {
  let q = supabaseAdmin
    .from("payload_store")
    .select("key", { count: "exact", head: true })
    .like("key", promoKeyPattern(groupId));
  if (joinedOnly) q = q.eq("data->>status", "joined");
  const { count, error } = await q;
  if (error) console.error("[promo] count", error.message);
  return count ?? 0;
}

export async function promoGroupStats(groupId: string): Promise<PromoStats> {
  const [shown, joined] = await Promise.all([countKeys(groupId, false), countKeys(groupId, true)]);
  return promoStats(shown, joined);
}

export async function recentPromoUsers(
  groupId: string,
  status: "joined" | "not_joined",
  limit = 20,
) {
  const { data } = await supabaseAdmin
    .from("payload_store")
    .select("data")
    .like("key", promoKeyPattern(groupId))
    .eq("data->>status", status)
    .limit(500);
  return (data ?? [])
    .map((r: any) => r.data as PromoJoinRecord)
    .sort((a, b) =>
      String(b.joined_at || b.last_shown_at).localeCompare(String(a.joined_at || a.last_shown_at)),
    )
    .slice(0, limit);
}

export async function clearPromoStats(groupId: string) {
  const { error } = await supabaseAdmin
    .from("payload_store")
    .delete()
    .like("key", promoKeyPattern(groupId));
  if (error) throw new Error(error.message);
  for (const k of [...checkCache.keys()]) if (k.startsWith(`${groupId}:`)) checkCache.delete(k);
  lastStatus.clear();
}

// ── Dashboard helpers (no grammY instance) ─────────────────────────

async function activeBotToken(): Promise<string | null> {
  const { data } = await supabaseAdmin
    .from("bot_tokens")
    .select("token")
    .eq("is_active", true)
    .eq("enabled", true)
    .maybeSingle();
  if ((data as any)?.token) return (data as any).token as string;
  const { data: any1 } = await supabaseAdmin
    .from("bot_tokens")
    .select("token")
    .eq("enabled", true)
    .limit(1)
    .maybeSingle();
  if ((any1 as any)?.token) return (any1 as any).token as string;
  return process.env["BOT_TOKEN"] ?? null;
}

async function tg(token: string, method: string, body: any) {
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const j: any = await res.json().catch(() => ({}));
  if (!j.ok) throw new Error(j.description || `${method} failed`);
  return j.result;
}

export interface PromoHealth {
  ok: boolean;
  message: string;
  chat_id: number | null;
  title: string | null;
  username: string | null;
}

/** Looks up the group (by chat id or public @username) and checks the bot is admin there. */
export async function checkPromoTarget(
  g: Pick<PromoGroup, "chat_id" | "link">,
): Promise<PromoHealth> {
  const target = promoCheckTarget(g);
  if (target === null) {
    return {
      ok: false,
      message:
        "Private invite link hai — bot ko group mein add karke list se chuno ya chat ID (-100…) daalo.",
      chat_id: null,
      title: null,
      username: null,
    };
  }
  const token = await activeBotToken();
  if (!token)
    return {
      ok: false,
      message: "Koi active bot token nahi mila (Dashboard → Bots).",
      chat_id: null,
      title: null,
      username: null,
    };
  try {
    const chat = await tg(token, "getChat", { chat_id: target });
    const me = await tg(token, "getMe", {});
    const member = await tg(token, "getChatMember", { chat_id: chat.id, user_id: me.id });
    const admin = member.status === "administrator" || member.status === "creator";
    return {
      ok: admin,
      message: admin
        ? "✅ Bot admin hai — join check chalega"
        : "⚠️ Bot yahan admin nahi hai — join check nahi hoga (users block nahi honge)",
      chat_id: Number(chat.id),
      title: chat.title || null,
      username: chat.username || null,
    };
  } catch (e) {
    return {
      ok: false,
      message: `⚠️ Check fail: ${(e as Error).message}`.slice(0, 200),
      chat_id: null,
      title: null,
      username: null,
    };
  }
}

export async function savePromoGroups(groups: PromoGroup[]) {
  await setSetting("promo_groups", groups as any);
}
