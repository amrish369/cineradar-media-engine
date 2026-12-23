import { InlineKeyboard } from "grammy";
import type { CallbackCtx } from "@/lib/telegram/bot/types.server";
import { finishUpload } from "@/lib/telegram/bot/upload/finish-upload.server";
import { isAdmin } from "@/lib/telegram/config.server";
import { getPendingUpload, setPendingUpload } from "@/lib/telegram/db.server";
import { detectUploadQuality } from "@/lib/telegram/quality-detect";

export async function handleUploadLanguage(ctx: CallbackCtx) {
  const data = ctx.callbackQuery.data;
  const uid = ctx.from.id;

  if (!isAdmin(uid)) return ctx.answerCallbackQuery({ text: "❌ Admin only" });
  const pend = await getPendingUpload(uid);
  if (!pend)
    return ctx.answerCallbackQuery({
      text: "❌ No active upload. Pehle file bhejein.",
      show_alert: true,
    });
  pend.language = data.slice("ul_lang_".length);
  const det = detectUploadQuality({
    width: pend.width,
    height: pend.height,
    duration: pend.duration,
    fileSize: pend.file_size,
    name: `${pend.name || ""} ${pend.file_name || ""}`.trim(),
  });
  const autoQ = det.quality;
  if (autoQ) {
    pend.quality = autoQ;
    pend.quality_source = det.source;
    await setPendingUpload(uid, pend);
    await ctx.answerCallbackQuery({ text: `✅ ${pend.language} · 📺 Auto: ${autoQ}` });
    return finishUpload(ctx, pend, uid);
  }
  pend.step = "quality";
  await setPendingUpload(uid, pend);
  await ctx.answerCallbackQuery({ text: `✅ Language: ${pend.language}` });
  const kb = new InlineKeyboard()
    .text("360p", "ul_qual_360p")
    .text("480p", "ul_qual_480p")
    .row()
    .text("720p", "ul_qual_720p")
    .text("1080p", "ul_qual_1080p")
    .row()
    .text("4K UHD", "ul_qual_4K")
    .text("HDR", "ul_qual_HDR");
  return ctx.reply(
    `✅ Language: *${pend.language}*\n\n📺 Quality select karo (resolution/runtime se detect nahi hui):`,
    { parse_mode: "Markdown", reply_markup: kb },
  );
}

export async function handleUploadQuality(ctx: CallbackCtx) {
  const data = ctx.callbackQuery.data;
  const uid = ctx.from.id;

  if (!isAdmin(uid)) return ctx.answerCallbackQuery({ text: "❌ Admin only" });
  const pend = await getPendingUpload(uid);
  if (!pend)
    return ctx.answerCallbackQuery({
      text: "❌ No active upload. Pehle file bhejein.",
      show_alert: true,
    });
  pend.quality = data.slice("ul_qual_".length);
  pend.quality_source = "manual";
  await setPendingUpload(uid, pend);
  await ctx.answerCallbackQuery({ text: `✅ Quality: ${pend.quality} — Saving...` });
  return finishUpload(ctx, pend, uid);
}
