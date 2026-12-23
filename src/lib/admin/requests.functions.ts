import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin/guard";
import type { RawRequest } from "@/lib/admin/request-groups";

export const listRequestGroups = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { status?: "pending" | "fulfilled" | "all" }) =>
    z.object({ status: z.enum(["pending", "fulfilled", "all"]).default("pending") }).parse(d ?? {}),
  )
  .handler(async ({ context, data }) => {
    await assertAdmin(context.claims);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { groupRequests } = await import("@/lib/admin/request-groups");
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
    const { deliverFileToRequesters } =
      await import("@/lib/telegram/bot/delivery/deliver-to-requesters.server");
    const res = await deliverFileToRequesters(data.movieId, data.requestIds);
    const { logActivity } = await import("@/lib/admin/admin.server");
    await logActivity(email, "request.send_file", {
      movie_id: data.movieId,
      requests: data.requestIds.length,
      sent: res.sent,
      join_pending: res.joinPending,
      failed: res.failed.length,
    });
    return res;
  });
