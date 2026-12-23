import { type Context, InlineKeyboard } from "grammy";
import { sendMovieFile } from "@/lib/telegram/bot/delivery/send-file.server";
import { searchMovies } from "@/lib/telegram/bot/search/query.server";
import { keepMsg } from "@/lib/telegram/bot/shared/keep-messages.server";
import { withBackupKb } from "@/lib/telegram/bot/shared/links.server";
import { cleanRequestTitle } from "@/lib/telegram/bot/shared/release-info.server";
import { escapeMarkdown, fmtSize } from "@/lib/telegram/bot/shared/text.server";
import { requestMatchesMovie } from "@/lib/telegram/caption.server";
import { INSTAGRAM_URL } from "@/lib/telegram/config.server";
import {
  type MovieRow,
  fulfillRequest,
  listPendingRequests,
  getUserRequests,
  fetchCandidatesFor,
} from "@/lib/telegram/db.server";
import { fileMatchesRequestedQuality, parseQualityRequest } from "@/lib/telegram/movie-catalog";
import {
  type SeriesRequestRow,
  handleSeriesFileIndexed,
} from "@/lib/telegram/series-requests.server";
import { parseSeriesCatalogFile } from "@/lib/telegram/smart-parse.server";

/**
 * Web-series side of a new upload: link re-upload slots and answer season/episode
 * requests. Movies return immediately, so movie behaviour is unchanged.
 */
export async function onSeriesFileIndexed(api: Context["api"], movie: MovieRow): Promise<number> {
  try {
    const parsed = parseSeriesCatalogFile(movie);
    if (!parsed) return 0;
    const tag = (req: SeriesRequestRow) =>
      `S${String(req.season ?? 0).padStart(2, "0")}${req.episode ? `E${String(req.episode).padStart(2, "0")}` : ""}`;
    const result = await handleSeriesFileIndexed(movie, {
      deliver: async (userId, req) => {
        const kb = await withBackupKb(
          new InlineKeyboard().url("📷 Instagram", INSTAGRAM_URL),
          movie.id,
        );
        await keepMsg(userId, () =>
          sendMovieFile(api, userId, movie, {
            caption:
              `🎉 *Aapki Request Ready Hai!*\n\n` +
              `📺 *${escapeMarkdown(movie.title)}*${movie.year ? ` (${movie.year})` : ""}\n` +
              `🌐 ${movie.language || "N/A"} | 📺 ${movie.quality || "N/A"}\n\n` +
              `📩 Aapne request kiya tha: _${escapeMarkdown(`${parsed.title} ${tag(req)}`)}_`,
            parse_mode: "Markdown",
            reply_markup: kb,
          }),
        );
        return true;
      },
      notifySeason: async (userId, req) => {
        await keepMsg(userId, () =>
          api.sendMessage(
            userId,
            `🎉 *${escapeMarkdown(parsed.title)} · Season ${req.season}* ab available hai!\n\n` +
              `Bot mein "${escapeMarkdown(parsed.title)}" search karke Season ${req.season} kholein.`,
            { parse_mode: "Markdown" },
          ),
        );
        return true;
      },
      fulfil: (id) => fulfillRequest(id),
    });
    return result.delivered + result.notified;
  } catch (e) {
    console.error("[series indexed]", movie.id, (e as Error).message);
    return 0;
  }
}

