import { Bot } from "grammy";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  relayAdminToUser,
  relayUserToAdmin,
} from "@/lib/telegram/bot/messages/conversation.server";
import { handleRequestNote } from "@/lib/telegram/bot/messages/request-note.server";
import { handleSearchMessage } from "@/lib/telegram/bot/search/handle-search.server";
import { handleAdminWizard } from "@/lib/telegram/bot/upload/admin-wizard.server";
import { handleUploadFile } from "@/lib/telegram/bot/upload/receive-file.server";
import { isAdmin } from "@/lib/telegram/config.server";
import { trackUser, getActiveConvo, getPendingUpload } from "@/lib/telegram/db.server";
import { defer } from "@/lib/telegram/deferred";

export function registerMessageHandler(bot: Bot, botId: number | null) {
  bot.on("message", async (ctx) => {
    const msg = ctx.message;
    const uid = ctx.from!.id;
    const isA = isAdmin(uid);
    // Stats only (last seen / message count / subscriber list) — don't hold the reply for it.
    defer("trackUser", () => trackUser(uid, ctx.from?.first_name, ctx.from?.username, botId));
    // Both lookups below are needed for a text message — fetch them together, not one after another.
    const convoP = msg.text ? getActiveConvo() : Promise.resolve(null);
    const noteWaitP =
      msg.text && !msg.text.startsWith("/") && ctx.chat?.type === "private"
        ? supabaseAdmin
            .from("payload_store")
            .select("data, expires_at")
            .eq("key", `note_wait_${uid}`)
            .maybeSingle()
            .then(({ data }) => data)
        : Promise.resolve(null);
    // Avoid an unhandled rejection if we return before awaiting one of them.
    convoP.catch(() => {});
    noteWaitP.then(undefined, () => {});

    if (isA && msg.text && !msg.text.startsWith("/")) {
      if (await relayAdminToUser(ctx, msg.text, convoP)) return;
    }
    if (!isA && msg.text) {
      if (await relayUserToAdmin(ctx, msg.text, convoP)) return;
    }
    if (msg.text && !msg.text.startsWith("/") && ctx.chat?.type === "private") {
      if (await handleRequestNote(ctx, msg.text, await noteWaitP)) return;
    }
    if (isA && (msg.video || msg.document)) return handleUploadFile(ctx);
    if (isA && msg.text) {
      const pend = await getPendingUpload(uid);
      if (pend) return handleAdminWizard(ctx, msg.text, pend);
    }
    return handleSearchMessage(ctx);
  });
}
