import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin/guard";

export const listBotTokens = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.claims);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data } = await supabaseAdmin
      .from("bot_tokens")
      .select("id,name,is_active,enabled,bot_username,notes,created_at,updated_at,token")
      .order("created_at", { ascending: false });
    // mask tokens
    const masked = (data ?? []).map((b) => ({
      ...b,
      token_preview:
        typeof b.token === "string" && b.token.length > 12
          ? b.token.slice(0, 8) + "..." + b.token.slice(-4)
          : "***",
      token: undefined,
    }));
    return { rows: masked };
  });

export const addBotToken = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { name: string; token: string; notes?: string }) =>
    z
      .object({
        name: z.string().min(1).max(60),
        token: z.string().regex(/^\d+:[A-Za-z0-9_-]{20,}$/, "Invalid Telegram bot token"),
        notes: z.string().max(500).optional(),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const email = await assertAdmin(context.claims);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    // Same token already saved? Re-use the existing row instead of erroring.
    const { data: dup } = await supabaseAdmin
      .from("bot_tokens")
      .select("id")
      .eq("token", data.token)
      .maybeSingle();
    if (dup) {
      const { syncBotWebhook } = await import("@/lib/admin/admin.server");
      const h = await syncBotWebhook(dup.id, await publicOrigin());
      return {
        ok: true,
        id: dup.id,
        username: null,
        storageWarning: "Yeh token pehle se saved tha — webhook dobara register kar diya.",
        webhook: h.url,
        webhookError: h.ok ? null : (h.error ?? null),
      };
    }
    // test the token
    let j;
    try {
      const res = await fetch(`https://api.telegram.org/bot${data.token}/getMe`);
      j = await res.json();
    } catch (e) {
      throw new Error(`Telegram se connect nahi ho paya: ${(e as Error).message}`);
    }
    if (!j.ok) throw new Error(`Token rejected by Telegram: ${j.description || "unknown"}`);
    const username = j.result?.username ?? null;
    // verify the bot is admin in the configured storage channel (otherwise it
    // cannot copyMessage and every download will fail with "chat not found").
    let storageWarning: string | null = null;
    try {
      const { getSettings } = await import("@/lib/telegram/settings.server");
      const s = await getSettings();
      const meRes = await fetch(
        `https://api.telegram.org/bot${data.token}/getChatMember?chat_id=${s.storage_channel_id}&user_id=${j.result.id}`,
      );
      const meJ = await meRes.json();
      if (!meJ.ok) {
        storageWarning = `Bot @${username} ko storage channel (${s.storage_channel_id}) mein add karein. Telegram: ${meJ.description}`;
      } else if (!["administrator", "creator"].includes(meJ.result?.status)) {
        storageWarning = `Bot @${username} storage channel mein hai but ADMIN nahi — promote karein.`;
      }
    } catch (e) {
      storageWarning = `Storage check fail: ${(e as Error).message}`;
    }
    const { data: row, error } = await supabaseAdmin
      .from("bot_tokens")
      .insert({
        name: data.name,
        token: data.token,
        notes: data.notes ?? null,
        bot_username: username,
      })
      .select("id")
      .single();
    if (error) throw new Error(`DB save failed: ${error.message}`);
    const { logActivity, syncBotWebhook } = await import("@/lib/admin/admin.server");
    // Auto-register this bot's OWN webhook so multiple bots can run together.
    let hook: { ok: boolean; url: string; error?: string };
    try {
      hook = await syncBotWebhook(row.id, await publicOrigin());
    } catch (e) {
      hook = { ok: false, url: "", error: (e as Error).message };
    }
    await logActivity(email, "bot.add", { id: row.id, username, storageWarning, hook });
    return {
      ok: true,
      id: row.id,
      username,
      storageWarning,
      webhook: hook.url,
      webhookError: hook.ok ? null : (hook.error ?? null),
    };
  });

export const toggleBotEnabled = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { id: number; enabled: boolean }) => d)
  .handler(async ({ context, data }) => {
    const email = await assertAdmin(context.claims);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    await supabaseAdmin
      .from("bot_tokens")
      .update({ enabled: data.enabled, updated_at: new Date().toISOString() })
      .eq("id", data.id);
    const { logActivity } = await import("@/lib/admin/admin.server");
    await logActivity(email, "bot.toggle", { id: data.id, enabled: data.enabled });
    return { ok: true };
  });

export const setActiveBot = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { id: number }) => d)
  .handler(async ({ context, data }) => {
    const email = await assertAdmin(context.claims);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    await supabaseAdmin.from("bot_tokens").update({ is_active: false }).neq("id", -1);
    await supabaseAdmin
      .from("bot_tokens")
      .update({ is_active: true, updated_at: new Date().toISOString() })
      .eq("id", data.id);
    const { logActivity, syncBotWebhook } = await import("@/lib/admin/admin.server");
    // Main bot shift: make sure the new main bot's webhook is live, and refresh
    // every other enabled bot's webhook so they all keep working side by side.
    const origin = await publicOrigin();
    const main = await syncBotWebhook(data.id, origin);
    const { data: others } = await supabaseAdmin
      .from("bot_tokens")
      .select("id")
      .eq("enabled", true)
      .neq("id", data.id);
    const results: Array<{ id: number; ok: boolean; error?: string }> = [];
    for (const o of others ?? []) {
      const r = await syncBotWebhook(o.id, origin);
      results.push({ id: o.id, ok: r.ok, ...(r.error ? { error: r.error } : {}) });
    }
    await logActivity(email, "bot.set_active", { id: data.id, main, others: results });
    return { ok: true, main, others: results };
  });

