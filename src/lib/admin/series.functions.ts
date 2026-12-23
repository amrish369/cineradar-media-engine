import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin/guard";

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
      const { logActivity } = await import("@/lib/admin/admin.server");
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
    const { logActivity } = await import("@/lib/admin/admin.server");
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
    const { logActivity } = await import("@/lib/admin/admin.server");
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
