import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { getSettings, normaliseChatRef } from "./settings.server";

const JOINED = new Set(["member", "administrator", "creator", "restricted"]);
const TTL_MS = 10 * 60 * 1000; // 10 min cache

export interface GateStatus {
  started: boolean;
  main: boolean;
  backup: boolean;
  channel: boolean;
  ok: boolean;
  /**
   * What is still missing. Only the main group and backup group are required
   * (plus bot start, so files can reach the user's DM). Every other group the
   * bot is in works without any extra join.
   */
  missing: Array<"start" | "main" | "backup">;
}

interface TgApi {
  getChatMember: (chatId: string | number, userId: number) => Promise<{ status: string }>;
  sendChatAction: (chatId: number, action: any) => Promise<unknown>;
}

async function checkRef(api: TgApi, ref: string | null, userId: number): Promise<boolean> {
  const target = normaliseChatRef(ref || "");
  // No link configured, or a private invite link we cannot verify → don't block.
  if (!target || (!target.startsWith("@") && !/^-?\d+$/.test(target))) return true;
  try {
    const m = await api.getChatMember(target.startsWith("@") ? target : Number(target), userId);
    return JOINED.has(m.status);
  } catch (e) {
    // Bot not admin / chat unreachable → cannot verify, don't block the user.
    console.error("[membership check]", target, (e as Error).message);
    return true;
  }
}

async function hasStarted(api: TgApi, userId: number): Promise<boolean> {
  const { data } = await supabaseAdmin
    .from("tg_users")
    .select("telegram_id")
    .eq("telegram_id", userId)
    .maybeSingle();
  if (!data) return false;
  try {
    await api.sendChatAction(userId, "typing");
    return true;
  } catch {
    return false;
  }
}

function fromRow(row: any): GateStatus {
  const started = !!row?.started;
  const main = !!row?.main_joined;
  const backup = !!row?.backup_joined;
  const channel = !!row?.channel_joined;
  return buildGateStatus(started, main, backup, channel);
}

/**
 * Gate rule: bot started + main group + backup group. The old "primary channel"
 * is tracked for stats only and never blocks a user.
 */
export function buildGateStatus(
  started: boolean,
  main: boolean,
  backup: boolean,
  channel = false,
): GateStatus {
  const missing: GateStatus["missing"] = [];
  if (!started) missing.push("start");
  if (!main) missing.push("main");
  if (!backup) missing.push("backup");
  return { started, main, backup, channel, ok: missing.length === 0, missing };
}

/**
 * Single source of truth: bot started + main group + backup group.
 * Live-checked against Telegram and cached in group_membership for TTL_MS.
 */
export async function getUserGateStatus(
  api: TgApi,
  userId: number,
  opts: { fresh?: boolean; assumeStarted?: boolean } = {},
): Promise<GateStatus> {
  const { data: row } = await supabaseAdmin
    .from("group_membership")
    .select("telegram_id,started,main_joined,backup_joined,channel_joined,last_checked")
    .eq("telegram_id", userId)
    .maybeSingle();

  if (!opts.fresh && row) {
    const age = Date.now() - new Date((row as any).last_checked ?? 0).getTime();
    const cached = fromRow(row);
    if (age < TTL_MS && cached.ok) return cached;
    if (age < TTL_MS && !opts.fresh && age < 60_000) return cached;
  }

  const s = await getSettings();
  const [started, main, backup] = await Promise.all([
    opts.assumeStarted || (row as any)?.started ? Promise.resolve(true) : hasStarted(api, userId),
    checkRef(api, s.main_group_link, userId),
    checkRef(api, s.backup_group_link, userId),
  ]);
  const channel = !!(row as any)?.channel_joined;
  const status = buildGateStatus(started, main, backup, channel);

  await supabaseAdmin.from("group_membership").upsert(
    {
      telegram_id: userId,
      started,
      main_joined: main,
      backup_joined: backup,
      last_checked: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    } as any,
    { onConflict: "telegram_id" },
  );

  return status;
}

const LABEL: Record<GateStatus["missing"][number], string> = {
  start: "Bot ko DM me Start karo",
  main: "Main group join karo",
  backup: "Backup group join karo",
};

export function missingLabels(status: GateStatus): string[] {
  return status.missing.map((m) => LABEL[m]);
}
