-- FIN-001 (ADR 0064 as amended): a payment or refund whose call got no
-- answer stays pending until the provider, or a treasurer, says how it ended.
-- - `next_check_at`: when the refresh task asks the provider again (often at
--   first, then ever more seldom); null when there is nothing left to ask.
--   The default covers rows an older API version writes during an update.
-- - `acknowledged_at`: when the provider first said that it has it. One it
--   has acknowledged is never ended because it is "unknown" later.
-- - `attention_at`: when the treasurers were told to look at it (once).
-- - A refund's callback token, hashed, as a payment has.

ALTER TABLE public.payments
  ADD COLUMN next_check_at timestamptz DEFAULT now(),
  ADD COLUMN acknowledged_at timestamptz,
  ADD COLUMN attention_at timestamptz;
ALTER TABLE public.payment_refunds
  ADD COLUMN next_check_at timestamptz DEFAULT now(),
  ADD COLUMN acknowledged_at timestamptz,
  ADD COLUMN attention_at timestamptz,
  ADD COLUMN callback_token_hash text
    CONSTRAINT payment_refunds_callback_token_hash CHECK (callback_token_hash ~ '^[0-9a-f]{64}$');
--> statement-breakpoint

-- Only the pending ones are asked about; a reference stored until now came
-- with an answer. Club by club: the tables are forced under RLS here too.
DO $$
DECLARE
  v_club uuid;
BEGIN
  FOR v_club IN SELECT id FROM public.clubs ORDER BY id LOOP
    PERFORM set_config('app.club_id', v_club::text, true);
    UPDATE public.payments SET
      next_check_at = CASE WHEN status = 'pending' THEN next_check_at END,
      acknowledged_at = CASE WHEN provider_reference IS NOT NULL THEN created_at END
    WHERE club_id = v_club;
    UPDATE public.payment_refunds SET
      next_check_at = CASE WHEN status = 'pending' THEN next_check_at END,
      acknowledged_at = CASE WHEN provider_reference IS NOT NULL THEN created_at END
    WHERE club_id = v_club;
  END LOOP;
  PERFORM set_config('app.club_id', '', true);
END
$$;
--> statement-breakpoint

-- The refresh task's rows across clubs, the longest due first. The indexes
-- it used before are dropped by a later migration, when no older version runs.
CREATE INDEX payments_next_check_idx ON public.payments (next_check_at) WHERE next_check_at IS NOT NULL;
CREATE INDEX payment_refunds_next_check_idx ON public.payment_refunds (next_check_at)
  WHERE next_check_at IS NOT NULL;
CREATE UNIQUE INDEX payment_refunds_callback_token_unique ON public.payment_refunds (callback_token_hash)
  WHERE callback_token_hash IS NOT NULL;
