import { InlineKeyboard, Bot, type Context } from "grammy";
import type { BotApi } from "@/lib/telegram/bot/types.server";
import { joinPromptText, type GateMissing } from "@/lib/telegram/bot-copy";
import { getSettings, asHttpsLink } from "@/lib/telegram/settings.server";

export const joinPromptAt = new Map<number, number>();

/** Join-groups prompt in the user's DM (works with any bot api instance). */
export async function sendJoinPrompt(
  api: BotApi,
  uid: number,
  intro?: string,
  missing?: GateMissing[] | null,
) {
  const s = await getSettings();
  const kb = new InlineKeyboard();
  const mainLink = asHttpsLink(s.main_group_link || s.force_join_link);
  const backupLink = asHttpsLink(s.backup_group_link);
  addJoinButtons(kb, mainLink, backupLink, missing);
  kb.text("✅ Join Kar Liya — Verify", "verify_join");
  await api.sendMessage(uid, intro ?? joinPromptText(missing), {
    parse_mode: "Markdown",
    reply_markup: kb,
  });
}

/** Join buttons only for groups still missing (both when the state is unknown). */
function addJoinButtons(
  kb: InlineKeyboard,
  mainLink: string | null,
  backupLink: string | null,
  missing?: GateMissing[] | null,
) {
  const need = (k: GateMissing) => !Array.isArray(missing) || missing.includes(k);
  if (mainLink && need("main")) kb.url("📢 Main Group Join Karo", mainLink).row();
  if (backupLink && need("backup")) kb.url("🗂️ Backup Group Join Karo", backupLink).row();
}

export function startAndJoinKb(uname: string): InlineKeyboard {
  return new InlineKeyboard().url("▶️ Start & Join All", `https://t.me/${uname}?start=join`);
}

export async function sendJoinAllInDm(bot: Bot, uid: number) {
  await sendJoinPrompt(
    bot.api,
    uid,
    `🎬 *CineRadar mein swagat hai!*\n\n` +
      `File lene ke liye *Main* aur *Backup* dono group join karo, phir *✅ Verify* dabao.\n` +
      `Verify ke baad group mein ya yahin movie ka naam bhejo — file isi DM mein aayegi.`,
  ).catch((e) => console.error("[sendJoinAllInDm]", (e as Error).message));
}

export async function sendForceJoinMsg(ctx: Context, missing?: GateMissing[] | null) {
  const s = await getSettings();
  const mainLink = asHttpsLink(s.main_group_link || s.force_join_link);
  const backupLink = asHttpsLink(s.backup_group_link);
  const kb = new InlineKeyboard();
  addJoinButtons(kb, mainLink, backupLink, missing);
  kb.text("✅ Join Kar Liya — Verify", "verify_join");
  await ctx
    .reply(joinPromptText(missing), { parse_mode: "Markdown", reply_markup: kb })
    .catch((e) => console.error("[sendForceJoinMsg]", (e as Error).message));
}
