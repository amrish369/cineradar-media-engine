import { type Context, InlineKeyboard } from "grammy";
import { autoDeliverPending } from "@/lib/telegram/bot/delivery/pending-requests.server";
import { type MovieRow, storePayload, updateMovie } from "@/lib/telegram/db.server";
import { defer } from "@/lib/telegram/deferred";
import { announceNewTitle } from "@/lib/telegram/new-title-post.server";
import { generateAliases, buildSearchText } from "@/lib/telegram/search.server";
import { withSeriesTag } from "@/lib/telegram/smart-parse.server";
import { TITLE_EDIT_LABEL, titleEditCallback } from "@/lib/telegram/title-edit";
import {
  type VerifiedMetadata,
  tmdbSearchMultiple,
  tmdbSearchTvProgressive,
} from "@/lib/telegram/tmdb.server";

/**
 * Save TMDB metadata on a movie/episode row: title (season/episode tag kept), year, poster,
 * details, aliases. Then the discussion-group post and pending requests run as for a new upload.
 */
export async function applyTmdbMeta(
  api: Context["api"],
  cur: MovieRow,
  meta: VerifiedMetadata,
): Promise<{ movie: MovieRow | null; error: string | null; delivered: number }> {
  const aliases = generateAliases(meta.title, meta.original_title || null);
  const { movie, error } = await updateMovie(cur.id, {
    title: withSeriesTag(meta.title, cur.title),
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
  if (!movie) return { movie: null, error, delivered: 0 };
  defer("newTitlePost", () => announceNewTitle(movie.id));
  const delivered = await autoDeliverPending(api, movie).catch(() => 0);
  return { movie, error: null, delivered };
}

/** TMDB options (tap to fix) + "✏️ Title edit karein" for a row TMDB could not match by itself. */
export async function tmdbOptionsKeyboard(
  movieId: number,
  query: string,
  isSeries: boolean,
): Promise<{ kb: InlineKeyboard; count: number }> {
  const opts = isSeries
    ? await tmdbSearchTvProgressive(query, 5)
    : await tmdbSearchMultiple(query, 5);
  const kind = isSeries ? "TV" : "Movie";
  const icon = isSeries ? "📺" : "🎬";
  const kb = new InlineKeyboard();
  for (const o of opts) {
    const key = await storePayload({ movieId, tmdbId: o.tmdbId, kind });
    const seasons = isSeries && o.seasonCount ? ` • ${o.seasonCount} season` : "";
    kb.text(
      `${icon} ${o.title} (${o.year}) • ${o.language}${seasons}`.slice(0, 60),
      `tmfix_${key}`,
    ).row();
  }
  kb.text(TITLE_EDIT_LABEL, titleEditCallback(movieId));
  return { kb, count: opts.length };
}
