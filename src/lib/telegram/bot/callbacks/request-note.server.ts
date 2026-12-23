import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { meName } from "@/lib/telegram/bot/shared/links.server";
import type { CallbackCtx } from "@/lib/telegram/bot/types.server";

export async function handleRequestNoteButton(ctx: CallbackCtx) {
  const data = ctx.callbackQuery.data;
  const uid = ctx.from.id;

  const reqId = Number(data.slice("req_note_".length));
  if (!Number.isFinite(reqId)) return ctx.answerCallbackQuery();
  await supabaseAdmin.from("payload_store").delete().eq("key", `note_wait_${uid}`);
  await supabaseAdmin.from("payload_store").insert({
    key: `note_wait_${uid}`,
    data: { reqId },
    expires_at: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
  });
  await ctx.answerCallbackQuery();
  await ctx.api
    .sendMessage(
      uid,
      `💬 Apni baat likh kar bhejein (optional)\n\nJaise: Hindi Dubbed chahiye, 1080p, season 2, ya koi aur detail.\nAgle 15 minute mein jo message bhejoge woh request ke saath admin ko jayega.`,
    )
    .catch(async () => {
      await ctx
        .reply(
          `▶️ Note likhne ke liye pehle bot ko DM mein start karein: https://t.me/${meName(ctx)}`,
        )
        .catch(() => {});
    });
  return;
}
