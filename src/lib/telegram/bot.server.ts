import { Bot } from "grammy";
import type { UserFromGetMe } from "grammy/types";
import { registerCallbackHandler } from "@/lib/telegram/bot/callbacks/index.server";
import { registerAiCommand } from "@/lib/telegram/bot/commands/ai.server";
import { registerAppCommands } from "@/lib/telegram/bot/commands/app.server";
import { registerAutoIndexCommand } from "@/lib/telegram/bot/commands/auto-index.server";
import { registerBanCommands } from "@/lib/telegram/bot/commands/ban.server";
import { registerBroadcastCommands } from "@/lib/telegram/bot/commands/broadcast.server";
import { registerConversationCommands } from "@/lib/telegram/bot/commands/conversation.server";
import { registerExportUsersCommand } from "@/lib/telegram/bot/commands/export-users.server";
import { registerHelpCommand } from "@/lib/telegram/bot/commands/help.server";
import { registerInviteAllCommand } from "@/lib/telegram/bot/commands/invite-all.server";
import { registerMigrationCommands } from "@/lib/telegram/bot/commands/migration.server";
import { registerMovieAdminCommands } from "@/lib/telegram/bot/commands/movie-admin.server";
import { registerMyRequestsCommand } from "@/lib/telegram/bot/commands/my-requests.server";
import { registerPromotionCommands } from "@/lib/telegram/bot/commands/promotion.server";
import { registerRandomCommand } from "@/lib/telegram/bot/commands/random.server";
import { registerReferCommand } from "@/lib/telegram/bot/commands/refer.server";
import { registerReleaseCommands } from "@/lib/telegram/bot/commands/releases.server";
import { registerRequestAdminCommands } from "@/lib/telegram/bot/commands/request-admin.server";
import { registerScanCommands } from "@/lib/telegram/bot/commands/scan.server";
import { registerSearchCommand } from "@/lib/telegram/bot/commands/search.server";
import { registerSeriesStatusCommand } from "@/lib/telegram/bot/commands/series-status.server";
import { registerSettingsCommands } from "@/lib/telegram/bot/commands/settings.server";
import { registerStartCommand } from "@/lib/telegram/bot/commands/start.server";
import { registerStatsCommand } from "@/lib/telegram/bot/commands/stats.server";
import { registerStorageCommands } from "@/lib/telegram/bot/commands/storage.server";
import { registerUploadCommands } from "@/lib/telegram/bot/commands/upload.server";
import { registerAutoIndex } from "@/lib/telegram/bot/events/auto-index.server";
import { registerGroupEvents } from "@/lib/telegram/bot/events/group.server";
import { registerMembershipTracking } from "@/lib/telegram/bot/events/membership.server";
import { registerMessageHandler } from "@/lib/telegram/bot/messages/index.server";
import { registerAccessGate } from "@/lib/telegram/bot/middleware/access-gate.server";
import {
  registerAutoDeleteOutgoing,
  registerAutoDeleteIncoming,
} from "@/lib/telegram/bot/middleware/auto-delete.server";
import { registerDiscussionGuard } from "@/lib/telegram/bot/middleware/discussion-guard.server";
import { registerGroupMention } from "@/lib/telegram/bot/middleware/group-mention.server";
import { registerSettingsLoader } from "@/lib/telegram/bot/middleware/settings.server";
import { BOT_TOKEN } from "@/lib/telegram/config.server";

export function createBot(
  tokenOverride?: string,
  botId: number | null = null,
  botInfo?: UserFromGetMe,
): Bot {
  // With a cached botInfo, bot.init() skips the Telegram getMe call.
  const bot = new Bot(tokenOverride ?? BOT_TOKEN(), botInfo ? { botInfo } : undefined);

  bot.catch((err) => {
    console.error(
      "[telegram bot]",
      err.error instanceof Error ? err.error.message : String(err.error),
    );
  });

  // Order matters: middleware first, then commands, then the catch-all message/button handlers.
  registerAutoDeleteOutgoing(bot, botId);
  registerGroupMention(bot);
  registerSettingsLoader(bot);
  registerDiscussionGuard(bot);
  registerAutoDeleteIncoming(bot, botId);
  registerAutoIndex(bot);
  registerMembershipTracking(bot);
  registerAccessGate(bot, botId);
  registerUploadCommands(bot);
  registerStartCommand(bot, botId);
  registerAppCommands(bot);
  registerAiCommand(bot);
  registerReferCommand(bot);
  registerHelpCommand(bot);
  registerReleaseCommands(bot);
  registerMyRequestsCommand(bot);
  registerRandomCommand(bot, botId);
  registerAutoIndexCommand(bot);
  registerInviteAllCommand(bot);
  registerStatsCommand(bot);
  registerBroadcastCommands(bot, botId);
  registerMovieAdminCommands(bot);
  registerBanCommands(bot);
  registerRequestAdminCommands(bot);
  registerSearchCommand(bot);
  registerSeriesStatusCommand(bot);
  registerConversationCommands(bot);
  registerSettingsCommands(bot);
  registerStorageCommands(bot);
  registerScanCommands(bot);
  registerMigrationCommands(bot);
  registerExportUsersCommand(bot);
  registerPromotionCommands(bot);
  registerGroupEvents(bot);
  registerMessageHandler(bot, botId);
  registerCallbackHandler(bot);

  return bot;
}
