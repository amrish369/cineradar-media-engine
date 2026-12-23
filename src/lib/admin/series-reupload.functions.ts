import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin/guard";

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
