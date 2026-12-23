import { InlineKeyboard } from "grammy";
import { escapeMarkdown } from "@/lib/telegram/bot/shared/text.server";
import type { CallbackCtx, MoviePatch } from "@/lib/telegram/bot/types.server";
import { isAdmin } from "@/lib/telegram/config.server";
import {
  clearPendingUpload,
  getPendingUpload,
  setPendingUpload,
  updateMovie,
} from "@/lib/telegram/db.server";

export async function handleEditCancel(ctx: CallbackCtx) {
  const uid = ctx.from.id;

  if (!isAdmin(uid)) return ctx.answerCallbackQuery({ text: "❌ Admin only" });
  await clearPendingUpload(uid);
  try {
    await ctx.editMessageReplyMarkup({ reply_markup: new InlineKeyboard() });
  } catch {
    // Buttons already changed or message too old to edit — nothing to do.
  }
  return ctx.answerCallbackQuery({ text: "✅ Edit cancelled" });
}

export async function handleEditField(ctx: CallbackCtx) {
  const data = ctx.callbackQuery.data;
  const uid = ctx.from.id;

  if (!isAdmin(uid)) return ctx.answerCallbackQuery({ text: "❌ Admin only" });
  const pend = await getPendingUpload(uid);
  if (!pend || pend.mode !== "edit") {
    return ctx.answerCallbackQuery({
      text: "❌ No active edit. Use /edit <id>",
      show_alert: true,
    });
  }
  const field = data.slice("edit_field_".length);

  if (field === "language") {
    pend.field = "language";
    pend.step = "value";
    await setPendingUpload(uid, pend);
    const kb = new InlineKeyboard()
      .text("🇮🇳 Hindi", "edit_lang_Hindi")
      .text("🇺🇸 English", "edit_lang_English")
      .row()
      .text("🎭 Dual Audio", "edit_lang_Dual Audio")
      .text("🌍 Multi Audio", "edit_lang_Multi Audio")
      .row()
      .text("🎬 Telugu", "edit_lang_Telugu")
      .text("🎬 Tamil", "edit_lang_Tamil")
      .row()
      .text("🎬 Malayalam", "edit_lang_Malayalam")
      .text("🎬 Kannada", "edit_lang_Kannada")
      .row()
      .text("❌ Cancel", "edit_cancel");
    await ctx.answerCallbackQuery({ text: "🌐 Language select karein" });
    return ctx.reply("🌐 *New language select karo:*", {
      parse_mode: "Markdown",
      reply_markup: kb,
    });
  }

  if (field === "quality") {
    pend.field = "quality";
    pend.step = "value";
    await setPendingUpload(uid, pend);
    const kb = new InlineKeyboard()
      .text("360p", "edit_qual_360p")
      .text("480p", "edit_qual_480p")
      .row()
      .text("720p", "edit_qual_720p")
      .text("1080p", "edit_qual_1080p")
      .row()
      .text("4K UHD", "edit_qual_4K")
      .text("HDR", "edit_qual_HDR")
      .row()
      .text("❌ Cancel", "edit_cancel");
    await ctx.answerCallbackQuery({ text: "📺 Quality select karein" });
    return ctx.reply("📺 *New quality select karo:*", {
      parse_mode: "Markdown",
      reply_markup: kb,
    });
  }

  pend.field = field;
  pend.step = "value";
  await setPendingUpload(uid, pend);
  await ctx.answerCallbackQuery({ text: `✏️ ${field} type karein` });
  return ctx.reply(
    `✏️ *New ${field} type karein:*\n\n_Current: ${field === "title" ? "Movie naam" : "Year"}_`,
    { parse_mode: "Markdown" },
  );
}

export async function handleEditValue(ctx: CallbackCtx) {
  const data = ctx.callbackQuery.data;
  const uid = ctx.from.id;

  if (!isAdmin(uid)) return ctx.answerCallbackQuery({ text: "❌ Admin only" });
  const pend = await getPendingUpload(uid);
  if (!pend || pend.mode !== "edit") {
    return ctx.answerCallbackQuery({
      text: "❌ No active edit. Use /edit <id>",
      show_alert: true,
    });
  }
  const isLang = data.startsWith("edit_lang_");
  const val = data.slice(isLang ? "edit_lang_".length : "edit_qual_".length);
  const patch: MoviePatch = isLang ? { language: val } : { quality: val };
  const { movie, error } = await updateMovie(pend.id ?? 0, patch);
  await clearPendingUpload(uid);
  if (!movie) {
    return ctx.answerCallbackQuery({
      text: `❌ Update failed: ${error || "Unknown error"}`,
      show_alert: true,
    });
  }
  await ctx.answerCallbackQuery({ text: `✅ ${isLang ? "Language" : "Quality"} updated!` });
  return ctx.reply(
    `✅ *Updated Successfully!*\n\n🎬 ${escapeMarkdown(movie.title)}\n` +
      `📅 ${movie.year ?? "—"}  |  🌐 ${movie.language ?? "—"}  |  📺 ${movie.quality ?? "—"}`,
    { parse_mode: "Markdown" },
  );
}