/** Smart auto-delivery of a newly saved/fixed movie to all matching pending requests. */
export async function autoDeliverPending(api: Context["api"], movie: MovieRow): Promise<number> {
  let delivered = await onSeriesFileIndexed(api, movie);
  try {
    // Season/episode requests are answered by onSeriesFileIndexed only.
    const pending = (await listPendingRequests()).filter((req) => {
      const kind = (req as { kind?: string }).kind;
      return kind !== "season" && kind !== "episode";
    });
    const titles = [movie.title, movie.original_title || "", ...(movie.aliases || [])].filter(
      Boolean,
    );
    const matched = pending.filter((req) => {
      // "[Quality: 1080p]" requests only take a file of that quality.
      if (!fileMatchesRequestedQuality(movie, req.title)) return false;
      const reqTitle = parseQualityRequest(req.title).title;
      const reqYear = Number((reqTitle.match(/\((\d{4})\)/) || [])[1]) || null;
      if (reqYear && movie.year && Math.abs(reqYear - movie.year) > 1) return false;
      return titles.some((t: string) => requestMatchesMovie(reqTitle, t));
    });
    const seen = new Set<number>();
    const sizeLabel = fmtSize(movie.file_size);
    for (const req of matched) {
      if (seen.has(req.user_id)) {
        await fulfillRequest(req.id);
        continue;
      }
      seen.add(req.user_id);
      try {
        const dmKb = new InlineKeyboard().url("📷 Instagram", INSTAGRAM_URL);
        const kbFinal = await withBackupKb(dmKb, movie.id);
        await keepMsg(req.user_id, () =>
          sendMovieFile(api, req.user_id, movie, {
            caption:
              `🎉 *Aapki Requested Movie Ready Hai!*\n\n` +
              `${movie.media_type === "TV" ? "📺" : "🎬"} *${escapeMarkdown(movie.title)}* (${movie.year || "?"})\n` +
              `🌐 ${movie.language || "N/A"} | 📺 ${movie.quality || "N/A"}` +
              (sizeLabel ? ` | 💾 ${sizeLabel}` : "") +
              `\n\n` +
              `📩 Aapne request kiya tha: _${escapeMarkdown(cleanRequestTitle(req.title))}_`,
            parse_mode: "Markdown",
            reply_markup: kbFinal,
          }),
        );
        await fulfillRequest(req.id);
        delivered++;
      } catch (e) {
        console.error("[auto-deliver]", req.user_id, (e as Error).message);
      }
    }
  } catch (e) {
    console.error("[auto-deliver scan]", (e as Error).message);
  }
  return delivered;
}

export async function deliverUserPendingRequests(ctx: Context, userId: number): Promise<number> {
  const pending = (await getUserRequests(userId)).filter((r) => r.status === "pending");
  if (!pending.length) return 0;

  let delivered = 0;

  for (const req of pending) {
    const reqTitle = parseQualityRequest(req.title).title;
    const query = cleanRequestTitle(reqTitle)
      .replace(/\s*\(\d{4}\)\s*$/, "")
      .trim();
    const candidatesForRequest = await fetchCandidatesFor([query || reqTitle]);
    // A quality request stays pending until that quality is uploaded.
    const candidates = searchMovies(candidatesForRequest, query || reqTitle).filter((m) =>
      fileMatchesRequestedQuality(m, req.title),
    );
    const movie = candidates[0] ?? null;
    if (!movie) continue;

    const caption =
      `🎉 *Aapki Requested Movie Ready Hai!*\n\n` +
      `🎬 *${escapeMarkdown(movie.title)}* (${movie.year || "?"})\n` +
      `🌐 ${movie.language || "N/A"} | 📺 ${movie.quality || "N/A"}\n\n` +
      `✅ *Ab aap is movie ko download kar sakte hain!*`;

    try {
      const kb = new InlineKeyboard()
        .text(`⬇️ Download Karein`, `send_${movie.id}`)
        .row()
        .url("📷 Instagram", INSTAGRAM_URL);
      const replyMarkup = await withBackupKb(kb, movie.id);
      await keepMsg(userId, () =>
        sendMovieFile(ctx.api, userId, movie, {
          caption,
          parse_mode: "Markdown",
          reply_markup: replyMarkup,
        }),
      );
      await fulfillRequest(req.id);
      delivered++;
    } catch (e) {
      console.error(
        "[verify_join] deliver requested movie failed",
        userId,
        req.id,
        (e as Error).message,
      );
    }
  }

  return delivered;
}
