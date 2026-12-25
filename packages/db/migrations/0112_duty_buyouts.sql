-- Buying out volunteer duties and PDF receipts of payments (P3.9; ADR 0050
-- decision 9 and ADR 0064, as amended).
-- - `duty_quotas`: the price of a shift bought out (none: not offered), how
--   many days before a planned shift it must be done and whether the money
--   goes to the group's cash desk; `duty_types`: the club's default price
--   and highest price of a planned shift of the type.
-- - `duty_buyouts`: a share of a player's quota or a planned shift bought
--   out, through one payment request (purpose `duty_buyout`) or marked by a
--   planner (paid in cash). Paid ones count towards the quota.
-- - `cash_desk_entries.buyout_id`: the deposit of a buy-out in a desk.
-- - `payment_receipt_documents`: the PDF receipt of a paid payment and of a
--   refund, rendered once by the worker (#32).
-- Expand only.

ALTER TABLE public.duty_quotas
  ADD COLUMN buyout_price_minor integer CONSTRAINT duty_quotas_buyout_price
    CHECK (buyout_price_minor BETWEEN 1 AND 10000000),
  ADD COLUMN buyout_until_days smallint NOT NULL DEFAULT 7 CONSTRAINT duty_quotas_buyout_until
    CHECK (buyout_until_days BETWEEN 0 AND 90),
  ADD COLUMN buyout_to_cash_desk boolean NOT NULL DEFAULT false;
ALTER TABLE public.duty_types
  ADD COLUMN buyout_default_minor integer CONSTRAINT duty_types_buyout_default
    CHECK (buyout_default_minor BETWEEN 1 AND 10000000),
  ADD COLUMN buyout_cap_minor integer CONSTRAINT duty_types_buyout_cap
    CHECK (buyout_cap_minor BETWEEN 1 AND 10000000);
ALTER TABLE public.duty_types ADD CONSTRAINT duty_types_buyout_max
  CHECK (buyout_default_minor <= buyout_cap_minor) NOT VALID;
ALTER TABLE public.duty_types VALIDATE CONSTRAINT duty_types_buyout_max;
--> statement-breakpoint

ALTER TABLE public.payment_requests DROP CONSTRAINT payment_requests_purpose;
ALTER TABLE public.payment_requests ADD CONSTRAINT payment_requests_purpose
  CHECK (purpose IN ('event_registration', 'invoice', 'cash_desk_contribution', 'duty_buyout')) NOT VALID;
ALTER TABLE public.payment_requests VALIDATE CONSTRAINT payment_requests_purpose;
ALTER TABLE public.cash_desk_categories DROP CONSTRAINT cash_desk_categories_role;
ALTER TABLE public.cash_desk_categories ADD CONSTRAINT cash_desk_categories_role
  CHECK (posting_role IN ('cash_desk_income', 'cash_desk_contributions', 'cash_desk_costs', 'duty_buyouts')) NOT VALID;
ALTER TABLE public.cash_desk_categories VALIDATE CONSTRAINT cash_desk_categories_role;
--> statement-breakpoint

CREATE TABLE public.duty_buyouts (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  group_id uuid NOT NULL,
  season_id uuid NOT NULL,
  -- The player whose quota it counts for.
  counts_for_person_id uuid NOT NULL REFERENCES public.people (id),
  -- A planned shift of theirs; none: shares of the quota.
  assignment_id uuid,
  shares integer NOT NULL CONSTRAINT duty_buyouts_shares CHECK (shares BETWEEN 1 AND 100),
  amount_minor integer NOT NULL CONSTRAINT duty_buyouts_amount CHECK (amount_minor > 0),
  currency text NOT NULL CONSTRAINT duty_buyouts_currency CHECK (currency ~ '^[A-Z]{3}$'),
  status text NOT NULL DEFAULT 'open'
    CONSTRAINT duty_buyouts_status CHECK (status IN ('open', 'paid', 'cancelled', 'refunded')),
  source text NOT NULL CONSTRAINT duty_buyouts_source CHECK (source IN ('payment', 'manual')),
  payment_request_id uuid,
  -- The money goes to the group's cash desk (as the quota said when it was made).
  to_cash_desk boolean NOT NULL DEFAULT false,
  paid_on date,
  cancelled_at timestamptz,
  voucher_id uuid,
  idempotency_key uuid,
  created_by_person_id uuid REFERENCES public.people (id),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT duty_buyouts_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT duty_buyouts_group_fk FOREIGN KEY (club_id, group_id) REFERENCES public.groups (club_id, id),
  CONSTRAINT duty_buyouts_season_fk FOREIGN KEY (club_id, season_id) REFERENCES public.seasons (club_id, id),
  CONSTRAINT duty_buyouts_assignment_fk FOREIGN KEY (club_id, assignment_id)
    REFERENCES public.task_assignments (club_id, id) ON DELETE SET NULL (assignment_id),
  CONSTRAINT duty_buyouts_request_fk FOREIGN KEY (club_id, payment_request_id)
    REFERENCES public.payment_requests (club_id, id),
  CONSTRAINT duty_buyouts_voucher_fk FOREIGN KEY (club_id, voucher_id)
    REFERENCES public.accounting_vouchers (club_id, id),
  CONSTRAINT duty_buyouts_request CHECK ((source = 'payment') = (payment_request_id IS NOT NULL)),
  CONSTRAINT duty_buyouts_paid CHECK ((status IN ('paid', 'refunded')) = (paid_on IS NOT NULL)),
  CONSTRAINT duty_buyouts_cancelled CHECK ((status = 'cancelled') = (cancelled_at IS NOT NULL)),
  CONSTRAINT duty_buyouts_shift CHECK (assignment_id IS NULL OR shares = 1)
);
-- The quotas' counts; a shift is bought out once.
CREATE INDEX duty_buyouts_quota_idx ON public.duty_buyouts (group_id, season_id, counts_for_person_id);
CREATE INDEX duty_buyouts_group_idx ON public.duty_buyouts (club_id, group_id, season_id, id);
CREATE UNIQUE INDEX duty_buyouts_assignment_unique ON public.duty_buyouts (assignment_id)
  WHERE assignment_id IS NOT NULL AND status IN ('open', 'paid');
CREATE INDEX duty_buyouts_assignment_idx ON public.duty_buyouts (assignment_id) WHERE assignment_id IS NOT NULL;
CREATE UNIQUE INDEX duty_buyouts_request_unique ON public.duty_buyouts (payment_request_id)
  WHERE payment_request_id IS NOT NULL;
CREATE UNIQUE INDEX duty_buyouts_idempotency ON public.duty_buyouts (group_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
-- A budget's outcome: the buy-outs paid in a period (ADR 0076).
CREATE INDEX duty_buyouts_paid_on_idx ON public.duty_buyouts (club_id, paid_on) WHERE paid_on IS NOT NULL;
CREATE INDEX duty_buyouts_season_idx ON public.duty_buyouts (season_id);
CREATE INDEX duty_buyouts_person_idx ON public.duty_buyouts (counts_for_person_id, club_id);
CREATE INDEX duty_buyouts_created_by_idx ON public.duty_buyouts (created_by_person_id)
  WHERE created_by_person_id IS NOT NULL;
CREATE INDEX duty_buyouts_voucher_idx ON public.duty_buyouts (voucher_id) WHERE voucher_id IS NOT NULL;
SELECT app.enable_tenant_rls('public.duty_buyouts'), app.enable_updated_at('public.duty_buyouts'),
  history.enable_history('public.duty_buyouts');
-- payments:retention deletes them with their requests, seven years after the year.
GRANT SELECT, DELETE ON public.duty_buyouts TO laganda_retention;
GRANT UPDATE (voucher_id) ON public.duty_buyouts TO laganda_retention;
--> statement-breakpoint

CREATE TABLE public.payment_receipt_documents (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  payment_id uuid NOT NULL,
  -- A refund's receipt; none: the payment's.
  refund_id uuid,
  object_key text NOT NULL CONSTRAINT payment_receipt_documents_key CHECK (char_length(object_key) BETWEEN 1 AND 300),
  sha256 text NOT NULL CONSTRAINT payment_receipt_documents_sha256 CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  rendered_at timestamptz DEFAULT now() NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT payment_receipt_documents_payment_fk FOREIGN KEY (club_id, payment_id)
    REFERENCES public.payments (club_id, id),
  CONSTRAINT payment_receipt_documents_refund_fk FOREIGN KEY (club_id, refund_id)
    REFERENCES public.payment_refunds (club_id, id)
);
CREATE UNIQUE INDEX payment_receipt_documents_unique ON public.payment_receipt_documents (payment_id, refund_id)
  NULLS NOT DISTINCT;
CREATE INDEX payment_receipt_documents_refund_idx ON public.payment_receipt_documents (refund_id)
  WHERE refund_id IS NOT NULL;
SELECT app.enable_tenant_rls('public.payment_receipt_documents'),
  app.enable_updated_at('public.payment_receipt_documents'),
  history.enable_history('public.payment_receipt_documents');
GRANT SELECT, DELETE ON public.payment_receipt_documents TO laganda_retention;
--> statement-breakpoint

ALTER TABLE public.cash_desk_entries ADD COLUMN buyout_id uuid;
ALTER TABLE public.cash_desk_entries ADD CONSTRAINT cash_desk_entries_buyout_fk FOREIGN KEY (club_id, buyout_id)
  REFERENCES public.duty_buyouts (club_id, id) NOT VALID;
ALTER TABLE public.cash_desk_entries VALIDATE CONSTRAINT cash_desk_entries_buyout_fk;
CREATE UNIQUE INDEX cash_desk_entries_buyout_unique ON public.cash_desk_entries (buyout_id)
  WHERE buyout_id IS NOT NULL AND reverses_entry_id IS NULL;
CREATE INDEX cash_desk_entries_buyout_idx ON public.cash_desk_entries (buyout_id) WHERE buyout_id IS NOT NULL;
CREATE INDEX cash_desk_entries_claim_idx ON public.cash_desk_entries (claim_id) WHERE claim_id IS NOT NULL;

-- As in 0080, and the claim and the buy-out an entry is for.
DO $patch$
DECLARE
  v_definition text := pg_get_functiondef('app.cash_desk_entries_guard()'::regprocedure);
  v_old1 CONSTANT text := $old$    OR NEW.transfer_id IS DISTINCT FROM OLD.transfer_id
$old$;
  v_new1 CONSTANT text := $new$    OR NEW.transfer_id IS DISTINCT FROM OLD.transfer_id
    OR NEW.claim_id IS DISTINCT FROM OLD.claim_id OR NEW.buyout_id IS DISTINCT FROM OLD.buyout_id
$new$;
BEGIN
  IF array_length(string_to_array(v_definition, v_old1), 1) <> 2 THEN
    RAISE EXCEPTION 'app.cash_desk_entries_guard() has changed: add the lines of this migration by hand';
  END IF;
  EXECUTE replace(v_definition, v_old1, v_new1);
END
$patch$;
--> statement-breakpoint

-- One's own duties and tasks, without the shifts that were bought out.
DO $patch$
DECLARE
  v_definition text := pg_get_functiondef('app.my_duty_shifts(timestamptz, timestamptz, integer)'::regprocedure);
  v_old1 CONSTANT text := $old$WHERE a.person_id = ANY (v_people) AND a.club_id = v_club
$old$;
  v_new1 CONSTANT text := $new$WHERE a.person_id = ANY (v_people) AND a.club_id = v_club AND NOT a.bought_out
$new$;
BEGIN
  IF array_length(string_to_array(v_definition, v_old1), 1) <> 2 THEN
    RAISE EXCEPTION 'app.my_duty_shifts() has changed: add the lines of this migration by hand';
  END IF;
  EXECUTE replace(v_definition, v_old1, v_new1);
END
$patch$;
--> statement-breakpoint

DO $patch$
DECLARE
  v_definition text := pg_get_functiondef('app.my_tasks(uuid, integer, boolean)'::regprocedure);
  v_old1 CONSTANT text := $old$WHERE a.person_id = ANY (v_people) AND a.club_id = v_club
$old$;
  v_new1 CONSTANT text := $new$WHERE a.person_id = ANY (v_people) AND a.club_id = v_club AND NOT a.bought_out
$new$;
BEGIN
  IF array_length(string_to_array(v_definition, v_old1), 1) <> 2 THEN
    RAISE EXCEPTION 'app.my_tasks() has changed: add the lines of this migration by hand';
  END IF;
  EXECUTE replace(v_definition, v_old1, v_new1);
END
$patch$;

