import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { publicOrigin } from "@/lib/admin/bots.functions";
import { assertAdmin } from "@/lib/admin/guard";
import type { BotSettings } from "@/lib/telegram/settings.server";

export const getBotSettings = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.claims);
    const { getSettings } = await import("@/lib/telegram/settings.server");
    const { ADMIN_IDS, ENV_ADMIN_IDS } = await import("@/lib/telegram/config.server");
    const s = await getSettings(true);
    return { ...s, effective_admin_ids: [...ADMIN_IDS()], env_admin_ids: ENV_ADMIN_IDS() };
  });

export const manageBotAdmin = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { action: "add" | "remove"; telegramId: number }) => {
    const id = Number(d.telegramId);
    if (!Number.isInteger(id) || id <= 0) throw new Error("Valid Telegram user ID daalein");
    if (d.action !== "add" && d.action !== "remove") throw new Error("Invalid action");
    return { action: d.action, telegramId: id };
  })
  .handler(async ({ context, data }) => {
    const email = await assertAdmin(context.claims);
    const { getSettings, setSetting } = await import("@/lib/telegram/settings.server");
    const { ADMIN_IDS } = await import("@/lib/telegram/config.server");
    const s = await getSettings(true);
    const added = new Set(s.admin_ids);
    const removed = new Set(s.removed_admin_ids);
    const id = data.telegramId;
    if (data.action === "add") {
      added.add(id);
      removed.delete(id);
    } else {
      if (!ADMIN_IDS().has(id)) throw new Error("Ye ID admin nahi hai");
      if (ADMIN_IDS().size <= 1) throw new Error("Aakhri admin ko remove nahi kar sakte");
      added.delete(id);
      removed.add(id);
    }
    await setSetting("admin_ids", [...added]);
    await setSetting("removed_admin_ids", [...removed]);
    await getSettings(true);
    const { logActivity } = await import("@/lib/admin/admin.server");
    await logActivity(email, `bot_admin.${data.action}`, { telegramId: id });
    return { ok: true, admins: [...ADMIN_IDS()] };
  });

export const updateBotSettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (d: {
      autodelete_status?: boolean;
      autodelete_timer?: number;
      force_join_link?: string | null;
      main_group_link?: string | null;
      backup_group_link?: string | null;
      main_group_id?: number | null;
      backup_group_id?: number | null;
      discussion_group_id?: number | null;
      discussion_group_link?: string | null;
      storage_channel_id?: number;
    }) => {
      if (d.discussion_group_id !== undefined && d.discussion_group_id !== null) {
        const n = Number(d.discussion_group_id);
        if (!Number.isSafeInteger(n) || n >= 0)
          throw new Error("Discussion group chat ID -100… jaisi honi chahiye");
      }
      return d;
    },
  )
  .handler(async ({ context, data }) => {
    const email = await assertAdmin(context.claims);
    const { setSetting } = await import("@/lib/telegram/settings.server");
    if (
      data.discussion_group_link !== undefined &&
      data.discussion_group_link !== null &&
      data.discussion_group_link.trim()
    ) {
      const { normaliseGroupLink } = await import("@/lib/telegram/discussion-post");
      const link = normaliseGroupLink(data.discussion_group_link);
      if (!link) throw new Error("Discussion group link https://t.me/… ya @username hona chahiye");
      data = { ...data, discussion_group_link: link };
    } else if (data.discussion_group_link !== undefined) {
      data = { ...data, discussion_group_link: null };
    }
    for (const [k, v] of Object.entries(data)) {
      if (v === undefined) continue;
      await setSetting(k as keyof BotSettings, v as BotSettings[keyof BotSettings]);
    }
    const { logActivity } = await import("@/lib/admin/admin.server");
    await logActivity(email, "settings.update", data);
    return { ok: true };
  });

export const drainDeleteQueue = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.claims);
    const origin = await publicOrigin();
    const res = await fetch(`${origin}/api/public/hooks/run-delete-queue`, {
      method: "POST",
      headers: { "x-hook-secret": process.env.HOOK_SECRET ?? "" },
    });
    return await res.json();
  });
