import { type Context, InlineKeyboard } from "grammy";
import { tempPhoto, tempReply } from "@/lib/telegram/bot/shared/temp-reply.server";
import { escapeMarkdown } from "@/lib/telegram/bot/shared/text.server";
import { INSTAGRAM_URL } from "@/lib/telegram/config.server";
import { startPayloads } from "@/lib/telegram/db.server";
import { tmdbSearchMultiple, tmdbSearchTvMultiple } from "@/lib/telegram/tmdb.server";

type RequestOptions = Awaited<ReturnType<typeof loadRequestOptions>>;

/** TMDB movies + web series for the request list (movies are skipped for a series request). */
export async function loadRequestOptions(query: string, seriesOnly: boolean) {
  return Promise.all([
    seriesOnly
      ? Promise.resolve([] as Awaited<ReturnType<typeof tmdbSearchMultiple>>)
      : tmdbSearchMultiple(query, 5, true),
    tmdbSearchTvMultiple(query, seriesOnly ? 8 : 5, true),
  ]);
}

export async function showTMDBRequestButtons(
  ctx: Context,
  query: string,
  fallbackPoster: string | null,
  existingCaption: string | null,
  series: { seriesOnly: boolean; season: number | null; episode: number | null } | null = null,
  loading?: Promise<RequestOptions>,
) {
  const [movieResults, tvResults] = await (loading ??
    loadRequestOptions(query, series?.seriesOnly ?? false));
  const tmdbResults = [...movieResults, ...tvResults]
    .sort((a, b) => Number(a.mediaType === "TV") - Number(b.mediaType === "TV"))
    .slice(0, 8);
  const display = tmdbResults;
  const safeQuery = escapeMarkdown(query);
  const wanted =
    series?.season != null
      ? series.episode != null
        ? ` S${String(series.season).padStart(2, "0")}E${String(series.episode).padStart(2, "0")}`
        : ` Season ${series.season}`
      : "";
  const kb = new InlineKeyboard();
  const payloads: unknown[] = display.map((r) => {
    const isSeries = r.mediaType === "TV";
    return {
      title: r.title,
      year: r.year,
      language: r.language,
      mediaType: r.mediaType || "Movie",
      tmdbId: r.tmdbId ?? null,
      season: isSeries ? (series?.season ?? null) : null,
      episode: isSeries ? (series?.episode ?? null) : null,
      seasonCount: r.seasonCount ?? null,
      nextEpisodeDate: r.nextEpisodeDate ?? null,
      releaseDate: r.releaseDate || "",
    };
  });
  if (series?.seriesOnly) {
    // TMDB par na mile tab bhi request webseries ke roop mein hi jaye.
    payloads.push({
      title: query.replace(/\b\w/g, (c) => c.toUpperCase()),
      year: "",
      language: "",
      mediaType: "TV",
      tmdbId: null,
      season: series.season,
      episode: series.episode,
    });
  }
  // One insert for all buttons, saved while the message is being sent.
  const { keys, saved } = startPayloads(payloads);
  display.forEach((r, i) => {
    const isSeries = r.mediaType === "TV";
    const seasons = isSeries && !wanted && r.seasonCount ? ` · ${r.seasonCount} seasons` : "";
    const label =
      `${isSeries ? "📺" : "🎬"} ${r.title} (${r.year})${isSeries ? wanted : ""}${seasons}`.slice(
        0,
        64,
      );
    kb.text(label, `req_confirm_${keys[i]}`).row();
  });
  if (series?.seriesOnly) {
    kb.text(
      `📩 "${query.slice(0, 25)}${wanted}" Request Karein`.slice(0, 64),
      `req_confirm_${keys[display.length]}`,
    ).row();
  } else {
    kb.text(
      `📩 "${query.slice(0, 30)}" Request Karein`,
      `req_pick_${encodeURIComponent(query)}`,
    ).row();
  }
  kb.url("📷 Instagram", INSTAGRAM_URL);
  const sent = await sendOptions();
  await saved;
  return sent;

  function sendOptions() {
    if (series?.seriesOnly) {
      const head =
        `📺 *Webseries request:* ${safeQuery}${wanted}\n\n` +
        `❌ Yeh ${wanted ? wanted.trim() : "series"} abhi hamare paas nahi hai.\n`;
      const tail = display.length
        ? `TMDB par yeh webseries mili — sahi series chunein, request admin ko jayegi:`
        : `Neeche button se request karein — admin jaldi upload karega.`;
      const poster = display[0]?.poster;
      if (poster)
        return tempPhoto(ctx, poster, {
          caption: head + tail,
          parse_mode: "Markdown",
          reply_markup: kb,
        });
      return tempReply(ctx, head + tail, { parse_mode: "Markdown", reply_markup: kb });
    }
    if (display.length > 0) {
      const tvOnly = display.every((item) => item.mediaType === "TV");
      const poster = tvOnly ? display[0]?.poster : fallbackPoster || display[0]?.poster;
      const caption = tvOnly
        ? `📺 *TMDB par webseries mili!*\n\nKaunsi series chahiye? Select karo:`
        : (existingCaption || `🎬 TMDB par movies/series mili. Sahi title chunein:`) +
          `\n\nKaunsi chahiye? Select karo:`;
      if (poster) {
        return tempPhoto(ctx, poster, {
          caption,
          parse_mode: "Markdown",
          reply_markup: kb,
        });
      }
      return tempReply(
        ctx,
        `${tvOnly ? "📺" : "🔍"} *"${safeQuery}"* abhi hamare paas nahi hai.\n\nTMDB pe yeh movies/webseries mili hain — sahi wali select karo:\n_Ek click mein request admin ke paas jayegi_`,
        { parse_mode: "Markdown", reply_markup: kb },
      );
    }
    return tempReply(
      ctx,
      `❓ *"${safeQuery}"* naam ki movie/webseries catalog mein nahi mili (na hamare paas, na TMDB pe).\n\nNaam thoda alag ho sakta hai — spelling check karo ya request bhejo:`,
      { parse_mode: "Markdown", reply_markup: kb },
    );
  }
}
