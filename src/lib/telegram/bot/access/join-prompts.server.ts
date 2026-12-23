import { InlineKeyboard, Bot, type Context } from "grammy";
import type { BotApi } from "@/lib/telegram/bot/types.server";
import { getSettings, asHttpsLink } from "@/lib/telegram/settings.server";

export const joinPromptAt = new Map<number, number>();

/** Join-groups prompt in the user's DM (works with any bot api instance). */
export async function sendJoinPrompt(api: BotApi, uid: number, intro?: string) {
  const s = await getSettings();
  const kb = new InlineKeyboard();
  const mainLink = asHttpsLink(s.main_group_link || s.force_join_link);
  const backupLink = asHttpsLink(s.backup_group_link);
  if (mainLink) kb.url("📢 Main Group Join Karein", mainLink).row();
  if (backupLink) kb.url("🗂️ Backup Group Join Karein", backupLink).row();
  kb.text("✅ Sab Join Kar Li — Verify", "verify_join");
  await api.sendMessage(
    uid,
    intro ??
      `🔒 *File lene ke liye Main aur Backup group join hona zaroori hai.*\n\n` +
        `Aap abhi in groups mein nahi ho (ya group chhod diya hai). Dono join karke *Verify* dabaao, phir file mil jayegi.`,
    { parse_mode: "Markdown", reply_markup: kb },
  );
}

export function startAndJoinKb(uname: string): InlineKeyboard {
  return new InlineKeyboard().url("▶️ Start & Join All", `https://t.me/${uname}?start=join`);
}

export async function sendJoinAllInDm(bot: Bot, uid: number) {
  await sendJoinPrompt(
    bot.api,
    uid,
    `🎬 *Welcome CineRadar!*\n\n` +
      `Bot use karne se pehle neeche diye sab groups join karo, phir *Verify* dabaao.\n` +
      `Verify hone ke baad group me movie ka naam likhte hi turant reply milega.`,
  ).catch((e) => console.error("[sendJoinAllInDm]", (e as Error).message));
}

export async function sendForceJoinMsg(ctx: Context) {
  const s = await getSettings();
  const mainLink = asHttpsLink(s.main_group_link || s.force_join_link);
  const backupLink = asHttpsLink(s.backup_group_link);
  const kb = new InlineKeyboard();
  if (mainLink) kb.url("📢 Main Group Join Karein", mainLink).row();
  if (backupLink) kb.url("🗂️ Backup Group Join Karein", backupLink).row();
  kb.text("✅ Join Kar Li — Verify", "verify_join");
  await ctx
    .reply(
      `🔒 *Bot Use Karne Ke Liye Pehle Group Join Karein!*\n\n` +
        (mainLink ? `📢 Main Group: ${mainLink}\n` : "") +
        (backupLink ? `🗂️ Backup Group: ${backupLink}\n\n` : "\n") +
        `Join karke *"✅ Join Kar Li — Verify"* button dabaao.`,
      { parse_mode: "Markdown", reply_markup: kb },
    )
    .catch((e) => console.error("[sendForceJoinMsg]", (e as Error).message));
}
