import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin/guard";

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
    const { logActivity } = await import("@/lib/admin/admin.server");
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
      const { logActivity } = await import("@/lib/admin/admin.server");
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
