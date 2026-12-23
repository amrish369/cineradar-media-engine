import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin/guard";

export const getPromoDashboard = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.claims);
    const { getSettings } = await import("@/lib/telegram/settings.server");
    const { parseKnownChats } = await import("@/lib/telegram/promo-join");
    const { getPromoGroups, promoGroupStats } = await import("@/lib/telegram/promo-join.server");
    const s = await getSettings(true);
    const groups = await getPromoGroups();
    const withStats = await Promise.all(
      groups.map(async (g) => ({ ...g, stats: await promoGroupStats(g.id) })),
    );
    return { groups: withStats, knownChats: parseKnownChats(s.known_chats) };
  });

export const savePromoGroup = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (d: {
      id?: string | null;
      title: string;
      link?: string | null;
      chat_id?: number | string | null;
      enabled?: boolean;
    }) =>
      z
        .object({
          id: z.string().max(40).nullish(),
          title: z.string().trim().min(1, "Group ka naam daalo").max(60),
          link: z.string().trim().max(300).nullish(),
          chat_id: z.union([z.number(), z.string()]).nullish(),
          enabled: z.boolean().optional(),
        })
        .parse(d),
  )
  .handler(async ({ context, data }) => {
    const email = await assertAdmin(context.claims);
    const { getSettings } = await import("@/lib/telegram/settings.server");
    const { parsePromoGroups, validChatId, newPromoId, promoJoinUrl } =
      await import("@/lib/telegram/promo-join");
    const { savePromoGroups, checkPromoTarget } = await import("@/lib/telegram/promo-join.server");
    const rawId =
      data.chat_id === null || data.chat_id === undefined || String(data.chat_id).trim() === ""
        ? null
        : data.chat_id;
    const chatId = rawId === null ? null : validChatId(String(rawId).trim());
    if (rawId !== null && chatId === null) throw new Error("Chat ID -100… jaisi honi chahiye");
    let link = (data.link || "").trim();
    if (!link && !chatId) throw new Error("Join link (https://t.me/…) ya chat ID daalo");
    if (link && !promoJoinUrl(link))
      throw new Error("Link https://t.me/… ya @username hona chahiye");
    // Link na ho to group ka public @username se join link bana lo.
    if (!link && chatId) {
      const h = await checkPromoTarget({ chat_id: chatId, link: "" });
      if (h.username) link = `https://t.me/${h.username}`;
      else
        throw new Error("Private group hai — join ke liye invite link (https://t.me/+…) bhi daalo");
    }
    const s = await getSettings(true);
    const groups = parsePromoGroups(s.promo_groups);
    const idx = data.id ? groups.findIndex((g) => g.id === data.id) : -1;
    const next = {
      id: idx >= 0 ? groups[idx].id : newPromoId(),
      title: data.title.trim(),
      link,
      chat_id: chatId,
      enabled: data.enabled ?? (idx >= 0 ? groups[idx].enabled : true),
      created_at: idx >= 0 ? groups[idx].created_at : new Date().toISOString(),
    };
    if (idx >= 0) groups[idx] = next;
    else groups.push(next);
    if (groups.length > 20) throw new Error("Maximum 20 promotion groups add kar sakte ho");
    await savePromoGroups(groups);
    const { logActivity } = await import("@/lib/admin/admin.server");
    await logActivity(email, idx >= 0 ? "promo_group.update" : "promo_group.add", next);
    return { ok: true, group: next };
  });

export const togglePromoGroup = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { id: string; enabled: boolean }) =>
    z.object({ id: z.string(), enabled: z.boolean() }).parse(d),
  )
  .handler(async ({ context, data }) => {
    const email = await assertAdmin(context.claims);
    const { getSettings } = await import("@/lib/telegram/settings.server");
    const { parsePromoGroups } = await import("@/lib/telegram/promo-join");
    const { savePromoGroups } = await import("@/lib/telegram/promo-join.server");
    const groups = parsePromoGroups((await getSettings(true)).promo_groups);
    const g = groups.find((x) => x.id === data.id);
    if (!g) throw new Error("Group nahi mila");
    g.enabled = data.enabled;
    await savePromoGroups(groups);
    const { logActivity } = await import("@/lib/admin/admin.server");
    await logActivity(email, "promo_group.toggle", { id: g.id, enabled: g.enabled });
    return { ok: true };
  });

export const removePromoGroup = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { id: string; clearStats?: boolean }) =>
    z.object({ id: z.string(), clearStats: z.boolean().optional() }).parse(d),
  )
  .handler(async ({ context, data }) => {
    const email = await assertAdmin(context.claims);
    const { getSettings } = await import("@/lib/telegram/settings.server");
    const { parsePromoGroups } = await import("@/lib/telegram/promo-join");
    const { savePromoGroups, clearPromoStats } = await import("@/lib/telegram/promo-join.server");
    const groups = parsePromoGroups((await getSettings(true)).promo_groups);
    await savePromoGroups(groups.filter((g) => g.id !== data.id));
    if (data.clearStats) await clearPromoStats(data.id);
    const { logActivity } = await import("@/lib/admin/admin.server");
    await logActivity(email, "promo_group.remove", { id: data.id });
    return { ok: true };
  });

export const resetPromoStats = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { id: string }) => z.object({ id: z.string() }).parse(d))
  .handler(async ({ context, data }) => {
    const email = await assertAdmin(context.claims);
    const { clearPromoStats } = await import("@/lib/telegram/promo-join.server");
    await clearPromoStats(data.id);
    const { logActivity } = await import("@/lib/admin/admin.server");
    await logActivity(email, "promo_group.reset_stats", { id: data.id });
    return { ok: true };
  });

export const checkPromoGroup = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { link?: string | null; chat_id?: number | string | null }) =>
    z
      .object({ link: z.string().nullish(), chat_id: z.union([z.number(), z.string()]).nullish() })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    await assertAdmin(context.claims);
    const { validChatId } = await import("@/lib/telegram/promo-join");
    const { checkPromoTarget } = await import("@/lib/telegram/promo-join.server");
    return checkPromoTarget({ chat_id: validChatId(data.chat_id ?? null), link: data.link || "" });
  });

export const listPromoUsers = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { id: string; status: "joined" | "not_joined" }) =>
    z.object({ id: z.string(), status: z.enum(["joined", "not_joined"]) }).parse(d),
  )
  .handler(async ({ context, data }) => {
    await assertAdmin(context.claims);
    const { recentPromoUsers } = await import("@/lib/telegram/promo-join.server");
    return recentPromoUsers(data.id, data.status, 30);
  });
