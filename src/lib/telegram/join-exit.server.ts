/* eslint-disable @typescript-eslint/no-explicit-any -- new tables are not in the generated Supabase types yet; Telegram payloads are untyped JSON */
/**
 * Join → bot Start gate + exit feedback (server side).
 *
 *  - Join request (group with "Approve new members"): request is held until the user
 *    Starts the bot; Start approves it and the normal Main/Backup/Promotion force-join
 *    flow continues from there.
 *  - Direct join (optional, Dashboard toggle): user is muted in that group until they
 *    Start the bot.
 *  - Self leave from Main / Backup / a Promotion group: bot DMs "kyun chhoda?" with
 *    one-tap reasons; answers + rejoins show on Dashboard → Join & Exit.
 *
 * Tables: join_start_gate, exit_feedback (migration 20261227010000). Before the
 * migration runs every function here fails soft and the bot keeps working as before.
 */
import { InlineKeyboard, type Api } from "grammy";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { keepMsg } from "@/lib/telegram/bot/shared/keep-messages.server";
import { asHttpsLink, getSettings, normaliseChatRef } from "./settings.server";
import { getPromoGroups } from "./promo-join.server";
import { promoCheckTarget, promoJoinUrl } from "./promo-join";
import {
  EXIT_ASK_COOLDOWN_MS,
  EXIT_COMMENT_THANKS,
  EXIT_REASONS,
  approvedText,
  exitCallback,
  exitCommentPrompt,
  parseExitCommentPrompt,
  exitPromptText,
  exitThanksText,
  isJoin,
  isSelfLeave,
  joinRequestDmText,
  mutedNoticeText,
  parseExitCallback,
} from "./join-exit";

const db = supabaseAdmin as any;

const warned = new Set<string>();
function warn(where: string, message: string | undefined) {
  if (!message) return;
  if (warned.has(where)) return;
  warned.add(where);
  console.error(`[join-exit] ${where}: ${message}`);
}

const nowIso = () => new Date().toISOString();

async function hasStartedFlag(userId: number): Promise<boolean> {
  const { data } = await supabaseAdmin
    .from("group_membership")
    .select("started")
    .eq("telegram_id", userId)
    .maybeSingle();
  return Boolean((data as any)?.started);
}

// ── Which tracked group is this chat? ───────────────────────────────

export interface TrackedGroup {
  kind: "main" | "backup" | "promo";
  title: string;
  joinUrl: string | null;
}

export async function trackedGroupFor(chat: {
  id: number;
  username?: string;
  title?: string;
}): Promise<TrackedGroup | null> {
  const s = await getSettings();
  const uname = String(chat.username || "").toLowerCase();
  const match = (link: string | null, id?: number | null) => {
    if (id && Number(id) === Number(chat.id)) return true;
    const ref = normaliseChatRef(link || "");
    if (!ref) return false;
    if (ref.startsWith("@")) return !!uname && ref.slice(1).toLowerCase() === uname;
    return Number(ref) === Number(chat.id);
  };
  const fallbackUrl = uname ? `https://t.me/${uname}` : null;
  if (match(s.main_group_link, s.main_group_id))
    return {
      kind: "main",
      title: chat.title || "Main Group",
      joinUrl: asHttpsLink(s.main_group_link) || fallbackUrl,
    };
  if (match(s.backup_group_link, s.backup_group_id))
    return {
      kind: "backup",
      title: chat.title || "Backup Group",
      joinUrl: asHttpsLink(s.backup_group_link) || fallbackUrl,
    };
  for (const g of await getPromoGroups()) {
    const t = promoCheckTarget(g);
    const hit =
      (typeof t === "number" && t === Number(chat.id)) ||
      (typeof t === "string" && !!uname && t.slice(1).toLowerCase() === uname);
    if (hit) return { kind: "promo", title: g.title, joinUrl: promoJoinUrl(g.link, chat.username) };
  }
  return null;
}

// ── Join request: hold until bot Start ──────────────────────────────