export const removeBotToken = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { id: number }) => d)
  .handler(async ({ context, data }) => {
    const email = await assertAdmin(context.claims);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    await supabaseAdmin.from("bot_tokens").delete().eq("id", data.id);
    const { logActivity } = await import("@/lib/admin/admin.server");
    await logActivity(email, "bot.remove", { id: data.id });
    return { ok: true };
  });

export const testBotConnection = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { id: number }) => d)
  .handler(async ({ context, data }) => {
    await assertAdmin(context.claims);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: row } = await supabaseAdmin
      .from("bot_tokens")
      .select("token")
      .eq("id", data.id)
      .maybeSingle();
    if (!row) throw new Error("Bot not found");
    const res = await fetch(`https://api.telegram.org/bot${row.token}/getMe`);
    const j = await res.json();
    return { ok: !!j.ok, info: j.result ?? null, error: j.description ?? null };
  });

export async function publicOrigin(): Promise<string> {
  const configured = process.env.PUBLIC_APP_URL?.trim();

  if (!configured) {
    throw new Error("PUBLIC_APP_URL is required");
  }

  const parsed = new URL(configured);

  if (parsed.protocol !== "https:") {
    throw new Error("PUBLIC_APP_URL must use HTTPS");
  }

  if (parsed.pathname !== "/" || parsed.search || parsed.hash) {
    throw new Error("PUBLIC_APP_URL must be an origin only");
  }

  return parsed.origin;
}

export const getBotWebhookInfo = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { id: number }) => d)
  .handler(async ({ context, data }) => {
    await assertAdmin(context.claims);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: row } = await supabaseAdmin
      .from("bot_tokens")
      .select("token")
      .eq("id", data.id)
      .maybeSingle();
    if (!row) throw new Error("Bot not found");
    const token = row.token as string;
    const [me, info] = await Promise.all([
      fetch(`https://api.telegram.org/bot${token}/getMe`).then((r) => r.json()),
      fetch(`https://api.telegram.org/bot${token}/getWebhookInfo`).then((r) => r.json()),
    ]);
    const expectedUrl = `${await publicOrigin()}/api/public/telegram/webhook/${data.id}`;
    return {
      ok: !!me.ok,
      me: me.result ?? null,
      webhook: info.result ?? null,
      expectedUrl,
      online: !!me.ok,
      matches: info.result?.url === expectedUrl,
    };
  });

export const registerBotWebhook = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { id: number; dropPending?: boolean }) => d)
  .handler(async ({ context, data }) => {
    const email = await assertAdmin(context.claims);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: row } = await supabaseAdmin
      .from("bot_tokens")
      .select("token,bot_username")
      .eq("id", data.id)
      .maybeSingle();
    if (!row) throw new Error("Bot not found");
    const token = row.token as string;
    const { webhookSecret } = await import("@/lib/telegram/config.server");
    const secret = await webhookSecret(token);
    const webhookUrl = `${await publicOrigin()}/api/public/telegram/webhook/${data.id}`;
    const res = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        url: webhookUrl,
        secret_token: secret,
        allowed_updates: [
          "message",
          "edited_message",
          "callback_query",
          "chat_join_request",
          "my_chat_member",
          "chat_member",
          "channel_post",
          "edited_channel_post",
        ],
        drop_pending_updates: !!data.dropPending,
      }),
    });
    const j = await res.json();
    if (!j.ok) throw new Error(`setWebhook failed: ${j.description || "unknown"}`);
    // Refresh bot_username if missing
    if (!row.bot_username) {
      const me = await fetch(`https://api.telegram.org/bot${token}/getMe`).then((r) => r.json());
      if (me.ok) {
        await supabaseAdmin
          .from("bot_tokens")
          .update({
            bot_username: me.result.username,
            updated_at: new Date().toISOString(),
          })
          .eq("id", data.id);
      }
    }
    const { logActivity } = await import("@/lib/admin/admin.server");
    await logActivity(email, "bot.webhook.register", { id: data.id, url: webhookUrl });
    return { ok: true, url: webhookUrl };
  });

export const deleteBotWebhook = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { id: number; dropPending?: boolean }) => d)
  .handler(async ({ context, data }) => {
    const email = await assertAdmin(context.claims);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: row } = await supabaseAdmin
      .from("bot_tokens")
      .select("token")
      .eq("id", data.id)
      .maybeSingle();
    if (!row) throw new Error("Bot not found");
    const token = row.token as string;
    const res = await fetch(`https://api.telegram.org/bot${token}/deleteWebhook`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ drop_pending_updates: !!data.dropPending }),
    });
    const j = await res.json();
    if (!j.ok) throw new Error(`deleteWebhook failed: ${j.description || "unknown"}`);
    const { logActivity } = await import("@/lib/admin/admin.server");
    await logActivity(email, "bot.webhook.delete", { id: data.id });
    return { ok: true };
  });

export const registerBotCommands = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { id: number }) => d)
  .handler(async ({ context, data }) => {
    const email = await assertAdmin(context.claims);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: row } = await supabaseAdmin
      .from("bot_tokens")
      .select("token")
      .eq("id", data.id)
      .maybeSingle();
    if (!row) throw new Error("Bot not found");
    const token = row.token as string;
    const commands = [
      { command: "start", description: "Start the bot" },
      { command: "help", description: "Show all commands" },
      { command: "random", description: "Random movie suggestion" },
      { command: "debate", description: "Live voting" },
      { command: "myrequests", description: "Your movie requests" },
    ];
    const res = await fetch(`https://api.telegram.org/bot${token}/setMyCommands`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ commands }),
    });
    const j = await res.json();
    if (!j.ok) throw new Error(`setMyCommands failed: ${j.description || "unknown"}`);
    const { logActivity } = await import("@/lib/admin/admin.server");
    await logActivity(email, "bot.commands.register", { id: data.id });
    return { ok: true, count: commands.length };
  });
