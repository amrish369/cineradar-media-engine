import { Bot, type Context } from "grammy";
import { escapeMarkdown } from "@/lib/telegram/bot/shared/text.server";
import { normaliseChatRef } from "@/lib/telegram/settings.server";

// Baaki kisi bhi group me bot normal kaam karta hai — wahan join zaroori nahi.
export async function gateStatus(bot: Bot, userId: number, fresh = false, assumeStarted = false) {
  const { getUserGateStatus } = await import("@/lib/telegram/membership.server");
  return getUserGateStatus(bot.api, userId, { fresh, assumeStarted });
}

export async function gateLabels(bot: Bot, userId: number, fresh = false, assumeStarted = false) {
  const { missingLabels } = await import("@/lib/telegram/membership.server");
  const st = await gateStatus(bot, userId, fresh, assumeStarted);
  return { st, labels: missingLabels(st) };
}

/** Can the bot verify members of this required group? Shown in /settings. */
export async function gateHealth(
  ctx: Context,
  id: number | null,
  link: string | null,
): Promise<string> {
  const { resolveGateTarget } = await import("@/lib/telegram/membership");
  const { target, required } = resolveGateTarget(id, normaliseChatRef(link || ""));
  if (!required) return "not set";
  if (target === null)
    return "⚠️ private link — Dashboard → Settings mein chat ID daalo (abhi sab users block)";
  try {
    const me = await ctx.api.getChatMember(target, ctx.me.id);
    return me.status === "administrator" || me.status === "creator"
      ? "✅ check OK"
      : "⚠️ bot admin nahi (sab users block)";
  } catch (e) {
    return `⚠️ check fail: ${escapeMarkdown((e as Error).message).slice(0, 80)}`;
  }
}
