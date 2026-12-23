import { InlineKeyboard } from "grammy";
import { sendMovieFile, isGateBlocked } from "@/lib/telegram/bot/delivery/send-file.server";
import { searchMovies } from "@/lib/telegram/bot/search/query.server";
import { keepMsg } from "@/lib/telegram/bot/shared/keep-messages.server";
import { withBackupKb } from "@/lib/telegram/bot/shared/links.server";
import { cleanRequestTitle, isSeriesRequest } from "@/lib/telegram/bot/shared/release-info.server";
import { escapeMarkdown } from "@/lib/telegram/bot/shared/text.server";
import type { CallbackCtx } from "@/lib/telegram/bot/types.server";
import { isAdmin, INSTAGRAM_URL } from "@/lib/telegram/config.server";
import { setConvo, fulfillRequest, fetchCandidatesFor } from "@/lib/telegram/db.server";
import { parseQualityRequest, fileMatchesRequestedQuality } from "@/lib/telegram/movie-catalog";

export async function handleRequestReply(ctx: CallbackCtx) {
  const data = ctx.callbackQuery.data;
  const uid = ctx.from.id;

  if (!isAdmin(uid)) return ctx.answerCallbackQuery({ text: "❌ Admin only" });
  const targetId = Number(data.slice("req_reply_".length));
  if (!Number.isFinite(targetId)) return ctx.answerCallbackQuery({ text: "❌ Invalid user" });
  await setConvo(uid, targetId);
  await ctx.answerCallbackQuery({ text: `💬 Convo started with ${targetId}` });
  try {
    await keepMsg(targetId, () =>
      ctx.api.sendMessage(
        targetId,
        `📣 *CineRadar Admin aapse baat karna chahte hain — aapki request ke baare mein.*\n\nSeedha yahaan reply karein.`,
        { parse_mode: "Markdown" },
      ),
    );
  } catch (e) {
    console.warn("[admin contact notify]", (e as Error).message);
  }
  return ctx.reply(
    `💬 *Convo started.* Ab aap jo type karenge wo seedha user (${targetId}) ko jayega.\n\n🛑 /endconvo se band karein.`,
    { parse_mode: "Markdown" },
  );
}

export async function handleRequestFulfill(ctx: CallbackCtx) {
  const data = ctx.callbackQuery.data;
  const uid = ctx.from.id;

  if (!isAdmin(uid)) return ctx.answerCallbackQuery({ text: "❌ Admin only" });
  const id = Number(data.slice("rdi_".length));
  const req = await fulfillRequest(id);
  if (!req) return ctx.answerCallbackQuery({ text: "❌ Request not found", show_alert: true });
  const titleForSearch = cleanRequestTitle(parseQualityRequest(req.title).title)
    .replace(/\s*\(\d{4}\)\s*$/, "")
    .trim();
  const candidates = await fetchCandidatesFor([titleForSearch]);
  // Quality requests ("[Quality: 1080p]") only send a file of that quality.
  const matched = searchMovies(candidates, titleForSearch).filter((m) =>
    fileMatchesRequestedQuality(m, req.title),
  );
  if (!matched.length) {
    try {
      await keepMsg(req.user_id, () =>
        ctx.api.sendMessage(
          req.user_id,
          `📩 *Aapki Request Update!*\n\n${isSeriesRequest(req.title) ? "📺" : "🎬"} *${escapeMarkdown(cleanRequestTitle(req.title))}*\n\n✅ Admin ne aapki request dekh li hai!\n⏳ File jaldi upload hogi.`,
          { parse_mode: "Markdown" },
        ),
      );
    } catch (e) {
      console.warn("[request seen notify]", (e as Error).message);
    }
    return ctx.answerCallbackQuery({ text: "✅ User notified — movie not yet in DB" });
  }
  const m = matched[0];
  const dmKb = new InlineKeyboard()
    .text(`⬇️ Download Karein`, `send_${m.id}`)
    .row()
    .url("📷 Instagram", INSTAGRAM_URL);
  try {
    const replyMarkup = await withBackupKb(dmKb, m.id);
    await keepMsg(req.user_id, () =>
      sendMovieFile(ctx.api, req.user_id, m, {
        caption:
          `🎉 *Aapki Requested File Ready Hai!*\n\n${m.media_type === "TV" ? "📺" : "🎬"} *${escapeMarkdown(m.title)}* (${m.year || "?"})\n` +
          `🌐 ${m.language || "N/A"} | 📺 ${m.quality || "N/A"}\n\n` +
          `✅ *Ab aap is movie ko download kar sakte hain!*`,
        parse_mode: "Markdown",
        reply_markup: replyMarkup,
      }),
    );
    return ctx.answerCallbackQuery({ text: `✅ ${m.title} — DM bhej di!` });
  } catch (e) {
    if (isGateBlocked(e)) {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      await supabaseAdmin
        .from("requests")
        .update({ status: "pending", fulfilled_at: null })
        .eq("id", id);
      await ctx
        .reply(
          `⚠️ User ${req.user_id} Main/Backup group mein nahi hai — request pending rakhi. Join + Verify karte hi file apne aap mil jayegi.`,
        )
        .catch(() => {});
      return ctx.answerCallbackQuery({
        text: "🔒 User ne group join nahi kiya — pending",
        show_alert: true,
      });
    }
    await ctx
      .reply(`⚠️ Marked fulfilled, lekin DM nahi gayi: ${(e as Error).message}`)
      .catch(() => {});
    return ctx.answerCallbackQuery({ text: "✅ Fulfilled (DM failed)", show_alert: true });
  }
}
