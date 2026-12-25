-- Credits of those who pay fees (P3.9, #31; ADR 0065 decision 7 as amended).
-- - `fee_payer_credits`: a ledger per payer and club. A row that adds
--   (from a credit note on a paid invoice, or an overpayment) keeps what is
--   left of it (`remaining_minor`, changed only under its row lock); rows
--   that take (used by an invoice, refunded) point at the row they take
--   from. Amounts never change.
-- - An invoice pays with a credit through `fee_invoice_payments` of the new
--   source `credit`: positive when a credit pays the invoice, negative when
--   what was paid too much leaves the invoice and becomes a credit.
-- - Purging a fiscal year also clears the vouchers of claims, payout
--   batches, buy-outs and refunded credits.
-- Expand only.

ALTER TABLE public.fee_invoice_payments DROP CONSTRAINT fee_invoice_payments_source;
ALTER TABLE public.fee_invoice_payments ADD CONSTRAINT fee_invoice_payments_source
  CHECK (source IN ('provider', 'manual', 'bank_file', 'credit')) NOT VALID;
ALTER TABLE public.fee_invoice_payments VALIDATE CONSTRAINT fee_invoice_payments_source;

CREATE TABLE public.fee_payer_credits (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  payer_person_id uuid NOT NULL REFERENCES public.people (id),
  source text NOT NULL CONSTRAINT fee_payer_credits_source
    CHECK (source IN ('credit_note', 'overpayment', 'used', 'refunded')),
  -- Positive: kept for the payer; negative: used or refunded.
  amount_minor bigint NOT NULL,
  currency text NOT NULL CONSTRAINT fee_payer_credits_currency CHECK (currency ~ '^[A-Z]{3}$'),
  -- What is left of a kept credit.
  remaining_minor bigint,
  -- The kept credit a used or refunded amount comes from.
  credit_id uuid,
  -- The invoice the credit comes from, or the invoice it paid.
  invoice_id uuid,
  credit_note_id uuid,
  -- The invoice's payment row (source `credit`) of this movement.
  invoice_payment_id uuid,
  -- The day a refund was paid out.
  refunded_on date,
  voucher_id uuid,
  by_person_id uuid REFERENCES public.people (id),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT fee_payer_credits_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT fee_payer_credits_credit_fk FOREIGN KEY (club_id, credit_id)
    REFERENCES public.fee_payer_credits (club_id, id),
  CONSTRAINT fee_payer_credits_invoice_fk FOREIGN KEY (club_id, invoice_id)
    REFERENCES public.fee_invoices (club_id, id),
  CONSTRAINT fee_payer_credits_note_fk FOREIGN KEY (club_id, credit_note_id)
    REFERENCES public.fee_invoices (club_id, id),
  CONSTRAINT fee_payer_credits_payment_fk FOREIGN KEY (club_id, invoice_payment_id)
    REFERENCES public.fee_invoice_payments (club_id, id),
  CONSTRAINT fee_payer_credits_voucher_fk FOREIGN KEY (club_id, voucher_id)
    REFERENCES public.accounting_vouchers (club_id, id),
  CONSTRAINT fee_payer_credits_shape CHECK (
    (source IN ('credit_note', 'overpayment') AND amount_minor > 0 AND credit_id IS NULL
      AND remaining_minor BETWEEN 0 AND amount_minor AND remaining_minor IS NOT NULL
      AND invoice_id IS NOT NULL AND (source = 'credit_note') = (credit_note_id IS NOT NULL))
    OR (source IN ('used', 'refunded') AND amount_minor < 0 AND credit_id IS NOT NULL
      AND remaining_minor IS NULL AND credit_note_id IS NULL
      AND (source = 'used') = (invoice_id IS NOT NULL)
      AND (source = 'refunded') = (refunded_on IS NOT NULL)))
);
CREATE INDEX fee_payer_credits_payer_idx ON public.fee_payer_credits (payer_person_id, club_id);
-- The payers' credits left: the next run's and the treasurer's list (keyset by ID).
CREATE INDEX fee_payer_credits_left_idx ON public.fee_payer_credits (club_id, id) WHERE remaining_minor > 0;
CREATE INDEX fee_payer_credits_credit_idx ON public.fee_payer_credits (credit_id) WHERE credit_id IS NOT NULL;
CREATE INDEX fee_payer_credits_invoice_idx ON public.fee_payer_credits (invoice_id) WHERE invoice_id IS NOT NULL;
CREATE INDEX fee_payer_credits_note_idx ON public.fee_payer_credits (credit_note_id) WHERE credit_note_id IS NOT NULL;
CREATE INDEX fee_payer_credits_payment_idx ON public.fee_payer_credits (invoice_payment_id)
  WHERE invoice_payment_id IS NOT NULL;
CREATE INDEX fee_payer_credits_voucher_idx ON public.fee_payer_credits (voucher_id) WHERE voucher_id IS NOT NULL;
CREATE INDEX fee_payer_credits_by_idx ON public.fee_payer_credits (by_person_id) WHERE by_person_id IS NOT NULL;
SELECT app.enable_tenant_rls('public.fee_payer_credits'), app.enable_updated_at('public.fee_payer_credits'),
  history.enable_history('public.fee_payer_credits');
-- fees:retention deletes them with their invoices.
GRANT SELECT, DELETE ON public.fee_payer_credits TO laganda_retention;
GRANT UPDATE (voucher_id) ON public.fee_payer_credits TO laganda_retention;
--> statement-breakpoint

-- "Avgifter och betalningar": what the clubs owe the caller and their wards
-- (guardians who act on their behalf), one row per club, payer and currency.
CREATE FUNCTION app.my_fee_credits()
  RETURNS TABLE (club_id uuid, club_name text, payer_person_id uuid, currency text, amount_minor bigint)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_me uuid := app.current_person_id();
  v_people uuid[];
  v_prev text := coalesce(current_setting('app.club_id', true), '');
  v_club uuid;
BEGIN
  IF v_me IS NULL THEN
    RETURN;
  END IF;
  SELECT array_prepend(v_me, coalesce(array_agg(g.ward_person_id), '{}')) INTO v_people
  FROM public.guardianships g
  WHERE g.guardian_person_id = v_me AND g.status = 'active' AND g.valid_to IS NULL
    AND 'act_on_behalf' = ANY (g.rights);
  FOREACH v_club IN ARRAY app.my_clubs_for(v_people) LOOP
    PERFORM set_config('app.club_id', v_club::text, true);
    RETURN QUERY
    SELECT v_club, (SELECT cl.name FROM public.clubs cl WHERE cl.id = v_club), c.payer_person_id,
      c.currency, sum(c.remaining_minor)::bigint
    FROM public.fee_payer_credits c
    WHERE c.payer_person_id = ANY (v_people) AND c.club_id = v_club AND c.remaining_minor > 0
    GROUP BY c.payer_person_id, c.currency;
  END LOOP;
  PERFORM set_config('app.club_id', v_prev, true);
END
$$;
REVOKE ALL ON FUNCTION app.my_fee_credits() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.my_fee_credits() TO laganda_app;
--> statement-breakpoint

-- As in 0080, and the vouchers of claims, payout batches, buy-outs and credits.
DO $patch$
DECLARE
  v_definition text := pg_get_functiondef('app.purge_fiscal_year(uuid)'::regprocedure);
  v_old1 CONSTANT text := $old$  UPDATE public.cash_desk_transfers SET voucher_id = NULL WHERE voucher_id = ANY (v_vouchers);
$old$;
  v_new1 CONSTANT text := $new$  UPDATE public.cash_desk_transfers SET voucher_id = NULL WHERE voucher_id = ANY (v_vouchers);
  UPDATE public.expense_claims SET voucher_id = NULL WHERE voucher_id = ANY (v_vouchers);
  UPDATE public.expense_claims SET paid_voucher_id = NULL WHERE paid_voucher_id = ANY (v_vouchers);
  UPDATE public.expense_payout_batches SET voucher_id = NULL WHERE voucher_id = ANY (v_vouchers);
  UPDATE public.duty_buyouts SET voucher_id = NULL WHERE voucher_id = ANY (v_vouchers);
  UPDATE public.fee_payer_credits SET voucher_id = NULL WHERE voucher_id = ANY (v_vouchers);
$new$;
BEGIN
  IF array_length(string_to_array(v_definition, v_old1), 1) <> 2 THEN
    RAISE EXCEPTION 'app.purge_fiscal_year() has changed: add the lines of this migration by hand';
  END IF;
  EXECUTE replace(v_definition, v_old1, v_new1);
END
$patch$;
