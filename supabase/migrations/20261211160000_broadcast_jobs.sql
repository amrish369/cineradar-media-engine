-- Resumable broadcast jobs. A broadcast is sent in small batches so each
-- Cloudflare Worker request stays inside its subrequest/time limits.
-- Run manually in the Supabase SQL editor before deploying.
CREATE TABLE IF NOT EXISTS public.broadcast_jobs (
  id bigserial PRIMARY KEY,
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running','done','cancelled')),
  text text NOT NULL,
  photo_url text,
  parse_mode text NOT NULL DEFAULT 'HTML' CHECK (parse_mode IN ('HTML','Markdown')),
  cursor bigint NOT NULL DEFAULT 0,           -- last telegram_id processed
  total int NOT NULL DEFAULT 0,               -- users at start
  processed int NOT NULL DEFAULT 0,
  success int NOT NULL DEFAULT 0,
  failed int NOT NULL DEFAULT 0,
  blocked int NOT NULL DEFAULT 0,
  deleted int NOT NULL DEFAULT 0,
  last_error text,
  admin_id bigint,
  admin_email text,
  notify_chat_id bigint,                      -- admin chat to report to when done
  lock_until timestamptz NOT NULL DEFAULT 'epoch',
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS broadcast_jobs_running_idx ON public.broadcast_jobs (status) WHERE status = 'running';
CREATE INDEX IF NOT EXISTS tg_users_telegram_id_idx ON public.tg_users (telegram_id);
GRANT ALL ON public.broadcast_jobs TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.broadcast_jobs_id_seq TO service_role;
ALTER TABLE public.broadcast_jobs ENABLE ROW LEVEL SECURITY;
CREATE POLICY "service role only - broadcast_jobs" ON public.broadcast_jobs
  FOR ALL TO service_role USING (true) WITH CHECK (true);
