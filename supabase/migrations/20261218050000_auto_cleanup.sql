-- Auto cleanup for tables the older cleanup jobs don't cover, plus "Clean up now" and
-- cleanup status for the dashboard Database storage card.
-- Existing daily jobs (kept as they are):
--   cleanup_old_cached_data  -> activity/broadcast/chat logs > 3 days, expired payloads, old requests
--   cleanup_insight_logs     -> search/download logs and daily activity > 90 days
-- Run once in the Supabase SQL editor. Safe to run again.

-- Removes only data nothing reads any more. Returns how many rows went from each table.
CREATE OR REPLACE FUNCTION public.cleanup_extra_data()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  out jsonb := '{}'::jsonb;
  n bigint;
BEGIN
  -- Finished / cancelled broadcasts after 30 days (their per-bot rows go with them).
  DELETE FROM public.broadcast_jobs
   WHERE status IN ('done', 'cancelled')
     AND COALESCE(finished_at, updated_at) < now() - interval '30 days';
  GET DIAGNOSTICS n = ROW_COUNT; out := out || jsonb_build_object('broadcast_jobs', n);

  -- Telegram lets a bot delete a message only within 48 hours; older queue rows can never succeed.
  DELETE FROM public.delete_queue WHERE delete_at < now() - interval '2 days';
  GET DIAGNOSTICS n = ROW_COUNT; out := out || jsonb_build_object('delete_queue', n);

  -- Old web-series audit runs (and their result rows). The latest run is always kept.
  DELETE FROM public.series_audit_runs
   WHERE status <> 'running'
     AND COALESCE(finished_at, started_at) < now() - interval '30 days'
     AND id <> (SELECT max(id) FROM public.series_audit_runs);
  GET DIAGNOSTICS n = ROW_COUNT; out := out || jsonb_build_object('series_audit_runs', n);

  -- Backups that were already restored. Backups never restored are kept.
  DELETE FROM public.movie_backups WHERE restored_at IS NOT NULL AND restored_at < now() - interval '30 days';
  GET DIAGNOSTICS n = ROW_COUNT; out := out || jsonb_build_object('movie_backups', n);

  -- Abandoned half-finished states.
  DELETE FROM public.pending_uploads WHERE updated_at < now() - interval '2 days';
  GET DIAGNOSTICS n = ROW_COUNT; out := out || jsonb_build_object('pending_uploads', n);

  DELETE FROM public.pending_join_actions WHERE updated_at < now() - interval '7 days';
  GET DIAGNOSTICS n = ROW_COUNT; out := out || jsonb_build_object('pending_join_actions', n);

  DELETE FROM public.convos WHERE started_at < now() - interval '7 days';
  GET DIAGNOSTICS n = ROW_COUNT; out := out || jsonb_build_object('convos', n);

  DELETE FROM public.payload_store WHERE expires_at < now();
  GET DIAGNOSTICS n = ROW_COUNT; out := out || jsonb_build_object('payload_store', n);

  RETURN out;
END $$;

-- Dashboard "Clean up now": runs every cleanup job once.
CREATE OR REPLACE FUNCTION public.run_db_cleanup()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  before_bytes bigint := pg_database_size(current_database());
  removed jsonb;
BEGIN
  IF to_regprocedure('public.cleanup_old_cached_data()') IS NOT NULL THEN
    PERFORM public.cleanup_old_cached_data();
  END IF;
  IF to_regprocedure('public.cleanup_insight_logs()') IS NOT NULL THEN
    PERFORM public.cleanup_insight_logs();
  END IF;
  removed := public.cleanup_extra_data();
  RETURN jsonb_build_object('removed', removed, 'before_bytes', before_bytes);
END $$;

-- Last run of each cleanup schedule (empty list when pg_cron isn't available).
CREATE OR REPLACE FUNCTION public.cleanup_status()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  res jsonb;
BEGIN
  IF to_regclass('cron.job') IS NULL THEN
    RETURN '[]'::jsonb;
  END IF;
  EXECUTE $q$
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
             'name', j.jobname, 'schedule', j.schedule, 'active', j.active,
             'last_run', r.start_time, 'last_status', r.status) ORDER BY j.jobname), '[]'::jsonb)
    FROM cron.job j
    LEFT JOIN LATERAL (
      SELECT d.start_time, d.status FROM cron.job_run_details d
      WHERE d.jobid = j.jobid ORDER BY d.start_time DESC LIMIT 1) r ON true
    WHERE j.jobname LIKE 'cleanup%'
  $q$ INTO res;
  RETURN res;
EXCEPTION WHEN OTHERS THEN
  RETURN '[]'::jsonb;
END $$;

REVOKE EXECUTE ON FUNCTION public.cleanup_extra_data() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.run_db_cleanup() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.cleanup_status() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.run_db_cleanup() TO service_role;
GRANT EXECUTE ON FUNCTION public.cleanup_status() TO service_role;

-- Daily at 03:37 UTC, after the two existing cleanup jobs.
DO $$
BEGIN
  IF to_regnamespace('cron') IS NULL THEN
    RAISE NOTICE 'pg_cron not enabled: cleanup_extra_data() is not scheduled. Use "Clean up now" on the dashboard.';
    RETURN;
  END IF;
  BEGIN
    PERFORM cron.unschedule('cleanup-extra-data-daily');
  EXCEPTION WHEN OTHERS THEN NULL;
  END;
  PERFORM cron.schedule('cleanup-extra-data-daily', '37 3 * * *', 'SELECT public.cleanup_extra_data();');
END $$;
