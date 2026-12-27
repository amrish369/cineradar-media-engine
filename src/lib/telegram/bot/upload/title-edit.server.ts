import { applyTmdbMeta, tmdbOptionsKeyboard } from "@/lib/telegram/bot/shared/tmdb-title.server";
import { escapeMarkdown } from "@/lib/telegram/bot/shared/text.server";
import type { MessageCtx } from "@/lib/telegram/bot/types.server";
import { fetchMovieById, updateMovie } from "@/lib/telegram/db.server";
import { generateAliases, buildSearchText } from "@/lib/telegram/search.server";
import { typedTitlePlan } from "@/lib/telegram/title-edit";
import { tmdbVerify } from "@/lib/telegram/tmdb.server";

/** Same bar as auto-verify on upload: below it the admin picks from options instead. */
const CONFIDENT = 0.85;

/**
 * Admin typed the right name after "✏️ Title edit karein".
 * TMDB match → title/year/poster/details saved like a picked option.
 * No match → the typed title is saved and TMDB options for it are shown.
 */
export async function fixTitleFromTyped(ctx: MessageCtx, movieId: number, typed: string) {
  const cur = await fetchMovieById(movieId);
  if (!cur) return ctx.reply("❌ Movie nahi mili.");
  const plan = typedTitlePlan(typed, cur);

  let meta: Awaited<ReturnType<typeof tmdbVerify>> = null;
  try {
    meta = await tmdbVerify(plan.query, null, plan.isSeries ? { only: "TV" } : {});
    if (meta && meta.confidence < CONFIDENT) meta = null;
  } catch (e) {
    console.error("[title edit tmdb]", (e as Error).message);
  }

  if (meta) {
    const { movie, error, delivered } = await applyTmdbMeta(ctx.api, cur, meta);
    if (!movie)
      return ctx.reply(`❌ Edit failed: \`${error || "unknown"}\``, { parse_mode: "Markdown" });
    await ctx.reply(
      `✅ *TMDB se fix ho gaya!*\n\n${plan.isSeries ? "📺" : "🎬"} ${escapeMarkdown(movie.title)} (${movie.year || "?"})\n` +
        `🌐 ${movie.language ?? "—"}  |  📺 ${movie.quality ?? "—"}\n🆔 ID: \`${movie.id}\``,
      { parse_mode: "Markdown" },
    );
    if (delivered > 0)
      await ctx.reply(`📨 Auto-delivered to ${delivered} requesting user(s).`).catch(() => {});
    return;
  }

  // TMDB ko exact naam nahi mila: typed title hi save, aur uske TMDB options dikhao.
  const aliases = generateAliases(plan.query, null);
  const { movie, error } = await updateMovie(cur.id, {
    title: plan.title,
    aliases,
    search_text: buildSearchText({ title: plan.query, original_title: null, aliases }),
  });
  if (!movie)
    return ctx.reply(`❌ Edit failed: \`${error || "unknown"}\``, { parse_mode: "Markdown" });
  const { kb, count } = await tmdbOptionsKeyboard(movie.id, plan.query, plan.isSeries).catch(
    () => ({ kb: undefined, count: 0 }),
  );
  return ctx.reply(
    `✅ Title save ho gaya: ${movie.title}\n\n` +
      (count
        ? `⚠️ TMDB par "${plan.query}" ka exact match nahi mila. Sahi option chuniye — year/poster auto-fix ho jayega:`
        : `⚠️ TMDB par "${plan.query}" nahi mila. Spelling check karke dobara ✏️ Title edit karein.`),
    kb ? { reply_markup: kb } : {},
  );
}
