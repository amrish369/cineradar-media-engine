-- Dual-bot broadcast: every enabled bot sends each broadcast to ALL of its own subscribers.
-- Safe to run more than once. Run manually in the Supabase SQL editor before merging.
-- Includes the broadcast_jobs table from 20261211160000 in case that was not run yet.

CREATE TABLE IF NOT EXISTS public.broadcast_jobs (
  id bigserial PRIMARY KEY,
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running','done','cancelled')),
  text text NOT NULL,
  photo_url text,
  parse_mode text NOT NULL DEFAULT 'HTML' CHECK (parse_mode IN ('HTML','Markdown')),
  cursor bigint NOT NULL DEFAULT 0,
  total int NOT NULL DEFAULT 0,
  processed int NOT NULL DEFAULT 0,
  success int NOT NULL DEFAULT 0,
  failed int NOT NULL DEFAULT 0,
  blocked int NOT NULL DEFAULT 0,
  deleted int NOT NULL DEFAULT 0,
  last_error text,
  admin_id bigint,
  admin_email text,
  notify_chat_id bigint,
  lock_until timestamptz NOT NULL DEFAULT 'epoch',
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS broadcast_jobs_running_idx ON public.broadcast_jobs (status) WHERE status = 'running';
GRANT ALL ON public.broadcast_jobs TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.broadcast_jobs_id_seq TO service_role;
ALTER TABLE public.broadcast_jobs ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'broadcast_jobs' AND policyname = 'service role only - broadcast_jobs') THEN
    CREATE POLICY "service role only - broadcast_jobs" ON public.broadcast_jobs FOR ALL TO service_role USING (true) WITH CHECK (true);
  END IF;
END $$;

-- Bot that should send the completion report (the one /broadcast was sent to).
ALTER TABLE public.broadcast_jobs ADD COLUMN IF NOT EXISTS notify_bot_id bigint;

-- Which users have started which bot. One row per (bot, user), so a bot can never
-- list the same user twice; a user of both bots has two rows.
CREATE TABLE IF NOT EXISTS public.bot_subscribers (
  bot_id bigint NOT NULL REFERENCES public.bot_tokens(id) ON DELETE CASCADE,
  telegram_id bigint NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','blocked','deleted')),
  source text NOT NULL DEFAULT 'live' CHECK (source IN ('live','backfill')),
  first_seen timestamptz NOT NULL DEFAULT now(),
  last_seen timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (bot_id, telegram_id)
);
CREATE INDEX IF NOT EXISTS bot_subscribers_active_idx ON public.bot_subscribers (bot_id, telegram_id) WHERE status = 'active';
GRANT ALL ON public.bot_subscribers TO service_role;
ALTER TABLE public.bot_subscribers ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'bot_subscribers' AND policyname = 'service role only - bot_subscribers') THEN
    CREATE POLICY "service role only - bot_subscribers" ON public.bot_subscribers FOR ALL TO service_role USING (true) WITH CHECK (true);
  END IF;
END $$;

-- Per-bot progress of one broadcast.
CREATE TABLE IF NOT EXISTS public.broadcast_job_bots (
  id bigserial PRIMARY KEY,
  job_id bigint NOT NULL REFERENCES public.broadcast_jobs(id) ON DELETE CASCADE,
  bot_id bigint NOT NULL REFERENCES public.bot_tokens(id) ON DELETE CASCADE,
  bot_username text,
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running','done','cancelled','error')),
  cursor bigint NOT NULL DEFAULT 0,
  total int NOT NULL DEFAULT 0,
  processed int NOT NULL DEFAULT 0,
  success int NOT NULL DEFAULT 0,
  failed int NOT NULL DEFAULT 0,
  blocked int NOT NULL DEFAULT 0,
  deleted int NOT NULL DEFAULT 0,
  rate_limited int NOT NULL DEFAULT 0,
  last_error text,
  lock_until timestamptz NOT NULL DEFAULT 'epoch',
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (job_id, bot_id)
);
CREATE INDEX IF NOT EXISTS broadcast_job_bots_job_idx ON public.broadcast_job_bots (job_id);
GRANT ALL ON public.broadcast_job_bots TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.broadcast_job_bots_id_seq TO service_role;
ALTER TABLE public.broadcast_job_bots ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'broadcast_job_bots' AND policyname = 'service role only - broadcast_job_bots') THEN
    CREATE POLICY "service role only - broadcast_job_bots" ON public.broadcast_job_bots FOR ALL TO service_role USING (true) WITH CHECK (true);
  END IF;
END $$;

-- Existing users were stored without the bot they used. Add every existing user to
-- every enabled bot as a 'backfill' subscriber. If a user never started a bot,
-- Telegram refuses the message ("can't initiate conversation"); that row is then
-- marked blocked for that bot only and skipped by later broadcasts. Nothing is deleted.
INSERT INTO public.bot_subscribers (bot_id, telegram_id, source, first_seen, last_seen)
SELECT b.id, u.telegram_id, 'backfill', u.joined_at, u.last_seen
FROM public.tg_users u CROSS JOIN public.bot_tokens b
WHERE b.enabled = true
ON CONFLICT (bot_id, telegram_id) DO NOTHING;

NOTIFY pgrst, 'reload schema';
