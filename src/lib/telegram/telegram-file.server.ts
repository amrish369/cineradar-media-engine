/* eslint-disable @typescript-eslint/no-explicit-any -- new audit tables and Telegram API payloads are untyped JSON */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { classifyFileError, classifyStorageError } from "./series-audit";

export interface TgResult<T = any> {
  ok: boolean;
  result?: T;
  description?: string;
  error_code?: number;
}

/** Token of the bot that delivers files; file_ids are only valid for that bot. */
export async function activeBotToken(): Promise<string> {
  const { data } = await supabaseAdmin
    .from("bot_tokens")
    .select("token")
    .eq("is_active", true)
    .maybeSingle();
  const token = (data as { token?: string } | null)?.token || process.env.BOT_TOKEN;
  if (!token) throw new Error("No active bot token configured");
  return token;
}

export async function tg<T = any>(
  token: string,
  method: string,
  body: Record<string, unknown>,
): Promise<TgResult<T>> {
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    const json = (await res.json().catch(() => null)) as TgResult<T> | null;
    if (!json) return { ok: false, description: `HTTP ${res.status}`, error_code: res.status };
    return json;
  } catch (e) {
    return { ok: false, description: `network: ${(e as Error).message}`, error_code: 0 };
  }
}

/** Read-only check that a stored file_id is still usable by the active bot. */
export async function checkFileId(token: string, fileId: string | null | undefined) {
  if (!fileId) return { check: "permanent" as const, error: "file_id missing" };
  const r = await tg(token, "getFile", { file_id: fileId });
  if (r.ok) return { check: "ok" as const, error: null };
  return {
    check: classifyFileError(r.description, r.error_code),
    error: r.description || "unknown",
  };
}

/**
 * Probe the storage-channel backup by forwarding it inside the same channel and
 * deleting only that temporary forward. The original backup message is never touched.
 * Returns a fresh file_id usable by the active bot when the backup exists.
 */
export async function probeStorageMessage(token: string, chatId: number, messageId: number) {
  const r = await tg<any>(token, "forwardMessage", {
    chat_id: chatId,
    from_chat_id: chatId,
    message_id: messageId,
    disable_notification: true,
  });
  if (!r.ok || !r.result) {
    return {
      check: classifyStorageError(r.description, r.error_code),
      error: r.description || "unknown",
      fileId: null,
      fileKind: null,
      fileSize: null,
    };
  }
  const msg = r.result;
  const media = msg.video || msg.document || msg.animation || null;
  if (msg.message_id)
    await tg(token, "deleteMessage", { chat_id: chatId, message_id: msg.message_id });
  if (!media?.file_id)
    return {
      check: "permanent" as const,
      error: "storage message has no file",
      fileId: null,
      fileKind: null,
      fileSize: null,
    };
  return {
    check: "ok" as const,
    error: null,
    fileId: media.file_id as string,
    fileKind: (msg.document ? "document" : "video") as "document" | "video",
    fileSize: (media.file_size as number | undefined) ?? null,
  };
}
