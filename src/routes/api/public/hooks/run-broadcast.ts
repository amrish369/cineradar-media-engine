import { createFileRoute } from "@tanstack/react-router";
import { verifyHookSecret } from "@/lib/telegram/hook-auth.server";

async function tick() {
  const { getRunningBroadcast, processBroadcastBatch } =
    await import("@/lib/telegram/broadcast.server");
  const job = await getRunningBroadcast();
  if (!job) return { running: false };
  const j = await processBroadcastBatch(job.id);
  return {
    running: j?.status === "running",
    id: job.id,
    processed: j?.processed,
    total: j?.total,
    status: j?.status,
  };
}

/** Optional external trigger (e.g. Supabase pg_cron) to advance a running broadcast by one batch. */
export const Route = createFileRoute("/api/public/hooks/run-broadcast")({
  server: {
    handlers: {
      POST: async ({ request }) => verifyHookSecret(request) ?? Response.json(await tick()),
      GET: async ({ request }) => verifyHookSecret(request) ?? Response.json(await tick()),
    },
  },
});
