import { createFileRoute } from "@tanstack/react-router";
import { createBot } from "@/lib/telegram/bot.server";
import { flushDeferred } from "@/lib/telegram/deferred";
import {
  cachedBotInfo,
  cachedBotTokenRow,
  cachedWebhookSecret,
  rememberBotInfo,
} from "@/lib/telegram/webhook-cache.server";
import { webhookCallback } from "grammy";

export const Route = createFileRoute("/api/public/telegram/webhook/$botId")({
  server: {
    handlers: {
      POST: async ({ request, params }) => {
        const botId = Number(params.botId);
        if (!Number.isFinite(botId) || botId <= 0) {
          return new Response("Bad bot id", { status: 400 });
        }
        // Cached for 30 s per isolate: saves one DB round trip on every message.
        const row = await cachedBotTokenRow(botId, async (id) => {
          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
          const { data } = await supabaseAdmin
            .from("bot_tokens")
            .select("token,enabled")
            .eq("id", id)
            .maybeSingle();
          if (!data) return null;
          return { token: data.token as string, enabled: data.enabled !== false };
        });
        if (!row) return new Response("Bot not found", { status: 404 });
        if (!row.enabled) {
          return new Response("Bot disabled", { status: 200 });
        }
        const token = row.token;
        const expected = await cachedWebhookSecret(token);
        const got = request.headers.get("x-telegram-bot-api-secret-token") || "";
        if (got !== expected) return new Response("Unauthorized", { status: 401 });

        // Reuse the bot's getMe result instead of calling Telegram on every update.
        const bot = createBot(token, botId, cachedBotInfo(token));
        await bot.init();
        rememberBotInfo(token, bot.botInfo);
        const handler = webhookCallback(bot, "std/http");
        try {
          const res = await handler(request);
          // Logs and auto-delete entries for this update first, then the broadcast.
          await flushDeferred();
          // The user's reply is already sent; use the rest of this request to push a running broadcast on.
          const { piggybackBroadcast } = await import("@/lib/telegram/broadcast.server");
          await piggybackBroadcast().catch((e) =>
            console.error("[webhook] broadcast", (e as Error).message),
          );
          // Background writes started by the broadcast batch.
          await flushDeferred();
          return res;
        } catch (e) {
          console.error(`[telegram webhook bot ${botId}]`, (e as Error).message);
          await flushDeferred().catch(() => {});
          return new Response("ok", { status: 200 });
        }
      },
    },
  },
});