/**
 * Returns true when the request was handled (held or approved) here.
 * Returns false when the gate is off → caller keeps the old auto-approve flow.
 */
export async function holdJoinRequest(api: Api, req: any, botUsername: string): Promise<boolean> {
  const s = await getSettings();
  if (!s.join_start_gate) return false;
  const user = req?.from;
  const chat = req?.chat;
  if (!user || !chat) return false;
  if (!(await trackedGroupFor(chat))) return false; // only Main / Backup / Promotion groups
  if (await hasStartedFlag(user.id)) return false; // already started → approve as before

  const { error } = await db.from("join_start_gate").upsert(
    {
      user_id: user.id,
      chat_id: chat.id,
      kind: "request",
      chat_title: chat.title || chat.username || String(chat.id),
      username: user.username || null,
      first_name: user.first_name || null,
      status: "pending",
      created_at: nowIso(),
      resolved_at: null,
      last_error: null,
    },
    { onConflict: "user_id,chat_id,kind" },
  );
  if (error) {
    // Migration not run yet → don't leave the user stuck; old flow approves.
    warn("hold request", error.message);
    return false;
  }

  const kb = new InlineKeyboard().url("▶️ Start Bot", `https://t.me/${botUsername}?start=jr`);
  let dmSent = false;
  let lastError: string | null = null;
  try {
    await keepMsg(req.user_chat_id ?? user.id, () =>
      api.sendMessage(
        req.user_chat_id ?? user.id,
        joinRequestDmText(user.first_name || "dost", chat.title || "CineRadar"),
        { parse_mode: "Markdown", reply_markup: kb },
      ),
    );
    dmSent = true;
  } catch (e) {
    lastError = (e as Error).message.slice(0, 200);
  }
  await db
    .from("join_start_gate")
    .update({ dm_sent: dmSent, last_error: lastError })
    .eq("user_id", user.id)
    .eq("chat_id", chat.id)
    .eq("kind", "request");
  return true;
}

// ── Direct join: mute until bot Start (optional) ────────────────────

const FULL_SEND = {
  can_send_messages: true,
  can_send_audios: true,
  can_send_documents: true,
  can_send_photos: true,
  can_send_videos: true,
  can_send_video_notes: true,
  can_send_voice_notes: true,
  can_send_polls: true,
  can_send_other_messages: true,
  can_add_web_page_previews: true,
};

async function muteNewcomer(api: Api, update: any, botUsername: string) {
  const s = await getSettings();
  if (!s.join_start_mute) return;
  const chat = update.chat;
  const user = update.new_chat_member?.user;
  if (!user || user.is_bot || chat?.type !== "supergroup") return;
  if (update.via_join_request) return; // held + approved via the request flow
  if (Number(chat.id) === Number(s.discussion_group_id)) return; // discussion group stays silent
  if (!(await trackedGroupFor(chat))) return; // only Main / Backup / Promotion groups
  if (await hasStartedFlag(user.id)) return;
  const me = await api.getChatMember(chat.id, (await api.getMe()).id).catch(() => null);
  if (!(me as any)?.can_restrict_members && me?.status !== "creator") {
    warn(`no restrict ${chat.id}`, `bot can't restrict members in ${chat.title}`);
    return;
  }
  try {
    await api.restrictChatMember(
      chat.id,
      user.id,
      Object.fromEntries(Object.keys(FULL_SEND).map((k) => [k, false])) as any,
    );
  } catch (e) {
    warn(`restrict ${chat.id}`, (e as Error).message);
    return;
  }
  await db.from("join_start_gate").upsert(
    {
      user_id: user.id,
      chat_id: chat.id,
      kind: "muted",
      chat_title: chat.title || String(chat.id),
      username: user.username || null,
      first_name: user.first_name || null,
      status: "pending",
      created_at: nowIso(),
      resolved_at: null,
    },
    { onConflict: "user_id,chat_id,kind" },
  );
  const name = user.username ? `@${user.username}` : user.first_name || "dost";
  const kb = new InlineKeyboard().url("▶️ Start Bot", `https://t.me/${botUsername}?start=unmute`);
  // Group notice is auto-deleted by the global outgoing transformer.
  await api
    .sendMessage(chat.id, mutedNoticeText(name), { parse_mode: "Markdown", reply_markup: kb })
    .catch(() => {});
}

