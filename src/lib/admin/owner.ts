/** The only account that may open the dashboard. */
export const OWNER_EMAIL = "yadavamarish11@gmail.com";

export function isOwnerEmail(email: string | null | undefined): boolean {
  return (email ?? "").trim().toLowerCase() === OWNER_EMAIL;
}

type Claims = { email?: unknown; amr?: unknown } | null | undefined;

/** Session was opened with a password (not a magic link, OTP or Google login). */
export function signedInWithPassword(claims: Claims): boolean {
  const amr = claims?.amr;
  if (!Array.isArray(amr)) return false;
  return amr.some(
    (m) => (typeof m === "string" ? m : (m as { method?: unknown })?.method) === "password",
  );
}

/** Owner email AND password login — both required. */
export function ownerAccess(claims: Claims): { ok: boolean; reason: string | null } {
  if (!isOwnerEmail(typeof claims?.email === "string" ? claims.email : null)) {
    return { ok: false, reason: "Ye account dashboard use nahi kar sakta." };
  }
  if (!signedInWithPassword(claims)) {
    return { ok: false, reason: "Password se login karein." };
  }
  return { ok: true, reason: null };
}
