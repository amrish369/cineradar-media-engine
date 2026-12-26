import { InlineKeyboard, type Context } from "grammy";
import { renderSeriesSearchResults } from "@/lib/telegram/bot/series/search-results.server";
import { visibleSeriesRows } from "@/lib/telegram/bot/series/shared.server";
import { tempReply } from "@/lib/telegram/bot/shared/temp-reply.server";
import { escapeMarkdown } from "@/lib/telegram/bot/shared/text.server";
import { INSTAGRAM_URL } from "@/lib/telegram/config.server";
import { type MovieRow, startPayloads } from "@/lib/telegram/db.server";
import {
  type MovieGroup,
  flattenMovieFiles,
  movieFileDetail,
  movieFileButtonStyle,
  movieQualityChoices,
  groupMovieFiles,
} from "@/lib/telegram/movie-catalog";
import { groupSeriesCatalog } from "@/lib/telegram/smart-parse.server";

/** Files shown per results page. Telegram allows ~100 buttons; 30 keeps the list readable. */
export const FILES_PER_PAGE = 30;

/**
 * One-tap results: the message shows each matching movie's name + year, and below it every
 * file is one full-width coloured button "size · quality · language" that opens the file
 * directly — no quality → language steps.
 * Missing standard qualities stay requestable through one "Quality request" button per movie.
 */