// ── User started the bot → release everything held for them ────────

/** Approve held join requests + unmute. Returns titles that were opened. */
export async function releaseOnStart(api: Api, userId: number): Promise<string[]> {
  const { data, error } = await db
    .from("join_start_gate")
    .select("id,chat_id,kind,chat_title")
    .eq("user_id", userId)
    .eq("status", "pending")
    .limit(30);
  if (error) {
    warn("release read", error.message);
    return [];
  }
  const opened: string[] = [];
  for (const row of data ?? []) {
    let ok = true;
    let lastError: string | null = null;
    try {
      if (row.kind === "request") {
        await api.approveChatJoinRequest(row.chat_id, userId);
      } else {
        const chat = await api.getChat(row.chat_id).catch(() => null);
        const perms = (chat as any)?.permissions ?? FULL_SEND;
        await api.restrictChatMember(row.chat_id, userId, perms);
      }
    } catch (e) {
      const msg = (e as Error).message;
      // Already inside / request already handled by an admin → treat as done.
      if (!/USER_ALREADY_PARTICIPANT|HIDE_REQUESTER_MISSING|already/i.test(msg)) {
        ok = false;
        lastError = msg.slice(0, 200);
      }
    }
    await db
      .from("join_start_gate")
      .update({ status: ok ? "done" : "failed", resolved_at: nowIso(), last_error: lastError })
      .eq("id", row.id);
    if (ok) opened.push(row.chat_title || String(row.chat_id));
  }
  if (opened.length) {
    const { invalidateGate } = await import("./membership.server");
    invalidateGate(userId);
  }
  return opened;
}

export async function sendReleasedNotice(api: Api, userId: number, titles: string[]) {
  if (!titles.length) return;
  await api.sendMessage(userId, approvedText(titles)).catch(() => {});
}

// ── Leave → ask why; rejoin → mark it ───────────────────────────────

async function askWhyLeft(api: Api, update: any) {
  const chat = update.chat;
  const user = update.new_chat_member?.user;
  if (!user || user.is_bot) return;
  const group = await trackedGroupFor(chat);
  if (!group) return;
  const s = await getSettings();

  const base = {
    user_id: user.id,
    username: user.username || null,
    first_name: user.first_name || null,
    chat_id: chat.id,
    chat_title: group.title,
    group_kind: group.kind,
    left_at: nowIso(),
  };

  let dmStatus = "sent";
  if (!s.exit_feedback) dmStatus = "off";
  else {
    const since = new Date(Date.now() - EXIT_ASK_COOLDOWN_MS).toISOString();
    const { data: recent, error } = await db
      .from("exit_feedback")
      .select("id")
      .eq("user_id", user.id)
      .eq("dm_status", "sent")
      .gte("left_at", since)
      .limit(1);
    if (error) return warn("exit read", error.message);
    if (recent?.length) dmStatus = "recent";
  }

  const { data: row, error } = await db
    .from("exit_feedback")
    .insert({ ...base, dm_status: dmStatus === "sent" ? "failed" : dmStatus })
    .select("id")
    .single();
  if (error || !row) return warn("exit insert", error?.message);
  if (dmStatus !== "sent") return;

  const kb = new InlineKeyboard();
  // One button per row so the full label shows on phones.
  for (const r of EXIT_REASONS) kb.text(r.label, exitCallback(row.id, r.code)).row();
  try {
    await keepMsg(user.id, () =>
      api.sendMessage(user.id, exitPromptText(user.first_name || "Dost", group.title), {
        parse_mode: "Markdown",
        reply_markup: kb,
      }),
    );
    await db.from("exit_feedback").update({ dm_status: "sent" }).eq("id", row.id);
  } catch (e) {
    const msg = (e as Error).message;
    const status = /blocked|deactivated/i.test(msg)
      ? "blocked"
      : /initiate|chat not found|can't/i.test(msg)
        ? "not_started"
        : "failed";
    await db.from("exit_feedback").update({ dm_status: status }).eq("id", row.id);
  }
}

