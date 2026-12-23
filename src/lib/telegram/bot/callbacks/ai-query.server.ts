import { searchMovies } from "@/lib/telegram/bot/search/query.server";
import { renderSearchResults } from "@/lib/telegram/bot/search/results.server";
import { showTMDBRequestButtons } from "@/lib/telegram/bot/search/tmdb-request-buttons.server";
import type { CallbackCtx } from "@/lib/telegram/bot/types.server";
import { getPayload, fetchCandidatesFor } from "@/lib/telegram/db.server";

export async function handleAiQuery(ctx: CallbackCtx) {
  const data = ctx.callbackQuery.data;

  const p = await getPayload(data.slice("aiq_".length));
  if (!p?.title) return ctx.answerCallbackQuery({ text: "⏳ Yeh button expire ho gaya" });
  await ctx.answerCallbackQuery({ text: `🔍 ${p.title} search...` });
  const allMovies = await fetchCandidatesFor([p.title]);
  const hits = searchMovies(allMovies, p.title);
  if (hits.length > 0) return renderSearchResults(ctx, p.title, hits, 1);
  return showTMDBRequestButtons(ctx, p.title, null, null);
}
