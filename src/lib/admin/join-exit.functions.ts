/* eslint-disable @typescript-eslint/no-explicit-any -- join_start_gate / exit_feedback are not in the generated Supabase types yet */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin/guard";

export interface ExitFeedbackRow {
  id: number;
  user_id: number;
  username: string | null;
  first_name: string | null;
  chat_title: string | null;
  group_kind: string;
  left_at: string;
  dm_status: string;
  reason: string | null;
  comment: string | null;
  rejoined_at: string | null;
}

export interface JoinGateRow {
  id: number;
  user_id: number;
  username: string | null;
  first_name: string | null;
  chat_title: string | null;
  kind: "request" | "muted";
  status: string;
  dm_sent: boolean;
  last_error: string | null;
  created_at: string;
  resolved_at: string | null;
}

const missingTable = (msg?: string) => !!msg && /does not exist|schema cache|relation/i.test(msg);

export const getJoinExitDashboard = createServerFn({ method: "GET" })
  .inputValidator((d: { days?: number; group?: string }) =>
    z
      .object({
        days: z.number().int().min(1).max(365).default(30),
        group: z.enum(["all", "main", "backup", "promo"]).default("all"),
      })
      .parse(d ?? {}),
  )
  .middleware([requireSupabaseAuth])
  .handler(async ({ context, data }) => {
    await assertAdmin(context.claims);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { getSettings } = await import("@/lib/telegram/settings.server");
    const { summarizeExits } = await import("@/lib/telegram/join-exit");
    const db = supabaseAdmin as any;
    const s = await getSettings(true);
    const settings = {
      join_start_gate: s.join_start_gate,
      join_start_mute: s.join_start_mute,
      exit_feedback: s.exit_feedback,
    };
    const since = new Date(Date.now() - data.days * 86_400_000).toISOString();

    let q = db
      .from("exit_feedback")
      .select(
        "id,user_id,username,first_name,chat_title,group_kind,left_at,dm_status,reason,comment,rejoined_at",
      )
      .gte("left_at", since)
      .order("left_at", { ascending: false })
      .limit(5000);
    if (data.group !== "all") q = q.eq("group_kind", data.group);
    const exits = await q;
    if (exits.error && missingTable(exits.error.message)) {
      return { ready: false, settings, summary: null, exits: [], gate: null, pending: [] };
    }
    if (exits.error) throw new Error(exits.error.message);
    const rows = (exits.data ?? []) as ExitFeedbackRow[];

    const count = async (f: (q: any) => any) => {
      const { count: n, error } = await f(
        db.from("join_start_gate").select("id", { count: "exact", head: true }),
      );
      if (error) throw new Error(error.message);
      return n ?? 0;
    };
    const [pendingRequests, pendingMuted, doneInPeriod, failedInPeriod, pendingList] =
      await Promise.all([
        count((x) => x.eq("status", "pending").eq("kind", "request")),
        count((x) => x.eq("status", "pending").eq("kind", "muted")),
        count((x) => x.eq("status", "done").gte("resolved_at", since)),
        count((x) => x.eq("status", "failed").gte("created_at", since)),
        db
          .from("join_start_gate")
          .select(
            "id,user_id,username,first_name,chat_title,kind,status,dm_sent,last_error,created_at,resolved_at",
          )
          .in("status", ["pending", "failed"])
          .order("created_at", { ascending: false })
          .limit(50),
      ]);

    return {
      ready: true,
      settings,
      summary: summarizeExits(rows),
      exits: rows.slice(0, 200),
      gate: { pendingRequests, pendingMuted, doneInPeriod, failedInPeriod },
      pending: (pendingList.data ?? []) as JoinGateRow[],
    };
  });

export const saveJoinExitSettings = createServerFn({ method: "POST" })
  .inputValidator(
    (d: { join_start_gate?: boolean; join_start_mute?: boolean; exit_feedback?: boolean }) =>
      z
        .object({
          join_start_gate: z.boolean().optional(),
          join_start_mute: z.boolean().optional(),
          exit_feedback: z.boolean().optional(),
        })
        .parse(d),
  )
  .middleware([requireSupabaseAuth])
  .handler(async ({ context, data }) => {
    const email = await assertAdmin(context.claims);
    const { setSetting } = await import("@/lib/telegram/settings.server");
    for (const k of ["join_start_gate", "join_start_mute", "exit_feedback"] as const) {
      if (typeof data[k] === "boolean") await setSetting(k, data[k]);
    }
    const { logActivity } = await import("@/lib/admin/admin.server");
    await logActivity(email, "join_exit.settings", data);
    return { ok: true };
  });

/** Admin override: approve held join requests / unmute without waiting for Start. */
export const releaseHeldUsers = createServerFn({ method: "POST" })
  .inputValidator((d: { ids?: number[] }) =>
    z.object({ ids: z.array(z.number().int()).max(500).optional() }).parse(d ?? {}),
  )
  .middleware([requireSupabaseAuth])
  .handler(async ({ context, data }) => {
    const email = await assertAdmin(context.claims);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { activeBotToken, tg } = await import("@/lib/telegram/telegram-file.server");
    const db = supabaseAdmin as any;
    let q = db
      .from("join_start_gate")
      .select("id,user_id,chat_id,kind")
      .in("status", ["pending", "failed"])
      .limit(500);
    if (data.ids?.length) q = q.in("id", data.ids);
    const { data: rows, error } = await q;
    if (error) throw new Error(error.message);
    const token = await activeBotToken();
    let done = 0;
    const errors: string[] = [];
    for (const r of rows ?? []) {
      let res;
      if (r.kind === "request") {
        res = await tg(token, "approveChatJoinRequest", { chat_id: r.chat_id, user_id: r.user_id });
      } else {
        const chat = await tg(token, "getChat", { chat_id: r.chat_id });
        res = await tg(token, "restrictChatMember", {
          chat_id: r.chat_id,
          user_id: r.user_id,
          permissions: chat.result?.permissions ?? { can_send_messages: true },
        });
      }
      const ok =
        res.ok || /USER_ALREADY_PARTICIPANT|HIDE_REQUESTER_MISSING/i.test(res.description || "");
      if (ok) done++;
      else if (errors.length < 3) errors.push(res.description || "failed");
      await db
        .from("join_start_gate")
        .update({
          status: ok ? "done" : "failed",
          resolved_at: new Date().toISOString(),
          last_error: ok ? null : (res.description || "failed").slice(0, 200),
        })
        .eq("id", r.id);
      await new Promise((x) => setTimeout(x, 40));
    }
    const { logActivity } = await import("@/lib/admin/admin.server");
    await logActivity(email, "join_exit.release", { total: rows?.length ?? 0, done });
    return { total: rows?.length ?? 0, done, errors };
  });
