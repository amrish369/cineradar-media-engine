-- Dashboard insights: search report, download stats, daily graphs.
-- Safe to run more than once. Run manually in the Supabase SQL editor before merging.
-- Graph history starts from the day this runs (old searches/downloads were never saved).

-- 1) Every user search in the bot and how many files it found.
CREATE TABLE IF NOT EXISTS public.search_logs (
  id bigserial PRIMARY KEY,
  user_id bigint NOT NULL,
  query text NOT NULL,
  query_key text NOT NULL,            -- normalised (lowercase, no year/junk) for grouping
  result_count int NOT NULL DEFAULT 0,
  chat_type text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS search_logs_created_idx ON public.search_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS search_logs_key_idx ON public.search_logs (query_key, created_at DESC);

-- 2) Every file the bot delivered to a user.
CREATE TABLE IF NOT EXISTS public.download_logs (
  id bigserial PRIMARY KEY,
  user_id bigint NOT NULL,
  movie_id bigint,
  title text NOT NULL,
  title_key text NOT NULL,            -- movie title / series name, normalised for grouping
  media_type text,                    -- 'movie' | 'series'
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS download_logs_created_idx ON public.download_logs (created_at DESC);

-- 3) One row per user per day they used the bot (active users graph).
CREATE TABLE IF NOT EXISTS public.user_daily_activity (
  day date NOT NULL,
  telegram_id bigint NOT NULL,
  PRIMARY KEY (day, telegram_id)
);

-- 4) Daily counters that survive the 3-day cleanup of fulfilled requests.
CREATE TABLE IF NOT EXISTS public.daily_counters (
  day date NOT NULL,
  metric text NOT NULL,
  value bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (day, metric)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['search_logs','download_logs','user_daily_activity','daily_counters'] LOOP
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'service role only - ' || t) THEN
      EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO service_role USING (true) WITH CHECK (true)',
                     'service role only - ' || t, t);
    END IF;
  END LOOP;
END $$;
GRANT USAGE, SELECT ON SEQUENCE public.search_logs_id_seq TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.download_logs_id_seq TO service_role;

-- Count every new request per day (IST), even after the request row is cleaned up.
CREATE OR REPLACE FUNCTION public.count_new_request()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO public.daily_counters (day, metric, value)
  VALUES ((now() AT TIME ZONE 'Asia/Kolkata')::date, 'requests', 1)
  ON CONFLICT (day, metric) DO UPDATE SET value = public.daily_counters.value + 1;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS requests_daily_counter ON public.requests;
CREATE TRIGGER requests_daily_counter AFTER INSERT ON public.requests
  FOR EACH ROW EXECUTE FUNCTION public.count_new_request();

