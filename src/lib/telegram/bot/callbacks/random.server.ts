import { sendRandomMovie } from "@/lib/telegram/bot/search/random-movie.server";
import type { CallbackCtx } from "@/lib/telegram/bot/types.server";
import { MOOD_MAP } from "@/lib/telegram/mood";

export async function handleRandomAny(ctx: CallbackCtx) {
  await ctx.answerCallbackQuery({ text: "🎲 Naya random pick..." });
  return sendRandomMovie(ctx);
}

export async function handleRandomMood(ctx: CallbackCtx) {
  const data = ctx.callbackQuery.data;

  const mood = data.slice("rand_mood_".length);
  await ctx.answerCallbackQuery({ text: `🎲 ${MOOD_MAP[mood]?.label || mood} random...` });
  return sendRandomMovie(ctx, mood);
}

export async function handleMood(ctx: CallbackCtx) {
  const data = ctx.callbackQuery.data;

  const mood = data.slice("mood_".length);
  if (!MOOD_MAP[mood]) return ctx.answerCallbackQuery({ text: "❌ Invalid mood" });
  await ctx.answerCallbackQuery({ text: `${MOOD_MAP[mood].label} movies...` });
  return sendRandomMovie(ctx, mood);
}
