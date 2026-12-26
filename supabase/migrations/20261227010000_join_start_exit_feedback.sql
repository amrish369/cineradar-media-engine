-- Join → bot Start gate + exit feedback ("group kyun chhoda?").
-- Safe to run more than once.

-- Users waiting to Start the bot before their group join is completed.
--  kind 'request' = join request held until the user Starts the bot
--  kind 'muted'   = user joined directly and is muted until they Start the bot
CREATE TABLE IF NOT EXISTS public.join_start_gate (
  id bigserial PRIMARY KEY,
  user_id bigint NOT NULL,
  chat_id bigint NOT NULL,
  kind text NOT NULL CHECK (kind IN ('request', 'muted')),
  chat_title text,
  username text,
  first_name text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'done', 'failed')),
  dm_sent boolean NOT NULL DEFAULT false,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  UNIQUE (user_id, chat_id, kind)
);
CREATE INDEX IF NOT EXISTS join_start_gate_pending_idx ON public.join_start_gate (status, user_id);
CREATE INDEX IF NOT EXISTS join_start_gate_created_idx ON public.join_start_gate (created_at DESC);
GRANT ALL ON public.join_start_gate TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.join_start_gate_id_seq TO service_role;
ALTER TABLE public.join_start_gate ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "service role only - join_start_gate" ON public.join_start_gate;
CREATE POLICY "service role only - join_start_gate" ON public.join_start_gate
  FOR ALL TO service_role USING (true) WITH CHECK (true);

-- One row per "user left a tracked group" event.
CREATE TABLE IF NOT EXISTS public.exit_feedback (
  id bigserial PRIMARY KEY,
  user_id bigint NOT NULL,
  username text,
  first_name text,
  chat_id bigint NOT NULL,
  chat_title text,
  group_kind text NOT NULL DEFAULT 'other',
  left_at timestamptz NOT NULL DEFAULT now(),
  -- sent | not_started | blocked | recent | failed | off
  dm_status text NOT NULL,
  reason text,
  comment text,
  answered_at timestamptz,
  rejoined_at timestamptz
);
CREATE INDEX IF NOT EXISTS exit_feedback_left_idx ON public.exit_feedback (left_at DESC);
CREATE INDEX IF NOT EXISTS exit_feedback_user_idx ON public.exit_feedback (user_id, left_at DESC);
GRANT ALL ON public.exit_feedback TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.exit_feedback_id_seq TO service_role;
ALTER TABLE public.exit_feedback ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "service role only - exit_feedback" ON public.exit_feedback;
CREATE POLICY "service role only - exit_feedback" ON public.exit_feedback
  FOR ALL TO service_role USING (true) WITH CHECK (true);
