// Admin gate middleware: validates user via requireSupabaseAuth + checks allowlist
export async function assertAdmin(
  claims: { email?: unknown; amr?: unknown } | null | undefined,
): Promise<string> {
  const email = (claims?.email as string | undefined)?.toLowerCase();
  if (!email) throw new Error("Not authenticated");
  const { ownerAccess } = await import("@/lib/admin/owner");
  const access = ownerAccess(claims);
  if (!access.ok) throw new Error(`Forbidden: ${access.reason}`);
  return email;
}
