import { fileKindFromMessage } from "@/lib/telegram/bot/delivery/send-file.server";
import { parseCaption } from "@/lib/telegram/bot/shared/parse-caption.server";
import { fmtSize, escapeMarkdown } from "@/lib/telegram/bot/shared/text.server";
import type { MessageCtx } from "@/lib/telegram/bot/types.server";
import { finishUpload } from "@/lib/telegram/bot/upload/finish-upload.server";
import { clearPendingUpload, setPendingUpload } from "@/lib/telegram/db.server";
import { detectUploadQuality, detectionLabel } from "@/lib/telegram/quality-detect";
import { getSettings } from "@/lib/telegram/settings.server";

/** Admin sent a video/document: start the upload flow (or save at once in fast mode). */
export async function handleUploadFile(ctx: MessageCtx) {
  const msg = ctx.message;
  const uid = ctx.from.id;

  const fileId = msg.video?.file_id ?? msg.document?.file_id;
  const fileKind = fileKindFromMessage(msg);
  const fileSize = msg.video?.file_size ?? msg.document?.file_size ?? null;
  const rawCaption = (msg.caption ?? "").trim();
  const fileName = (msg.document?.file_name ?? msg.video?.file_name ?? "").trim();
  const capName = parseCaption(rawCaption).name;
  // Caption khali/sirf notice ho ya bahut lamba ho → asli file name use karo
  const caption = (!capName || capName.split(/\s+/).length > 7) && fileName ? fileName : rawCaption;
  if (!fileId) {
    return ctx.reply("❌ File ID nahi mila. Dobara try karein.");
  }

  const sizeLabel = fmtSize(fileSize);
  // Real picture size + runtime from Telegram (only for files sent as video; .mkv documents have none).
  const media = {
    width: msg.video?.width ?? null,
    height: msg.video?.height ?? null,
    duration: msg.video?.duration ?? null,
    file_name: fileName || null,
  };
  const autoDet = detectUploadQuality({ ...media, fileSize, name: caption || fileName });
  const autoQual = autoDet.quality;
  const s = await getSettings(true);
  const fastMode = s.upload_mode === "fast";

  if (fastMode) {
    const parsed = parseCaption(caption);
    if (!parsed.name) {
      return ctx.reply(
        "⚠️ Fast Upload mode ON hai par caption se name parse nahi hua.\n\nCaption format: `War 2019 720p Hindi`",
        { parse_mode: "Markdown" },
      );
    }
    await clearPendingUpload(uid);
    const pend = {
      mode: "upload",
      file_id: fileId,
      file_kind: fileKind,
      file_size: fileSize,
      name: parsed.name,
      year: parsed.year ? String(parsed.year) : null,
      language: parsed.language,
      quality: autoQual,
      quality_source: autoDet.source,
      ...media,
    };
    return finishUpload(ctx, pend, uid);
  }

  await clearPendingUpload(uid);
  await setPendingUpload(uid, {
    mode: "upload",
    step: "name",
    file_id: fileId,
    file_kind: fileKind,
    file_size: fileSize,
    ...media,
  });
  return ctx.reply(
    `✅ *File Received — Normal Upload*` +
      (sizeLabel ? ` (${sizeLabel})` : "") +
      (autoQual ? ` → 📺 Auto-detected: *${escapeMarkdown(detectionLabel(autoDet))}*` : "") +
      `\n\n📝 *Step 1/3:* Movie / Web Series ka naam type karein (series ho to S01E01 ya S01 Combined bhi likhein):\n\n` +
      `_Tip: \`/fastupload on\` se caption-based one-shot upload enable hota hai._`,
    { parse_mode: "Markdown" },
  );
}
