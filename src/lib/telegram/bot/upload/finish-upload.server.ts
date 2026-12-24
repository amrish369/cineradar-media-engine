import { type Context, InlineKeyboard } from "grammy";
import { autoDeliverPending } from "@/lib/telegram/bot/delivery/pending-requests.server";
import { fmtSize, escapeMarkdown } from "@/lib/telegram/bot/shared/text.server";
import { parseCaption as parseCaptionClean, stripJunk } from "@/lib/telegram/caption.server";
import {
  type PendingUpload,
  clearPendingUpload,
  insertMovie,
  storePayload,
} from "@/lib/telegram/db.server";
import { defer } from "@/lib/telegram/deferred";
import { announceNewTitle } from "@/lib/telegram/new-title-post.server";
import {
  type QualityDetection,
  detectUploadQuality,
  detectionLabel,
} from "@/lib/telegram/quality-detect";
import { generateAliases, buildSearchText } from "@/lib/telegram/search.server";
import { uploadIdentity, withSeriesTag } from "@/lib/telegram/smart-parse.server";
import { archiveMovieToStorage } from "@/lib/telegram/storage.server";
import {
  tmdbVerify,
  tmdbSearchTvProgressive,
  tmdbSearchMultiple,
} from "@/lib/telegram/tmdb.server";