-- Last N days (IST): new users, active users, downloads, requests.
CREATE OR REPLACE FUNCTION public.admin_daily_stats(p_days int DEFAULT 30)
RETURNS TABLE(day date, new_users bigint, active_users bigint, downloads bigint, requests bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH bounds AS (
    SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date AS today,
           (now() AT TIME ZONE 'Asia/Kolkata')::date - (GREATEST(p_days, 1) - 1) AS first_day
  ),
  days AS (
    SELECT generate_series(b.first_day, b.today, interval '1 day')::date AS day FROM bounds b
  ),
  nu AS (
    SELECT (u.joined_at AT TIME ZONE 'Asia/Kolkata')::date AS day, count(*) AS n
    FROM public.tg_users u, bounds b
    WHERE u.joined_at >= (b.first_day::timestamp AT TIME ZONE 'Asia/Kolkata')
    GROUP BY 1
  ),
  au AS (
    SELECT a.day, count(*) AS n FROM public.user_daily_activity a, bounds b
    WHERE a.day >= b.first_day GROUP BY 1
  ),
  dl AS (
    SELECT (d.created_at AT TIME ZONE 'Asia/Kolkata')::date AS day, count(*) AS n
    FROM public.download_logs d, bounds b
    WHERE d.created_at >= (b.first_day::timestamp AT TIME ZONE 'Asia/Kolkata')
    GROUP BY 1
  ),
  rq AS (
    SELECT c.day, c.value AS n FROM public.daily_counters c, bounds b
    WHERE c.metric = 'requests' AND c.day >= b.first_day
  )
  SELECT d.day,
         COALESCE(nu.n, 0), COALESCE(au.n, 0), COALESCE(dl.n, 0), COALESCE(rq.n, 0)
  FROM days d
  LEFT JOIN nu ON nu.day = d.day
  LEFT JOIN au ON au.day = d.day
  LEFT JOIN dl ON dl.day = d.day
  LEFT JOIN rq ON rq.day = d.day
  ORDER BY d.day;
$$;

-- Most downloaded movies / series in the last N days.
CREATE OR REPLACE FUNCTION public.admin_top_downloads(p_days int DEFAULT 30, p_limit int DEFAULT 10)
RETURNS TABLE(title text, media_type text, downloads bigint, users bigint, last_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT (array_agg(d.title ORDER BY d.created_at DESC))[1],
         (array_agg(d.media_type ORDER BY d.created_at DESC))[1],
         count(*), count(DISTINCT d.user_id), max(d.created_at)
  FROM public.download_logs d
  WHERE d.created_at >= now() - make_interval(days => GREATEST(p_days, 1))
  GROUP BY d.title_key
  ORDER BY count(*) DESC
  LIMIT LEAST(GREATEST(p_limit, 1), 100);
$$;

-- Search report: top searches, or only searches whose latest attempt found nothing.
CREATE OR REPLACE FUNCTION public.admin_search_report(
  p_days int DEFAULT 30, p_limit int DEFAULT 50, p_zero_only boolean DEFAULT false, p_search text DEFAULT NULL)
RETURNS TABLE(query text, query_key text, searches bigint, users bigint, zero_searches bigint,
              last_result_count int, last_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT * FROM (
    SELECT (array_agg(s.query ORDER BY s.created_at DESC))[1] AS query,
           s.query_key,
           count(*) AS searches,
           count(DISTINCT s.user_id) AS users,
           count(*) FILTER (WHERE s.result_count = 0) AS zero_searches,
           (array_agg(s.result_count ORDER BY s.created_at DESC))[1] AS last_result_count,
           max(s.created_at) AS last_at
    FROM public.search_logs s
    WHERE s.created_at >= now() - make_interval(days => GREATEST(p_days, 1))
      AND (p_search IS NULL OR p_search = '' OR s.query_key ILIKE '%' || p_search || '%')
    GROUP BY s.query_key
  ) r
  WHERE NOT p_zero_only OR r.last_result_count = 0
  ORDER BY r.users DESC, r.searches DESC
  LIMIT LEAST(GREATEST(p_limit, 1), 500);
$$;

-- Totals for the report header.
CREATE OR REPLACE FUNCTION public.admin_search_totals(p_days int DEFAULT 30)
RETURNS TABLE(searches bigint, zero_searches bigint, users bigint, unique_queries bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT count(*), count(*) FILTER (WHERE result_count = 0), count(DISTINCT user_id), count(DISTINCT query_key)
  FROM public.search_logs
  WHERE created_at >= now() - make_interval(days => GREATEST(p_days, 1));
$$;

REVOKE EXECUTE ON FUNCTION public.admin_daily_stats(int) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.admin_top_downloads(int, int) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.admin_search_report(int, int, boolean, text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.admin_search_totals(int) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.count_new_request() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_daily_stats(int) TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_top_downloads(int, int) TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_search_report(int, int, boolean, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_search_totals(int) TO service_role;

-- Keep 90 days of insight logs.
CREATE OR REPLACE FUNCTION public.cleanup_insight_logs()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  DELETE FROM public.search_logs         WHERE created_at < now() - interval '90 days';
  DELETE FROM public.download_logs       WHERE created_at < now() - interval '90 days';
  DELETE FROM public.user_daily_activity WHERE day < current_date - 90;
  DELETE FROM public.daily_counters      WHERE day < current_date - 90;
END $$;
REVOKE EXECUTE ON FUNCTION public.cleanup_insight_logs() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  PERFORM cron.unschedule('cleanup-insight-logs-daily');
EXCEPTION WHEN OTHERS THEN NULL;
END $$;
SELECT cron.schedule('cleanup-insight-logs-daily', '27 3 * * *', $$ SELECT public.cleanup_insight_logs(); $$);
