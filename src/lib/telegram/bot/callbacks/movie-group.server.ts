import { InlineKeyboard } from "grammy";
import { deliverMovieById } from "@/lib/telegram/bot/delivery/deliver-movie.server";
import {
  movieGroupsForSearchKey,
  renderMovieFranchiseView,
  renderMovieGroupView,
} from "@/lib/telegram/bot/search/movie-groups.server";
import { keepMsg } from "@/lib/telegram/bot/shared/keep-messages.server";
import { escapeMarkdown } from "@/lib/telegram/bot/shared/text.server";
import type { CallbackCtx } from "@/lib/telegram/bot/types.server";
import { ADMIN_IDS } from "@/lib/telegram/config.server";
import {
  type MovieRow,
  findPendingRequest,
  insertRequest,
  userDisplayName,
} from "@/lib/telegram/db.server";
import {
  type MovieGroup,
  qualityRequestTitle,
  qualityLabel,
  movieQualityOptions,
  filesForQuality,
} from "@/lib/telegram/movie-catalog";

/** Quality request from the movie's quality list ("Baaghi 2 (2018) [Quality: 1080p]"). */
async function requestMovieQuality(ctx: CallbackCtx, group: MovieGroup<MovieRow>, quality: string) {
  const uid = ctx.from.id;

  const title = qualityRequestTitle(group.title, group.year, quality);
  const label = `${group.title}${group.year ? ` (${group.year})` : ""} · ${qualityLabel(quality)}`;
  const already = await findPendingRequest(uid, title);
  if (already) {
    return ctx.answerCallbackQuery({
      text: `⏳ ${label} ki request pehle se hai. Upload hote hi bhej denge.`,
      show_alert: true,
    });
  }
  const inserted = await insertRequest(uid, ctx.from?.username || null, title);
  if (!inserted)
    return ctx.answerCallbackQuery({
      text: "❌ Request save nahi hui, dobara try karein.",
      show_alert: true,
    });
  await ctx.answerCallbackQuery({
    text: `✅ ${label} request ho gaya. Upload hote hi aapko bhej denge.`,
    show_alert: true,
  });
  const nm = await userDisplayName(uid);
  for (const adminId of ADMIN_IDS()) {
    const adminKb = new InlineKeyboard()
      .text("💬 Custom Reply", `req_reply_${uid}`)
      .row()
      .text(`✅ Fulfill #${inserted.id}`, `rdi_${inserted.id}`);
    await keepMsg(adminId, () =>
      ctx.api.sendMessage(
        adminId,
        `📩 *New Quality Request*\n\n🎬 *${escapeMarkdown(label)}*\n` +
          `📦 Abhi available: ${escapeMarkdown(
            movieQualityOptions(group.files)
              .map((o) => o.quality)
              .join(", ") || "—",
          )}\n` +
          `👤 ${escapeMarkdown(nm)} (${uid})`,
        { parse_mode: "Markdown", reply_markup: adminKb },
      ),
    ).catch(() => {});
  }
}

export async function handleMovieGroup(ctx: CallbackCtx) {
  const data = ctx.callbackQuery.data;

  const [kind, key = "", idx = "", quality, language] = data.split("|");
  const found = await movieGroupsForSearchKey(key);
  const index = Number(idx);
  const group = found && Number.isInteger(index) ? found.groups[index] : undefined;
  if (!found || !group) {
    return ctx.answerCallbackQuery({
      text: "⌛ Search expire ho gaya — dobara search karein.",
      show_alert: true,
    });
  }
  if (kind === "mf") {
    if (await renderMovieFranchiseView(ctx, key, found.groups, index))
      return ctx.answerCallbackQuery();
  }
  if (kind === "mrq" && quality) {
    // Uploaded in the meantime → open it instead of requesting.
    if (filesForQuality(group.files, quality).length === 0)
      return requestMovieQuality(ctx, group, quality);
  }
  const single = await renderMovieGroupView(
    ctx,
    key,
    index,
    found.groups,
    kind === "mg" || kind === "mf" ? null : (quality ?? null),
    kind === "ml" ? (language ?? null) : null,
  );
  if (single) return deliverMovieById(ctx, single.id);
  return ctx.answerCallbackQuery();
}
