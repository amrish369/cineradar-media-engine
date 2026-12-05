-- Web-series audit, re-upload tracking, backups/rollback and season/episode requests.
-- Additive only: no existing column is changed and no movie row is touched.

-- Latest audit verdict per file (null = never audited). The bot hides rows marked
-- 'invalid' or 'duplicate' from the season/episode views; movies are never marked.
ALTER TABLE public.movies ADD COLUMN IF NOT EXISTS audit_status TEXT;

CREATE TABLE IF NOT EXISTS public.series_audit_runs (
  id BIGSERIAL PRIMARY KEY,
  dry_run BOOLEAN NOT NULL DEFAULT true,
  status TEXT NOT NULL DEFAULT 'running',          -- running | finished | stopped
  cursor_id BIGINT NOT NULL DEFAULT 0,
  counts JSONB NOT NULL DEFAULT '{}'::jsonb,
  started_by TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.series_audit (
  id BIGSERIAL PRIMARY KEY,
  run_id BIGINT NOT NULL REFERENCES public.series_audit_runs(id) ON DELETE CASCADE,
  movie_id BIGINT NOT NULL,
  status TEXT NOT NULL,                             -- verified | duplicate | unverified | invalid
  reasons TEXT[] NOT NULL DEFAULT '{}',
  series_title TEXT,
  series_key TEXT,
  season INTEGER,
  episode_start INTEGER,
  episode_end INTEGER,
  combined BOOLEAN NOT NULL DEFAULT false,
  quality TEXT,
  language TEXT,
  tmdb_id INTEGER,
  file_check TEXT,                                  -- ok | storage_ok | suspect | permanent | temporary | skipped
  fail_count INTEGER NOT NULL DEFAULT 0,
  duplicate_of BIGINT,
  file_ref JSONB,
  checked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (run_id, movie_id)
);
CREATE INDEX IF NOT EXISTS idx_series_audit_movie ON public.series_audit (movie_id, checked_at DESC);
CREATE INDEX IF NOT EXISTS idx_series_audit_run_status ON public.series_audit (run_id, status);

CREATE TABLE IF NOT EXISTS public.series_reupload (
  id BIGSERIAL PRIMARY KEY,
  movie_id BIGINT NOT NULL,                         -- original (invalid) record id
  series_title TEXT NOT NULL,
  series_key TEXT NOT NULL,
  season INTEGER,
  episode_start INTEGER,
  episode_end INTEGER,
  combined BOOLEAN NOT NULL DEFAULT false,
  quality TEXT,
  language TEXT,
  reason TEXT,
  file_ref JSONB,
  status TEXT NOT NULL DEFAULT 'pending',           -- pending | uploaded | resolved | cancelled
  candidate_movie_id BIGINT,
  resolved_movie_id BIGINT,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_series_reupload_open
  ON public.series_reupload (movie_id) WHERE status IN ('pending', 'uploaded');
CREATE INDEX IF NOT EXISTS idx_series_reupload_lookup ON public.series_reupload (series_key, season, status);

-- Row snapshots taken before any audit write, used for rollback.
CREATE TABLE IF NOT EXISTS public.movie_backups (
  id BIGSERIAL PRIMARY KEY,
  batch_id TEXT NOT NULL,
  movie_id BIGINT NOT NULL,
  action TEXT NOT NULL,                             -- update | remove
  row_data JSONB NOT NULL,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  restored_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_movie_backups_batch ON public.movie_backups (batch_id);

-- Season / episode requests reuse the existing requests table.
ALTER TABLE public.requests
  ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'title',   -- title | season | episode
  ADD COLUMN IF NOT EXISTS series_key TEXT,
  ADD COLUMN IF NOT EXISTS tmdb_id INTEGER,
  ADD COLUMN IF NOT EXISTS season INTEGER,
  ADD COLUMN IF NOT EXISTS episode INTEGER;
CREATE UNIQUE INDEX IF NOT EXISTS uq_requests_series_pending
  ON public.requests (user_id, series_key, season, COALESCE(episode, 0))
  WHERE status = 'pending' AND kind IN ('season', 'episode');

GRANT ALL ON public.series_audit_runs, public.series_audit, public.series_reupload, public.movie_backups TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.series_audit_runs_id_seq, public.series_audit_id_seq,
  public.series_reupload_id_seq, public.movie_backups_id_seq TO service_role;
ALTER TABLE public.series_audit_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.series_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.series_reupload ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.movie_backups ENABLE ROW LEVEL SECURITY;
CREATE POLICY "service role only - series_audit_runs" ON public.series_audit_runs FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "service role only - series_audit" ON public.series_audit FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "service role only - series_reupload" ON public.series_reupload FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "service role only - movie_backups" ON public.movie_backups FOR ALL TO service_role USING (true) WITH CHECK (true);
