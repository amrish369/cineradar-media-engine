import { InlineKeyboard } from "grammy";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { keepMsg } from "@/lib/telegram/bot/shared/keep-messages.server";
import type { MessageCtx, NoteWaitRow } from "@/lib/telegram/bot/types.server";
import { ADMIN_IDS } from "@/lib/telegram/config.server";
import { logChat, userDisplayName } from "@/lib/telegram/db.server";

/** User was asked for a request note: forward it to the admins. True = handled. */
export async function handleRequestNote(
  ctx: MessageCtx,
  text: string,
  wait: NoteWaitRow | null,
): Promise<boolean> {
  const uid = ctx.from.id;

  if (wait && new Date(wait.expires_at).getTime() > Date.now()) {
    await supabaseAdmin.from("payload_store").delete().eq("key", `note_wait_${uid}`);
    const reqId = (wait.data as { reqId?: number } | null)?.reqId;
    const { data: req } = await supabaseAdmin
      .from("requests")
      .select("title")
      .eq("id", reqId ?? 0)
      .maybeSingle();
    const note = text.slice(0, 800);
    await logChat(uid, "user", `[Request note #${reqId}] ${note}`);
    for (const adminId of ADMIN_IDS()) {
      const akb = new InlineKeyboard()
        .text("💬 Custom Reply", `req_reply_${uid}`)
        .row()
        .text(`✅ Fulfill #${reqId}`, `rdi_${reqId}`);
      const nm = await userDisplayName(uid);
      await keepMsg(adminId, () =>
        ctx.api.sendMessage(
          adminId,
          `📝 Request Note #${reqId}\n\n🎬 ${req?.title ?? "?"}\n👤 ${nm} (${uid})\n\n💬 ${note}`,
          { reply_markup: akb },
        ),
      ).catch(() => {});
    }
    await ctx.reply("✅ Aapka message request ke saath admin ko bhej diya gaya!").catch(() => {});
    return true;
  }

  return false;
}
