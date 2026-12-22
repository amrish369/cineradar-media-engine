import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import type { Database } from "@/integrations/supabase/types";
import type { BotSettings } from "@/lib/telegram/settings.server";
import type { RawRequest } from "./request-groups";

// Admin gate middleware: validates user via requireSupabaseAuth + checks allowlist
async function assertAdmin(
  claims: { email?: unknown; amr?: unknown } | null | undefined,
): Promise<string> {
  const email = (claims?.email as string | undefined)?.toLowerCase();
  if (!email) throw new Error("Not authenticated");
  const { ownerAccess } = await import("./owner");
  const access = ownerAccess(claims);
  if (!access.ok) throw new Error(`Forbidden: ${access.reason}`);
  return email;
}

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

export const addAdminByEmail = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { email: string }) =>
    z
      .object({ email: z.string().trim().email() })
      .transform((v) => ({ email: v.email.toLowerCase() }))
      .parse(d),
  )
  .handler(async ({ context }): Promise<{ ok: boolean; added: boolean; email: string }> => {
    await assertAdmin(context.claims);
    throw new Error(
      "Dashboard sirf owner account ke liye locked hai; naye admin add nahi ho sakte.",
    );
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

    const { logActivity } = await import("./admin.server");
    await logActivity(email, "admin.remove", { email: normalized });
    return { ok: true, removed: true, email: normalized };
  });

// ─── Dashboard stats ──────────────────────────────────────────
export const getDashboardStats = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.claims);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { SERIES_OR_FILTER } = await import("@/lib/telegram/series-catalog.server");
    const [movies, users, banned, reqs, bots, broadcasts, archived, series] = await Promise.all([
      supabaseAdmin.from("movies").select("*", { count: "exact", head: true }),
      supabaseAdmin.from("tg_users").select("*", { count: "exact", head: true }),
      supabaseAdmin.from("banned").select("*", { count: "exact", head: true }),
      supabaseAdmin
        .from("requests")
        .select("*", { count: "exact", head: true })
        .eq("status", "pending"),
      supabaseAdmin.from("bot_tokens").select("*", { count: "exact", head: true }),
      supabaseAdmin
        .from("broadcast_logs")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(5),
      supabaseAdmin
        .from("movies")
        .select("*", { count: "exact", head: true })
        .not("storage_message_id", "is", null),
      supabaseAdmin.from("movies").select("*", { count: "exact", head: true }).or(SERIES_OR_FILTER),
    ]);
    const activeSince = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const { count: activeUsers } = await supabaseAdmin
      .from("tg_users")
      .select("*", { count: "exact", head: true })
      .gte("last_seen", activeSince);
    return {
      totalMovies: Math.max(0, (movies.count ?? 0) - (series.count ?? 0)),
      seriesFiles: series.count ?? 0,
      totalFiles: movies.count ?? 0,
      totalUsers: users.count ?? 0,
      activeUsers: activeUsers ?? 0,
      bannedUsers: banned.count ?? 0,
      pendingRequests: reqs.count ?? 0,
      totalBots: bots.count ?? 0,
      archivedMovies: archived.count ?? 0,
      recentBroadcasts: broadcasts.data ?? [],
    };
  });

// ─── Movies ──────────────────────────────────────────────────
export const listMovies = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (d: { search?: string; limit?: number; offset?: number; kind?: "movie" | "all" }) => d,
  )
  .handler(async ({ context, data }) => {
    await assertAdmin(context.claims);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const limit = Math.min(data.limit ?? 50, 200);
    const offset = data.offset ?? 0;
    let q = supabaseAdmin
      .from("movies")
      .select("*", { count: "exact" })
      .order("id", { ascending: false })
      .range(offset, offset + limit - 1);
    if (data.kind === "movie") {
      const { onlyMovies } = await import("@/lib/telegram/series-catalog.server");
      q = onlyMovies(q);
    }
    if (data.search) q = q.ilike("title", `%${data.search}%`);
    const { data: rows, count, error } = await q;
    if (error) throw new Error(error.message);
    return { rows: rows ?? [], total: count ?? 0 };
  });

export const listMovieCatalogAdmin = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { search?: string }) =>
    z.object({ search: z.string().max(200).default("") }).parse(d),
  )
  .handler(async ({ context, data }) => {
    await assertAdmin(context.claims);
    const { listMovieCatalog } = await import("@/lib/telegram/movie-catalog.server");
    return await listMovieCatalog(data.search);
  });

export const redetectQualityAdmin = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { afterId?: number; batch?: number; apply?: boolean }) =>
    z
      .object({
        afterId: z.number().int().min(0).default(0),
        batch: z.number().int().min(1).max(1000).default(500),
        apply: z.boolean().default(false),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    await assertAdmin(context.claims);
    const { redetectMissingQuality } = await import("@/lib/telegram/quality-redetect.server");
    return await redetectMissingQuality(data);
  });

export const updateMovieAdmin = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { id: number; patch: Record<string, string | number | null> }) => d)
  .handler(async ({ context, data }) => {
    const email = await assertAdmin(context.claims);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const allowed = ["title", "language", "quality", "year", "type"];
    const patch: Record<string, string | number | null> = {};
    for (const k of allowed) if (k in data.patch) patch[k] = data.patch[k];
    if (typeof patch.title === "string" && patch.title.trim()) {
      // Keep bot search in sync with the edited title.
      const { data: current } = await supabaseAdmin
        .from("movies")
        .select("title,original_title,overview,genres,aliases")
        .eq("id", data.id)
        .maybeSingle();
      if (current && current.title !== patch.title) {
        const { buildSearchText } = await import("@/lib/telegram/search.server");
        patch.title = patch.title.trim();
        patch.search_text = buildSearchText({ ...current, title: patch.title });
      }
    }
    const { error } = await supabaseAdmin
      .from("movies")
      .update(patch as Database["public"]["Tables"]["movies"]["Update"])
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    const { logActivity } = await import("./admin.server");
    await logActivity(email, "movie.update", { id: data.id, patch });
    return { ok: true };
  });

