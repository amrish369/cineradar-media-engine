import { type Context, InlineKeyboard } from "grammy";
import { tempReply } from "@/lib/telegram/bot/shared/temp-reply.server";
import { INSTAGRAM_URL } from "@/lib/telegram/config.server";
import { storePayload } from "@/lib/telegram/db.server";

export async function tryAiResolve(ctx: Context, rawQuery: string): Promise<boolean> {
  try {
    const { aiResolveTitles } = await import("@/lib/telegram/ai.server");
    const titles = await aiResolveTitles(rawQuery);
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
    for (const t of candidates) {
      const key = await storePayload({ title: t });
      kb.text(`🎬 ${t}`.slice(0, 64), `aiq_${key}`).row();
    }
    kb.url("📷 Instagram", INSTAGRAM_URL);
    await tempReply(ctx, `🤖 Kya aap yeh movie search kar rahe the? Sahi wali par tap karein:`, {
      reply_markup: kb,
    });
    return true;
  } catch (e) {
    console.error("[ai] resolve failed", e);
  }
  return false;
}
