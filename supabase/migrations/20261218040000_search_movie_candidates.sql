-- Indexed candidate search for the bot and dashboard (db.server.ts -> fetchSearchCandidates).
-- Without this function every search loads the whole movies table into the Worker.
-- Run once in the Supabase SQL editor. Safe to run again.
--
-- Matches, in one indexed query:
--   1. the query anywhere in the title / original title / aliases ("kesar" -> "kesariya")
--   2. near-misses and typos via trigram word similarity ("kesriya" -> "kesariya")
--   3. every word of the query in search_text (title, aliases, genres, overview)
-- The app then ranks these candidates with Fuse as before.

CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;
SET search_path = public, extensions;

-- Title + original title + aliases, lower-case, punctuation removed (same idea as normalizeTitle).
CREATE OR REPLACE FUNCTION public.movie_search_key(p_title text, p_original text, p_aliases text[])
RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE
SET search_path = pg_catalog AS $$
  SELECT btrim(regexp_replace(
    regexp_replace(
      lower(coalesce(p_title, '') || ' ' || coalesce(p_original, '') || ' ' || coalesce(array_to_string(p_aliases, ' '), '')),
      '[^[:alnum:][:space:]]', ' ', 'g'),
    '\s+', ' ', 'g'))
$$;

CREATE INDEX IF NOT EXISTS movies_search_key_trgm_idx
  ON public.movies USING gin (public.movie_search_key(title, original_title, aliases) gin_trgm_ops);

CREATE OR REPLACE FUNCTION public.search_movie_candidates(q text, lim int DEFAULT 300)
RETURNS SETOF public.movies
LANGUAGE plpgsql STABLE
SET search_path = public, extensions
SET pg_trgm.word_similarity_threshold = 0.45
AS $$
DECLARE
  qn text := btrim(regexp_replace(regexp_replace(lower(coalesce(q, '')), '[^[:alnum:][:space:]]', ' ', 'g'), '\s+', ' ', 'g'));
  n int := LEAST(GREATEST(coalesce(lim, 300), 1), 1000);
BEGIN
  IF length(qn) < 2 THEN
    RETURN;
  END IF;

  IF length(qn) < 3 THEN
    -- Too short for trigrams: whole-word match only.
    RETURN QUERY
      SELECT m.* FROM public.movies m
      WHERE to_tsvector('simple', coalesce(m.search_text, '')) @@ plainto_tsquery('simple', qn)
      ORDER BY m.id DESC
      LIMIT n;
    RETURN;
  END IF;

  RETURN QUERY
    SELECT m.* FROM public.movies m
    WHERE public.movie_search_key(m.title, m.original_title, m.aliases) LIKE '%' || qn || '%'
       OR qn <% public.movie_search_key(m.title, m.original_title, m.aliases)
       OR to_tsvector('simple', coalesce(m.search_text, '')) @@ plainto_tsquery('simple', qn)
    ORDER BY
      (public.movie_search_key(m.title, m.original_title, m.aliases) LIKE qn || '%') DESC,
      word_similarity(qn, public.movie_search_key(m.title, m.original_title, m.aliases)) DESC,
      m.id DESC
    LIMIT n;
END $$;

REVOKE EXECUTE ON FUNCTION public.search_movie_candidates(text, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.search_movie_candidates(text, int) TO service_role;
GRANT EXECUTE ON FUNCTION public.movie_search_key(text, text, text[]) TO service_role;

RESET search_path;