export async function finishUpload(ctx: Context, pend: PendingUpload, adminId: number) {
  if (!pend.name || !pend.name.trim()) {
    await clearPendingUpload(adminId);
    return ctx.reply("❌ Movie name missing. Upload kancelled karein aur dobara try karein.");
  }
  if (!pend.file_id) {
    await clearPendingUpload(adminId);
    return ctx.reply("❌ File ID missing. Pehle video/file bhejein.");
  }

  const yearNum = pend.year ? Number(String(pend.year).trim()) : null;

  // Clean junk (HDTS, CLEAN, Powered By…, emojis) before TMDB
  const reparsed = parseCaptionClean(pend.name);
  const cleanName = reparsed.name || stripJunk(pend.name) || pend.name.trim();
  const yearHint = yearNum && Number.isFinite(yearNum) ? yearNum : reparsed.year;

  // Web series (S01 / S01E05 / Combined) → sirf TV search, show ka saaf naam ("Mirzapur") se.
  // Release tags (DS4K, AAC5, mkvCinema) TMDB query aur title dono se hat jaate hain.
  const ident = uploadIdentity(`${cleanName} ${pend.name}`);
  const isSeries = ident.isSeries && !!ident.seriesTitle;
  const tmdbQuery = isSeries ? ident.seriesTitle! : cleanName;

  // Auto TMDB verification
  let verified: Awaited<ReturnType<typeof tmdbVerify>> = null;
  try {
    // Series ke liye year hint nahi: file ka year aksar season ka hota hai, show ka nahi.
    verified = isSeries
      ? await tmdbVerify(tmdbQuery, null, { only: "TV" })
      : await tmdbVerify(cleanName, yearHint);
    if (verified && verified.confidence < 0.85) verified = null; // weak → admin picks
  } catch (e) {
    console.error("[tmdbVerify]", (e as Error).message);
  }

  const finalTitle = verified?.title
    ? withSeriesTag(verified.title, `${cleanName} ${pend.name}`)
    : isSeries
      ? withSeriesTag(tmdbQuery, `${cleanName} ${pend.name}`)
      : cleanName;
  const finalYear = verified?.year ?? yearHint ?? null;
  // Quality: real resolution / name tag stay; estimates are redone with the TMDB runtime now known.
  let qualityDet: QualityDetection | null = null;
  if (pend.quality_source !== "manual" && pend.quality_source !== "video") {
    const det = detectUploadQuality({
      width: pend.width,
      height: pend.height,
      duration: pend.duration,
      fileSize: pend.file_size,
      name: `${pend.name || ""} ${pend.file_name || ""}`.trim(),
      runtimeMinutes: verified?.runtime ?? null,
    });
    if (det.quality) qualityDet = det;
  }
  const finalQuality: string | null = qualityDet?.quality ?? pend.quality ?? null;
  const finalLang = pend.language ?? reparsed.language ?? verified?.language ?? null;
  const aliases = generateAliases(finalTitle, verified?.original_title || null);
  const searchText = buildSearchText({
    title: finalTitle,
    original_title: verified?.original_title || null,
    overview: verified?.overview || null,
    genres: verified?.genres || null,
    aliases,
  });

  const { movie: inserted, error: insErr } = await insertMovie({
    title: finalTitle,
    file_id: pend.file_id,
    file_kind: pend.file_kind === "document" ? "document" : "video",
    year: finalYear,
    language: finalLang,
    quality: finalQuality,
    type: null,
    added_by: adminId,
    file_size: pend.file_size ?? null,
    storage_chat_id: null,
    storage_message_id: null,
    tmdb_id: verified?.tmdb_id ?? null,
    imdb_id: verified?.imdb_id ?? null,
    original_title: verified?.original_title ?? null,
    poster_url: verified?.poster_url ?? null,
    backdrop_url: verified?.backdrop_url ?? null,
    overview: verified?.overview ?? null,
    genres: verified?.genres ?? null,
    runtime: verified?.runtime ?? null,
    media_type: verified?.media_type ?? (isSeries ? "TV" : null),
    aliases,
    search_text: searchText,
    tmdb_verified: !!verified,
  });
  await clearPendingUpload(adminId);

  if (!inserted) {
    return ctx.reply(
      `❌ Movie save nahi hui.\n\nReason: \`${insErr || "unknown"}\`\n\nDobara /edit <id> se retry karein.`,
      { parse_mode: "Markdown" },
    );
  }

  const archived = await archiveMovieToStorage(ctx.api, inserted).catch(() => null);
  if (archived) {
    inserted.storage_chat_id = archived.chat_id;
    inserted.storage_message_id = archived.message_id;
  }

  // New movie / series: one post in the discussion group (more files only edit it).
  if (verified) defer("newTitlePost", () => announceNewTitle(inserted.id));

  const sizeLabel = fmtSize(pend.file_size);
  const caption =
    (isSeries ? `✅ *Web Series Saved!*\n\n📺 ` : `✅ *Movie Saved!*\n\n🎬 `) +
    `${escapeMarkdown(finalTitle)} (${finalYear || "?"})\n` +
    `🌐 ${pend.language || "N/A"} | 📺 ${finalQuality || "N/A"}` +
    (sizeLabel ? ` | 💾 ${sizeLabel}` : "") +
    `\n` +
    (qualityDet ? `🔍 Quality: ${escapeMarkdown(detectionLabel(qualityDet))}\n` : "") +
    (qualityDet?.warning
      ? `⚠️ ${escapeMarkdown(qualityDet.warning)} Galat ho to /edit ${inserted.id} se badlein.\n`
      : "") +
    `🆔 ID: \`${inserted.id}\``;
  const kb = new InlineKeyboard()
    .text("📢 Post to Channel", `post_to_channel_${inserted.id}`)
    .text("❌ No", "dismiss_post");
  const reply = await ctx.reply(caption, { parse_mode: "Markdown", reply_markup: kb });

  // TMDB match nahi mila → admin ko TMDB options ke buttons
  if (!verified) {
    try {
      // Series upload → sirf web series (TV) options; movie upload → movie options.
      const opts = isSeries
        ? await tmdbSearchTvProgressive(tmdbQuery, 5)
        : await tmdbSearchMultiple(cleanName, 5);
      const kind = isSeries ? "TV" : "Movie";
      const icon = isSeries ? "📺" : "🎬";
      const what = isSeries ? "web series" : "movie";
      if (opts.length) {
        const okb = new InlineKeyboard();
        for (const o of opts) {
          const key = await storePayload({ movieId: inserted.id, tmdbId: o.tmdbId, kind });
          const seasons = isSeries && o.seasonCount ? ` • ${o.seasonCount} season` : "";
          okb
            .text(
              `${icon} ${o.title} (${o.year}) • ${o.language}${seasons}`.slice(0, 60),
              `tmfix_${key}`,
            )
            .row();
        }
        okb.text("✏️ Jaisa hai waisa rakhein", "dismiss_post");
        await ctx.reply(
          `⚠️ TMDB par exact match nahi mila: "${tmdbQuery}"\nSahi ${what} chuniye — title/year/poster auto-fix ho jayega:`,
          { reply_markup: okb },
        );
      } else {
        await ctx.reply(
          `⚠️ TMDB par ${what} "${tmdbQuery}" nahi mila.\n\n✍️ Sahi naam type karne ke liye: /edit ${inserted.id}\n(Naya naam dete hi TMDB match ke buttons aa jayenge.)`,
        );
      }
    } catch (e) {
      console.error("[tmdb options]", (e as Error).message);
    }
  }

  const delivered = await autoDeliverPending(ctx.api, inserted);
  if (delivered > 0) {
    await ctx.reply(`📨 Auto-delivered to ${delivered} requesting user(s).`).catch(() => {});
  }
  return reply;
}