function buildResultsMessage(
  query: string,
  key: string,
  groups: MovieGroup<MovieRow>[],
  page: number,
): { text: string; keyboard: InlineKeyboard; pages: number } {
  const items = flattenMovieFiles(groups);
  const pages = Math.max(1, Math.ceil(items.length / FILES_PER_PAGE));
  const p = Math.min(Math.max(1, page), pages);
  const first = (p - 1) * FILES_PER_PAGE;
  const slice = items.slice(first, first + FILES_PER_PAGE);
  let text = `👋 *Hey,*\n\n📽️ *Results for* 👉 *${escapeMarkdown(query)}*\n📦 ${items.length} file(s)`;
  if (pages > 1) text += ` · _Page ${p}/${pages}_`;
  const kb = new InlineKeyboard();
  kb.url("📷 Instagram", INSTAGRAM_URL).row();
  const onPageGroups = [...new Set(slice.map((i) => i.group))];
  for (const gi of onPageGroups.slice(0, 8)) {
    const g = groups[gi];
    const n = slice.filter((i) => i.group === gi).length;
    // Telegram has no font sizes: bold CAPITALS between lines make the name stand out.
    // Legacy Markdown can't escape inside bold, so markup characters are dropped from the name.
    const name = g.title
      .replace(/[_*`[\]]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .toUpperCase();
    text += `\n\n━━━━━━━━━━━━━━━\n🎬 *${name}${g.year ? ` (${g.year})` : ""}*\n━━━━━━━━━━━━━━━`;
    if (onPageGroups.length > 1) text += `\n📁 ${n} file${n === 1 ? "" : "s"}`;
  }
  if (onPageGroups.length > 8) text += `\n…aur ${onPageGroups.length - 8} movies`;
  // Several movies (e.g. Baaghi, Baaghi 2, Baaghi 3): a name label above each movie's file buttons.
  let lastGroup = -1;
  for (const { group, row } of slice) {
    if (onPageGroups.length > 1 && group !== lastGroup) {
      const g = groups[group];
      kb.text(`🎬 ${g.title}${g.year ? ` (${g.year})` : ""}`.slice(0, 64), "noop").row();
    }
    lastGroup = group;
    kb.text(movieFileDetail(row), `send_${row.id}`).style(movieFileButtonStyle(row)).row();
  }
  text += `\n\n⬇️ *Neeche file par tap karein — seedha mil jayegi.*`;
  // Missing 480p/720p/1080p/4K → request screen (existing mg| view), only for real movies.
  const onPage = onPageGroups;
  const requestable = onPage.filter(
    (gi) =>
      !groups[gi].key.startsWith("row:") &&
      movieQualityChoices(groups[gi].files).some((o) => o.count === 0),
  );
  for (const gi of requestable.slice(0, 3)) {
    const g = groups[gi];
    const label =
      requestable.length === 1
        ? "📩 Dusri quality request karein"
        : `📩 Quality request · ${g.title}`;
    kb.text(label.slice(0, 64), `mg|${key}|${gi}`).danger().row();
  }
  return { text, keyboard: kb, pages };
}

export async function renderSearchResults(
  ctx: Context,
  query: string,
  ranked: MovieRow[],
  page = 1,
  editKey?: string,
): Promise<{ delivered?: boolean }> {
  if (!ranked.length) return {};
  ranked = visibleSeriesRows(ranked);
  if (!ranked.length) return {};
  const seriesGroups = groupSeriesCatalog(ranked);
  const seriesFileCount = seriesGroups.reduce((total, group) => total + group.files.length, 0);
  if (seriesFileCount > 0 && seriesFileCount * 2 >= ranked.length) {
    const seriesIds = new Set(
      seriesGroups.flatMap((group) => group.files.map((entry) => entry.row.id)),
    );
    const otherRows = ranked.filter((movie) => !seriesIds.has(movie.id));
    await renderSeriesSearchResults(ctx, query, seriesGroups, otherRows);
    return {};
  }
  const ids = ranked.map((m) => m.id);
  // Saved while the message is being sent.
  const payload = editKey ? null : startPayloads([{ kind: "search", query, ids }]);
  const key = editKey || payload!.keys[0];
  // One button per movie; its files open as quality → language choices.
  const groups = groupMovieFiles(ranked);
  const { text, keyboard, pages } = buildResultsMessage(query, key, groups, page);
  if (pages > 1) {
    keyboard.row();
    if (page > 1) keyboard.text("⬅️ Previous", `pg|${key}|${page - 1}`);
    keyboard.text(`📄 ${page}/${pages}`, "noop");
    if (page < pages) keyboard.text("Next ➡️", `pg|${key}|${page + 1}`);
  }
  // TMDB-verify the user's raw query and append a request button at the bottom.
  const reqKey = encodeURIComponent(query).slice(0, 50);
  const reqLabel = `📩 Request "${query.slice(0, 30)}"`;
  keyboard.row().text(reqLabel, `req_pick_${reqKey}`);
  if (editKey) {
    try {
      await ctx.editMessageText(text, { parse_mode: "Markdown", reply_markup: keyboard });
    } catch {
      await ctx.reply(text, { parse_mode: "Markdown", reply_markup: keyboard });
    }
  } else {
    await tempReply(ctx, text, { parse_mode: "Markdown", reply_markup: keyboard });
  }
  await payload?.saved;
  return {};
}

export function buildFilterKeyboard(query: string, results: MovieRow[]): InlineKeyboard {
  const years = [...new Set(results.map((m) => m.year).filter(Boolean))].sort().reverse();
  const langs = [...new Set(results.map((m) => m.language).filter(Boolean))].sort();
  const quals = [...new Set(results.map((m) => m.quality).filter(Boolean))].sort();
  const kb = new InlineKeyboard();
  if (years.length > 1) {
    years.slice(0, 5).forEach((y) => kb.text(`📅 ${y}`, `f|${query}|year|${y}`));
    kb.row();
  }
  if (langs.length > 1) {
    langs.slice(0, 4).forEach((l) => kb.text(`🌐 ${l}`, `f|${query}|lang|${l}`));
    kb.row();
  }
  if (quals.length > 1) {
    quals.slice(0, 5).forEach((q) => kb.text(`📺 ${q}`, `f|${query}|qual|${q}`));
    kb.row();
  }
  if (years.length > 1 || langs.length > 1 || quals.length > 1) {
    kb.text(`🔄 All (${results.length})`, `f|${query}|all|all`);
  }
  return kb;
}
