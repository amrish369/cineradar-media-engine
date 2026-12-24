import { Bot } from "grammy";
import type { Message } from "grammy/types";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { onSeriesFileIndexed } from "@/lib/telegram/bot/delivery/pending-requests.server";
import { PRIMARY_ADMIN } from "@/lib/telegram/config.server";
import { fetchMovieById } from "@/lib/telegram/db.server";
import { defer } from "@/lib/telegram/deferred";
import { announceNewTitle } from "@/lib/telegram/new-title-post.server";

export function registerAutoIndex(bot: Bot) {
  // ── Auto-index: storage channel me post hui har file khud DB me ─────
  const autoIndexPost = async (msg: Message, isEdit: boolean) => {
    try {
      const { indexChannelPost } = await import("@/lib/telegram/autoindex.server");
      const r = await indexChannelPost(msg, isEdit);
      if (r.status === "skipped") return;
      if (r.status === "error") {
        console.error("[autoindex]", r.reason);
      } else {
        console.log(`[autoindex] ${r.status} #${r.id} ${r.title}`);
        if (r.id) {
          const id = r.id;
          defer("newTitlePost", () => announceNewTitle(id));
          const saved = await fetchMovieById(r.id).catch(() => null);
          if (saved) await onSeriesFileIndexed(bot.api, saved);
        }
        await supabaseAdmin.from("activity_logs").insert({
          admin_email: "bot:autoindex",
          action: `autoindex_${r.status}`,
          details: { id: r.id, title: r.title, quality: r.quality, size: r.size },
        });
      }
      const admin = PRIMARY_ADMIN();
      if (admin) {
        const text =
          r.status === "error"
            ? `⚠️ Auto-index fail: ${r.reason}`
            : `🗂️ Auto-index ${r.status}\n🎬 ${r.title}\n📺 ${r.quality || "N/A"}${r.size ? ` | 💾 ${r.size}` : ""}\n🆔 ${r.id}`;
        await bot.api.sendMessage(admin, text).catch(() => {});
      }
    } catch (e) {
      console.error("[autoindex handler]", (e as Error).message);
    }
  };

  bot.on("channel_post", async (ctx) => {
    await autoIndexPost(ctx.channelPost, false);
  });

  bot.on("edited_channel_post", async (ctx) => {
    await autoIndexPost(ctx.editedChannelPost, true);
  });
}
