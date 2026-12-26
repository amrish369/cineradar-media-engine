import type { Json } from "@/integrations/supabase/types";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  CHANNEL as ENV_CHANNEL,
  BACKUP_CHANNEL as ENV_BACKUP,
  setDashboardAdmins,
} from "./config.server";

export type UploadMode = "normal" | "fast";
type JsonRow = Record<string, string | number | boolean | null>;

export interface BotSettings {
  upload_mode: UploadMode;
  autodelete_status: boolean;
  autodelete_timer: number; // seconds
  force_join_link: string | null; // @username or https URL
  main_group_link: string | null; // https URL or @username
  backup_group_link: string | null; // https URL or @username
  main_group_id: number | null; // -100… chat id (needed when main link is a private invite)
  backup_group_id: number | null; // -100… chat id (needed when backup link is a private invite)
  discussion_group_id: number | null; // -100… chat id for admin-approved TMDB discussion posts
  discussion_group_link: string | null; // https://t.me/… link used on the post's "join discussion" button
  storage_channel_id: number; // -100... channel id for movie file storage
  auto_index: boolean; // auto-index files posted in storage channel
  public_site_url: string; // base URL used for shareable movie links
  admin_ids: number[]; // Telegram admin IDs added from dashboard
  removed_admin_ids: number[]; // env admins removed from dashboard
  promo_groups: JsonRow[]; // promotion force-join groups (Dashboard → Promotion)
  known_chats: JsonRow[]; // groups/channels the bot was added to (dashboard picker)
  join_start_gate: boolean; // join request tabhi approve jab user bot Start kare (Dashboard → Join & Exit)
  join_start_mute: boolean; // direct join: bot Start karne tak user group mein mute
  exit_feedback: boolean; // group chhodne par DM mein "kyun chhoda?" poochho
}

const DEFAULTS: BotSettings = {
  upload_mode: "normal",
  autodelete_status: true,
  autodelete_timer: 10,
  force_join_link: null,
  main_group_link: null,
  backup_group_link: null,
  main_group_id: null,
  backup_group_id: null,
  discussion_group_id: null,
  discussion_group_link: null,
  storage_channel_id: -1004299446417,
  auto_index: true,
  public_site_url: "https://downtoup781-gmail-com.lovable.app",
  admin_ids: [],
  removed_admin_ids: [],
  promo_groups: [],
  known_chats: [],
  join_start_gate: true,
  join_start_mute: false,
  exit_feedback: true,
};

let cache: { at: number; data: BotSettings } | null = null;
const TTL_MS = 5000;

async function readAll(): Promise<BotSettings> {
  const { data, error } = await supabaseAdmin.from("bot_settings").select("key,value");
  if (error) {
    console.error("[settings] read", error.message);
    return { ...DEFAULTS };
  }
  const merged: Record<string, unknown> = { ...DEFAULTS };
  for (const row of data ?? []) merged[row.key] = row.value;
  // back-fill from env so existing installs work before first /set*
  if (!merged.force_join_link) merged.force_join_link = ENV_CHANNEL();
  if (!merged.main_group_link) merged.main_group_link = linkFromHandle(ENV_CHANNEL());
  if (!merged.backup_group_link) merged.backup_group_link = linkFromHandle(ENV_BACKUP());
  const toChatId = (v: unknown) => {
    const n = Number(v);
    return v !== null && v !== undefined && v !== "" && Number.isFinite(n) && n !== 0 ? n : null;
  };
  merged.main_group_id = toChatId(merged.main_group_id);
  merged.backup_group_id = toChatId(merged.backup_group_id);
  merged.discussion_group_id = toChatId(merged.discussion_group_id);
  if (typeof merged.discussion_group_link !== "string" || !merged.discussion_group_link.trim()) {
    merged.discussion_group_link = null;
  }
  const toIds = (v: unknown): number[] =>
    Array.isArray(v) ? v.map(Number).filter((n) => n > 0) : [];
  const adminIds = toIds(merged.admin_ids);
  const removedAdminIds = toIds(merged.removed_admin_ids);
  merged.admin_ids = adminIds;
  merged.removed_admin_ids = removedAdminIds;
  if (!Array.isArray(merged.promo_groups)) merged.promo_groups = [];
  if (!Array.isArray(merged.known_chats)) merged.known_chats = [];
  for (const k of ["join_start_gate", "join_start_mute", "exit_feedback"] as const) {
    merged[k] = merged[k] === true || merged[k] === "true";
  }
  setDashboardAdmins(adminIds, removedAdminIds);
  return merged as unknown as BotSettings;
}

function linkFromHandle(h: string): string {
  const c = h.replace(/^@/, "");
  return `https://t.me/${c}`;
}

export async function getSettings(force = false): Promise<BotSettings> {
  if (!force && cache && Date.now() - cache.at < TTL_MS) return cache.data;
  const data = await readAll();
  cache = { at: Date.now(), data };
  return data;
}

export async function setSetting<K extends keyof BotSettings>(
  key: K,
  value: BotSettings[K],
): Promise<void> {
  const { error } = await supabaseAdmin
    .from("bot_settings")
    .upsert(
      { key, value: value as unknown as NonNullable<Json>, updated_at: new Date().toISOString() },
      { onConflict: "key" },
    );
  if (error) {
    console.error("[settings] write", key, error.message);
    throw error;
  }
  cache = null;
}

/** Normalise a user-supplied force-join target to something getChatMember accepts. */
export function normaliseChatRef(raw: string): string | null {
  if (!raw) return null;
  const s = raw.trim();
  if (!s) return null;
  if (s.startsWith("@")) return s;
  // https://t.me/xxx or t.me/xxx
  const m = s.match(/(?:https?:\/\/)?t\.me\/([A-Za-z0-9_+]+)\/?$/i);
  if (m) {
    const handle = m[1];
    if (handle.startsWith("+")) return s; // private invite link — not usable for getChatMember
    return `@${handle}`;
  }
  if (/^[A-Za-z0-9_]{4,}$/.test(s)) return `@${s}`;
  return s;
}

/** Best-effort https://t.me/... link from a stored value. */
export function asHttpsLink(raw: string | null): string | null {
  if (!raw) return null;
  const s = raw.trim();
  if (s.startsWith("http")) return s;
  if (s.startsWith("@")) return `https://t.me/${s.slice(1)}`;
  return `https://t.me/${s}`;
}