async function markRejoin(update: any) {
  const userId = update.new_chat_member?.user?.id;
  if (!userId) return;
  const { data } = await db
    .from("exit_feedback")
    .select("id")
    .eq("user_id", userId)
    .eq("chat_id", update.chat.id)
    .is("rejoined_at", null)
    .order("left_at", { ascending: false })
    .limit(1);
  if (data?.[0])
    await db.from("exit_feedback").update({ rejoined_at: nowIso() }).eq("id", data[0].id);
}

/** chat_member update hook (joins + leaves). */
export async function handleJoinExitMember(api: Api, update: any, botUsername: string) {
  const oldM = update?.old_chat_member;
  const newM = update?.new_chat_member;
  if (!update?.chat || newM?.user?.is_bot) return;
  if (isSelfLeave(oldM, newM)) return askWhyLeft(api, update);
  if (isJoin(oldM, newM)) {
    await markRejoin(update).catch((e) => warn("rejoin", (e as Error).message));
    await muteNewcomer(api, update, botUsername).catch((e) => warn("mute", (e as Error).message));
  }
}

// ── Survey answers (callback + typed comment) ───────────────────────

export async function handleExitCallback(ctx: any): Promise<boolean> {
  const parsed = parseExitCallback(ctx.callbackQuery?.data);
  if (!parsed) return false;
  const uid = ctx.from?.id;
  const { data: row } = await db
    .from("exit_feedback")
    .select("id,user_id,chat_id")
    .eq("id", parsed.id)
    .maybeSingle();
  if (!row || Number(row.user_id) !== Number(uid)) {
    await ctx.answerCallbackQuery({ text: "Ye feedback ab available nahi hai." }).catch(() => {});
    return true;
  }
  await db
    .from("exit_feedback")
    .update({ reason: parsed.reason, answered_at: nowIso() })
    .eq("id", row.id);
  const group = await trackedGroupFor({ id: Number(row.chat_id) });
  const kb = new InlineKeyboard();
  if (group?.joinUrl) kb.url("🔙 Wapas join karein", group.joinUrl);
  const thanks = exitThanksText(parsed.reason);
  await keepMsg(uid, () => ctx.editMessageText(thanks, { reply_markup: kb })).catch(() =>
    keepMsg(uid, () => ctx.reply(thanks, { reply_markup: kb })).catch(() => {}),
  );
  if (parsed.reason === "text") {
    // force_reply → the user's next message comes back as a reply to this prompt,
    // so normal searches never need an extra DB lookup.
    await keepMsg(uid, () =>
      ctx.reply(exitCommentPrompt(row.id), {
        reply_markup: { force_reply: true, input_field_placeholder: "Group kyun chhoda?" },
      }),
    ).catch(() => {});
  }
  await ctx.answerCallbackQuery({ text: "🙏 Shukriya!" }).catch(() => {});
  return true;
}

/** Reply to the "Kuch aur" prompt → save as the comment. */
export async function captureExitComment(ctx: any): Promise<boolean> {
  const uid = ctx.from?.id;
  const text: string | undefined = ctx.message?.text;
  if (!uid || !text || ctx.chat?.type !== "private") return false;
  const id = parseExitCommentPrompt(ctx.message?.reply_to_message);
  if (!id) return false;
  const { data: row } = await db.from("exit_feedback").select("user_id").eq("id", id).maybeSingle();
  if (!row || Number(row.user_id) !== Number(uid)) return false;
  await db
    .from("exit_feedback")
    .update({ comment: text.slice(0, 1000), reason: "text", answered_at: nowIso() })
    .eq("id", id);
  await ctx.reply(EXIT_COMMENT_THANKS).catch(() => {});
  return true;
}
