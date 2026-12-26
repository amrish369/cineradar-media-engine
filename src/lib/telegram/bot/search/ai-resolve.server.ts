import { type Context, InlineKeyboard } from "grammy";
import { tempReply } from "@/lib/telegram/bot/shared/temp-reply.server";
import { INSTAGRAM_URL } from "@/lib/telegram/config.server";
import { startPayloads } from "@/lib/telegram/db.server";

/** A user is waiting: after this, show the TMDB / request buttons without the AI guess. */
export const AI_SEARCH_TIMEOUT_MS = 3_000;

export async function tryAiResolve(ctx: Context, rawQuery: string): Promise<boolean> {
  try {
    const { aiResolveTitles } = await import("@/lib/telegram/ai.server");
    const titles = await aiResolveTitles(rawQuery, AI_SEARCH_TIMEOUT_MS);
    const candidates: string[] = [];
    for (const t of titles) {
      const tt = (t || "").trim();
      if (!tt || tt.toLowerCase() === rawQuery.toLowerCase().trim()) continue;
      if (candidates.some((c) => c.toLowerCase() === tt.toLowerCase())) continue;
      candidates.push(tt);
      if (candidates.length >= 3) break;
    }
    if (candidates.length === 0) return false;
    // Confirmation flow: sirf movie buttons + "kya aap yeh search kar rahe the?"
    const kb = new InlineKeyboard();
    const { keys, saved } = startPayloads(candidates.map((title) => ({ title })));
    candidates.forEach((t, i) => kb.text(`🎬 ${t}`.slice(0, 64), `aiq_${keys[i]}`).row());
    kb.url("📷 Instagram", INSTAGRAM_URL);
    await tempReply(ctx, `🤖 Kya aap yeh movie search kar rahe the? Sahi wali par tap karein:`, {
      reply_markup: kb,
    });
    await saved;
    return true;
  } catch (e) {
    console.error("[ai] resolve failed", e);
  }
  return false;
}
