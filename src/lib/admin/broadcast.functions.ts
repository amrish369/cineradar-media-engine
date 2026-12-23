import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin/guard";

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
    const { logActivity } = await import("@/lib/admin/admin.server");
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
    const { logActivity } = await import("@/lib/admin/admin.server");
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
