import { joinPromptAt, sendJoinPrompt } from "@/lib/telegram/bot/access/join-prompts.server";
import type { BotApi, FileSendOpts } from "@/lib/telegram/bot/types.server";
import { isAdmin } from "@/lib/telegram/config.server";
import type { MovieRow } from "@/lib/telegram/db.server";
import { defer } from "@/lib/telegram/deferred";

export function fileKindFromMessage(
  msg: { document?: unknown } | null | undefined,
): "video" | "document" {
  return msg?.document ? "document" : "video";
}

/**
 * Every file going to a user's DM is checked live: user must be in BOTH the
 * main and backup group right now. Groups/channels (negative ids) and admins
 * are not checked. Throws GateBlockedError and shows the join prompt (max once
 * a minute) when the user is not allowed.
 */
async function assertCanReceiveFile(api: BotApi, chatId: number | string) {
  const uid = Number(chatId);
  if (!Number.isFinite(uid) || uid <= 0) return;
  if (isAdmin(uid)) return;
  const { getUserGateStatus, GateBlockedError } = await import("@/lib/telegram/membership.server");
  const st = await getUserGateStatus(api, uid, { assumeStarted: true });
  if (st.ok) return;
  const last = joinPromptAt.get(uid) || 0;
  if (Date.now() - last > 60_000) {
    joinPromptAt.set(uid, Date.now());
    await sendJoinPrompt(api, uid, undefined, st.missing).catch(() => {});
  }
  throw new GateBlockedError(st);
}

export function isGateBlocked(e: unknown): boolean {
  return (e as { name?: string } | null)?.name === "GateBlockedError";
}

export async function sendMovieFile(
  api: BotApi,
  chatId: number | string,
  movie: MovieRow,
  opts: FileSendOpts,
) {
  await assertCanReceiveFile(api, chatId);
  const sent = await sendMovieFileRaw(api, chatId, movie, opts);
  // Dashboard downloads graph / top downloads (users only, not groups or channels).
  const uid = Number(chatId);
  if (Number.isFinite(uid) && uid > 0) {
    // Background: every caller (webhook, dashboard delivery) flushes deferred work.
    defer("log download", async () => {
      const { logDownload } = await import("@/lib/telegram/insights.server");
      await logDownload(uid, movie);
    });
  }
  return sent;
}

async function sendMovieFileRaw(
  api: BotApi,
  chatId: number | string,
  movie: MovieRow,
  opts: FileSendOpts,
) {
  if (movie.storage_chat_id && movie.storage_message_id) {
    try {
      return await api.copyMessage(chatId, movie.storage_chat_id, movie.storage_message_id, opts);
    } catch (e) {
      console.error(
        "[sendMovieFile] copyMessage failed, falling back to file_id",
        movie.id,
        (e as Error).message,
      );
    }
  }
  if (movie.file_kind === "document") {
    return api.sendDocument(chatId, movie.file_id, opts);
  }
  return api.sendVideo(chatId, movie.file_id, opts);
}
