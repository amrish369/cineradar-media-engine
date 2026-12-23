import { type Context, InlineKeyboard } from "grammy";
import { formatSize } from "@/lib/telegram/bot/search/labels.server";
import { tempReply } from "@/lib/telegram/bot/shared/temp-reply.server";
import type { MovieRow } from "@/lib/telegram/db.server";
import { parseSmart, type SeriesCatalogEntry, seriesTag } from "@/lib/telegram/smart-parse.server";

export type SeriesCatalogPayload = {
  kind: "series_catalog";
  query: string;
  title: string;
  year: number | null;
  tmdb_id: number | null;
  ids: number[];
  other_ids?: number[];
};

export const SERIES_EPISODE_PAGE_SIZE = 24;

export const SERIES_COMBINED_MAX = 40;

/** Rows the audit marked as unavailable or duplicate stay out of the bot's series views. */
export function visibleSeriesRows<T extends { audit_status?: string | null }>(rows: T[]): T[] {
  return rows.filter((row) => row.audit_status !== "invalid" && row.audit_status !== "duplicate");
}

export const SERIES_EPISODE_COLUMNS = 4;

export function seasonKey(season: number | null): string {
  return season === null ? "x" : String(season);
}

export function seasonFromKey(value: string): number | null {
  if (value === "x") return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

export function qualityForSeriesRow(row: MovieRow): string {
  const raw = row.quality || parseSmart(row.title).quality || "";
  const q = raw.toLowerCase().replace(/\s+/g, "");
  if (/2160|4k|uhd/.test(q)) return "4K";
  if (/1440|2k/.test(q)) return "2K";
  if (/1080/.test(q)) return "1080p";
  if (/720/.test(q)) return "720p";
  if (/540/.test(q)) return "540p";
  if (/480/.test(q)) return "480p";
  if (/360/.test(q)) return "360p";
  return raw || "Other";
}

export function qualityCode(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

export function seriesEntryButtonLabel(entry: SeriesCatalogEntry<MovieRow>): string {
  const tag =
    seriesTag({
      title: entry.title,
      content_kind: "series",
      season: entry.season,
      episode_start: entry.episode_start,
      episode_end: entry.episode_end,
      is_combined: entry.combined,
    }) || "Season file";
  const details = [
    qualityForSeriesRow(entry.row),
    entry.row.language || null,
    formatSize(entry.row.file_size),
  ]
    .filter(Boolean)
    .join(" · ");
  const prefix = entry.combined ? "📦 " : "⬇️ ";
  return `${prefix}${tag}${details ? ` · ${details}` : ""}`.slice(0, 64);
}

export async function showSeriesView(
  ctx: Context,
  text: string,
  keyboard: InlineKeyboard,
  edit: boolean,
): Promise<void> {
  if (edit) {
    try {
      await ctx.editMessageText(text, { parse_mode: "Markdown", reply_markup: keyboard });
      return;
    } catch {
      /* fall back to a new message if the previous one is no longer editable */
    }
  }
  await tempReply(ctx, text, { parse_mode: "Markdown", reply_markup: keyboard });
}

export function seriesQualities(entries: SeriesCatalogEntry<MovieRow>[]): string[] {
  return [...new Set(entries.map((entry) => qualityForSeriesRow(entry.row)))]
    .sort((a, b) => {
      const rank = (value: string) =>
        ["4K", "2K", "1080p", "720p", "540p", "480p", "360p"].indexOf(value);
      const ar = rank(a),
        br = rank(b);
      return (ar < 0 ? 99 : ar) - (br < 0 ? 99 : br) || a.localeCompare(b);
    })
    .slice(0, 6);
}
