import { keepMsg } from "@/lib/telegram/bot/shared/keep-messages.server";
import { escapeMarkdown } from "@/lib/telegram/bot/shared/text.server";
import type { MessageCtx, ActiveConvoPromise } from "@/lib/telegram/bot/types.server";
import { getPendingUpload, userDisplayName, logChat } from "@/lib/telegram/db.server";

/** Admin in an open conversation: the typed text goes straight to that user. True = handled. */
export async function relayAdminToUser(
  ctx: MessageCtx,
  text: string,
  convoP: ActiveConvoPromise,
): Promise<boolean> {
  const uid = ctx.from.id;

  const active = await convoP;
  if (active && active.admin_id === uid) {
    const pend = await getPendingUpload(uid);
    if (!pend) {
      try {
        await keepMsg(active.target_user_id, () =>
          ctx.api.sendMessage(
            active.target_user_id,
            `📣 *CineRadar Admin:*\n\n${escapeMarkdown(text)}`,
            { parse_mode: "Markdown" },
          ),
        );
        await ctx.reply(`✅ Bhej diya to ${active.target_user_id}`);
      } catch (e) {
        await ctx.reply(`❌ Failed: ${(e as Error).message}`);
      }
      return true;
    }
  }

  return false;
}

/** User in an open conversation: the text goes to the admin instead of search. True = handled. */
export async function relayUserToAdmin(
  ctx: MessageCtx,
  text: string,
  convoP: ActiveConvoPromise,
): Promise<boolean> {
  const uid = ctx.from.id;

  const active = await convoP;
  if (active && active.target_user_id === uid) {
    if (text.startsWith("/")) {
      await ctx
        .reply(
          `🔒 *Abhi aap admin se baat kar rahe hain.*\n\nIs waqt commands available nahi hain.\nSeedha message karein — admin jawab denge.`,
          { parse_mode: "Markdown" },
        )
        .catch(() => {});
      return true;
    }
    const name = await userDisplayName(uid);
    await logChat(uid, "user", text);
    try {
      await keepMsg(active.admin_id, () =>
        ctx.api.sendMessage(active.admin_id, `💬 [${name}] (${uid}):\n\n${text}`),
      );
    } catch (e) {
      console.warn("[forward to admin]", (e as Error).message);
    }
    return true;
  }

  return false;
}
