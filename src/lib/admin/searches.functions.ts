import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin/guard";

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
