import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin/guard";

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
    const { logActivity } = await import("@/lib/admin/admin.server");
    const result = await runInviteCampaign(data.mode);
    await logActivity(
      email,
      `group_campaign_${data.mode}`,
      result as unknown as Record<string, unknown>,
    );
    return result;
  });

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
