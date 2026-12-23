import { type Context, InlineKeyboard } from "grammy";
import { movieRowLabel } from "@/lib/telegram/bot/search/labels.server";
import { FILES_PER_PAGE } from "@/lib/telegram/bot/search/results.server";
import { showSeriesView, visibleSeriesRows } from "@/lib/telegram/bot/series/shared.server";
import { escapeMarkdown } from "@/lib/telegram/bot/shared/text.server";
import { type MovieRow, getPayload, fetchMoviesByIds } from "@/lib/telegram/db.server";
import {
  type MovieGroup,
  type MovieEntry,
  buildMovieEntries,
  flattenMovieFiles,
  movieQualityOptions,
  groupMovieFiles,
  movieQualityChoices,
  qualityLabel,
  filesForQuality,
  movieLanguageOptions,
  filesForLanguage,
} from "@/lib/telegram/movie-catalog";

/** The entry (franchise or single movie) holding a group, and the results page it sits on. */
function entryForGroup(
  groups: MovieGroup<MovieRow>[],
  index: number,
): { entry: MovieEntry | null; page: number } {
  const entries = buildMovieEntries(groups);
  const at = entries.findIndex((e) =>
    e.kind === "movie" ? e.group === index : e.groups.includes(index),
  );
  const fileAt = flattenMovieFiles(groups).findIndex((i) => i.group === index);
  return {
    entry: at >= 0 ? entries[at] : null,
    page: Math.floor(Math.max(0, fileAt) / FILES_PER_PAGE) + 1,
  };
}

/** Franchise → its parts (Baaghi, Baaghi 2, Baaghi 3), each opening the quality list. */
export async function renderMovieFranchiseView(
  ctx: Context,
  key: string,
  groups: MovieGroup<MovieRow>[],
  index: number,
): Promise<boolean> {
  const { entry, page } = entryForGroup(groups, index);
  if (!entry || entry.kind !== "franchise") return false;
  const files = entry.groups.reduce((n, gi) => n + groups[gi].files.length, 0);
  const text =
    `🎞️ *${escapeMarkdown(entry.title)} Collection*\n📦 ${entry.groups.length} movies · ${files} file(s)\n\n` +
    `🎬 *Part chunein:*`;
  const kb = new InlineKeyboard();
  for (const gi of entry.groups)
    kb.text(movieGroupButtonLabel(groups[gi]), `mg|${key}|${gi}`).row();
  kb.text("⬅️ Back", `pg|${key}|${page}`);
  await showSeriesView(ctx, text, kb, true);
  return true;
}

function movieGroupButtonLabel(group: MovieGroup<MovieRow>): string {
  const qualities = movieQualityOptions(group.files)
    .map((o) => (o.quality === "Other" ? null : o.quality))
    .filter(Boolean);
  const name = `${group.title}${group.year ? ` (${group.year})` : ""}`;
  const n = group.files.length;
  const tail = ` · ${n} file${n === 1 ? "" : "s"}${qualities.length ? ` · ${qualities.join("/")}` : ""}`;
  return `🎬 ${name.slice(0, Math.max(12, 62 - tail.length))}${tail}`.slice(0, 64);
}

/** Search payload rows → the same movie groups the results page showed. */
export async function movieGroupsForSearchKey(
  key: string,
): Promise<{ query: string; groups: MovieGroup<MovieRow>[] } | null> {
  const payload = key ? await getPayload(key) : null;
  if (!payload || payload.kind !== "search" || !Array.isArray(payload.ids)) return null;
  const rows = await fetchMoviesByIds(payload.ids as number[]);
  const byId = new Map(rows.map((m) => [m.id, m]));
  const ranked = visibleSeriesRows(
    (payload.ids as number[]).map((id) => byId.get(id)).filter(Boolean) as MovieRow[],
  );
  return { query: payload.query || "", groups: groupMovieFiles(ranked) };
}

/**
 * Movie → quality → language → file. Steps with only one choice are skipped.
 * Returns the single file to deliver when the choices narrow down to exactly one.
 */
export async function renderMovieGroupView(
  ctx: Context,
  key: string,
  index: number,
  groups: MovieGroup<MovieRow>[],
  quality: string | null,
  language: string | null,
): Promise<MovieRow | null> {
  const group = groups[index];
  const name = `${group.title}${group.year ? ` (${group.year})` : ""}`;
  const { page } = entryForGroup(groups, index);
  const backToResults = `pg|${key}|${page}`;
  const choices = movieQualityChoices(group.files);
  const kb = new InlineKeyboard();
  let text = `🎬 *${escapeMarkdown(name)}*\n📦 ${group.files.length} file(s)`;

  // Quality step always shows: available qualities open files, missing ones can be requested.
  if (quality === null) {
    const missing = choices.some((o) => o.count === 0);
    text += `\n\n📺 *Download quality chunein:*${missing ? "\n📩 = abhi nahi hai, dabakar request karein" : ""}`;
    choices.forEach((o) =>
      o.count > 0
        ? kb
            .text(
              `📺 ${qualityLabel(o.quality)} · ${o.count} file(s)`,
              `mq|${key}|${index}|${o.quality}`,
            )
            .row()
        : kb
            .text(`📩 ${qualityLabel(o.quality)} — Request`, `mrq|${key}|${index}|${o.quality}`)
            .row(),
    );
    kb.text("⬅️ Back", backToResults);
    await showSeriesView(ctx, text, kb, true);
    return null;
  }

  const q = quality;
  const inQuality = filesForQuality(group.files, q);
  const languages = movieLanguageOptions(inQuality);
  const backToQualities = `mg|${key}|${index}`;
  if (q !== "*") text += `\n📺 ${qualityLabel(q)}`;

  if (language === null && languages.length > 1) {
    text += `\n\n🌐 *Language chunein:*`;
    languages.forEach((o, i) =>
      kb.text(`🌐 ${o.language} · ${o.count} file(s)`, `ml|${key}|${index}|${q}|${i}`).row(),
    );
    kb.text(`🌐 Sabhi languages · ${inQuality.length} file(s)`, `ml|${key}|${index}|${q}|*`).row();
    kb.text("⬅️ Back", backToQualities);
    await showSeriesView(ctx, text, kb, true);
    return null;
  }

  const langName =
    language === null || language === "*" ? "*" : (languages[Number(language)]?.language ?? "*");
  const files = filesForLanguage(inQuality, langName);
  if (files.length === 1 && files[0]) return files[0];
  if (langName !== "*") text += ` · 🌐 ${langName}`;
  text += `\n\n⬇️ *File chunein:*`;
  files.slice(0, 40).forEach((m) => kb.text(movieRowLabel(m), `send_${m.id}`).row());
  const back = languages.length > 1 ? `mq|${key}|${index}|${q}` : backToQualities;
  kb.text("⬅️ Back", back);
  await showSeriesView(ctx, text, kb, true);
  return null;
}
