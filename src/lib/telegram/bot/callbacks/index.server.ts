import { Bot } from "grammy";
import { handleAiQuery } from "@/lib/telegram/bot/callbacks/ai-query.server";
import {
  handlePostToChannel,
  handleDismiss,
} from "@/lib/telegram/bot/callbacks/channel-post.server";
import {
  handleEditCancel,
  handleEditField,
  handleEditValue,
} from "@/lib/telegram/bot/callbacks/edit-movie.server";
import { handleMovieGroup } from "@/lib/telegram/bot/callbacks/movie-group.server";
import {
  handleRandomAny,
  handleRandomMood,
  handleMood,
} from "@/lib/telegram/bot/callbacks/random.server";
import {
  handleRequestReply,
  handleRequestFulfill,
} from "@/lib/telegram/bot/callbacks/request-admin.server";
import { handleRequestConfirm } from "@/lib/telegram/bot/callbacks/request-confirm.server";
import { handleRequestNoteButton } from "@/lib/telegram/bot/callbacks/request-note.server";
import { handleRequestPick } from "@/lib/telegram/bot/callbacks/request-pick.server";
import {
  handleSearchPage,
  handleSearchFilter,
} from "@/lib/telegram/bot/callbacks/search-results.server";
import {
  handleSeriesOverview,
  handleSeriesSeason,
  handleSeriesEpisode,
  handleSeriesRequest,
  handleSeriesSendAll,
} from "@/lib/telegram/bot/callbacks/series.server";
import { handleTitleEdit, handleTmdbFix } from "@/lib/telegram/bot/callbacks/tmdb-fix.server";
import {
  handleUploadLanguage,
  handleUploadQuality,
} from "@/lib/telegram/bot/callbacks/upload.server";
import { deliverMovieById } from "@/lib/telegram/bot/delivery/deliver-movie.server";

export function registerCallbackHandler(bot: Bot) {
  bot.on("callback_query:data", async (ctx) => {
    const data = ctx.callbackQuery.data;
    if (data === "rand_any") return handleRandomAny(ctx);
    if (data.startsWith("rand_mood_")) return handleRandomMood(ctx);
    if (data.startsWith("mood_")) return handleMood(ctx);
    if (data.startsWith("aiq_")) return handleAiQuery(ctx);
    if (data.startsWith("sgr|")) return handleSeriesOverview(ctx);
    if (data.startsWith("ss|")) return handleSeriesSeason(ctx);
    if (data.startsWith("sep|")) return handleSeriesEpisode(ctx);
    if (data.startsWith("sreq|")) return handleSeriesRequest(ctx);
    if (data.startsWith("sall|")) return handleSeriesSendAll(ctx);
    if (data === "edit_cancel") return handleEditCancel(ctx);
    if (data.startsWith("edit_field_")) return handleEditField(ctx);
    if (data.startsWith("edit_lang_") || data.startsWith("edit_qual_")) return handleEditValue(ctx);
    if (data.startsWith("ul_lang_")) return handleUploadLanguage(ctx);
    if (data.startsWith("ul_qual_")) return handleUploadQuality(ctx);
    if (data.startsWith("send_")) {
      return deliverMovieById(ctx, Number(data.slice("send_".length)));
    }
    // Grouped movie results: mf|key|i (franchise parts), mg|key|i (quality list), mq|key|i|q (languages),
    // ml|key|i|q|lang (files), mrq|key|i|q (request a quality that isn't uploaded yet).
    if (
      data.startsWith("mf|") ||
      data.startsWith("mg|") ||
      data.startsWith("mq|") ||
      data.startsWith("ml|") ||
      data.startsWith("mrq|")
    )
      return handleMovieGroup(ctx);
    if (data.startsWith("pg|")) return handleSearchPage(ctx);
    if (data.startsWith("f|")) return handleSearchFilter(ctx);
    if (data.startsWith("req_pick_")) return handleRequestPick(ctx);
    if (data.startsWith("req_confirm_")) return handleRequestConfirm(ctx);
    if (data.startsWith("req_note_")) return handleRequestNoteButton(ctx);
    if (data.startsWith("req_reply_")) return handleRequestReply(ctx);
    if (data.startsWith("rdi_")) return handleRequestFulfill(ctx);
    if (data.startsWith("tmfix_")) return handleTmdbFix(ctx);
    if (data.startsWith("tmedit_")) return handleTitleEdit(ctx);
    if (data.startsWith("post_to_channel_")) return handlePostToChannel(ctx);
    if (data === "dismiss_post" || data === "noop" || data === "done") return handleDismiss(ctx);
    return ctx.answerCallbackQuery();
  });
}
