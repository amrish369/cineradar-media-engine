/**
 * Per-isolate caches for the webhook hot path, so a message doesn't pay for a
 * DB token lookup + Telegram getMe before the bot even starts handling it.
 */
import type { UserFromGetMe } from "grammy/types";
import { webhookSecret } from "./config.server";

/** Bots page row: enable/disable from the dashboard takes effect within this window. */
export const TOKEN_CACHE_MS = 30_000;
/** getMe result (bot id/username) practically never changes. */
export const BOT_INFO_CACHE_MS = 6 * 60 * 60_000;

interface Timed<T> {
  at: number;
  value: T;
}

export interface BotTokenRow {
  token: string;
  enabled: boolean;
}

const tokenRows = new Map<number, Timed<BotTokenRow | null>>();
const secrets = new Map<string, string>();
const botInfos = new Map<string, Timed<UserFromGetMe>>();

export async function cachedBotTokenRow(
  botId: number,
  load: (id: number) => Promise<BotTokenRow | null>,
  now = Date.now(),
): Promise<BotTokenRow | null> {
  const hit = tokenRows.get(botId);
  if (hit && now - hit.at < TOKEN_CACHE_MS) return hit.value;
  const value = await load(botId);
  tokenRows.set(botId, { at: now, value });
  return value;
}

export function forgetBotTokenRow(botId?: number): void {
  if (botId === undefined) tokenRows.clear();
  else tokenRows.delete(botId);
}

export async function cachedWebhookSecret(token: string): Promise<string> {
  const hit = secrets.get(token);
  if (hit) return hit;
  const s = await webhookSecret(token);
  if (secrets.size > 50) secrets.clear();
  secrets.set(token, s);
  return s;
}

export function cachedBotInfo(token: string, now = Date.now()): UserFromGetMe | undefined {
  const hit = botInfos.get(token);
  return hit && now - hit.at < BOT_INFO_CACHE_MS ? hit.value : undefined;
}

export function rememberBotInfo(token: string, info: UserFromGetMe, now = Date.now()): void {
  if (botInfos.size > 50) botInfos.clear();
  botInfos.set(token, { at: now, value: info });
}

/** Legacy /webhook route: the single active panel bot. */
let activeRow: Timed<{ id: number; token: string } | null> | null = null;
export async function cachedActiveBot(
  load: () => Promise<{ id: number; token: string } | null>,
  now = Date.now(),
): Promise<{ id: number; token: string } | null> {
  if (activeRow && now - activeRow.at < TOKEN_CACHE_MS) return activeRow.value;
  const value = await load();
  activeRow = { at: now, value };
  return value;
}

export function resetWebhookCaches(): void {
  tokenRows.clear();
  secrets.clear();
  botInfos.clear();
  activeRow = null;
}
