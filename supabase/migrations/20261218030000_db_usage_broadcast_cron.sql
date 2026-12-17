-- 1) Database storage usage for the dashboard (used / free against the plan limit).
-- 2) Optional: a scheduler that keeps a running broadcast moving even when nobody
--    has the dashboard open and no one is using the bot.
-- Safe to run more than once. Run manually in the Supabase SQL editor before merging.

CREATE OR REPLACE FUNCTION public.db_usage()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
  SELECT jsonb_build_object(
    'database_bytes', pg_database_size(current_database()),
    'tables', COALESCE((
      SELECT jsonb_agg(t ORDER BY (t->>'bytes')::bigint DESC)
      FROM (
        SELECT jsonb_build_object(
          'name', c.relname,
          'bytes', pg_total_relation_size(c.oid),
          'rows', GREATEST(c.reltuples, 0)::bigint
        ) AS t
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind = 'r'
        ORDER BY pg_total_relation_size(c.oid) DESC
        LIMIT 12
      ) x
    ), '[]'::jsonb)
  );
$$;
REVOKE ALL ON FUNCTION public.db_usage() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.db_usage() TO service_role;

-- Broadcast scheduler. pg_cron calls /api/public/hooks/run-broadcast every 20 seconds; each call
-- sends one batch and does nothing when no broadcast is running. Turn it on once with your
-- published app URL and the HOOK_SECRET value (both stay inside your database):
--   SELECT public.schedule_broadcast_hook('https://<your-app-domain>', '<HOOK_SECRET>');
-- Turn it off:  SELECT cron.unschedule('run-broadcast');
CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

CREATE OR REPLACE FUNCTION public.schedule_broadcast_hook(app_url text, hook_secret text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $fn$
BEGIN
  IF app_url !~ '^https://[^/]+$' THEN
    RAISE EXCEPTION 'app_url must be https://domain with no path';
  END IF;
  BEGIN
    PERFORM cron.unschedule('run-broadcast');
  EXCEPTION WHEN OTHERS THEN NULL;
  END;
  PERFORM cron.schedule(
    'run-broadcast',
    '20 seconds',
    format(
      $c$ SELECT net.http_post(url := %L, headers := %L::jsonb, body := '{}'::jsonb, timeout_milliseconds := 25000) $c$,
      app_url || '/api/public/hooks/run-broadcast',
      jsonb_build_object('Content-Type', 'application/json', 'X-Hook-Secret', hook_secret)::text
    )
  );
  RETURN 'run-broadcast scheduled every 20 seconds';
END;
$fn$;
REVOKE ALL ON FUNCTION public.schedule_broadcast_hook(text, text) FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
