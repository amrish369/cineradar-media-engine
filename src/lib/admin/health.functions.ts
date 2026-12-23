import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin/guard";

export const getHealthStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.claims);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { getSettings, normaliseChatRef } = await import("@/lib/telegram/settings.server");
    const { resolveGateTarget } = await import("@/lib/telegram/membership");
    const { tg } = await import("@/lib/telegram/telegram-file.server");
    const s = await getSettings();

    type Health = { ok: boolean; level: "ok" | "warn" | "error" | "off"; detail: string };
    const { data: botRows } = await supabaseAdmin
      .from("bot_tokens")
      .select("id,name,token,bot_username,enabled,is_active")
      .order("id");
    const bots = botRows ?? [];
    const botChecks = await Promise.all(
      bots.map(async (b) => {
        if (!b.enabled)
          return {
            id: b.id,
            name: b.name,
            username: b.bot_username,
            active: b.is_active,
            level: "off" as const,
            ok: false,
            detail: "Disabled",
          };
        const [me, hook] = await Promise.all([
          tg(b.token, "getMe", {}),
          tg(b.token, "getWebhookInfo", {}),
        ]);
        if (!me.ok)
          return {
            id: b.id,
            name: b.name,
            username: b.bot_username,
            active: b.is_active,
            level: "error" as const,
            ok: false,
            detail: me.description || "Token kaam nahi kar raha",
          };
        const h = hook.result ?? {};
        const pending = Number(h.pending_update_count || 0);
        const lastErrAge = h.last_error_date
          ? Date.now() / 1000 - Number(h.last_error_date)
          : Infinity;
        let level: "ok" | "warn" | "error" = "ok";
        let detail = "Online";
        if (!h.url) {
          level = "error";
          detail = "Webhook set nahi hai — bot messages nahi le raha";
        } else if (lastErrAge < 15 * 60) {
          level = "warn";
          detail = `Webhook error: ${h.last_error_message || "unknown"}`;
        } else if (pending > 50) {
          level = "warn";
          detail = `${pending} updates pending`;
        }
        return {
          id: b.id,
          name: b.name,
          username: me.result?.username ?? b.bot_username,
          active: b.is_active,
          level,
          ok: level === "ok",
          detail,
        };
      }),
    );

    const active = bots.find((b) => b.is_active && b.enabled) ?? bots.find((b) => b.enabled);
    const token: string | undefined = active?.token || process.env.BOT_TOKEN;
    let botUserId: number | null = null;
    if (token) {
      const me = await tg(token, "getMe", {});
      botUserId = me.ok ? Number(me.result?.id) : null;
    }

    const checkAdminIn = async (target: string | number | null, label: string): Promise<Health> => {
      if (!token || !botUserId)
        return { ok: false, level: "error", detail: "Active bot nahi mila" };
      if (target === null)
        return {
          ok: false,
          level: "error",
          detail: `${label}: private link hai, Settings mein chat ID daalo`,
        };
      const [chat, member] = await Promise.all([
        tg(token, "getChat", { chat_id: target }),
        tg(token, "getChatMember", { chat_id: target, user_id: botUserId }),
      ]);
      if (!chat.ok)
        return { ok: false, level: "error", detail: chat.description || "Chat nahi mila" };
      const status = member.ok ? member.result?.status : null;
      const isAdmin = status === "administrator" || status === "creator";
      const name = chat.result?.title || String(target);
      return isAdmin
        ? { ok: true, level: "ok", detail: `${name} — bot admin hai` }
        : {
            ok: false,
            level: "error",
            detail: `${name} — bot admin nahi (${status || member.description || "?"})`,
          };
    };
    const group = async (
      id: number | null,
      link: string | null,
      label: string,
    ): Promise<Health> => {
      const { target, required } = resolveGateTarget(id, normaliseChatRef(link || ""));
      if (!required) return { ok: false, level: "off", detail: "Set nahi hai" };
      return checkAdminIn(target, label);
    };
    const [main, backup, storage] = await Promise.all([
      group(s.main_group_id, s.main_group_link, "Main"),
      group(s.backup_group_id, s.backup_group_link, "Backup"),
      s.storage_channel_id
        ? checkAdminIn(s.storage_channel_id, "Storage")
        : Promise.resolve<Health>({
            ok: false,
            level: "error",
            detail: "Storage channel set nahi hai",
          }),
    ]);

    // Broadcast: running, stuck (no progress for 10 min) or idle.
    let broadcast: Health & { progress?: { processed: number; total: number } } = {
      ok: true,
      level: "ok",
      detail: "Koi broadcast nahi chal raha",
    };
    try {
      const { data: job } = await supabaseAdmin
        .from("broadcast_jobs")
        .select("id,status,processed,total,updated_at,last_error")
        .eq("status", "running")
        .order("id")
        .limit(1)
        .maybeSingle();
      if (job) {
        const idleMin = (Date.now() - new Date(job.updated_at).getTime()) / 60000;
        const progress = { processed: Number(job.processed), total: Number(job.total) };
        broadcast =
          idleMin > 10
            ? {
                ok: false,
                level: "error",
                detail: `Broadcast #${job.id} ruka hua hai (${Math.round(idleMin)} min se koi progress nahi). Broadcast page kholo ya scheduler (schedule_broadcast_hook) on karo`,
                progress,
              }
            : { ok: true, level: "ok", detail: `Broadcast #${job.id} chal raha hai`, progress };
      }
    } catch {
      /* broadcast_jobs not migrated */
    }

    return {
      bots: botChecks,
      main,
      backup,
      storage,
      broadcast,
      checkedAt: new Date().toISOString(),
    };
  });

