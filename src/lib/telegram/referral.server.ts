import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { canCredit, referralTotals, summarizeReferrals, type ReferredUserState } from "./referral";

// bot_referrals is created by a manual migration and is not in the generated types yet.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabaseAdmin as any;

type RefRow = { referred_id: number; referrer_id: number };
type MemberRow = { telegram_id: number; started: boolean | null; main_joined: boolean | null };

async function userExists(id: number): Promise<boolean> {
  const { data } = await db
    .from("tg_users")
    .select("telegram_id")
    .eq("telegram_id", id)
    .maybeSingle();
  return !!data;
}

/**
 * Credit a new user to the person whose invite link they opened.
 * Returns the referrer's new total when credited, otherwise null.
 * Existing users, self-referrals and unknown referrers are never credited.
 */
export async function recordReferral(
  referredId: number,
  referrerId: number,
): Promise<number | null> {
  if (referredId === referrerId) return null;
  const [known, referrerKnown] = await Promise.all([
    userExists(referredId),
    userExists(referrerId),
  ]);
  if (!canCredit(referredId, referrerId, known, referrerKnown)) return null;
  const { error } = await db
    .from("bot_referrals")
    .insert({ referred_id: referredId, referrer_id: referrerId });
  if (error) return null; // already credited (primary key) or table missing
  const { count } = await db
    .from("bot_referrals")
    .select("*", { count: "exact", head: true })
    .eq("referrer_id", referrerId);
  return count ?? 1;
}

async function loadStates(referrerId?: number): Promise<ReferredUserState[]> {
  let q = db.from("bot_referrals").select("referred_id, referrer_id").limit(20000);
  if (referrerId) q = q.eq("referrer_id", referrerId);
  const { data: refs, error } = await q;
  if (error || !refs?.length) return [];
  const ids = (refs as RefRow[]).map((r) => Number(r.referred_id));
  const members = new Map<number, MemberRow>();
  const seen = new Map<number, string | null>();
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    const [{ data: m }, { data: u }] = await Promise.all([
      db
        .from("group_membership")
        .select("telegram_id, started, main_joined")
        .in("telegram_id", chunk),
      db.from("tg_users").select("telegram_id, last_seen").in("telegram_id", chunk),
    ]);
    for (const row of m ?? []) members.set(Number(row.telegram_id), row);
    for (const row of u ?? []) seen.set(Number(row.telegram_id), row.last_seen ?? null);
  }
  return (refs as RefRow[]).map((r) => {
    const id = Number(r.referred_id);
    const m = members.get(id);
    return {
      referrer_id: Number(r.referrer_id),
      referred_id: id,
      started: !!m?.started,
      joined_group: !!m?.main_joined,
      last_seen: seen.get(id) ?? null,
    };
  });
}

/** Counts for one user's own /refer screen. */
export async function referralStatsFor(userId: number) {
  return referralTotals(await loadStates(userId));
}

/** Admin dashboard: totals plus top referrers with names. */
export async function referralOverview(limit = 25) {
  const states = await loadStates();
  const totals = referralTotals(states);
  const top = summarizeReferrals(states).slice(0, limit);
  const names = new Map<number, { first_name: string | null; username: string | null }>();
  if (top.length) {
    const { data } = await db
      .from("tg_users")
      .select("telegram_id, first_name, username")
      .in(
        "telegram_id",
        top.map((t) => t.referrer_id),
      );
    for (const u of data ?? [])
      names.set(Number(u.telegram_id), { first_name: u.first_name, username: u.username });
  }
  return {
    totals,
    top: top.map((t) => ({
      ...t,
      ...(names.get(t.referrer_id) ?? { first_name: null, username: null }),
    })),
  };
}
