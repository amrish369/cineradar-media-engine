import { InlineKeyboard } from "grammy";
import { prefetched } from "@/lib/telegram/bot/middleware/prefetch.server";
import { tryAiResolve } from "@/lib/telegram/bot/search/ai-resolve.server";
import { isRandomRequest, planSearch } from "@/lib/telegram/bot/search/plan.server";
import {
  parseQuery,
  cleanQuery,
  searchMovies,
  langOk,
  fuzzyMatchMultiple,
} from "@/lib/telegram/bot/search/query.server";
import { sendRandomMovie } from "@/lib/telegram/bot/search/random-movie.server";
import { renderSearchResults } from "@/lib/telegram/bot/search/results.server";
import {
  loadRequestOptions,
  showTMDBRequestButtons,
} from "@/lib/telegram/bot/search/tmdb-request-buttons.server";
import { renderSeriesIntentResults } from "@/lib/telegram/bot/series/search-results.server";
import { visibleSeriesRows } from "@/lib/telegram/bot/series/shared.server";
import { releaseReason } from "@/lib/telegram/bot/shared/release-info.server";
import { tempReply, tempPhoto } from "@/lib/telegram/bot/shared/temp-reply.server";
import { sanitize, escapeMarkdown } from "@/lib/telegram/bot/shared/text.server";
import type { MessageCtx } from "@/lib/telegram/bot/types.server";
import { isAdmin, INSTAGRAM_URL } from "@/lib/telegram/config.server";
import { logChat, fetchCandidatesFor, type MovieRow } from "@/lib/telegram/db.server";
import { deferAfterReply } from "@/lib/telegram/deferred";
import { detectMood, MOOD_MAP } from "@/lib/telegram/mood";
import { groupSeriesCatalog } from "@/lib/telegram/smart-parse.server";
import { tmdbSearchByTitle } from "@/lib/telegram/tmdb.server";
import { SHORT_QUERY } from "@/lib/telegram/bot-copy";

