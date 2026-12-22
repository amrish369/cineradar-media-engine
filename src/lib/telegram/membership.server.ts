import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { getSettings, normaliseChatRef } from "./settings.server";
import {
  isMemberNow,
  isNotMemberError,
  isTransientError,
  passes,
  resolveGateTarget,
  type MemberCheck,
} from "./membership";
import { defer } from "./deferred";

/**
 * Very short in-memory cache so one update (gate middleware + the file send that
 * follows) does not hit Telegram twice. Anything older is re-checked live, so a
 * user who leaves the main/backup group is blocked on their very next message.
 */
const LIVE_CACHE_MS = 5_000;
const liveCache = new Map<number, { at: number; status: GateStatus }>();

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
  /** Groups we could not verify (bot not admin, private link without chat id, API error). */
  unverified?: Array<"main" | "backup">;
}

interface TgApi {
  getChatMember: (
    chatId: string | number,
    userId: number,
  ) => Promise<{ status: string; is_member?: boolean }>;
  sendChatAction: (chatId: number, action: any) => Promise<unknown>;
}

/** Thrown by file delivery when the user is not (or no longer) in main + backup. */
export class GateBlockedError extends Error {
  constructor(public status: GateStatus) {
    super("GATE_BLOCKED: user must join main + backup group");
    this.name = "GateBlockedError";
  }
}

const warned = new Map<string, number>();
function warnOnce(key: string, msg: string) {
  const last = warned.get(key) || 0;
  if (Date.now() - last < 10 * 60_000) return;
  warned.set(key, Date.now());
  console.error(msg);
}

async function checkGroup(
  api: TgApi,
  id: number | null,
  link: string | null,
  userId: number,
  label: "main" | "backup",
): Promise<MemberCheck> {
  const { target, required } = resolveGateTarget(id, normaliseChatRef(link || ""));
  if (!required) return "not_required";
  if (target === null) {
    warnOnce(
      `private-${label}`,
      `[membership] ${label} group is a private invite link without a chat id — set its chat ID in Dashboard → Settings. Users are BLOCKED until then.`,
    );
    return "unverifiable";
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const m = await api.getChatMember(target, userId);
      return isMemberNow(m) ? "joined" : "not_joined";
    } catch (e) {
      const msg = (e as Error).message || "";
      if (isNotMemberError(msg)) return "not_joined";
      if (attempt === 0 && isTransientError(msg)) {
        await new Promise((r) => setTimeout(r, 700));
        continue;
      }
      warnOnce(
        `err-${label}-${msg.slice(0, 60)}`,
        `[membership] cannot verify ${label} group ${target}: ${msg}. Bot must be admin there. User blocked.`,
      );
      return "unverifiable";
    }
  }
  return "unverifiable";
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
 * Main + backup are checked LIVE against Telegram on every call (only a 5 s
 * in-memory cache), and anything we cannot verify counts as "not joined".
 * The result is stored in group_membership for stats only.
 */
export async function getUserGateStatus(
  api: TgApi,
  userId: number,
  opts: { fresh?: boolean; assumeStarted?: boolean } = {},
): Promise<GateStatus> {
  const hit = liveCache.get(userId);
  if (!opts.fresh && hit && Date.now() - hit.at < LIVE_CACHE_MS) return hit.status;
  // Same user already being checked live (e.g. pre-check started next to the ban lookup):
  // share that live result instead of asking Telegram twice.
  const running = inFlight.get(userId);
  if (!opts.fresh && running) return running;
  const p = liveGateStatus(api, userId, opts).finally(() => {
    if (inFlight.get(userId) === p) inFlight.delete(userId);
  });
  inFlight.set(userId, p);
  return p;
}

const inFlight = new Map<number, Promise<GateStatus>>();

async function liveGateStatus(
  api: TgApi,
  userId: number,
  opts: { fresh?: boolean; assumeStarted?: boolean },
): Promise<GateStatus> {
  // Membership row (stats + "started" flag) and both live group checks run in parallel.
  const rowP = supabaseAdmin
    .from("group_membership")
    .select("telegram_id,started,channel_joined")
    .eq("telegram_id", userId)
    .maybeSingle()
    .then(({ data }) => data);

  const s = await getSettings();
  const [started, mainCheck, backupCheck, row] = await Promise.all([
    rowP.then((r) => (opts.assumeStarted || (r as any)?.started ? true : hasStarted(api, userId))),
    checkGroup(api, s.main_group_id, s.main_group_link, userId, "main"),
    checkGroup(api, s.backup_group_id, s.backup_group_link, userId, "backup"),
    rowP,
  ]);
  const main = passes(mainCheck);
  const backup = passes(backupCheck);
  const channel = !!(row as any)?.channel_joined;
  const status = buildGateStatus(started, main, backup, channel);
  const unverified: Array<"main" | "backup"> = [];
  if (mainCheck === "unverifiable") unverified.push("main");
  if (backupCheck === "unverifiable") unverified.push("backup");
  if (unverified.length) status.unverified = unverified;

  liveCache.set(userId, { at: Date.now(), status });
  if (liveCache.size > 5000) {
    const cutoff = Date.now() - LIVE_CACHE_MS;
    for (const [k, v] of liveCache) if (v.at < cutoff) liveCache.delete(k);
  }

  // Stats only — saved in the background so the reply isn't held up.
  defer("membership save", () =>
    supabaseAdmin
      .from("group_membership")
      .upsert(
        {
          telegram_id: userId,
          started,
          main_joined: main,
          backup_joined: backup,
          last_checked: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        } as any,
        { onConflict: "telegram_id" },
      )
      .then(({ error }) => {
        if (error) console.error("[membership] save", error.message);
      }),
  );

  return status;
}

/** Forget the cached result (e.g. right after a chat_member "left" update). */
export function invalidateGate(userId: number) {
  liveCache.delete(userId);
  inFlight.delete(userId);
}

const LABEL: Record<GateStatus["missing"][number], string> = {
  start: "Bot ko DM me Start karo",
  main: "Main group join karo",
  backup: "Backup group join karo",
};

export function missingLabels(status: GateStatus): string[] {
  return status.missing.map((m) => LABEL[m]);
}
