import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin/guard";

export const getStorageHealth = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.claims);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { getSettings } = await import("@/lib/telegram/settings.server");
    const s = await getSettings();
    const { data: bots } = await supabaseAdmin
      .from("bot_tokens")
      .select("id,name,token,bot_username,enabled");
    const checks: Array<{
      id: number;
      name: string | null;
      username?: string;
      ok: boolean;
      status?: string | null;
      reason?: string | null;
    }> = [];
    for (const b of bots ?? []) {
      try {
        const me = await fetch(`https://api.telegram.org/bot${b.token}/getMe`).then((r) =>
          r.json(),
        );
        if (!me.ok) {
          checks.push({ id: b.id, name: b.name, ok: false, reason: me.description });
          continue;
        }
        const cm = await fetch(
          `https://api.telegram.org/bot${b.token}/getChatMember?chat_id=${s.storage_channel_id}&user_id=${me.result.id}`,
        ).then((r) => r.json());
        const isAdminInStorage = cm.ok && ["administrator", "creator"].includes(cm.result?.status);
        checks.push({
          id: b.id,
          name: b.name,
          username: me.result.username,
          ok: isAdminInStorage,
          status: cm.ok ? cm.result?.status : null,
          reason: cm.ok ? null : cm.description,
        });
      } catch (e) {
        checks.push({ id: b.id, name: b.name, ok: false, reason: (e as Error).message });
      }
    }
    const [{ count: total }, { count: archived }, { count: legacy }] = await Promise.all([
      supabaseAdmin.from("movies").select("*", { count: "exact", head: true }),
      supabaseAdmin
        .from("movies")
        .select("*", { count: "exact", head: true })
        .not("storage_message_id", "is", null),
      supabaseAdmin
        .from("movies")
        .select("*", { count: "exact", head: true })
        .is("storage_message_id", null),
    ]);
    const { count: queued } = await supabaseAdmin
      .from("delete_queue")
      .select("*", { count: "exact", head: true });
    return {
      storage_channel_id: s.storage_channel_id,
      autodelete_status: s.autodelete_status,
      autodelete_timer: s.autodelete_timer,
      force_join: {
        main: s.main_group_link,
        backup: s.backup_group_link,
        primary: s.force_join_link,
      },
      movies: { total: total ?? 0, archived: archived ?? 0, legacy: legacy ?? 0 },
      delete_queue_size: queued ?? 0,
      bots: checks,
    };
  });

// ─── Auto-index + Growth ───────────────────────────────────
export const getAutoIndexInfo = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.claims);
    const { getSettings } = await import("@/lib/telegram/settings.server");
    const { recentAutoIndexed } = await import("@/lib/telegram/autoindex.server");
    const s = await getSettings(true);
    return {
      auto_index: s.auto_index,
      storage_channel_id: s.storage_channel_id,
      recent: await recentAutoIndexed(20),
    };
  });

export const setAutoIndex = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { enabled: boolean }) => z.object({ enabled: z.boolean() }).parse(d))
  .handler(async ({ context, data }) => {
    const email = await assertAdmin(context.claims);
    const { setSetting } = await import("@/lib/telegram/settings.server");
    const { logActivity } = await import("@/lib/admin/admin.server");
    await setSetting("auto_index", data.enabled);
    await logActivity(email, "set_auto_index", { enabled: data.enabled });
    return { ok: true, enabled: data.enabled };
  });

export const getChannelScan = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.claims);
    const { getScanProgress } = await import("@/lib/telegram/scanner.server");
    return await getScanProgress();
  });

export const runChannelScanBatch = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { from?: number; to?: number; reset?: boolean }) => d)
  .handler(async ({ context, data }) => {
    await assertAdmin(context.claims);
    const sc = await import("@/lib/telegram/scanner.server");
    const { Api } = await import("grammy");
    const { BOT_TOKEN, PRIMARY_ADMIN } = await import("@/lib/telegram/config.server");
    let p = await sc.getScanProgress();
    if (
      data.reset ||
      !p ||
      (data.from && data.to && (p.from !== data.from || p.to !== data.to) && !p.running)
    ) {
      const from = Math.max(1, Number(data.from) || 1);
      const to = Math.max(from, Number(data.to) || from);
      p = sc.newScan(from, to);
    }
    if (p.next > p.to) {
      p.running = false;
      return p;
    }
    p.running = true;
    const api = new Api(BOT_TOKEN());
    p = await sc.runScanBatch(api, PRIMARY_ADMIN(), p, 15);
    return p;
  });
