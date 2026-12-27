import { InlineKeyboard } from "grammy";
import { keepMsg } from "@/lib/telegram/bot/shared/keep-messages.server";
import { sanitize, escapeMarkdown } from "@/lib/telegram/bot/shared/text.server";
import type { MessageCtx, MoviePatch } from "@/lib/telegram/bot/types.server";
import {
  type PendingUpload,
  setPendingUpload,
  clearPendingUpload,
  updateMovie,
} from "@/lib/telegram/db.server";
import { getSettings, normaliseChatRef } from "@/lib/telegram/settings.server";
import { fixTitleFromTyped } from "@/lib/telegram/bot/upload/title-edit.server";

/** Next typed answer in an admin's upload / edit / promotion flow. */
export async function handleAdminWizard(ctx: MessageCtx, rawText: string, pend: PendingUpload) {
  const uid = ctx.from.id;

  const text = sanitize(rawText);

  if (pend.mode === "promotion") {
    if (pend.step === "desc") {
      pend.desc = rawText.trim();
      pend.step = "url";
      await setPendingUpload(uid, pend);
      return ctx.reply("🔗 *Step 2 of 2:* Send URL", { parse_mode: "Markdown" });
    }
    if (pend.step === "url") {
      const url = rawText.trim();
      if (!/^https?:\/\//i.test(url)) {
        return ctx.reply("❌ Invalid URL. Must start with http(s)://");
      }
      await clearPendingUpload(uid);
      const s = await getSettings(true);
      const targets = [s.main_group_link, s.backup_group_link]
        .map((x) => normaliseChatRef(x || ""))
        .filter((x): x is string => !!x);
      const kb = new InlineKeyboard().url("🔗 Join Now", url);
      let ok = 0;
      const fail: string[] = [];
      for (const t of targets) {
        try {
          await keepMsg(t, () => ctx.api.sendMessage(t, `📢 ${pend.desc}`, { reply_markup: kb }));
          ok++;
        } catch (e) {
          fail.push(`${t}: ${(e as Error).message}`);
        }
      }
      return ctx.reply(
        `✅ Promotion posted to ${ok}/${targets.length}` +
          (fail.length ? `\n\n❌ ${fail.join("\n")}` : ""),
      );
    }
  }

  if (pend.mode === "edit" && pend.step === "value" && pend.field === "title" && pend.tmdb) {
    if (!text.trim()) return ctx.reply("❌ Title empty nahi ho sakta. Sahi naam type karein.");
    await clearPendingUpload(uid);
    return fixTitleFromTyped(ctx, pend.id ?? 0, text);
  }

  if (pend.mode === "edit" && pend.step === "value" && pend.field) {
    const patch: MoviePatch = {};
    if (pend.field === "year") {
      const y = Number(text);
      if (!Number.isFinite(y) || y < 1900 || y > 2100) {
        return ctx.reply("❌ Valid year dein (e.g. 2024).");
      }
      patch.year = y;
    } else {
      if (!text.trim()) return ctx.reply("❌ Yeh field empty nahi ho sakti.");
      (patch as Record<string, unknown>)[pend.field] = text.trim();
    }
    const { movie, error } = await updateMovie(pend.id ?? 0, patch);
    await clearPendingUpload(uid);
    if (!movie)
      return ctx.reply(`❌ Edit failed: \`${error || "unknown"}\``, {
        parse_mode: "Markdown",
      });
    return ctx.reply(
      `✅ *Updated Successfully!*\n\n🎬 ${escapeMarkdown(movie.title)}\n` +
        `📅 ${movie.year ?? "—"}  |  🌐 ${movie.language ?? "—"}  |  📺 ${movie.quality ?? "—"}`,
      { parse_mode: "Markdown" },
    );
  }

  if (pend.mode === "edit" && pend.step === "field") {
    return ctx.reply(
      `⚠️ *Button dabao!*\n\nKaunsa field edit karna hai, uska button select karein.`,
      { parse_mode: "Markdown" },
    );
  }

  if (pend.mode === "upload" || !pend.mode) {
    if (pend.step === "name") {
      if (!text.trim()) return ctx.reply("❌ Movie name empty nahi ho sakta. Dobara type karein.");
      pend.name = text.trim();
      pend.step = "year";
      await setPendingUpload(uid, pend);
      return ctx.reply("📅 *Step 2/4:* Release year likho (e.g. 2025):", {
        parse_mode: "Markdown",
      });
    }
    if (pend.step === "year") {
      const y = Number(text.trim());
      if (!Number.isFinite(y) || y < 1900 || y > 2100) {
        return ctx.reply("❌ Valid year dein (e.g. 2024). Dobara type karein:");
      }
      pend.year = String(y);
      pend.step = "language";
      await setPendingUpload(uid, pend);
      const kb = new InlineKeyboard()
        .text("🇮🇳 Hindi", "ul_lang_Hindi")
        .text("🇺🇸 English", "ul_lang_English")
        .row()
        .text("🎭 Dual Audio", "ul_lang_Dual Audio")
        .text("🌍 Multi Audio", "ul_lang_Multi Audio")
        .row()
        .text("🎬 Telugu", "ul_lang_Telugu")
        .text("🎬 Tamil", "ul_lang_Tamil")
        .row()
        .text("🎬 Malayalam", "ul_lang_Malayalam")
        .text("🎬 Kannada", "ul_lang_Kannada")
        .row()
        .text("🎬 Punjabi", "ul_lang_Punjabi")
        .text("🎬 Bengali", "ul_lang_Bengali");
      return ctx.reply(
        "🌐 *Step 3/3:* Language select karo (quality file size se auto-detect ho jayegi):",
        { parse_mode: "Markdown", reply_markup: kb },
      );
    }
    if (pend.step === "language") {
      const kb = new InlineKeyboard()
        .text("🇮🇳 Hindi", "ul_lang_Hindi")
        .text("🇺🇸 English", "ul_lang_English")
        .row()
        .text("🎭 Dual Audio", "ul_lang_Dual Audio")
        .text("🌍 Multi Audio", "ul_lang_Multi Audio")
        .row()
        .text("🎬 Telugu", "ul_lang_Telugu")
        .text("🎬 Tamil", "ul_lang_Tamil")
        .row()
        .text("🎬 Malayalam", "ul_lang_Malayalam")
        .text("🎬 Kannada", "ul_lang_Kannada")
        .row()
        .text("🎬 Punjabi", "ul_lang_Punjabi")
        .text("🎬 Bengali", "ul_lang_Bengali");
      return ctx.reply("⚠️ *Upar se language button dabao:*", {
        parse_mode: "Markdown",
        reply_markup: kb,
      });
    }
    if (pend.step === "quality") {
      const kb = new InlineKeyboard()
        .text("360p", "ul_qual_360p")
        .text("480p", "ul_qual_480p")
        .row()
        .text("720p", "ul_qual_720p")
        .text("1080p", "ul_qual_1080p")
        .row()
        .text("4K UHD", "ul_qual_4K")
        .text("HDR", "ul_qual_HDR");
      return ctx.reply("⚠️ *Upar se quality button dabao:*", {
        parse_mode: "Markdown",
        reply_markup: kb,
      });
    }
  }
  await clearPendingUpload(uid);
  return ctx.reply("⚠️ Upload state reset. Dobara video/file bhejein.");
}
