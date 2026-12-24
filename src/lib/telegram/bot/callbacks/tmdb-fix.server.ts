import { autoDeliverPending } from "@/lib/telegram/bot/delivery/pending-requests.server";
import type { CallbackCtx } from "@/lib/telegram/bot/types.server";
import { isAdmin } from "@/lib/telegram/config.server";
import { consumePayload, fetchMovieById, updateMovie } from "@/lib/telegram/db.server";
import { defer } from "@/lib/telegram/deferred";
import { announceNewTitle } from "@/lib/telegram/new-title-post.server";
import { generateAliases, buildSearchText } from "@/lib/telegram/search.server";
import { withSeriesTag } from "@/lib/telegram/smart-parse.server";
import { tmdbTvDetailById, tmdbDetailById } from "@/lib/telegram/tmdb.server";

export async function handleTmdbFix(ctx: CallbackCtx) {
  const data = ctx.callbackQuery.data;
  const uid = ctx.from.id;

  if (!isAdmin(uid)) return ctx.answerCallbackQuery({ text: "❌ Admin only" });
  const p = await consumePayload(data.slice("tmfix_".length));
  if (!p) return ctx.answerCallbackQuery({ text: "⌛ Option expire ho gaya", show_alert: true });
  // Purane buttons (bina kind) movie the; naye series buttons "TV" bhejte hain.
  const meta =
    p.kind === "TV"
      ? await tmdbTvDetailById(Number(p.tmdbId))
      : await tmdbDetailById(Number(p.tmdbId));
  const cur = await fetchMovieById(Number(p.movieId));
  if (!meta || !cur)
    return ctx.answerCallbackQuery({ text: "❌ TMDB/movie nahi mili", show_alert: true });
  const fixedTitle = withSeriesTag(meta.title, cur.title);
  const aliases = generateAliases(meta.title, meta.original_title || null);
  const { movie: fixed, error } = await updateMovie(cur.id, {
    title: fixedTitle,
    year: meta.year,
    language: cur.language || meta.language,
    tmdb_id: meta.tmdb_id,
    imdb_id: meta.imdb_id,
    original_title: meta.original_title,
    poster_url: meta.poster_url,
    backdrop_url: meta.backdrop_url,
    overview: meta.overview,
    genres: meta.genres,
    runtime: meta.runtime,
    media_type: meta.media_type,
    aliases,
    search_text: buildSearchText({
      title: meta.title,
      original_title: meta.original_title,
      aliases,
    }),
    tmdb_verified: true,
  });
  if (!fixed) return ctx.answerCallbackQuery({ text: `❌ ${error}`, show_alert: true });
  defer("newTitlePost", () => announceNewTitle(fixed.id));
  await ctx.answerCallbackQuery({ text: "✅ TMDB se fix ho gaya" });
  await ctx
    .editMessageText(`✅ Fixed: ${fixed.title} (${fixed.year || "?"}) — ID ${fixed.id}`)
    .catch(() => {});
  const n = await autoDeliverPending(ctx.api, fixed);
  if (n > 0) await ctx.reply(`📨 Auto-delivered to ${n} requesting user(s).`).catch(() => {});
  return;
}
