/** Pure referral helpers (no database), shared by the bot and the admin dashboard. */

export const REFERRAL_PREFIX = "ref_";
export const ACTIVE_DAYS = 7;

/** Referrer id from a "/start ref_<id>" message, or null. */
export function parseReferralStart(text: string | null | undefined): number | null {
  const m = /^\/start(?:@\w+)?\s+ref_(\d{3,15})\s*$/i.exec((text || "").trim());
  if (!m) return null;
  const id = Number(m[1]);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

export function referralLink(botUsername: string, userId: number): string {
  return `https://t.me/${botUsername.replace(/^@/, "")}?start=${REFERRAL_PREFIX}${userId}`;
}

/** A user is credited only when they are new to the bot and did not refer themselves. */
export function canCredit(
  referredId: number,
  referrerId: number,
  referredAlreadyKnown: boolean,
  referrerKnown: boolean,
): boolean {
  return (
    referredId > 0 &&
    referrerId > 0 &&
    referredId !== referrerId &&
    !referredAlreadyKnown &&
    referrerKnown
  );
}

export interface ReferredUserState {
  referrer_id: number;
  referred_id: number;
  started: boolean;
  joined_group: boolean;
  last_seen: string | null;
}

export interface ReferrerSummary {
  referrer_id: number;
  referred: number;
  started: number;
  joined_group: number;
  active: number;
  conversion: number;
}

export function isActive(lastSeen: string | null, now: Date, days = ACTIVE_DAYS): boolean {
  if (!lastSeen) return false;
  const t = Date.parse(lastSeen);
  return Number.isFinite(t) && now.getTime() - t <= days * 86400000;
}

function pct(part: number, whole: number): number {
  return whole ? Math.round((part / whole) * 100) : 0;
}

/** Per-referrer counts, most referred first. Conversion = referred users who joined the main group. */
export function summarizeReferrals(rows: ReferredUserState[], now = new Date()): ReferrerSummary[] {
  const by = new Map<number, ReferrerSummary>();
  for (const r of rows) {
    let s = by.get(r.referrer_id);
    if (!s) {
      s = {
        referrer_id: r.referrer_id,
        referred: 0,
        started: 0,
        joined_group: 0,
        active: 0,
        conversion: 0,
      };
      by.set(r.referrer_id, s);
    }
    s.referred++;
    if (r.started) s.started++;
    if (r.joined_group) s.joined_group++;
    if (isActive(r.last_seen, now)) s.active++;
  }
  return [...by.values()]
    .map((s) => ({ ...s, conversion: pct(s.joined_group, s.referred) }))
    .sort(
      (a, b) =>
        b.referred - a.referred || b.joined_group - a.joined_group || a.referrer_id - b.referrer_id,
    );
}

export function referralTotals(rows: ReferredUserState[], now = new Date()) {
  const started = rows.filter((r) => r.started).length;
  const joined = rows.filter((r) => r.joined_group).length;
  const active = rows.filter((r) => isActive(r.last_seen, now)).length;
  return {
    referred: rows.length,
    referrers: new Set(rows.map((r) => r.referrer_id)).size,
    started,
    joined_group: joined,
    active,
    conversion: pct(joined, rows.length),
  };
}
