/**
 * Pure helpers for the force-join gate (no DB / network), so they can be tested.
 */

export type MemberCheck = "joined" | "not_joined" | "unverifiable" | "not_required";

/** Telegram ChatMember → is the user actually inside the group right now? */
export function isMemberNow(
  m: { status?: string; is_member?: boolean } | null | undefined,
): boolean {
  if (!m?.status) return false;
  if (m.status === "creator" || m.status === "administrator" || m.status === "member") return true;
  // "restricted" users may have already left the group; Telegram tells us via is_member.
  if (m.status === "restricted") return m.is_member === true;
  return false; // "left", "kicked"
}

/**
 * Pick what to pass to getChatMember for a required group.
 *  - numeric chat id (from settings / /setmain) wins
 *  - then @username or numeric id parsed from the link
 *  - private invite links (t.me/+xxxx) cannot be checked → "unverifiable"
 */
export function resolveGateTarget(
  id: number | string | null | undefined,
  normalisedLink: string | null,
): { target: string | number | null; required: boolean } {
  const n = Number(id);
  if (id !== null && id !== undefined && id !== "" && Number.isFinite(n) && n !== 0) {
    return { target: n, required: true };
  }
  if (!normalisedLink) return { target: null, required: false };
  if (normalisedLink.startsWith("@")) return { target: normalisedLink, required: true };
  if (/^-?\d+$/.test(normalisedLink)) return { target: Number(normalisedLink), required: true };
  return { target: null, required: true }; // private invite link without a chat id
}

/** Errors that mean "this user is not in the chat" rather than "we couldn't check". */
export function isNotMemberError(message: string): boolean {
  return /user not found|participant_id_invalid|user_not_participant|member not found|invalid user_id/i.test(
    message,
  );
}

/** Transient errors that are worth one quick retry. */
export function isTransientError(message: string): boolean {
  return /too many requests|retry after|timed? ?out|etimedout|econnreset|network|fetch failed|internal server error|bad gateway|service unavailable|gateway timeout|\b5\d\d\b/i.test(
    message,
  );
}

/** Strict rule: only a confirmed member passes. Unverifiable never passes. */
export function passes(check: MemberCheck): boolean {
  return check === "joined" || check === "not_required";
}