export const deleteMovieAdmin = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { ids: number[] }) => d)
  .handler(async ({ context, data }) => {
    const email = await assertAdmin(context.claims);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.from("movies").delete().in("id", data.ids);
    if (error) throw new Error(error.message);
    const { logActivity } = await import("./admin.server");
    await logActivity(email, "movie.delete", { ids: data.ids });
    return { ok: true, deleted: data.ids.length };
  });

// ─── Users ──────────────────────────────────────────────────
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
    const { logActivity } = await import("./admin.server");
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
    const { logActivity } = await import("./admin.server");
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
// ─── Broadcast ──────────────────────────────────────────────
// Broadcasts run as resumable jobs: each call sends one small batch so a single
// Cloudflare Worker request never hits its subrequest/time limit. The dashboard
// keeps calling runBroadcastBatch while the page is open; /api/public/hooks/run-broadcast can also advance it.
export const startBroadcast = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { text: string; photo_url?: string }) =>
    z
      .object({ text: z.string().min(1).max(4000), photo_url: z.string().url().optional() })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const email = await assertAdmin(context.claims);
    const { createBroadcastJob } = await import("@/lib/telegram/broadcast.server");
    const job = await createBroadcastJob({
      text: data.text,
      photo_url: data.photo_url ?? null,
      parse_mode: "HTML",
      admin_email: email,
    });
    const { logActivity } = await import("./admin.server");
    await logActivity(email, "broadcast.start", { id: job.id, total: job.total });
    return job;
  });

export const runBroadcastBatch = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { id: number }) => z.object({ id: z.number().int().positive() }).parse(d))
  .handler(async ({ context, data }) => {
    await assertAdmin(context.claims);
    const { processBroadcastBatch } = await import("@/lib/telegram/broadcast.server");
    return await processBroadcastBatch(data.id);
  });

export const cancelBroadcast = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { id: number }) => z.object({ id: z.number().int().positive() }).parse(d))
  .handler(async ({ context, data }) => {
    const email = await assertAdmin(context.claims);
    const { cancelBroadcastJob } = await import("@/lib/telegram/broadcast.server");
    const job = await cancelBroadcastJob(data.id);
    const { logActivity } = await import("./admin.server");
    await logActivity(email, "broadcast.cancel", { id: data.id, processed: job?.processed });
    return job;
  });

export const getActiveBroadcast = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.claims);
    const { getRunningBroadcast } = await import("@/lib/telegram/broadcast.server");
    return await getRunningBroadcast();
  });

export const getBroadcastBotStats = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.claims);
    const { botSubscriberStats } = await import("@/lib/telegram/broadcast.server");
    return await botSubscriberStats();
  });

// ─── Bot tokens ──────────────────────────────────────────────
export const listBotTokens = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.claims);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data } = await supabaseAdmin
      .from("bot_tokens")
      .select("id,name,is_active,enabled,bot_username,notes,created_at,updated_at,token")
      .order("created_at", { ascending: false });
    // mask tokens
    const masked = (data ?? []).map((b) => ({
      ...b,
      token_preview:
        typeof b.token === "string" && b.token.length > 12
          ? b.token.slice(0, 8) + "..." + b.token.slice(-4)
          : "***",
      token: undefined,
    }));
    return { rows: masked };
  });

export const addBotToken = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { name: string; token: string; notes?: string }) =>
    z
      .object({
        name: z.string().min(1).max(60),
        token: z.string().regex(/^\d+:[A-Za-z0-9_-]{20,}$/, "Invalid Telegram bot token"),
        notes: z.string().max(500).optional(),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const email = await assertAdmin(context.claims);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    // Same token already saved? Re-use the existing row instead of erroring.
    const { data: dup } = await supabaseAdmin
      .from("bot_tokens")
      .select("id")
      .eq("token", data.token)
      .maybeSingle();
    if (dup) {
      const { syncBotWebhook } = await import("./admin.server");
      const h = await syncBotWebhook(dup.id, await publicOrigin());
      return {
        ok: true,
        id: dup.id,
        username: null,
        storageWarning: "Yeh token pehle se saved tha — webhook dobara register kar diya.",
        webhook: h.url,
        webhookError: h.ok ? null : (h.error ?? null),
      };
    }
    // test the token
    let j;
    try {
      const res = await fetch(`https://api.telegram.org/bot${data.token}/getMe`);
      j = await res.json();
    } catch (e) {
      throw new Error(`Telegram se connect nahi ho paya: ${(e as Error).message}`);
    }
    if (!j.ok) throw new Error(`Token rejected by Telegram: ${j.description || "unknown"}`);
    const username = j.result?.username ?? null;
    // verify the bot is admin in the configured storage channel (otherwise it
    // cannot copyMessage and every download will fail with "chat not found").
    let storageWarning: string | null = null;
    try {
      const { getSettings } = await import("@/lib/telegram/settings.server");
      const s = await getSettings();
      const meRes = await fetch(
        `https://api.telegram.org/bot${data.token}/getChatMember?chat_id=${s.storage_channel_id}&user_id=${j.result.id}`,
      );
      const meJ = await meRes.json();
      if (!meJ.ok) {
        storageWarning = `Bot @${username} ko storage channel (${s.storage_channel_id}) mein add karein. Telegram: ${meJ.description}`;
      } else if (!["administrator", "creator"].includes(meJ.result?.status)) {
        storageWarning = `Bot @${username} storage channel mein hai but ADMIN nahi — promote karein.`;
      }
    } catch (e) {
      storageWarning = `Storage check fail: ${(e as Error).message}`;
    }
    const { data: row, error } = await supabaseAdmin
      .from("bot_tokens")
      .insert({
        name: data.name,
        token: data.token,
        notes: data.notes ?? null,
        bot_username: username,
      })
      .select("id")
      .single();
    if (error) throw new Error(`DB save failed: ${error.message}`);
    const { logActivity, syncBotWebhook } = await import("./admin.server");
    // Auto-register this bot's OWN webhook so multiple bots can run together.
    let hook: { ok: boolean; url: string; error?: string };
    try {
      hook = await syncBotWebhook(row.id, await publicOrigin());
    } catch (e) {
      hook = { ok: false, url: "", error: (e as Error).message };
    }
    await logActivity(email, "bot.add", { id: row.id, username, storageWarning, hook });
    return {
      ok: true,
      id: row.id,
      username,
      storageWarning,
      webhook: hook.url,
      webhookError: hook.ok ? null : (hook.error ?? null),
    };
  });

