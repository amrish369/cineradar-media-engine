import { InlineKeyboard } from "grammy";
import { INSTAGRAM_URL, BOT_USERNAME } from "@/lib/telegram/config.server";
import { getSettings, asHttpsLink } from "@/lib/telegram/settings.server";

export function mergeKeyboards(a: InlineKeyboard, b: InlineKeyboard): InlineKeyboard {
  return new InlineKeyboard([...(a.inline_keyboard ?? []), ...(b.inline_keyboard ?? [])]);
}

// Backup group button (per-file). Returns null if not configured.
async function backupGroupKb(): Promise<InlineKeyboard | null> {
  const s = await getSettings();
  const url = asHttpsLink(s.backup_group_link);
  if (!url) return null;
  return new InlineKeyboard().url("🗂️ Backup Group", url);
}

/** Public shareable web page for a movie (works from any browser). */
export async function movieWebUrl(movieId: number): Promise<string> {
  const s = await getSettings();
  const base = (s.public_site_url || process.env.PUBLIC_APP_URL || "").replace(/\/+$/, "");
  return `${base}/m/${movieId}`;
}

/** Telegram Mini App URL (opens the catalog inside Telegram). */
export async function miniAppUrl(): Promise<string | null> {
  const s = await getSettings();
  const base = (s.public_site_url || process.env.PUBLIC_APP_URL || "").replace(/\/+$/, "");
  if (!/^https:\/\//i.test(base)) return null;
  return `${base}/app`;
}

/** Inline keyboard with the "Open Movie App" web_app button (private chats only). */
export async function miniAppKb(): Promise<InlineKeyboard | null> {
  const url = await miniAppUrl();
  if (!url) return null;
  return new InlineKeyboard().webApp("🎬 Open Movie App", url);
}

export async function withBackupKb(
  kb?: InlineKeyboard | null,
  movieId?: number,
): Promise<InlineKeyboard | undefined> {
  const backup = await backupGroupKb();
  let extra: InlineKeyboard | null = backup;
  if (movieId && !kb) {
    const web = new InlineKeyboard().url("📷 Instagram", INSTAGRAM_URL);
    extra = extra ? mergeKeyboards(extra, web) : web;
  }
  if (!extra) return kb ?? undefined;
  if (!kb) return extra;
  return mergeKeyboards(kb, extra);
}

/** Username of the bot that is currently handling the update (multi-bot safe). */
export function meName(ctx: { me?: { username?: string } } | null | undefined): string {
  return ctx?.me?.username || BOT_USERNAME();
}
