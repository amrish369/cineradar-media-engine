import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin/guard";

export const listUsers = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { search?: string; limit?: number; offset?: number }) => d)
  .handler(async ({ context, data }) => {
    await assertAdmin(context.claims);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const limit = Math.min(data.limit ?? 50, 200);
    const offset = data.offset ?? 0;
    // Sirf wahi users jo group / backup group / bot (started) me kahin bhi jude hain
    const { data: mem } = await supabaseAdmin
      .from("group_membership")
      .select("telegram_id")
      .eq("blocked", false)
      .or("started.eq.true,main_joined.eq.true,backup_joined.eq.true")
      .limit(50000);
    const connected = (mem ?? []).map((m) => Number(m.telegram_id));
    let q = supabaseAdmin
      .from("tg_users")
      .select("*", { count: "exact" })
      .in("telegram_id", connected.length ? connected : [-1])
      .order("last_seen", { ascending: false })
      .range(offset, offset + limit - 1);
    if (data.search) {
      const s = data.search.trim();
      if (/^\d+$/.test(s)) q = q.eq("telegram_id", Number(s));
      else q = q.or(`username.ilike.%${s}%,first_name.ilike.%${s}%`);
    }
    const { data: rows, count, error } = await q;
    if (error) throw new Error(error.message);
    const ids = (rows ?? []).map((r) => r.telegram_id);
    const { data: bans } = ids.length
      ? await supabaseAdmin.from("banned").select("telegram_id").in("telegram_id", ids)
      : { data: [] as { telegram_id: number }[] };
    const bset = new Set((bans ?? []).map((b) => Number(b.telegram_id)));
    return {
      rows: (rows ?? []).map((r) => ({ ...r, banned: bset.has(Number(r.telegram_id)) })),
      total: count ?? 0,
    };
  });

export const removeDisconnectedUsers = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const email = await assertAdmin(context.claims);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: mem } = await supabaseAdmin
      .from("group_membership")
      .select("telegram_id")
      .eq("blocked", false)
      .or("started.eq.true,main_joined.eq.true,backup_joined.eq.true")
      .limit(50000);
    const keep = new Set((mem ?? []).map((m) => Number(m.telegram_id)));
    const { data: users } = await supabaseAdmin.from("tg_users").select("telegram_id").limit(50000);
    const drop = (users ?? []).map((u) => Number(u.telegram_id)).filter((id) => !keep.has(id));
    for (let i = 0; i < drop.length; i += 200) {
      await supabaseAdmin
        .from("tg_users")
        .delete()
        .in("telegram_id", drop.slice(i, i + 200));
    }
    const { logActivity } = await import("@/lib/admin/admin.server");
    await logActivity(email, "users.cleanup", { removed: drop.length });
    return { removed: drop.length };
  });

export const setUserBan = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { telegram_id: number; ban: boolean; reason?: string }) => d)
  .handler(async ({ context, data }) => {
    const email = await assertAdmin(context.claims);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    if (data.ban) {
      await supabaseAdmin
        .from("banned")
        .upsert(
          { telegram_id: data.telegram_id, reason: data.reason ?? null },
          { onConflict: "telegram_id" },
        );
    } else {
      await supabaseAdmin.from("banned").delete().eq("telegram_id", data.telegram_id);
    }
    const { logActivity } = await import("@/lib/admin/admin.server");
    await logActivity(email, data.ban ? "user.ban" : "user.unban", {
      telegram_id: data.telegram_id,
    });
    return { ok: true };
  });

export const exportUsersCSV = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.claims);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data } = await supabaseAdmin.from("tg_users").select("*").limit(50000);
    const rows = data ?? [];
    const header = "telegram_id,username,first_name,joined_at,last_seen,message_count";
    const csv = [
      header,
      ...rows.map((r) =>
        [
          r.telegram_id,
          r.username ?? "",
          (r.first_name ?? "").replace(/,/g, " "),
          r.joined_at,
          r.last_seen,
          r.message_count,
        ].join(","),
      ),
    ].join("\n");
    return { csv, count: rows.length };
  });