export const toggleBotEnabled = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { id: number; enabled: boolean }) => d)
  .handler(async ({ context, data }) => {
    const email = await assertAdmin(context.claims);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    await supabaseAdmin
      .from("bot_tokens")
      .update({ enabled: data.enabled, updated_at: new Date().toISOString() })
      .eq("id", data.id);
    const { logActivity } = await import("./admin.server");
    await logActivity(email, "bot.toggle", { id: data.id, enabled: data.enabled });
    return { ok: true };
  });

export const setActiveBot = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { id: number }) => d)
  .handler(async ({ context, data }) => {
    const email = await assertAdmin(context.claims);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    await supabaseAdmin.from("bot_tokens").update({ is_active: false }).neq("id", -1);
    await supabaseAdmin
      .from("bot_tokens")
      .update({ is_active: true, updated_at: new Date().toISOString() })
      .eq("id", data.id);
    const { logActivity, syncBotWebhook } = await import("./admin.server");
    // Main bot shift: make sure the new main bot's webhook is live, and refresh
    // every other enabled bot's webhook so they all keep working side by side.
    const origin = await publicOrigin();
    const main = await syncBotWebhook(data.id, origin);
    const { data: others } = await supabaseAdmin
      .from("bot_tokens")
      .select("id")
      .eq("enabled", true)
      .neq("id", data.id);
    const results: Array<{ id: number; ok: boolean; error?: string }> = [];
    for (const o of others ?? []) {
      const r = await syncBotWebhook(o.id, origin);
      results.push({ id: o.id, ok: r.ok, ...(r.error ? { error: r.error } : {}) });
    }
    await logActivity(email, "bot.set_active", { id: data.id, main, others: results });
    return { ok: true, main, others: results };
  });

export const removeBotToken = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { id: number }) => d)
  .handler(async ({ context, data }) => {
    const email = await assertAdmin(context.claims);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    await supabaseAdmin.from("bot_tokens").delete().eq("id", data.id);
    const { logActivity } = await import("./admin.server");
    await logActivity(email, "bot.remove", { id: data.id });
    return { ok: true };
  });

export const testBotConnection = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { id: number }) => d)
  .handler(async ({ context, data }) => {
    await assertAdmin(context.claims);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: row } = await supabaseAdmin
      .from("bot_tokens")
      .select("token")
      .eq("id", data.id)
      .maybeSingle();
    if (!row) throw new Error("Bot not found");
    const res = await fetch(`https://api.telegram.org/bot${row.token}/getMe`);
    const j = await res.json();
    return { ok: !!j.ok, info: j.result ?? null, error: j.description ?? null };
  });

// ─── Per-bot webhook management ─────────────────────────────
async function publicOrigin(): Promise<string> {
  const configured = process.env.PUBLIC_APP_URL?.trim();

  if (!configured) {
    throw new Error("PUBLIC_APP_URL is required");
  }

  const parsed = new URL(configured);

  if (parsed.protocol !== "https:") {
    throw new Error("PUBLIC_APP_URL must use HTTPS");
  }

  if (parsed.pathname !== "/" || parsed.search || parsed.hash) {
    throw new Error("PUBLIC_APP_URL must be an origin only");
  }

  return parsed.origin;
}

export const getBotWebhookInfo = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { id: number }) => d)
  .handler(async ({ context, data }) => {
    await assertAdmin(context.claims);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: row } = await supabaseAdmin
      .from("bot_tokens")
      .select("token")
      .eq("id", data.id)
      .maybeSingle();
    if (!row) throw new Error("Bot not found");
    const token = row.token as string;
    const [me, info] = await Promise.all([
      fetch(`https://api.telegram.org/bot${token}/getMe`).then((r) => r.json()),
      fetch(`https://api.telegram.org/bot${token}/getWebhookInfo`).then((r) => r.json()),
    ]);
    const expectedUrl = `${await publicOrigin()}/api/public/telegram/webhook/${data.id}`;
    return {
      ok: !!me.ok,
      me: me.result ?? null,
      webhook: info.result ?? null,
      expectedUrl,
      online: !!me.ok,
      matches: info.result?.url === expectedUrl,
    };
  });

export const registerBotWebhook = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { id: number; dropPending?: boolean }) => d)
  .handler(async ({ context, data }) => {
    const email = await assertAdmin(context.claims);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: row } = await supabaseAdmin
      .from("bot_tokens")
      .select("token,bot_username")
      .eq("id", data.id)
      .maybeSingle();
    if (!row) throw new Error("Bot not found");
    const token = row.token as string;
    const { webhookSecret } = await import("@/lib/telegram/config.server");
    const secret = await webhookSecret(token);
    const webhookUrl = `${await publicOrigin()}/api/public/telegram/webhook/${data.id}`;
    const res = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        url: webhookUrl,
        secret_token: secret,
        allowed_updates: [
          "message",
          "edited_message",
          "callback_query",
          "chat_join_request",
          "my_chat_member",
          "chat_member",
          "channel_post",
          "edited_channel_post",
        ],
        drop_pending_updates: !!data.dropPending,
      }),
    });
    const j = await res.json();
    if (!j.ok) throw new Error(`setWebhook failed: ${j.description || "unknown"}`);
    // Refresh bot_username if missing
    if (!row.bot_username) {
      const me = await fetch(`https://api.telegram.org/bot${token}/getMe`).then((r) => r.json());
      if (me.ok) {
        await supabaseAdmin
          .from("bot_tokens")
          .update({
            bot_username: me.result.username,
            updated_at: new Date().toISOString(),
          })
          .eq("id", data.id);
      }
    }
    const { logActivity } = await import("./admin.server");
    await logActivity(email, "bot.webhook.register", { id: data.id, url: webhookUrl });
    return { ok: true, url: webhookUrl };
  });

