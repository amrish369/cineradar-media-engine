import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin/guard";

export const searchDiscussionTitles = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { query: string }) =>
    z.object({ query: z.string().trim().min(2).max(100) }).parse(d),
  )
  .handler(async ({ context, data }) => {
    await assertAdmin(context.claims);
    const { tmdbSearchOptions } = await import("@/lib/telegram/tmdb.server");
    return { results: await tmdbSearchOptions(data.query, 12) };
  });

export const buildDiscussionDraft = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { kind: "Movie" | "TV"; tmdbId: number }) =>
    z.object({ kind: z.enum(["Movie", "TV"]), tmdbId: z.number().int().positive() }).parse(d),
  )
  .handler(async ({ context, data }) => {
    await assertAdmin(context.claims);
    const { tmdbDiscussionMeta } = await import("@/lib/telegram/tmdb.server");
    const { buildDiscussionCaption, buildHashtags } =
      await import("@/lib/telegram/discussion-post");
    const meta = await tmdbDiscussionMeta(data.kind, data.tmdbId);
    if (!meta) throw new Error("TMDB se details nahi mili, dobara try karein");
    if (!meta.posterUrl) throw new Error("Is title ka TMDB poster nahi hai");
    // Description Hinglish mein (AI na ho to TMDB wali hi rahegi).
    const { aiHinglish } = await import("@/lib/telegram/ai.server");
    const hinglish = await aiHinglish(meta.overview).catch(() => null);
    if (hinglish) meta.overview = hinglish;
    const { findInCatalog } = await import("@/lib/telegram/discussion-group.server");
    const { discussionAvailability, formatReleaseDate } =
      await import("@/lib/telegram/discussion-post");
    const hit = await findInCatalog(meta).catch(() => null);
    const availability = {
      status: discussionAvailability(meta, hit),
      catalogTitle: hit ? `${hit.title}${hit.year ? ` (${hit.year})` : ""}` : null,
      releaseDate: formatReleaseDate(meta.releaseDate),
    };
    return {
      meta,
      caption: buildDiscussionCaption(meta),
      hashtags: buildHashtags(meta),
      availability,
    };
  });

export const postDiscussionDraft = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (d: { kind: "Movie" | "TV"; tmdbId: number; caption: string; showButton?: boolean }) =>
      z
        .object({
          kind: z.enum(["Movie", "TV"]),
          tmdbId: z.number().int().positive(),
          caption: z.string().max(1024),
          showButton: z.boolean().optional(),
        })
        .parse(d),
  )
  .handler(async ({ context, data }) => {
    const email = await assertAdmin(context.claims);
    const { getSettings } = await import("@/lib/telegram/settings.server");
    const { captionProblem } = await import("@/lib/telegram/discussion-post");
    const { tmdbDiscussionMeta } = await import("@/lib/telegram/tmdb.server");
    const { activeBotToken, tg } = await import("@/lib/telegram/telegram-file.server");
    const s = await getSettings(true);
    if (!s.discussion_group_id)
      throw new Error("Pehle Settings mein Discussion group chat ID save karein");
    const problem = captionProblem(data.caption, s.discussion_group_link);
    if (problem) throw new Error(problem);
    // Poster always comes from TMDB on the server — never a client-supplied URL.
    const meta = await tmdbDiscussionMeta(data.kind, data.tmdbId);
    if (!meta?.posterUrl) throw new Error("TMDB poster nahi mila");
    const { prepareDiscussionExtras, postKeyboard, sendDiscussionFollowUp, savePostedTitle } =
      await import("@/lib/telegram/discussion-group.server");
    // Availability (TMDB ID → title + year), trailer and related movies.
    const extras = await prepareDiscussionExtras(meta);
    const body: Record<string, unknown> = {
      chat_id: s.discussion_group_id,
      photo: meta.posterUrl,
      caption: data.caption.trim(),
      reply_markup: postKeyboard(
        meta,
        extras,
        data.showButton !== false ? s.discussion_group_link : null,
      ),
    };
    const token = await activeBotToken();
    const r = await tg<{ message_id: number }>(token, "sendPhoto", body);
    if (!r.ok)
      throw new Error(
        `Telegram: ${r.description || "post nahi hua"} — bot discussion group mein hai aur post kar sakta hai?`,
      );
    await savePostedTitle(meta).catch((e) =>
      console.error("[discussion] save title", (e as Error).message),
    );
    // Reply under the post: status (download link / release date), related movies, next-upload question.
    const followUpId = await sendDiscussionFollowUp({
      token,
      chatId: s.discussion_group_id,
      replyTo: r.result?.message_id ?? null,
      meta,
      extras,
      mainGroupLink: s.main_group_link,
    });
    const { logActivity } = await import("@/lib/admin/admin.server");
    await logActivity(email, "discussion.post", {
      kind: data.kind,
      tmdbId: data.tmdbId,
      title: meta.title,
      chat_id: s.discussion_group_id,
      message_id: r.result?.message_id,
      availability: extras.status,
      catalog_id: extras.hit?.id ?? null,
      follow_up_id: followUpId,
    });
    return {
      ok: true,
      messageId: r.result?.message_id ?? null,
      availability: extras.status,
      followUpSent: !!followUpId,
    };
  });
