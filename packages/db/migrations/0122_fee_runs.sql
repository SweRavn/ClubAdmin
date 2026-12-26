-- Fee runs in a job (P3.10 part B, ADR 0065 as amended, #29).
-- - `fee_invoice_runs` gains a status. A run is computed first (`previewing`,
--   `previewed`: nothing is sent), then written in batches (`confirming`,
--   `confirmed`). `failed` has a reason; a run that failed while it was being
--   written has `verified_at` and goes on from where it stopped. Runs from
--   before, and those the older endpoint writes at once, are `confirmed`.
-- - `fee_run_drafts`: the invoices a run will write, as they were shown: IDs
--   and amounts, no names. A draft is deleted in the transaction that writes
--   its invoice, so a batch tried again writes nothing twice and what is
--   left is what remains to be done. Those without a payer are listed too.
--   Unconfirmed runs and their drafts are deleted after seven days.

ALTER TABLE public.fee_invoice_runs
  ADD COLUMN status text NOT NULL DEFAULT 'confirmed'
    CONSTRAINT fee_invoice_runs_status
    CHECK (status IN ('previewing', 'previewed', 'confirming', 'confirmed', 'failed')),
  -- Invoices written so far, of `invoice_count`.
  ADD COLUMN progress integer NOT NULL DEFAULT 0
    CONSTRAINT fee_invoice_runs_progress CHECK (progress >= 0),
  ADD COLUMN error_code text
    CONSTRAINT fee_invoice_runs_error CHECK (error_code ~ '^[a-z][a-z0-9_]{0,59}$'),
  -- Lines left out: invoiced before, or exempted.
  ADD COLUMN already_invoiced integer NOT NULL DEFAULT 0
    CONSTRAINT fee_invoice_runs_already CHECK (already_invoiced >= 0),
  ADD COLUMN exempted integer NOT NULL DEFAULT 0
    CONSTRAINT fee_invoice_runs_exempted CHECK (exempted >= 0),
  -- A checksum of the invoices shown: they are computed again before the
  -- first is written, and nothing is sent that differs from the preview.
  ADD COLUMN digest text CONSTRAINT fee_invoice_runs_digest CHECK (digest ~ '^[0-9a-f]{64}$'),
  -- When the invoices were found to be those of the preview.
  ADD COLUMN verified_at timestamptz;
--> statement-breakpoint

-- Runs under way or waiting: a handful per club at most.
CREATE INDEX fee_invoice_runs_open_idx ON public.fee_invoice_runs (club_id, id) WHERE status <> 'confirmed';
-- The job that takes up interrupted runs finds the clubs with work.
CREATE POLICY system_read ON public.fee_invoice_runs FOR SELECT
  USING (app.is_system() AND status <> 'confirmed');
--> statement-breakpoint

CREATE TABLE public.fee_run_drafts (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL,
  run_id uuid NOT NULL,
  -- The order of the invoices in the run (1-based); those without a payer first, below 0.
  position integer NOT NULL CONSTRAINT fee_run_drafts_position CHECK (position <> 0),
  -- Which transaction writes it: 500 payers each, a payer's invoices together.
  batch integer CONSTRAINT fee_run_drafts_batch CHECK (batch >= 0),
  payer_person_id uuid REFERENCES public.people (id),
  due_date date,
  total_minor bigint NOT NULL DEFAULT 0 CONSTRAINT fee_run_drafts_total CHECK (total_minor >= 0),
  -- What the payer's credit paid of it when it was computed.
  credit_minor bigint NOT NULL DEFAULT 0 CONSTRAINT fee_run_drafts_credit CHECK (credit_minor >= 0),
  -- People, plans and groups by ID, periods and amounts.
  lines jsonb NOT NULL CONSTRAINT fee_run_drafts_lines CHECK (jsonb_typeof(lines) = 'array'),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT fee_run_drafts_run_fk FOREIGN KEY (club_id, run_id)
    REFERENCES public.fee_invoice_runs (club_id, id) ON DELETE CASCADE,
  CONSTRAINT fee_run_drafts_position_unique UNIQUE (club_id, run_id, position),
  CONSTRAINT fee_run_drafts_payer CHECK (
    (payer_person_id IS NULL) = (batch IS NULL) AND (payer_person_id IS NULL) = (due_date IS NULL)
    AND (payer_person_id IS NULL) = (position < 0))
);
CREATE INDEX fee_run_drafts_batch_idx ON public.fee_run_drafts (club_id, run_id, batch)
  WHERE batch IS NOT NULL;
CREATE INDEX fee_run_drafts_payer_idx ON public.fee_run_drafts (payer_person_id)
  WHERE payer_person_id IS NOT NULL;
SELECT app.enable_tenant_rls('public.fee_run_drafts'), app.enable_updated_at('public.fee_run_drafts');
GRANT SELECT, DELETE ON public.fee_run_drafts TO laganda_retention;
