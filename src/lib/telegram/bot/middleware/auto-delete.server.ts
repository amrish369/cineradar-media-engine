import { Bot } from "grammy";
import { keepChats } from "@/lib/telegram/bot/shared/keep-messages.server";
import { defer, deferAfterReply } from "@/lib/telegram/deferred";
import { enqueueDelete } from "@/lib/telegram/delete-queue.server";
import { getSettings } from "@/lib/telegram/settings.server";

export function registerAutoDeleteOutgoing(bot: Bot, botId: number | null) {
  // ── Universal auto-delete: har outgoing message (text/photo/video/document/
  // copyMessage/media group) queue me chala jata hai. Storage channel skip.
  const AUTO_DELETE_METHODS = new Set([
    "sendMessage",
    "sendPhoto",
    "sendVideo",
    "sendDocument",
    "sendAnimation",
    "sendAudio",
    "sendVoice",
    "sendSticker",
    "sendMediaGroup",
    "copyMessage",
    "forwardMessage",
  ]);

  bot.api.config.use(async (prev, method, payload, signal) => {
    const res = await prev(method, payload, signal);
    try {
      if (AUTO_DELETE_METHODS.has(method as string)) {
        const chatId = Number((payload as { chat_id?: unknown } | undefined)?.chat_id);
        // keepMsg() is only active while its send is in flight, so read it now.
        if (Number.isFinite(chatId) && !keepChats.has(chatId)) {
          // Queue the delete in the background: the next reply doesn't wait for this DB write.
          defer("auto-delete outgoing", async () => {
            const s = await getSettings();
            const storage = Number(s.storage_channel_id);
            if (s.autodelete_status && chatId !== storage) {
              // grammY transformers can receive either Telegram's response envelope
              // or the already-unwrapped result depending on the active API client.
              const response = res;
              const result: unknown = response?.ok === true ? response.result : response;
              const values = Array.isArray(result) ? result : [result];
              const ids = values.map(
                (value) => (value as { message_id?: number } | null)?.message_id,
              );
              await enqueueDelete(chatId, ids, s.autodelete_timer, botId);
            }
          });
        }
      }
    } catch (e) {
      console.error("[auto-delete transformer]", (e as Error).message);
    }
    return res;
  });
}

export function registerAutoDeleteIncoming(bot: Bot, botId: number | null) {
  // Incoming messages (user + admin, private + group) bhi delete queue me.
  bot.use(async (ctx, next) => {
    const chatId = ctx.chat?.id;
    const msgId = ctx.message?.message_id ?? ctx.editedMessage?.message_id;
    if (chatId && msgId) {
      // Background: queuing the user's message for deletion must not delay the reply.
      deferAfterReply("auto-delete incoming", async () => {
        const s = await getSettings();
        if (s.autodelete_status && Number(chatId) !== Number(s.storage_channel_id)) {
          await enqueueDelete(chatId, [msgId], s.autodelete_timer, botId);
        }
      });
    }
    return next();
  });
}
