-- Referral tracking for the Telegram bot.
-- One row per referred user: a user can be credited to only one referrer, once.
CREATE TABLE IF NOT EXISTS public.bot_referrals (
  referred_id BIGINT PRIMARY KEY,
  referrer_id BIGINT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT bot_referrals_not_self CHECK (referred_id <> referrer_id)
);

CREATE INDEX IF NOT EXISTS bot_referrals_referrer_idx ON public.bot_referrals (referrer_id, created_at DESC);

GRANT ALL ON public.bot_referrals TO service_role;
ALTER TABLE public.bot_referrals ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "service role only - bot_referrals" ON public.bot_referrals;
CREATE POLICY "service role only - bot_referrals" ON public.bot_referrals
  FOR ALL TO service_role USING (true) WITH CHECK (true);
