import { InlineKeyboard } from "grammy";
import { deliverToUser } from "@/lib/telegram/bot/delivery/deliver-movie.server";
import { searchMovies } from "@/lib/telegram/bot/search/query.server";
import { keepMsg } from "@/lib/telegram/bot/shared/keep-messages.server";
import { tempReply } from "@/lib/telegram/bot/shared/temp-reply.server";
import type { CallbackCtx } from "@/lib/telegram/bot/types.server";
import { ADMIN_IDS } from "@/lib/telegram/config.server";
import {
  fetchCandidatesFor,
  type MovieRow,
  findPendingRequest,
  insertRequest,
  userDisplayName,
  startPayloads,
} from "@/lib/telegram/db.server";
import { tmdbSearchMultiple, tmdbSearchTvMultiple } from "@/lib/telegram/tmdb.server";

export async function handleRequestPick(ctx: CallbackCtx) {
  const data = ctx.callbackQuery.data;
  const uid = ctx.from.id;

  const rawQuery = decodeURIComponent(data.slice("req_pick_".length));
  await ctx.answerCallbackQuery({ text: "🔍 TMDB se verify kar raha hoon..." });
  const [movieResults, tvResults] = await Promise.all([
    tmdbSearchMultiple(rawQuery, 6, true),
    tmdbSearchTvMultiple(rawQuery, 6, true),
  ]);
  const tmdbResults = [...movieResults, ...tvResults].slice(0, 10);
  const allMovies = await fetchCandidatesFor([
    rawQuery,
    ...tmdbResults.map((result) => result.title),
  ]);
  const findAvail = (title: string, year?: string): MovieRow | null => {
    const hits = searchMovies(allMovies, title);
    const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9]/g, "");
    const exact = hits.filter((m) => norm(m.title) === norm(title));
    const pool = exact.length ? exact : [];
    if (year && year !== "?") {
      const y = pool.find((m) => String(m.year) === year);
      if (y) return y;
      if (pool.some((m) => m.year)) return null;
    }
    return pool[0] ?? null;
  };

  if (!tmdbResults.length) {
    const direct = searchMovies(allMovies, rawQuery);
    if (direct.length === 1) {
      await deliverToUser(ctx, direct[0]);
      return;
    }
    const already = await findPendingRequest(uid, rawQuery);
    if (already) return ctx.reply("⚠️ Yeh movie already request ki hui hai!");
    const ins = await insertRequest(uid, ctx.from.username || null, rawQuery);
    const nkb = new InlineKeyboard();
    if (ins) nkb.text("✍️ Apna Message / Note Likhein (Optional)", `req_note_${ins.id}`);
    await tempReply(
      ctx,
      `✅ Request bhej di: ${rawQuery}\n\n❓ TMDB pe is naam ki movie verify nahi hui — admin manually check karega.\n/myrequests se track karo.`,
      { reply_markup: nkb },
    );
    for (const adminId of ADMIN_IDS()) {
      const nm = await userDisplayName(uid);
      await keepMsg(adminId, () =>
        ctx.api.sendMessage(
          adminId,
          `📩 New Request (TMDB unverified)\n\n🎬 ${rawQuery}\n👤 ${nm} (${uid})`,
        ),
      ).catch(() => {});
    }
    return;
  }

  const options = tmdbResults.map((r) => ({ r, avail: findAvail(r.title, r.year) }));
  // Single clear match that is already available → deliver automatically.
  if (options.length === 1 && options[0].avail) {
    await deliverToUser(ctx, options[0].avail);
    return;
  }
  const kb = new InlineKeyboard();
  const requestable = options.filter((o) => !o.avail);
  const { keys, saved } = startPayloads(
    requestable.map(({ r }) => ({
      title: r.title,
      year: r.year,
      language: r.language,
      releaseDate: r.releaseDate || "",
      mediaType: r.mediaType || "Movie",
      seasonCount: r.seasonCount ?? null,
      nextEpisodeDate: r.nextEpisodeDate ?? null,
    })),
  );
  let next = 0;
  for (const { r, avail } of options) {
    const isSeries = r.mediaType === "TV";
    const prefix = isSeries ? "📺" : "🎬";
    if (avail) {
      kb.text(
        `✅ ${prefix} ${r.title} (${r.year}) — Abhi Payein`.slice(0, 64),
        `send_${avail.id}`,
      ).row();
    } else {
      const key = keys[next++];
      kb.text(
        `📩 ${prefix} ${r.title} (${r.year}) — Request`.slice(0, 64),
        `req_confirm_${key}`,
      ).row();
    }
  }
  kb.text("❌ Cancel", "noop");
  const anyAvail = options.some((o) => o.avail);
  await tempReply(
    ctx,
    `🔍 "${rawQuery}" ke liye TMDB pe yeh movies/webseries mili hain:\n\n` +
      (anyAvail ? `✅ = hamare paas available — tap karo, file turant aa jayegi\n` : "") +
      `📩 = available nahi — tap karo, request admin ko jayegi`,
    { reply_markup: kb },
  );
  await saved;
  return;
}
