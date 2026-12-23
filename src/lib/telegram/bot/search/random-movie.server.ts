import { type Context, InlineKeyboard } from "grammy";
import { tempReply } from "@/lib/telegram/bot/shared/temp-reply.server";
import { escapeMarkdown } from "@/lib/telegram/bot/shared/text.server";
import { INSTAGRAM_URL } from "@/lib/telegram/config.server";
import { fetchAllMovies } from "@/lib/telegram/db.server";
import { MOOD_MAP } from "@/lib/telegram/mood";

export async function sendRandomMovie(ctx: Context, mood: string | null = null) {
  const list = await fetchAllMovies();
  if (!list.length) return tempReply(ctx, "❌ Database abhi empty hai. Koi movie available nahi.");
  const pick = list[Math.floor(Math.random() * list.length)];
  const moodLabel = mood && MOOD_MAP[mood] ? ` — ${MOOD_MAP[mood].label}` : "";
  const caption =
    `🎲 *Random Pick${moodLabel}*\n\n` +
    `🎬 *${escapeMarkdown(pick.title)}* (${pick.year || "?"})\n` +
    `🌐 ${pick.language || "N/A"} | 📺 ${pick.quality || "N/A"}\n\n` +
    `⚡ *3x Fast Download ke liye website visit karein!*`;
  const kb = new InlineKeyboard()
    .text(`⬇️ Download`, `send_${pick.id}`)
    .text(`🎲 Aur Ek`, mood ? `rand_mood_${mood}` : "rand_any")
    .row()
    .url("📷 Instagram", INSTAGRAM_URL);
  return tempReply(ctx, caption, { parse_mode: "Markdown", reply_markup: kb });
}