/** Free text → movie / web series search. */
export async function handleSearchMessage(ctx: MessageCtx) {
  const msg = ctx.message;
  const uid = ctx.from.id;
  const isA = isAdmin(uid);

  if (!msg.text || msg.text.startsWith("/")) return;
  if (msg.text.length < 3) return tempReply(ctx, SHORT_QUERY);

  const rawQuery = sanitize(msg.text);
  if (!isA) deferAfterReply("log chat", () => logChat(uid, "user", rawQuery));

  const mood = detectMood(rawQuery);
  if (mood) {
    await sendRandomMovie(ctx, mood);
    const kb = new InlineKeyboard();
    const others = Object.entries(MOOD_MAP).filter(([m]) => m !== mood);
    others.forEach(([m, d], i) => {
      kb.text(d.label, `mood_${m}`);
      if ((i + 1) % 3 === 0) kb.row();
    });
    kb.row();
    await tempReply(ctx, `${MOOD_MAP[mood].label} mood detect kiya! Aur moods try karo:`, {
      parse_mode: "Markdown",
      reply_markup: kb,
    });
    return;
  }

  if (isRandomRequest(rawQuery)) return sendRandomMovie(ctx);

  const { parsedName, parsedYear, parsedLang, cleanedPre, seriesIntent, seriesBase, queries } =
    planSearch(rawQuery);
  // Normally already started next to the join check (prefetch.server.ts).
  const allMovies = await (prefetched(ctx)?.candidates ?? fetchCandidatesFor(queries));
  // Rank each name once per message; the steps below ask for the same one repeatedly.
  const ranked = new Map<string, MovieRow[]>();
  const find = (name: string): MovieRow[] => {
    let hits = ranked.get(name);
    if (!hits) ranked.set(name, (hits = searchMovies(allMovies, name)));
    return [...hits];
  };
  const seriesHits = (() => {
    if (!seriesBase) return [] as MovieRow[];
    let hits = find(seriesBase);
    if (parsedLang) hits = hits.filter((m) => langOk(m.language, parsedLang));
    return groupSeriesCatalog(visibleSeriesRows(hits)).length > 0 ? hits : [];
  })();
  if (!isA) {
    // Dashboard "Searches" report: what users looked for and whether the database had it.
    const chatType = ctx.chat?.type;
    deferAfterReply("log search", async () => {
      const direct = find(parsedName).length;
      const cleaned =
        direct === 0 &&
        cleanedPre.length >= 3 &&
        cleanedPre.toLowerCase() !== parsedName.toLowerCase()
          ? find(cleanedPre).length
          : 0;
      const { logSearch } = await import("@/lib/telegram/insights.server");
      await logSearch(uid, rawQuery, Math.max(direct, cleaned, seriesHits.length), chatType);
    });
  }
  if (seriesBase && seriesHits.length > 0) {
    return renderSeriesIntentResults(
      ctx,
      seriesBase,
      seriesHits,
      seriesIntent.season,
      seriesIntent.episode,
    );
  }
  // User ne season/episode/"web series" likha = webseries request. Movies mat dikhao.
  if (seriesBase) {
    return showTMDBRequestButtons(ctx, seriesBase, null, null, {
      seriesOnly: true,
      season: seriesIntent.season,
      episode: seriesIntent.episode,
    });
  }
  {
    let quick = find(parsedName);
    if (parsedYear) quick = quick.filter((m) => String(m.year) === parsedYear);
    if (parsedLang) quick = quick.filter((m) => langOk(m.language, parsedLang));
    if (quick.length > 0) return renderSearchResults(ctx, parsedName, quick, 1);
  }
  const lookupName = seriesBase ?? parsedName;
  const tmdb = await tmdbSearchByTitle(lookupName);

  if (tmdb) {
    let caption = `🎬 *${escapeMarkdown(tmdb.Title)}* (${tmdb.Year})\n`;
    if (tmdb.Genre !== "N/A") caption += `🎭 ${escapeMarkdown(tmdb.Genre)}\n`;
    if (tmdb.imdbRating !== "N/A") caption += `⭐ TMDB: ${tmdb.imdbRating}/10\n`;
    if (tmdb.Director) caption += `🎥 ${escapeMarkdown(tmdb.Director)}\n`;
    if (tmdb.Language !== "N/A") caption += `🌐 ${escapeMarkdown(tmdb.Language)}\n`;
    if (tmdb.Plot !== "N/A") caption += `\n📖 ${escapeMarkdown(tmdb.Plot.slice(0, 200))}\n`;

    let matches = find(parsedName);
    if (parsedYear) matches = matches.filter((m) => String(m.year) === parsedYear);
    if (parsedLang) matches = matches.filter((m) => langOk(m.language, parsedLang));

    if (matches.length > 0) {
      if (tmdb.Poster) {
        await tempPhoto(ctx, tmdb.Poster, {
          caption: caption + `\n✅ *Available — ${matches.length} version(s)*`,
          parse_mode: "Markdown",
        });
      }
      return renderSearchResults(ctx, parsedName, matches, 1);
    }
    const ai = tryAiResolve(ctx, rawQuery);
    const options = loadOptionsQuietly(lookupName);
    if (await ai) return;
    return showTMDBRequestButtons(
      ctx,
      lookupName,
      tmdb.Poster,
      caption + releaseReason(tmdb._releaseDate),
      null,
      options,
    );
  }

  let results = find(parsedName);
  if (parsedYear) results = results.filter((m) => String(m.year) === parsedYear);
  if (parsedLang) results = results.filter((m) => langOk(m.language, parsedLang));
  if (results.length > 0) {
    await renderSearchResults(ctx, parsedName, results, 1);
    return;
  }

  const fuzzy = fuzzyMatchMultiple(allMovies, parsedName.toLowerCase(), 5);
  if (fuzzy.length) {
    const txt =
      `🔍 *Database mein similar mila:*\n\n` +
      fuzzy.map((m) => `• *${escapeMarkdown(m.title)}* (${m.year || "?"})`).join("\n") +
      `\n\n_Exact naam nahi mila — kya aap inmein se koi dhundh rahe the? Nahi to Request dabao._`;
    const kb = new InlineKeyboard();
    const reqKey = encodeURIComponent(parsedName).slice(0, 50);
    fuzzy.forEach((m) =>
      kb
        .text(`⬇️ Get: ${m.title}`.slice(0, 40), `send_${m.id}`)
        .text(`📩 Request`, `req_pick_${reqKey}`)
        .row(),
    );
    kb.text(`📩 Request "${parsedName.slice(0, 25)}"`, `req_pick_${reqKey}`).row();
    kb.url("📷 Instagram", INSTAGRAM_URL);
    return tempReply(ctx, txt, { parse_mode: "Markdown", reply_markup: kb });
  }

  // Pass 2 — rule-based query cleaner: "dangal movie hindi me" → "dangal" (0 sec, no AI).
  const cleanedQ = parseQuery(cleanQuery(rawQuery));
  if (
    cleanedQ.movieName.length >= 3 &&
    cleanedQ.movieName.toLowerCase() !== parsedName.toLowerCase()
  ) {
    let cResults = find(cleanedQ.movieName);
    if (cleanedQ.year) cResults = cResults.filter((m) => String(m.year) === cleanedQ.year);
    if (cleanedQ.language)
      cResults = cResults.filter((m) => langOk(m.language, cleanedQ.language!));
    if (cResults.length > 0) {
      await tempReply(
        ctx,
        `🧹 Aapne likha tha "${escapeMarkdown(parsedName)}" — clean karke *${escapeMarkdown(cleanedQ.movieName)}* search kiya:`,
        { parse_mode: "Markdown" },
      );
      return renderSearchResults(ctx, cleanedQ.movieName, cResults, 1);
    }
    const cTmdb = await tmdbSearchByTitle(cleanedQ.movieName);
    if (cTmdb) {
      return showTMDBRequestButtons(
        ctx,
        cleanedQ.movieName,
        cTmdb.Poster,
        releaseReason(cTmdb._releaseDate),
      );
    }
  }

  const ai = tryAiResolve(ctx, rawQuery);
  const options = loadOptionsQuietly(lookupName);
  if (await ai) return;
  return showTMDBRequestButtons(ctx, lookupName, null, null, null, options);
}

/** Load the request list while the AI is thinking, instead of after it. */
function loadOptionsQuietly(query: string) {
  const options = loadRequestOptions(query, false);
  options.catch(() => {}); // unused when the AI answers first
  return options;
}