export const deleteBotWebhook = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { id: number; dropPending?: boolean }) => d)
  .handler(async ({ context, data }) => {
    const email = await assertAdmin(context.claims);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: row } = await supabaseAdmin
      .from("bot_tokens")
      .select("token")
      .eq("id", data.id)
      .maybeSingle();
    if (!row) throw new Error("Bot not found");
    const token = row.token as string;
    const res = await fetch(`https://api.telegram.org/bot${token}/deleteWebhook`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ drop_pending_updates: !!data.dropPending }),
    });
    const j = await res.json();
    if (!j.ok) throw new Error(`deleteWebhook failed: ${j.description || "unknown"}`);
    const { logActivity } = await import("./admin.server");
    await logActivity(email, "bot.webhook.delete", { id: data.id });
    return { ok: true };
  });

export const registerBotCommands = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { id: number }) => d)
  .handler(async ({ context, data }) => {
    const email = await assertAdmin(context.claims);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: row } = await supabaseAdmin
      .from("bot_tokens")
      .select("token")
      .eq("id", data.id)
      .maybeSingle();
    if (!row) throw new Error("Bot not found");
    const token = row.token as string;
    const commands = [
      { command: "start", description: "Start the bot" },
      { command: "help", description: "Show all commands" },
      { command: "random", description: "Random movie suggestion" },
      { command: "debate", description: "Live voting" },
      { command: "myrequests", description: "Your movie requests" },
    ];
    const res = await fetch(`https://api.telegram.org/bot${token}/setMyCommands`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ commands }),
    });
    const j = await res.json();
    if (!j.ok) throw new Error(`setMyCommands failed: ${j.description || "unknown"}`);
    const { logActivity } = await import("./admin.server");
    await logActivity(email, "bot.commands.register", { id: data.id });
    return { ok: true, count: commands.length };
  });

// ─── Activity logs ──────────────────────────────────────────
export const listActivity = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.claims);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data } = await supabaseAdmin
      .from("activity_logs")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(50);
    return { rows: data ?? [] };
  });

export const checkIsAdmin = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const email = context.claims?.email?.toLowerCase() ?? null;
    const { ownerAccess } = await import("./owner");
    const access = ownerAccess(context.claims);
    return { ok: access.ok, email, reason: access.reason };
  });

// ─── Storage health ─────────────────────────────────────────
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

// ─── Settings CRUD ─────────────────────────────────────────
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
    const { logActivity } = await import("./admin.server");
    await setSetting("auto_index", data.enabled);
    await logActivity(email, "set_auto_index", { enabled: data.enabled });
    return { ok: true, enabled: data.enabled };
  });

export const getGrowthStats = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.claims);
    const { growthStats, listPendingMembers } = await import("@/lib/telegram/growth.server");
    const [stats, pending] = await Promise.all([growthStats(), listPendingMembers(50)]);
    return { ...stats, pendingUsers: pending };
  });

export const getReferralStats = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.claims);
    const { referralOverview } = await import("@/lib/telegram/referral.server");
    return referralOverview(25);
  });

export const runGroupCampaign = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { mode: "invite" | "remind" }) =>
    z.object({ mode: z.enum(["invite", "remind"]) }).parse(d),
  )
  .handler(async ({ context, data }) => {
    const email = await assertAdmin(context.claims);
    const { runInviteCampaign } = await import("@/lib/telegram/growth.server");
    const { logActivity } = await import("./admin.server");
    const result = await runInviteCampaign(data.mode);
    await logActivity(
      email,
      `group_campaign_${data.mode}`,
      result as unknown as Record<string, unknown>,
    );
    return result;
  });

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
    const { logActivity } = await import("./admin.server");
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
    const { logActivity } = await import("./admin.server");
    await logActivity(email, "settings.update", data);
    return { ok: true };
  });

