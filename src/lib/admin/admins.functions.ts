import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin/guard";

export const listAdmins = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.claims);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await supabaseAdmin
      .from("admin_allowlist")
      .select("*")
      .order("created_at", { ascending: false });
    if (error) throw new Error(error.message);
    return { rows: data ?? [] };
  });

export const removeAdminByEmail = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { email: string }) =>
    z
      .object({ email: z.string().trim().email() })
      .transform((v) => ({ email: v.email.toLowerCase() }))
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const email = await assertAdmin(context.claims);
    const normalized = data.email.trim().toLowerCase();
    if (normalized === email) {
      throw new Error("You cannot remove your own admin access.");
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { count, error: countError } = await supabaseAdmin
      .from("admin_allowlist")
      .select("*", { count: "exact", head: true });
    if (countError) throw new Error(countError.message);
    if ((count ?? 0) <= 1) {
      throw new Error("At least one admin must remain.");
    }

    const { error } = await supabaseAdmin.from("admin_allowlist").delete().eq("email", normalized);
    if (error) throw new Error(error.message);

    const { logActivity } = await import("@/lib/admin/admin.server");
    await logActivity(email, "admin.remove", { email: normalized });
    return { ok: true, removed: true, email: normalized };
  });

export const checkIsAdmin = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const email = context.claims?.email?.toLowerCase() ?? null;
    const { ownerAccess } = await import("@/lib/admin/owner");
    const access = ownerAccess(context.claims);
    return { ok: access.ok, email, reason: access.reason };
  });
