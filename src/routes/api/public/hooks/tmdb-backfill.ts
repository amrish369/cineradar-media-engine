import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { tmdbVerify } from "@/lib/telegram/tmdb.server";
import { buildSearchText, generateAliases } from "@/lib/telegram/search.server";
import { cleanTitle } from "@/lib/public-movies.server";
import { isFreshUpload } from "@/lib/telegram/new-title-post";
import { announceNewTitle } from "@/lib/telegram/new-title-post.server";
import { verifyHookSecret } from "@/lib/telegram/hook-auth.server";

export const Route = createFileRoute("/api/public/hooks/tmdb-backfill")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const unauth = verifyHookSecret(request);
        if (unauth) return unauth;
        const url = new URL(request.url);
        const limit = Math.min(50, Number(url.searchParams.get("limit") || "20"));
        const offset = Math.max(0, Number(url.searchParams.get("offset") || "0"));
        const { data: rows } = await supabaseAdmin
          .from("movies")
          .select("*")
          .or("tmdb_verified.is.null,tmdb_verified.eq.false")
          .order("id", { ascending: true })
          .range(offset, offset + limit - 1);
        let ok = 0,
          skipped = 0;
        for (const m of rows ?? []) {
          const cleaned = cleanTitle(m.title);
          let v = await tmdbVerify(cleaned, m.year).catch(() => null);
          if (!v && m.year) v = await tmdbVerify(cleaned, null).catch(() => null);
          if (!v && cleaned !== m.title) v = await tmdbVerify(m.title, m.year).catch(() => null);
          if (!v) {
            skipped++;
            continue;
          }
          const aliases = generateAliases(v.title, v.original_title);
          const search_text = buildSearchText({
            title: v.title,
            original_title: v.original_title,
            overview: v.overview,
            genres: v.genres,
            aliases,
          });
          await supabaseAdmin
            .from("movies")
            .update({
              title: v.title,
              year: v.year ?? m.year,
              language: m.language || v.language,
              tmdb_id: v.tmdb_id,
              imdb_id: v.imdb_id,
              original_title: v.original_title,
              poster_url: v.poster_url,
              backdrop_url: v.backdrop_url,
              overview: v.overview,
              genres: v.genres,
              runtime: v.runtime,
              media_type: v.media_type,
              aliases,
              search_text,
              tmdb_verified: true,
            })
            .eq("id", m.id);
          ok++;
          if (isFreshUpload(m.created_at)) await announceNewTitle(m.id);
        }
        return new Response(JSON.stringify({ processed: rows?.length ?? 0, ok, skipped }), {
          headers: { "content-type": "application/json" },
        });
      },
    },
  },
});
