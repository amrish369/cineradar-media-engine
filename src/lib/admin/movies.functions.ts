import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Database } from "@/integrations/supabase/types";
import { assertAdmin } from "@/lib/admin/guard";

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
    const { logActivity } = await import("@/lib/admin/admin.server");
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
    const { logActivity } = await import("@/lib/admin/admin.server");
    await logActivity(email, "movie.delete", { ids: data.ids });
    return { ok: true, deleted: data.ids.length };
  });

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
    const { logActivity } = await import("@/lib/admin/admin.server");
    await logActivity(email, "movie.rearchive", { id: movie.id, message_id: j.result.message_id });
    return {
      ok: true,
      storage_chat_id: s.storage_channel_id,
      storage_message_id: j.result.message_id,
    };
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
