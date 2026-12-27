import type { CallbackCtx } from "@/lib/telegram/bot/types.server";
import { applyTmdbMeta } from "@/lib/telegram/bot/shared/tmdb-title.server";
import { isAdmin } from "@/lib/telegram/config.server";
import {
  clearPendingUpload,
  consumePayload,
  fetchMovieById,
  setPendingUpload,
} from "@/lib/telegram/db.server";
import { isSeriesRow, parseTitleEditCallback } from "@/lib/telegram/title-edit";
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
  const { movie: fixed, error, delivered } = await applyTmdbMeta(ctx.api, cur, meta);
  if (!fixed) return ctx.answerCallbackQuery({ text: `❌ ${error}`, show_alert: true });
  await ctx.answerCallbackQuery({ text: "✅ TMDB se fix ho gaya" });
  await ctx
    .editMessageText(`✅ Fixed: ${fixed.title} (${fixed.year || "?"}) — ID ${fixed.id}`)
    .catch(() => {});
  if (delivered > 0)
    await ctx.reply(`📨 Auto-delivered to ${delivered} requesting user(s).`).catch(() => {});
  return;
}

/** "✏️ Title edit karein": admin types only the right name, the bot does the TMDB fix itself. */
export async function handleTitleEdit(ctx: CallbackCtx) {
  const uid = ctx.from.id;
  if (!isAdmin(uid)) return ctx.answerCallbackQuery({ text: "❌ Admin only" });
  const id = parseTitleEditCallback(ctx.callbackQuery.data);
  const cur = id ? await fetchMovieById(id) : null;
  if (!cur) return ctx.answerCallbackQuery({ text: "❌ Movie nahi mili", show_alert: true });

  await clearPendingUpload(uid);
  await setPendingUpload(uid, {
    mode: "edit",
    id: cur.id,
    step: "value",
    field: "title",
    tmdb: true,
  });
  await ctx.answerCallbackQuery({ text: "✏️ Sahi title type karein" });
  const series = isSeriesRow(cur);
  return ctx.reply(
    `✏️ ID ${cur.id} — abhi: ${cur.title}\n\n` +
      `Sirf sahi naam type karein${series ? ` (jaise "Dark")` : ` (jaise "Pushpa 2")`}.\n` +
      (series ? `Season/episode tag apne aap rahega. ` : "") +
      `Year, poster aur details TMDB se auto-fix ho jayenge.`,
  );
}
