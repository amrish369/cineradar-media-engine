/**
 * Join → bot Start gate + exit feedback: pure helpers (copy, callback data, state rules).
 * Server side lives in join-exit.server.ts.
 */

export const EXIT_REASONS = [
  { code: "nf", label: "🎬 Movie/series nahi mili" },
  { code: "spam", label: "🔔 Bahut zyada messages" },
  { code: "qual", label: "📉 Quality/download problem" },
  { code: "other_grp", label: "🔁 Doosra group mil gaya" },
  { code: "mistake", label: "😅 Galti se leave hua" },
  { code: "text", label: "✍️ Kuch aur (likh kar batao)" },
] as const;

export type ExitReason = (typeof EXIT_REASONS)[number]["code"];

export const EXIT_CB_PREFIX = "exfb:";
/** Don't ask the same user again within this window. */
export const EXIT_ASK_COOLDOWN_MS = 30 * 24 * 60 * 60 * 1000;

export function exitReasonLabel(code: string | null | undefined): string {
  return EXIT_REASONS.find((r) => r.code === code)?.label ?? (code || "—");
}

export function exitCallback(feedbackId: number, reason: ExitReason): string {
  return `${EXIT_CB_PREFIX}${feedbackId}:${reason}`;
}

export function parseExitCallback(data: string | null | undefined) {
  if (!data?.startsWith(EXIT_CB_PREFIX)) return null;
  const [idRaw, reason] = data.slice(EXIT_CB_PREFIX.length).split(":");
  const id = Number(idRaw);
  if (!Number.isInteger(id) || id <= 0) return null;
  if (!EXIT_REASONS.some((r) => r.code === reason)) return null;
  return { id, reason: reason as ExitReason };
}

type Member = { status?: string; is_member?: boolean } | null | undefined;

function inside(m: Member): boolean {
  if (!m?.status) return false;
  if (m.status === "creator" || m.status === "administrator" || m.status === "member") return true;
  if (m.status === "restricted") return m.is_member === true;
  return false;
}

/** User left on their own (not removed/banned by an admin). */
export function isSelfLeave(oldM: Member, newM: Member): boolean {
  return inside(oldM) && newM?.status === "left";
}

export function isJoin(oldM: Member, newM: Member): boolean {
  return !inside(oldM) && inside(newM);
}

export function exitPromptText(firstName: string, groupTitle: string): string {
  return (
    `😔 ${firstName}, aapne *${groupTitle}* chhod diya.\n\n` +
    `Kya hum jaan sakte hain kyun? Bas ek button dabao — aapka feedback CineRadar ko better banane mein help karega 🙏`
  );
}

export function exitThanksText(reason: ExitReason): string {
  if (reason === "text") {
    return "✍️ Thik hai! Apni baat neeche ek message mein likh kar bhej do — hum zaroor padhenge.";
  }
  if (reason === "mistake") {
    return "😄 Koi baat nahi! Neeche button se ek tap mein wapas join kar lo.";
  }
  return "🙏 Shukriya feedback ke liye! Hum is par kaam karenge. Mann badle to neeche se wapas join kar sakte ho.";
}

export function exitCommentPrompt(feedbackId: number): string {
  return `✍️ Apni baat yahan likho 👇\n(feedback #${feedbackId})`;
}

/** Feedback id from the bot's "Kuch aur" prompt the user replied to. */
export function parseExitCommentPrompt(
  replyTo: { text?: string; from?: { is_bot?: boolean } } | null | undefined,
): number | null {
  if (!replyTo?.from?.is_bot || !replyTo.text) return null;
  const m = replyTo.text.match(/\(feedback #(\d+)\)\s*$/);
  return m ? Number(m[1]) : null;
}

export const EXIT_COMMENT_THANKS =
  "🙏 Shukriya! Aapka feedback admin tak pahunch gaya. Mann badle to kabhi bhi wapas aa jaana.";

export function joinRequestDmText(firstName: string, groupTitle: string): string {
  return (
    `👋 Hi ${firstName}! Aapki *${groupTitle}* join request mil gayi hai.\n\n` +
    `Bas ek step baaki hai: neeche *▶️ Start Bot* dabao aur bot mein *Start* karo — ` +
    `request turant approve ho jayegi ✅\n\n` +
    `🎬 Movies aur series ki files isi bot se milti hain, isliye Start karna zaroori hai.`
  );
}

export function mutedNoticeText(name: string): string {
  return (
    `👋 Welcome ${name}!\n\n` +
    `🔒 Group mein message karne ke liye pehle bot *Start* karo — neeche button dabao, ` +
    `Start karte hi aap yahan message kar paoge.`
  );
}

export function approvedText(titles: string[]): string {
  const list = titles.map((t) => `• ${t}`).join("\n");
  return `✅ Bot start ho gaya! Ye ab aapke liye khul gaya:\n${list}`;
}

export interface ExitRow {
  dm_status: string;
  reason: string | null;
  comment: string | null;
  rejoined_at: string | null;
}

export function summarizeExits(rows: ExitRow[]) {
  const reasons = new Map<string, number>();
  let asked = 0;
  let answered = 0;
  let rejoined = 0;
  let unreachable = 0;
  for (const r of rows) {
    if (r.dm_status === "sent") asked++;
    if (r.dm_status === "not_started" || r.dm_status === "blocked" || r.dm_status === "failed")
      unreachable++;
    if (r.reason) {
      answered++;
      reasons.set(r.reason, (reasons.get(r.reason) || 0) + 1);
    }
    if (r.rejoined_at) rejoined++;
  }
  const byReason = EXIT_REASONS.map((x) => ({
    code: x.code,
    label: x.label,
    count: reasons.get(x.code) || 0,
  })).sort((a, b) => b.count - a.count);
  return { left: rows.length, asked, answered, rejoined, unreachable, byReason };
}
