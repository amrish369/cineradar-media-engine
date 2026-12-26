import { Bot, InlineKeyboard } from "grammy";
import { gateStatus, gateLabels } from "@/lib/telegram/bot/access/join-gate.server";
import { startAndJoinKb, sendForceJoinMsg } from "@/lib/telegram/bot/access/join-prompts.server";
import { deliverUserPendingRequests } from "@/lib/telegram/bot/delivery/pending-requests.server";
import { prefetchFor } from "@/lib/telegram/bot/middleware/prefetch.server";
import { meName } from "@/lib/telegram/bot/shared/links.server";
import { isAdmin } from "@/lib/telegram/config.server";
import { trackUser } from "@/lib/telegram/db.server";
import { parseReferralStart } from "@/lib/telegram/referral";

export function registerAccessGate(bot: Bot, botId: number | null) {
  bot.use(async (ctx, next) => {
    const uid = ctx.from?.id;
    if (!uid) return next();
    // Start the live join check together with the ban lookup (same result, half the wait).
    // The gate below still awaits a live Telegram check — nothing is skipped or cached longer.
    if (!isAdmin(uid) && !ctx.callbackQuery?.data?.startsWith("verify_")) {
      const chatType = ctx.chat?.type || ctx.callbackQuery?.message?.chat?.type;
      const inPrivate = chatType === "private";
      gateStatus(bot, uid, false, inPrivate).catch(() => {});
    }
    // Search / file lookups run alongside; their results are only used after the gate passes.
    if (await prefetchFor(ctx, uid).banned) {
      await ctx.reply("🚫 You are banned.").catch(() => {});
      return;
    }
    // Referral: capture "/start ref_<id>" before the join gate, so a new user is credited
    // even when they first have to join the groups. Only brand-new users count.
    const referrerId = ctx.chat?.type === "private" ? parseReferralStart(ctx.message?.text) : null;
    if (referrerId) {
      try {
        const { recordReferral } = await import("@/lib/telegram/referral.server");
        const total = await recordReferral(uid, referrerId);
        if (total !== null) {
          await ctx.api
            .sendMessage(
              referrerId,
              `🎉 Aapke invite link se ek naya user bot se juda!\n👥 Total invites: ${total}\n\n/refer se apne stats dekho.`,
            )
            .catch(() => {});
        }
      } catch (e) {
        console.error("[REFERRAL]", (e as Error).message);
      }
    }
    if (isAdmin(uid)) return next();
    // Daily digest is now sent only by the morning cron (digest.server.ts), never on user messages.

    // Promotion force-join (Dashboard → Promotion): main/backup gate ke baad chalta hai.
    const promoBlocked = async (): Promise<boolean> => {
      if (!ctx.from) return false;
      const { missingPromoGroups, showPromoPrompt } =
        await import("@/lib/telegram/promo-join.server");
      const missing = await missingPromoGroups(ctx.api, ctx.from).catch((e) => {
        console.error("[promo gate]", (e as Error).message);
        return [];
      });
      if (!missing.length) return false;
      await showPromoPrompt(ctx, missing);
      if (ctx.callbackQuery) {
        await ctx
          .answerCallbackQuery({
            text: `📢 Pehle ye join karo:\n• ${missing.map((g) => g.title).join("\n• ")}`.slice(
              0,
              190,
            ),
            show_alert: true,
          })
          .catch(() => {});
      }
      return true;
    };

    if (ctx.callbackQuery?.data === "verify_promo") {
      const { handlePromoVerify } = await import("@/lib/telegram/promo-join.server");
      await handlePromoVerify(ctx);
      return;
    }

    if (ctx.callbackQuery?.data === "verify_join") {
      const inPrivate = (ctx.chat?.type || ctx.callbackQuery?.message?.chat?.type) === "private";
      const { st, labels } = await gateLabels(bot, uid, true, inPrivate);
      if (st.ok) {
        await trackUser(uid, ctx.from?.first_name, ctx.from?.username, botId);
        try {
          await ctx.editMessageReplyMarkup({ reply_markup: new InlineKeyboard() });
        } catch {
          // Buttons already changed or message too old to edit — nothing to do.
        }
        await deliverUserPendingRequests(ctx, uid).catch(() => {});
        await ctx
          .reply(
            `✅ *Verification Successful!*\n\n` +
              `🎬 Ab aap CineRadar AI use kar sakte hain!\n` +
              `Ab group me movie ka naam likhte hi turant reply milega — ya yahin DM me type karo.\n` +
              `/help se sab commands dekho.`,
            { parse_mode: "Markdown" },
          )
          .catch(() => {});
        return ctx.answerCallbackQuery({ text: "✅ Verified! Bot use kar sakte hain." });
      }
      return ctx.answerCallbackQuery({
        text: `❌ Abhi baaki hai:\n• ${labels.join("\n• ")}`,
        show_alert: true,
      });
    }

    const chatType = ctx.chat?.type || ctx.callbackQuery?.message?.chat?.type;
    if (chatType && chatType !== "private") {
      // Kisi bhi group se message aaye: sirf bot start + main group + backup group zaroori.
      // Jis group me message aaya (agar woh main/backup nahi hai) use join karna zaroori nahi.
      const { st, labels } = await gateLabels(bot, uid);
      if (st.ok) {
        if (await promoBlocked()) return;
        return next();
      }

      if (ctx.callbackQuery) {
        return ctx.answerCallbackQuery({
          text: `⚠️ Pehle ye poora karein:\n• ${labels.join("\n• ")}`,
          show_alert: true,
        });
      }

      const uname = ctx.from?.username ? `@${ctx.from.username}` : (ctx.from?.first_name ?? "user");
      await ctx
        .reply(
          `⚠️ ${uname}, pehle ye poora karo:\n• ${labels.join("\n• ")}\n\n` +
            `Neeche button dabaao — ek click me DM khulega, Start hoga aur sab join links milenge.`,
          { reply_markup: startAndJoinKb(meName(ctx)) },
        )
        .catch(() => null);
      // Incoming middleware and outgoing API transformer queue both messages.
      return;
    }

    const priv = await gateStatus(bot, uid, false, true);
    if (!priv.ok) {
      if (ctx.callbackQuery) {
        await sendForceJoinMsg(ctx).catch(() => {});
        return ctx.answerCallbackQuery({
          text: "⚠️ Pehle sab group join karein!",
          show_alert: true,
        });
      }
      return sendForceJoinMsg(ctx);
    }
    if (await promoBlocked()) return;
    return next();
  });
}