// ─── Re-archive a legacy movie using the active bot ────────
export const reArchiveMovie = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { id: number }) => d)
  .handler(async ({ context, data }) => {
    const email = await assertAdmin(context.claims);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { getSettings } = await import("@/lib/telegram/settings.server");
    const { data: m } = await supabaseAdmin
      .from("movies")
      .select("*")
      .eq("id", data.id)
      .maybeSingle();
    if (!m) throw new Error("Movie not found");
    const movie = m;
    const { data: bot } = await supabaseAdmin
      .from("bot_tokens")
      .select("token,bot_username")
      .eq("is_active", true)
      .maybeSingle();
    const token = bot ? bot.token : process.env.BOT_TOKEN;
    if (!token) throw new Error("No active bot token configured");
    const s = await getSettings();
    const caption =
      `🎬 ${movie.title}` +
      (movie.year ? ` (${movie.year})` : "") +
      ` | ${movie.language || "N/A"} | ${movie.quality || "N/A"}\n🆔 db:${movie.id} (re-archive)`;
    const endpoint = movie.file_kind === "document" ? "sendDocument" : "sendVideo";
    const fieldName = movie.file_kind === "document" ? "document" : "video";
    const body: Record<string, unknown> = { chat_id: s.storage_channel_id, caption };
    body[fieldName] = movie.file_id;
    const res = await fetch(`https://api.telegram.org/bot${token}/${endpoint}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const j = await res.json();
    if (!j.ok) throw new Error(`Telegram: ${j.description || "unknown"}`);
    await supabaseAdmin
      .from("movies")
      .update({
        storage_chat_id: s.storage_channel_id,
        storage_message_id: j.result.message_id,
      })
      .eq("id", movie.id);
    const { logActivity } = await import("./admin.server");
    await logActivity(email, "movie.rearchive", { id: movie.id, message_id: j.result.message_id });
    return {
      ok: true,
      storage_chat_id: s.storage_channel_id,
      storage_message_id: j.result.message_id,
    };
  });

// ─── Requests management ──────────────────────────────────
export const listRequests = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.claims);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data } = await supabaseAdmin
      .from("requests")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(200);
    return { rows: data ?? [] };
  });

export const fulfillRequestAdmin = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { id: number }) => d)
  .handler(async ({ context, data }) => {
    const email = await assertAdmin(context.claims);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    await supabaseAdmin
      .from("requests")
      .update({
        status: "fulfilled",
        fulfilled_at: new Date().toISOString(),
      })
      .eq("id", data.id);
    const { logActivity } = await import("./admin.server");
    await logActivity(email, "request.fulfill", { id: data.id });
    return { ok: true };
  });

// ─── Manually drain delete queue (for testing) ────────────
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
// ─── Channel Auto-Sync (old files scanner) ───────────────────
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

export const autoMatchTmdbBatch = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { afterId?: number; batch?: number }) => d)
  .handler(async ({ context, data }) => {
    await assertAdmin(context.claims);
    const { autoMatchBatch } = await import("@/lib/telegram/automatch.server");
    return await autoMatchBatch(
      Math.max(0, data.afterId ?? 0),
      Math.min(15, Math.max(1, data.batch ?? 10)),
    );
  });

// ─── Web-series availability ─────────────────────────────────
export const getSeriesStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { query: string }) =>
    z.object({ query: z.string().trim().min(2).max(100) }).parse(d),
  )
  .handler(async ({ context, data }) => {
    await assertAdmin(context.claims);
    const { fetchCandidatesFor } = await import("@/lib/telegram/db.server");
    const { seriesStatusForRows } = await import("@/lib/telegram/series-status.server");
    const candidates = await fetchCandidatesFor([data.query]);
    const series = await seriesStatusForRows(candidates, 5);
    return { series };
  });

// ─── Web-series catalog repair ───────────────────────────────
export const fixSeriesCatalogBatch = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { afterId?: number }) =>
    z.object({ afterId: z.number().int().min(0).default(0) }).parse(d),
  )
  .handler(async ({ context, data }) => {
    const email = await assertAdmin(context.claims);
    const { fixSeriesBatch } = await import("@/lib/telegram/series-fix.server");
    const result = await fixSeriesBatch(data.afterId);
    if (result.fixed) {
      const { logActivity } = await import("./admin.server");
      await logActivity(email, "series.autofix", {
        afterId: data.afterId,
        lastId: result.lastId,
        fixed: result.fixed,
      });
    }
    return result;
  });

export const listSeriesFixQueue = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { afterId?: number }) =>
    z.object({ afterId: z.number().int().min(0).default(0) }).parse(d),
  )
  .handler(async ({ context, data }) => {
    await assertAdmin(context.claims);
    const { listSeriesNeedingFix } = await import("@/lib/telegram/series-fix.server");
    return await listSeriesNeedingFix(data.afterId);
  });

export const saveSeriesTitleFix = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { id: number; title: string }) =>
    z
      .object({ id: z.number().int().positive(), title: z.string().trim().min(2).max(300) })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const email = await assertAdmin(context.claims);
    const { fixSeriesTitle } = await import("@/lib/telegram/series-fix.server");
    const result = await fixSeriesTitle(data.id, data.title);
    const { logActivity } = await import("./admin.server");
    await logActivity(email, "series.manualfix", { id: data.id, title: result.title });
    return result;
  });

export const markSeriesFileAsMovie = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { id: number }) => z.object({ id: z.number().int().positive() }).parse(d))
  .handler(async ({ context, data }) => {
    const email = await assertAdmin(context.claims);
    const { markAsMovie } = await import("@/lib/telegram/series-fix.server");
    await markAsMovie(data.id);
    const { logActivity } = await import("./admin.server");
    await logActivity(email, "series.markmovie", { id: data.id });
    return { ok: true };
  });

export const listSeriesCatalogAdmin = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { search?: string; offset?: number; limit?: number }) =>
    z
      .object({
        search: z.string().max(200).default(""),
        offset: z.number().int().min(0).default(0),
        limit: z.number().int().min(1).max(5000).default(5000),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    await assertAdmin(context.claims);
    const { listSeriesCatalog } = await import("@/lib/telegram/series-catalog.server");
    return await listSeriesCatalog(data.search, data.offset, data.limit);
  });

// ─── Web-series audit, cleanup and re-upload ─────────────────
const runIdSchema = z.object({ runId: z.number().int().positive() });

export const getSeriesAuditOverview = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.claims);
    const { latestRuns, MIGRATION_HINT } = await import("@/lib/telegram/series-audit.server");
    const r = await latestRuns(10);
    return { ...r, migrationHint: MIGRATION_HINT };
  });

export const startSeriesAudit = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { dryRun: boolean }) => z.object({ dryRun: z.boolean() }).parse(d))
  .handler(async ({ context, data }) => {
    const email = await assertAdmin(context.claims);
    const { startAuditRun } = await import("@/lib/telegram/series-audit.server");
    const run = await startAuditRun(data.dryRun, email);
    const { logActivity } = await import("./admin.server");
    await logActivity(email, "series.audit.start", { run_id: run.id, dry_run: run.dry_run });
    return run;
  });

export const runSeriesAuditBatch = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { runId: number }) => runIdSchema.parse(d))
  .handler(async ({ context, data }) => {
    const email = await assertAdmin(context.claims);
    const { runAuditBatch } = await import("@/lib/telegram/series-audit.server");
    return await runAuditBatch(data.runId, email);
  });

export const stopSeriesAudit = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { runId: number }) => runIdSchema.parse(d))
  .handler(async ({ context, data }) => {
    await assertAdmin(context.claims);
    const { stopAuditRun } = await import("@/lib/telegram/series-audit.server");
    await stopAuditRun(data.runId);
    return { ok: true };
  });

export const listSeriesAuditRecords = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { runId: number; status?: string | null; offset?: number }) =>
    z
      .object({
        runId: z.number().int().positive(),
        status: z.enum(["verified", "duplicate", "unverified", "invalid"]).nullable().default(null),
        offset: z.number().int().min(0).default(0),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    await assertAdmin(context.claims);
    const { listAuditRecords } = await import("@/lib/telegram/series-audit.server");
    return await listAuditRecords(data.runId, data.status, data.offset);
  });

export const exportSeriesAuditPage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { runId: number; afterId?: number }) =>
    z
      .object({ runId: z.number().int().positive(), afterId: z.number().int().min(0).default(0) })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    await assertAdmin(context.claims);
    const { exportAuditRun } = await import("@/lib/telegram/series-audit.server");
    return await exportAuditRun(data.runId, data.afterId);
  });

export const exportSeriesBackupPage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { afterId?: number }) =>
    z.object({ afterId: z.number().int().min(0).default(0) }).parse(d),
  )
  .handler(async ({ context, data }) => {
    const email = await assertAdmin(context.claims);
    const { exportSeriesRows } = await import("@/lib/telegram/series-audit.server");
    if (data.afterId === 0) {
      const { logActivity } = await import("./admin.server");
      await logActivity(email, "series.backup.export", null);
    }
    return await exportSeriesRows(data.afterId);
  });

export const removeInvalidSeriesRecords = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { ids: number[]; confirm: string }) =>
    z
      .object({ ids: z.array(z.number().int().positive()).min(1).max(200), confirm: z.string() })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const email = await assertAdmin(context.claims);
    if (data.confirm.trim() !== `DELETE ${data.ids.length}`)
      throw new Error(`Confirm karne ke liye "DELETE ${data.ids.length}" likhein`);
    const { removeInvalidRecords } = await import("@/lib/telegram/series-audit.server");
    return await removeInvalidRecords(data.ids, email);
  });

export const listMovieBackupBatches = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.claims);
    const { listBackupBatches } = await import("@/lib/telegram/series-audit.server");
    return await listBackupBatches();
  });

export const rollbackMovieBackup = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { batchId: string }) =>
    z.object({ batchId: z.string().min(3).max(100) }).parse(d),
  )
  .handler(async ({ context, data }) => {
    const email = await assertAdmin(context.claims);
    const { rollbackBatch } = await import("@/lib/telegram/series-audit.server");
    return await rollbackBatch(data.batchId, email);
  });

export const listSeriesReuploads = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { status?: string | null; offset?: number }) =>
    z
      .object({
        status: z.enum(["pending", "uploaded", "resolved", "cancelled"]).nullable().default(null),
        offset: z.number().int().min(0).default(0),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    await assertAdmin(context.claims);
    const { listReuploads } = await import("@/lib/telegram/series-audit.server");
    return await listReuploads(data.status, data.offset);
  });

export const scanSeriesReuploads = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.claims);
    const { scanReuploadCandidates } = await import("@/lib/telegram/series-audit.server");
    return await scanReuploadCandidates();
  });

export const finalizeSeriesReupload = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { id: number }) => z.object({ id: z.number().int().positive() }).parse(d))
  .handler(async ({ context, data }) => {
    const email = await assertAdmin(context.claims);
    const { finalizeReupload } = await import("@/lib/telegram/series-audit.server");
    return await finalizeReupload(data.id, email);
  });

export const cancelSeriesReupload = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { id: number }) => z.object({ id: z.number().int().positive() }).parse(d))
  .handler(async ({ context, data }) => {
    const email = await assertAdmin(context.claims);
    const { cancelReupload } = await import("@/lib/telegram/series-audit.server");
    return await cancelReupload(data.id, email);
  });

// ─── Discussion group posts (admin-approved TMDB movie talk) ──────────
export const searchDiscussionTitles = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { query: string }) =>
    z.object({ query: z.string().trim().min(2).max(100) }).parse(d),
  )
  .handler(async ({ context, data }) => {
    await assertAdmin(context.claims);
    const { tmdbSearchOptions } = await import("@/lib/telegram/tmdb.server");
    return { results: await tmdbSearchOptions(data.query, 12) };
  });

export const buildDiscussionDraft = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { kind: "Movie" | "TV"; tmdbId: number }) =>
    z.object({ kind: z.enum(["Movie", "TV"]), tmdbId: z.number().int().positive() }).parse(d),
  )
  .handler(async ({ context, data }) => {
    await assertAdmin(context.claims);
    const { tmdbDiscussionMeta } = await import("@/lib/telegram/tmdb.server");
    const { buildDiscussionCaption, buildHashtags } =
      await import("@/lib/telegram/discussion-post");
    const meta = await tmdbDiscussionMeta(data.kind, data.tmdbId);
    if (!meta) throw new Error("TMDB se details nahi mili, dobara try karein");
    if (!meta.posterUrl) throw new Error("Is title ka TMDB poster nahi hai");
    // Description Hinglish mein (AI na ho to TMDB wali hi rahegi).
    const { aiHinglish } = await import("@/lib/telegram/ai.server");
    const hinglish = await aiHinglish(meta.overview).catch(() => null);
    if (hinglish) meta.overview = hinglish;
    const { findInCatalog } = await import("@/lib/telegram/discussion-group.server");
    const { discussionAvailability, formatReleaseDate } =
      await import("@/lib/telegram/discussion-post");
    const hit = await findInCatalog(meta).catch(() => null);
    const availability = {
      status: discussionAvailability(meta, hit),
      catalogTitle: hit ? `${hit.title}${hit.year ? ` (${hit.year})` : ""}` : null,
      releaseDate: formatReleaseDate(meta.releaseDate),
    };
    return {
      meta,
      caption: buildDiscussionCaption(meta),
      hashtags: buildHashtags(meta),
      availability,
    };
  });

export const postDiscussionDraft = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (d: { kind: "Movie" | "TV"; tmdbId: number; caption: string; showButton?: boolean }) =>
      z
        .object({
          kind: z.enum(["Movie", "TV"]),
          tmdbId: z.number().int().positive(),
          caption: z.string().max(1024),
          showButton: z.boolean().optional(),
        })
        .parse(d),
  )
  .handler(async ({ context, data }) => {
    const email = await assertAdmin(context.claims);
    const { getSettings } = await import("@/lib/telegram/settings.server");
    const { captionProblem } = await import("@/lib/telegram/discussion-post");
    const { tmdbDiscussionMeta } = await import("@/lib/telegram/tmdb.server");
    const { activeBotToken, tg } = await import("@/lib/telegram/telegram-file.server");
    const s = await getSettings(true);
    if (!s.discussion_group_id)
      throw new Error("Pehle Settings mein Discussion group chat ID save karein");
    const problem = captionProblem(data.caption, s.discussion_group_link);
    if (problem) throw new Error(problem);
    // Poster always comes from TMDB on the server — never a client-supplied URL.
    const meta = await tmdbDiscussionMeta(data.kind, data.tmdbId);
    if (!meta?.posterUrl) throw new Error("TMDB poster nahi mila");
    const { prepareDiscussionExtras, postKeyboard, sendDiscussionFollowUp, savePostedTitle } =
      await import("@/lib/telegram/discussion-group.server");
    // Availability (TMDB ID → title + year), trailer and related movies.
    const extras = await prepareDiscussionExtras(meta);
    const body: Record<string, unknown> = {
      chat_id: s.discussion_group_id,
      photo: meta.posterUrl,
      caption: data.caption.trim(),
      reply_markup: postKeyboard(
        meta,
        extras,
        data.showButton !== false ? s.discussion_group_link : null,
      ),
    };
    const token = await activeBotToken();
    const r = await tg<{ message_id: number }>(token, "sendPhoto", body);
    if (!r.ok)
      throw new Error(
        `Telegram: ${r.description || "post nahi hua"} — bot discussion group mein hai aur post kar sakta hai?`,
      );
    await savePostedTitle(meta).catch((e) =>
      console.error("[discussion] save title", (e as Error).message),
    );
    // Reply under the post: status (download link / release date), related movies, next-upload question.
    const followUpId = await sendDiscussionFollowUp({
      token,
      chatId: s.discussion_group_id,
      replyTo: r.result?.message_id ?? null,
      meta,
      extras,
      mainGroupLink: s.main_group_link,
    });
    const { logActivity } = await import("./admin.server");
    await logActivity(email, "discussion.post", {
      kind: data.kind,
      tmdbId: data.tmdbId,
      title: meta.title,
      chat_id: s.discussion_group_id,
      message_id: r.result?.message_id,
      availability: extras.status,
      catalog_id: extras.hit?.id ?? null,
      follow_up_id: followUpId,
    });
    return {
      ok: true,
      messageId: r.result?.message_id ?? null,
      availability: extras.status,
      followUpSent: !!followUpId,
    };
  });

// ─── Promotion force-join (Dashboard → Promotion) ──────────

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
    const { logActivity } = await import("./admin.server");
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
    const { logActivity } = await import("./admin.server");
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
    const { logActivity } = await import("./admin.server");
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
    const { logActivity } = await import("./admin.server");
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

// ─── Requests: grouped view + "file chuno → sab requesters ko bhej do" ───
export const listRequestGroups = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { status?: "pending" | "fulfilled" | "all" }) =>
    z.object({ status: z.enum(["pending", "fulfilled", "all"]).default("pending") }).parse(d ?? {}),
  )
  .handler(async ({ context, data }) => {
    await assertAdmin(context.claims);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { groupRequests } = await import("./request-groups");
    const FULL =
      "id,user_id,username,title,status,created_at,fulfilled_at,kind,series_key,season,episode";
    const BASIC = "id,user_id,username,title,status,created_at,fulfilled_at";
    const PAGE = 1000;
    const MAX = 20000;
    let cols = FULL;
    const rows: RawRequest[] = [];
    for (let from = 0; from < MAX; from += PAGE) {
      let q = supabaseAdmin
        .from("requests")
        .select(cols)
        .order("created_at", { ascending: false })
        .range(from, from + PAGE - 1);
      if (data.status === "pending") q = q.neq("status", "fulfilled");
      if (data.status === "fulfilled") q = q.eq("status", "fulfilled");
      const { data: page, error } = await q;
      if (error) {
        // Older databases without the season/episode columns.
        if (cols === FULL && /column|schema cache/i.test(error.message)) {
          cols = BASIC;
          from -= PAGE;
          continue;
        }
        throw new Error(error.message);
      }
      rows.push(...((page ?? []) as unknown as RawRequest[]));
      if (!page || page.length < PAGE) break;
    }
    const groups = groupRequests(rows).map((g) => ({
      ...g,
      requesters: g.requesters.slice(0, 50),
    }));
    return { groups, totalRequests: rows.length, truncated: rows.length >= MAX };
  });

export const searchFilesForRequest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { query: string }) =>
    z.object({ query: z.string().trim().min(2).max(200) }).parse(d),
  )
  .handler(async ({ context, data }) => {
    await assertAdmin(context.claims);
    const { fetchCandidatesFor } = await import("@/lib/telegram/db.server");
    const { smartSearch } = await import("@/lib/telegram/search.server");
    const list = await fetchCandidatesFor([data.query]);
    const hits = smartSearch(list, data.query, { limit: 40 });
    return {
      rows: hits.map((m) => ({
        id: m.id,
        title: m.title,
        year: m.year,
        quality: m.quality,
        language: m.language,
        file_size: m.file_size,
        media_type: m.media_type ?? null,
        archived: !!m.storage_message_id,
      })),
    };
  });

export const sendFileToRequesters = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { movieId: number; requestIds: number[] }) =>
    z
      .object({
        movieId: z.number().int().positive(),
        requestIds: z.array(z.number().int().positive()).min(1).max(25),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const email = await assertAdmin(context.claims);
    const { deliverFileToRequesters } = await import("@/lib/telegram/bot.server");
    const res = await deliverFileToRequesters(data.movieId, data.requestIds);
    const { logActivity } = await import("./admin.server");
    await logActivity(email, "request.send_file", {
      movie_id: data.movieId,
      requests: data.requestIds.length,
      sent: res.sent,
      join_pending: res.joinPending,
      failed: res.failed.length,
    });
    return res;
  });

// ─── Search report ("kya search hua, kya nahi mila") ───
type SearchReportRow = {
  query: string;
  key: string;
  searches: number;
  users: number;
  zeroSearches: number;
  lastResultCount: number;
  lastAt: string;
};
type SearchTotals = {
  searches: number;
  zeroSearches: number;
  users: number;
  uniqueQueries: number;
};
export const getSearchReport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { days?: number; zeroOnly?: boolean; search?: string; limit?: number }) =>
    z
      .object({
        days: z.number().int().min(1).max(90).default(7),
        zeroOnly: z.boolean().default(false),
        search: z.string().max(100).default(""),
        limit: z.number().int().min(1).max(500).default(100),
      })
      .parse(d ?? {}),
  )
  .handler(
    async ({
      context,
      data,
    }): Promise<{ ready: boolean; rows: SearchReportRow[]; totals: SearchTotals | null }> => {
      await assertAdmin(context.claims);
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const db = supabaseAdmin;
      const { searchKey } = await import("@/lib/telegram/insights");
      const [report, totals] = await Promise.all([
        db.rpc("admin_search_report", {
          p_days: data.days,
          p_limit: data.limit,
          p_zero_only: data.zeroOnly,
          p_search: searchKey(data.search) || undefined,
        }),
        db.rpc("admin_search_totals", { p_days: data.days }),
      ]);
      const err = report.error || totals.error;
      if (err) {
        if (/does not exist|could not find|schema cache/i.test(err.message)) {
          return {
            ready: false,
            rows: [] as SearchReportRow[],
            totals: null as SearchTotals | null,
          };
        }
        throw new Error(err.message);
      }
      const t = (totals.data ?? [])[0] ?? null;
      return {
        ready: true,
        rows: (report.data ?? []).map((r): SearchReportRow => ({
          query: r.query as string,
          key: r.query_key as string,
          searches: Number(r.searches),
          users: Number(r.users),
          zeroSearches: Number(r.zero_searches),
          lastResultCount: Number(r.last_result_count),
          lastAt: r.last_at as string,
        })),
        totals: (t
          ? {
              searches: Number(t.searches),
              zeroSearches: Number(t.zero_searches),
              users: Number(t.users),
              uniqueQueries: Number(t.unique_queries),
            }
          : null) as SearchTotals | null,
      };
    },
  );

// ─── Dashboard: 30-day graph, today cards, top downloads ───
export const getDashboardInsights = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.claims);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin;
    const { istDay } = await import("@/lib/telegram/insights");
    const today = istDay();
    const istMidnight = new Date(`${today}T00:00:00+05:30`).toISOString();
    const [daily, top, newToday, dlToday] = await Promise.all([
      db.rpc("admin_daily_stats", { p_days: 30 }),
      db.rpc("admin_top_downloads", { p_days: 30, p_limit: 10 }),
      supabaseAdmin
        .from("tg_users")
        .select("*", { count: "exact", head: true })
        .gte("joined_at", istMidnight),
      db
        .from("download_logs")
        .select("*", { count: "exact", head: true })
        .gte("created_at", istMidnight),
    ]);
    const missing = [daily.error, top.error, dlToday.error].some(
      (e) => e && /does not exist|could not find|schema cache/i.test(e.message),
    );
    const row = (daily.data ?? []).find((d) => d.day === today);
    return {
      ready: !missing,
      today: {
        newUsers: newToday.count ?? 0,
        downloads: dlToday.error ? null : (dlToday.count ?? 0),
        activeUsers: row ? Number(row.active_users) : null,
        requests: row ? Number(row.requests) : null,
      },
      daily: (daily.data ?? []).map((d) => ({
        day: d.day as string,
        newUsers: Number(d.new_users),
        activeUsers: Number(d.active_users),
        downloads: Number(d.downloads),
        requests: Number(d.requests),
      })),
      topDownloads: (top.data ?? []).map((t) => ({
        title: t.title as string,
        mediaType: (t.media_type as string) || "movie",
        downloads: Number(t.downloads),
        users: Number(t.users),
      })),
    };
  });

// ─── Dashboard: health cards ───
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

// ─── Dashboard: database storage ───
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
    const { parseCleanupJobs } = await import("./cleanup");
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
    const { cleanupSummary } = await import("./cleanup");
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
    const { logActivity } = await import("./admin.server");
    await logActivity(email, "db.cleanup", { removed: summary.total, tables: summary.tables });
    return summary;
  });