export const getDbUsage = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.claims);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { dbUsageSummary, dbLimitMbFromEnv } = await import("@/lib/telegram/broadcast");
    const limitMb = dbLimitMbFromEnv(process.env.DB_STORAGE_LIMIT_MB);
    const { data, error } = await supabaseAdmin.rpc("db_usage");
    if (error || !data) {
      return {
        available: false as const,
        limit_mb: limitMb,
        detail: /db_usage|function|schema cache/i.test(error?.message ?? "")
          ? "Migration 20261218030000_db_usage_broadcast_cron.sql abhi run nahi hua"
          : (error?.message ?? "Database size nahi mila"),
      };
    }
    const usage = data as { tables?: unknown; database_bytes?: unknown };
    const tables = ((usage.tables ?? []) as { name: string; bytes: number; rows: number }[]).map(
      (t) => ({
        name: String(t.name),
        bytes: Number(t.bytes),
        rows: Number(t.rows),
      }),
    );
    const { parseCleanupJobs } = await import("@/lib/admin/cleanup");
    const { data: jobsRaw } = await supabaseAdmin.rpc("cleanup_status");
    const cleanup_jobs = parseCleanupJobs(jobsRaw);
    return {
      available: true as const,
      limit_mb: limitMb,
      ...dbUsageSummary(Number(usage.database_bytes), limitMb),
      tables,
      cleanup_jobs,
    };
  });

/** Dashboard "Clean up now": runs every database cleanup job once. */
export const runDbCleanup = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const email = await assertAdmin(context.claims);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { cleanupSummary } = await import("@/lib/admin/cleanup");
    const { data, error } = await supabaseAdmin.rpc("run_db_cleanup");
    if (error) {
      throw new Error(
        /run_db_cleanup|function|schema cache/i.test(error.message)
          ? "Migration 20261218050000_auto_cleanup.sql abhi run nahi hua"
          : error.message,
      );
    }
    const summary = cleanupSummary(
      (data as { removed?: Record<string, unknown> | null } | null)?.removed,
    );
    const { logActivity } = await import("@/lib/admin/admin.server");
    await logActivity(email, "db.cleanup", { removed: summary.total, tables: summary.tables });
    return summary;
  });
