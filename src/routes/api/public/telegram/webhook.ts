import { createFileRoute } from "@tanstack/react-router";
import { createBot } from "@/lib/telegram/bot.server";
import { flushDeferred } from "@/lib/telegram/deferred";
import {
  cachedActiveBot,
  cachedBotInfo,
  cachedWebhookSecret,
  rememberBotInfo,
} from "@/lib/telegram/webhook-cache.server";
import { webhookCallback } from "grammy";

const legacyBotIds = new Map<string, number>();

export const Route = createFileRoute("/api/public/telegram/webhook")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const got = request.headers.get("x-telegram-bot-api-secret-token") || "";
        // Candidate tokens: the env BOT_TOKEN (legacy) and the active panel bot.
        const candidates: string[] = [];
        if (process.env.BOT_TOKEN) candidates.push(process.env.BOT_TOKEN);
        const active = await cachedActiveBot(async () => {
          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
          const { data } = await supabaseAdmin
            .from("bot_tokens")
            .select("id,token")
            .eq("is_active", true)
            .eq("enabled", true)
            .maybeSingle();
          return data?.token ? { id: Number(data.id), token: data.token as string } : null;
        });
        if (active?.token) candidates.push(active.token);

        let token: string | null = null;
        for (const c of candidates) {
          if ((await cachedWebhookSecret(c)) === got) {
            token = c;
            break;
          }
        }
        if (!token) return new Response("Unauthorized", { status: 401 });
        let activeBotId = active?.token === token ? active.id : null;
        if (activeBotId === null) {
          // Legacy env token: use its Bots-page row (if any) so its users are tracked per bot.
          if (legacyBotIds.has(token)) {
            activeBotId = legacyBotIds.get(token) ?? null;
          } else {
            const { botIdForToken } = await import("@/lib/telegram/broadcast.server");
            activeBotId = await botIdForToken(token).catch(() => null);
            if (activeBotId !== null) legacyBotIds.set(token, activeBotId);
          }
        }
        const bot = createBot(
          token,
          Number.isFinite(activeBotId) ? activeBotId : null,
          cachedBotInfo(token),
        );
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
          console.error("[telegram webhook]", (e as Error).message);
          await flushDeferred().catch(() => {});
          return new Response("ok", { status: 200 });
        }
      },
    },
  },
});
