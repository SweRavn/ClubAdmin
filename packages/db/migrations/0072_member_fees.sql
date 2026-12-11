-- Member fees and invoices (P3.7, ADR 0065): clubs charging their members.
-- - `fee_settings`: the account invoices are paid into, the reminder fee
--   (off by default, capped by the country pack) and the club's fee terms.
-- - `fee_plans`: a named fee with a kind, who it applies to (membership
--   types, groups), the period it covers (calendar year, fiscal year,
--   season, the group's season or set dates), instalments, the amount, VAT
--   code, account, due rule, part-year rule, sibling discount and family cap.
-- - `fee_exemptions`: free of charge for a person (the reason only for those
--   who manage fees); `fee_payers`: who pays a child's fees when the family
--   chose (the default is the first parent or legal guardian who acts for them).
-- - `fee_invoice_runs`: confirmed runs; `fee_invoice_series`: the gapless
--   number of invoices and credit notes per club (under the row's lock).
-- - `fee_invoices` (invoices and credit notes), `fee_invoice_lines` (one per
--   person, plan and instalment; a partial unique index keeps a re-run from
--   invoicing a period twice) and `fee_invoice_payments` (through a P3.6
--   provider, by hand, or later from a bank file).
-- - `payment_requests.purpose` gains `invoice`: an invoice is paid with the
--   same requests and payments as an event place.
-- - "Avgifter och betalningar": the caller's and their wards' invoices across
--   their clubs (app.my_fee_invoices).
-- - Permissions club.fees.read (treasurer, club manager, registrar),
--   club.fees.manage (treasurer) and group.fees.read (head coach, team
--   manager); the leaders' view is off until the club turns it on
--   (`fee_settings.leader_view`).
-- - Retention: seven years after the calendar year (the books' rule).

ALTER TABLE public.payment_requests DROP CONSTRAINT payment_requests_purpose;
ALTER TABLE public.payment_requests ADD CONSTRAINT payment_requests_purpose
  CHECK (purpose IN ('event_registration', 'invoice')) NOT VALID;
ALTER TABLE public.payment_requests VALIDATE CONSTRAINT payment_requests_purpose;
--> statement-breakpoint

CREATE TABLE public.fee_settings (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs(id),
  bank_account_kind text CONSTRAINT fee_settings_bank_account_kind
    CHECK (bank_account_kind IN ('bankgiro', 'plusgiro', 'iban', 'no_account')),
  -- Normalised by the country pack (digits, or the IBAN without spaces).
  bank_account text CONSTRAINT fee_settings_bank_account CHECK (bank_account ~ '^[0-9A-Z]{4,34}$'),
  reminder_fee_minor integer CONSTRAINT fee_settings_reminder_fee
    CHECK (reminder_fee_minor BETWEEN 1 AND 100000),
  terms text CONSTRAINT fee_settings_terms CHECK (char_length(terms) <= 4000),
  -- Leaders with group.fees.read see whether their players' fees are paid.
  leader_view boolean DEFAULT false NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT fee_settings_club_unique UNIQUE (club_id),
  CONSTRAINT fee_settings_bank_account_pair CHECK ((bank_account_kind IS NULL) = (bank_account IS NULL))
);
--> statement-breakpoint

CREATE TABLE public.fee_plans (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs(id),
  name text NOT NULL CONSTRAINT fee_plans_name CHECK (char_length(btrim(name)) BETWEEN 1 AND 100),
  kind text NOT NULL CONSTRAINT fee_plans_kind CHECK (kind IN ('membership', 'training', 'other')),
  membership_types text[] NOT NULL DEFAULT '{}' CONSTRAINT fee_plans_membership_types
    CHECK (membership_types <@ ARRAY['active', 'supporting', 'honorary', 'family']::text[]),
  group_ids uuid[] NOT NULL DEFAULT '{}' CONSTRAINT fee_plans_group_ids CHECK (cardinality(group_ids) <= 200),
  period_kind text NOT NULL CONSTRAINT fee_plans_period_kind
    CHECK (period_kind IN ('calendar_year', 'fiscal_year', 'season', 'group_season', 'dates')),
  period_starts_on date,
  period_ends_on date,
  instalments smallint NOT NULL DEFAULT 1 CONSTRAINT fee_plans_instalments CHECK (instalments IN (1, 2, 4, 12)),
  amount_minor integer NOT NULL CONSTRAINT fee_plans_amount CHECK (amount_minor BETWEEN 0 AND 10000000),
  currency text NOT NULL CONSTRAINT fee_plans_currency CHECK (currency ~ '^[A-Z]{3}$'),
  vat_code text NOT NULL CONSTRAINT fee_plans_vat_code CHECK (vat_code ~ '^[a-z]{2}\.[a-z0-9_]{1,30}$'),
  account_number text CONSTRAINT fee_plans_account_number CHECK (account_number ~ '^[0-9]{1,10}$'),
  -- Days after the invoice date, or a fixed date (a fee paid at once).
  due_days smallint CONSTRAINT fee_plans_due_days CHECK (due_days BETWEEN 0 AND 365),
  due_date date,
  part_year text NOT NULL DEFAULT 'full'
    CONSTRAINT fee_plans_part_year CHECK (part_year IN ('full', 'halved_after', 'per_started_month')),
  part_year_month_day text CONSTRAINT fee_plans_part_year_month_day
    CHECK (part_year_month_day ~ '^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'),
  sibling_discount_percent smallint CONSTRAINT fee_plans_sibling_discount
    CHECK (sibling_discount_percent BETWEEN 1 AND 100),
  family_cap_minor integer CONSTRAINT fee_plans_family_cap CHECK (family_cap_minor BETWEEN 0 AND 10000000),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT fee_plans_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT fee_plans_targets CHECK (cardinality(membership_types) + cardinality(group_ids) > 0),
  CONSTRAINT fee_plans_dates CHECK ((period_kind = 'dates') = (period_starts_on IS NOT NULL)
    AND (period_kind = 'dates') = (period_ends_on IS NOT NULL) AND period_ends_on >= period_starts_on),
  CONSTRAINT fee_plans_due CHECK ((due_days IS NULL) <> (due_date IS NULL)
    AND (due_date IS NULL OR instalments = 1)),
  CONSTRAINT fee_plans_part_year_day CHECK ((part_year = 'halved_after') = (part_year_month_day IS NOT NULL))
);
CREATE INDEX fee_plans_club_idx ON public.fee_plans (club_id, id);
--> statement-breakpoint

CREATE TABLE public.fee_exemptions (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs(id),
  person_id uuid NOT NULL REFERENCES public.people(id),
  plan_id uuid NOT NULL,
  -- The period's first day; null: every period of the plan.
  period_start date,
  -- Can be sensitive (financial hardship): only for club.fees.manage, never on an invoice.
  reason text NOT NULL CONSTRAINT fee_exemptions_reason CHECK (char_length(btrim(reason)) BETWEEN 1 AND 500),
  by_person_id uuid REFERENCES public.people(id),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT fee_exemptions_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT fee_exemptions_plan_fk FOREIGN KEY (club_id, plan_id) REFERENCES public.fee_plans (club_id, id)
);
CREATE UNIQUE INDEX fee_exemptions_unique ON public.fee_exemptions
  (club_id, plan_id, person_id, coalesce(period_start, '-infinity'::date));
CREATE INDEX fee_exemptions_person_idx ON public.fee_exemptions (person_id);
CREATE INDEX fee_exemptions_by_idx ON public.fee_exemptions (by_person_id) WHERE by_person_id IS NOT NULL;
--> statement-breakpoint

CREATE TABLE public.fee_payers (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs(id),
  person_id uuid NOT NULL REFERENCES public.people(id),
  payer_person_id uuid NOT NULL REFERENCES public.people(id),
  chosen_by_person_id uuid REFERENCES public.people(id),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT fee_payers_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT fee_payers_person_unique UNIQUE (club_id, person_id)
);
CREATE INDEX fee_payers_person_idx ON public.fee_payers (person_id);
CREATE INDEX fee_payers_payer_idx ON public.fee_payers (payer_person_id);
CREATE INDEX fee_payers_chosen_by_idx ON public.fee_payers (chosen_by_person_id) WHERE chosen_by_person_id IS NOT NULL;
--> statement-breakpoint

CREATE TABLE public.fee_invoice_runs (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs(id),
  name text NOT NULL CONSTRAINT fee_invoice_runs_name CHECK (char_length(btrim(name)) BETWEEN 1 AND 100),
  plan_ids uuid[] NOT NULL CONSTRAINT fee_invoice_runs_plan_ids CHECK (cardinality(plan_ids) BETWEEN 1 AND 50),
  on_date date NOT NULL,
  grouping text NOT NULL
    CONSTRAINT fee_invoice_runs_grouping CHECK (grouping IN ('per_payer', 'per_payer_and_kind', 'per_person')),
  issue_date date NOT NULL,
  invoice_count integer NOT NULL CONSTRAINT fee_invoice_runs_invoice_count CHECK (invoice_count >= 0),
  total_minor bigint NOT NULL CONSTRAINT fee_invoice_runs_total CHECK (total_minor >= 0),
  currency text NOT NULL CONSTRAINT fee_invoice_runs_currency CHECK (currency ~ '^[A-Z]{3}$'),
  by_person_id uuid REFERENCES public.people(id),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT fee_invoice_runs_club_id_unique UNIQUE (club_id, id)
);
CREATE INDEX fee_invoice_runs_club_idx ON public.fee_invoice_runs (club_id, id);
CREATE INDEX fee_invoice_runs_by_idx ON public.fee_invoice_runs (by_person_id) WHERE by_person_id IS NOT NULL;
--> statement-breakpoint

CREATE TABLE public.fee_invoice_series (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs(id),
  -- The next number of an invoice or credit note, taken under this row's lock.
  next_number integer NOT NULL DEFAULT 1 CONSTRAINT fee_invoice_series_next CHECK (next_number >= 1),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT fee_invoice_series_club_unique UNIQUE (club_id)
);
--> statement-breakpoint

CREATE TABLE public.fee_invoices (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs(id),
  kind text NOT NULL CONSTRAINT fee_invoices_kind CHECK (kind IN ('invoice', 'credit_note')),
  number integer NOT NULL CONSTRAINT fee_invoices_number CHECK (number >= 1),
  run_id uuid,
  -- The invoice a credit note credits.
  credits_invoice_id uuid,
  payer_person_id uuid NOT NULL REFERENCES public.people(id),
  issue_date date NOT NULL,
  due_date date NOT NULL,
  -- The payment reference (OCR, KID) of an invoice.
  reference text CONSTRAINT fee_invoices_reference CHECK (reference ~ '^[0-9]{2,25}$'),
  currency text NOT NULL CONSTRAINT fee_invoices_currency CHECK (currency ~ '^[A-Z]{3}$'),
  -- Negative on a credit note.
  total_minor bigint NOT NULL,
  paid_minor bigint NOT NULL DEFAULT 0,
  credited_minor bigint NOT NULL DEFAULT 0 CONSTRAINT fee_invoices_credited CHECK (credited_minor >= 0),
  status text NOT NULL
    CONSTRAINT fee_invoices_status CHECK (status IN ('open', 'partly_paid', 'paid', 'credited')),
  -- Why a credit note was issued (no personal data).
  reason text CONSTRAINT fee_invoices_reason CHECK (char_length(btrim(reason)) BETWEEN 1 AND 200),
  payment_request_id uuid,
  voucher_id uuid,
  -- The account to pay into, as it was when issued.
  bank_account_kind text CONSTRAINT fee_invoices_bank_account_kind
    CHECK (bank_account_kind IN ('bankgiro', 'plusgiro', 'iban', 'no_account')),
  bank_account text CONSTRAINT fee_invoices_bank_account CHECK (bank_account ~ '^[0-9A-Z]{4,34}$'),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT fee_invoices_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT fee_invoices_number_unique UNIQUE (club_id, number),
  CONSTRAINT fee_invoices_run_fk FOREIGN KEY (club_id, run_id) REFERENCES public.fee_invoice_runs (club_id, id),
  CONSTRAINT fee_invoices_credits_fk FOREIGN KEY (club_id, credits_invoice_id)
    REFERENCES public.fee_invoices (club_id, id),
  CONSTRAINT fee_invoices_request_fk FOREIGN KEY (club_id, payment_request_id)
    REFERENCES public.payment_requests (club_id, id),
  CONSTRAINT fee_invoices_voucher_fk FOREIGN KEY (club_id, voucher_id)
    REFERENCES public.accounting_vouchers (club_id, id),
  CONSTRAINT fee_invoices_kind_shape CHECK (
    (kind = 'invoice' AND credits_invoice_id IS NULL AND reason IS NULL AND total_minor > 0)
    OR (kind = 'credit_note' AND credits_invoice_id IS NOT NULL AND reason IS NOT NULL
      AND total_minor < 0 AND status = 'credited' AND reference IS NULL)),
  CONSTRAINT fee_invoices_due CHECK (due_date >= issue_date)
);
CREATE UNIQUE INDEX fee_invoices_reference_unique ON public.fee_invoices (club_id, reference)
  WHERE reference IS NOT NULL;
-- "Avgifter och betalningar" starts from the payer; the treasurer's list by ID;
-- reminders read the unpaid by due date.
CREATE INDEX fee_invoices_payer_idx ON public.fee_invoices (payer_person_id, club_id, id);
CREATE INDEX fee_invoices_club_idx ON public.fee_invoices (club_id, id);
CREATE INDEX fee_invoices_unpaid_idx ON public.fee_invoices (club_id, due_date, id)
  WHERE status IN ('open', 'partly_paid');
CREATE INDEX fee_invoices_run_idx ON public.fee_invoices (run_id) WHERE run_id IS NOT NULL;
CREATE INDEX fee_invoices_credits_idx ON public.fee_invoices (credits_invoice_id) WHERE credits_invoice_id IS NOT NULL;
CREATE UNIQUE INDEX fee_invoices_request_unique ON public.fee_invoices (payment_request_id)
  WHERE payment_request_id IS NOT NULL;
CREATE INDEX fee_invoices_voucher_idx ON public.fee_invoices (voucher_id) WHERE voucher_id IS NOT NULL;
--> statement-breakpoint

CREATE TABLE public.fee_invoice_lines (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs(id),
  invoice_id uuid NOT NULL,
  person_id uuid NOT NULL REFERENCES public.people(id),
  plan_id uuid,
  -- A credit note's line: the line it credits.
  credits_line_id uuid,
  period_start date,
  period_end date,
  instalment smallint NOT NULL DEFAULT 1 CONSTRAINT fee_invoice_lines_instalment CHECK (instalment >= 1),
  instalments smallint NOT NULL DEFAULT 1 CONSTRAINT fee_invoice_lines_instalments CHECK (instalments >= instalment),
  description text NOT NULL CONSTRAINT fee_invoice_lines_description
    CHECK (char_length(btrim(description)) BETWEEN 1 AND 200),
  base_minor integer NOT NULL,
  discount_minor integer NOT NULL DEFAULT 0 CONSTRAINT fee_invoice_lines_discount CHECK (discount_minor >= 0),
  -- Negative on a credit note.
  amount_minor integer NOT NULL CONSTRAINT fee_invoice_lines_amount CHECK (amount_minor <> 0),
  discounts text[] NOT NULL DEFAULT '{}' CONSTRAINT fee_invoice_lines_discounts
    CHECK (discounts <@ ARRAY['part_year', 'sibling', 'family_cap']::text[]),
  vat_code text NOT NULL CONSTRAINT fee_invoice_lines_vat_code CHECK (vat_code ~ '^[a-z]{2}\.[a-z0-9_]{1,30}$'),
  vat_minor integer NOT NULL DEFAULT 0,
  -- What credit notes have taken off the line.
  credited_minor integer NOT NULL DEFAULT 0 CONSTRAINT fee_invoice_lines_credited CHECK (credited_minor >= 0),
  -- The group whose fee it is (the cost centre, the leaders' view).
  group_id uuid,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT fee_invoice_lines_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT fee_invoice_lines_invoice_fk FOREIGN KEY (club_id, invoice_id) REFERENCES public.fee_invoices (club_id, id),
  CONSTRAINT fee_invoice_lines_plan_fk FOREIGN KEY (club_id, plan_id) REFERENCES public.fee_plans (club_id, id),
  CONSTRAINT fee_invoice_lines_credits_fk FOREIGN KEY (club_id, credits_line_id)
    REFERENCES public.fee_invoice_lines (club_id, id),
  CONSTRAINT fee_invoice_lines_group_fk FOREIGN KEY (club_id, group_id) REFERENCES public.groups (club_id, id),
  CONSTRAINT fee_invoice_lines_credit_shape CHECK ((credits_line_id IS NULL) = (amount_minor > 0)),
  CONSTRAINT fee_invoice_lines_credited_max CHECK (credited_minor <= amount_minor OR amount_minor < 0)
);
-- A person's fee for a plan and instalment period is invoiced once, until it is wholly credited.
CREATE UNIQUE INDEX fee_invoice_lines_once ON public.fee_invoice_lines
  (club_id, plan_id, person_id, period_start, period_end)
  WHERE credits_line_id IS NULL AND plan_id IS NOT NULL AND credited_minor < amount_minor;
CREATE INDEX fee_invoice_lines_invoice_idx ON public.fee_invoice_lines (invoice_id, id);
CREATE INDEX fee_invoice_lines_person_idx ON public.fee_invoice_lines (person_id, club_id, invoice_id);
CREATE INDEX fee_invoice_lines_group_idx ON public.fee_invoice_lines (club_id, group_id, person_id)
  WHERE group_id IS NOT NULL;
CREATE INDEX fee_invoice_lines_credits_idx ON public.fee_invoice_lines (credits_line_id)
  WHERE credits_line_id IS NOT NULL;
--> statement-breakpoint

CREATE TABLE public.fee_invoice_payments (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs(id),
  invoice_id uuid NOT NULL,
  -- Negative: money given back (a refund of a provider payment).
  amount_minor integer NOT NULL CONSTRAINT fee_invoice_payments_amount CHECK (amount_minor <> 0),
  paid_on date NOT NULL,
  source text NOT NULL CONSTRAINT fee_invoice_payments_source CHECK (source IN ('provider', 'manual', 'bank_file')),
  -- The P3.6 payment (and its refund) when through a provider.
  payment_id uuid,
  refund_id uuid,
  by_person_id uuid REFERENCES public.people(id),
  voucher_id uuid,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT fee_invoice_payments_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT fee_invoice_payments_invoice_fk FOREIGN KEY (club_id, invoice_id) REFERENCES public.fee_invoices (club_id, id),
  CONSTRAINT fee_invoice_payments_payment_fk FOREIGN KEY (club_id, payment_id) REFERENCES public.payments (club_id, id),
  CONSTRAINT fee_invoice_payments_refund_fk FOREIGN KEY (club_id, refund_id)
    REFERENCES public.payment_refunds (club_id, id),
  CONSTRAINT fee_invoice_payments_voucher_fk FOREIGN KEY (club_id, voucher_id)
    REFERENCES public.accounting_vouchers (club_id, id),
  CONSTRAINT fee_invoice_payments_provider CHECK ((source = 'provider') = (payment_id IS NOT NULL))
);
CREATE INDEX fee_invoice_payments_invoice_idx ON public.fee_invoice_payments (invoice_id, id);
-- A provider's payment and each refund are recorded once.
CREATE UNIQUE INDEX fee_invoice_payments_payment_unique ON public.fee_invoice_payments (payment_id)
  WHERE payment_id IS NOT NULL AND refund_id IS NULL;
CREATE UNIQUE INDEX fee_invoice_payments_refund_unique ON public.fee_invoice_payments (refund_id)
  WHERE refund_id IS NOT NULL;
CREATE INDEX fee_invoice_payments_by_idx ON public.fee_invoice_payments (by_person_id) WHERE by_person_id IS NOT NULL;
CREATE INDEX fee_invoice_payments_voucher_idx ON public.fee_invoice_payments (voucher_id) WHERE voucher_id IS NOT NULL;
--> statement-breakpoint

SELECT app.enable_tenant_rls('public.fee_settings'), app.enable_updated_at('public.fee_settings'),
  history.enable_history('public.fee_settings');
SELECT app.enable_tenant_rls('public.fee_plans'), app.enable_updated_at('public.fee_plans'),
  history.enable_history('public.fee_plans');
SELECT app.enable_tenant_rls('public.fee_exemptions'), app.enable_updated_at('public.fee_exemptions'),
  history.enable_history('public.fee_exemptions');
SELECT app.enable_tenant_rls('public.fee_payers'), app.enable_updated_at('public.fee_payers'),
  history.enable_history('public.fee_payers');
SELECT app.enable_tenant_rls('public.fee_invoice_runs'), app.enable_updated_at('public.fee_invoice_runs'),
  history.enable_history('public.fee_invoice_runs');
SELECT app.enable_tenant_rls('public.fee_invoice_series'), app.enable_updated_at('public.fee_invoice_series'),
  history.enable_history('public.fee_invoice_series');
SELECT app.enable_tenant_rls('public.fee_invoices'), app.enable_updated_at('public.fee_invoices'),
  history.enable_history('public.fee_invoices');
SELECT app.enable_tenant_rls('public.fee_invoice_lines'), app.enable_updated_at('public.fee_invoice_lines'),
  history.enable_history('public.fee_invoice_lines');
SELECT app.enable_tenant_rls('public.fee_invoice_payments'), app.enable_updated_at('public.fee_invoice_payments'),
  history.enable_history('public.fee_invoice_payments');
--> statement-breakpoint

-- Retention: the records, seven years after the calendar year (the books' rule).
GRANT SELECT, DELETE ON public.fee_invoices, public.fee_invoice_lines, public.fee_invoice_payments,
  public.fee_invoice_runs TO clubadmin_retention;
--> statement-breakpoint

-- "Avgifter och betalningar": invoices and credit notes the caller or their
-- wards (guardians who act on their behalf) pay or are on, across their
-- clubs, newest first (keyset by ID). Starts from the payer's and the
-- lines' person indexes; at most p_limit per club (the caller merges).
CREATE FUNCTION app.my_fee_invoices(p_cursor uuid, p_limit integer)
  RETURNS TABLE (invoice_id uuid, club_id uuid)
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
    SELECT x.id, v_club FROM (
      SELECT i.id FROM public.fee_invoices i
      WHERE i.payer_person_id = ANY (v_people) AND i.club_id = v_club
        AND (p_cursor IS NULL OR i.id < p_cursor)
      UNION
      SELECT l.invoice_id FROM public.fee_invoice_lines l
      WHERE l.person_id = ANY (v_people) AND l.club_id = v_club
        AND (p_cursor IS NULL OR l.invoice_id < p_cursor)) x
    ORDER BY x.id DESC LIMIT p_limit;
  END LOOP;
  PERFORM set_config('app.club_id', v_prev, true);
END
$$;
REVOKE ALL ON FUNCTION app.my_fee_invoices(uuid, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.my_fee_invoices(uuid, integer) TO clubadmin_app;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION app.builtin_role_template()
  RETURNS TABLE (template_key text, scope text, permission text)
  LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT * FROM (VALUES
    ('club_manager', 'club', 'club.settings.update'),
    ('club_manager', 'club', 'club.programmes.manage'),
    ('club_manager', 'club', 'club.people.pictures.remove'),
    ('club_manager', 'club', 'club.sizes.read'),
    ('club_manager', 'club', 'club.roles.manage'),
    ('club_manager', 'club', 'club.roles.read'),
    ('club_manager', 'club', 'club.people.protected'),
    ('club_manager', 'club', 'club.people.contact.edit'),
    ('club_manager', 'club', 'club.members.read'),
    ('club_manager', 'club', 'club.join_requests.manage'),
    ('club_manager', 'club', 'club.invitations.manage'),
    ('club_manager', 'club', 'club.waitlists.read'),
    ('club_manager', 'club', 'club.groups.archived.read'),
    ('club_manager', 'club', 'club.groups.create'),
    ('club_manager', 'club', 'group.update'),
    ('club_manager', 'club', 'group.owners.manage'),
    ('club_manager', 'club', 'group.members.read'),
    ('club_manager', 'club', 'group.members.manage'),
    ('club_manager', 'club', 'group.waitlist.manage'),
    ('club_manager', 'club', 'group.activities.read'),
    ('club_manager', 'club', 'group.activities.manage'),
    ('club_manager', 'club', 'club.activities.read'),
    ('club_manager', 'club', 'club.locations.manage'),
    ('club_manager', 'club', 'club.locations.create'),
    ('club_manager', 'club', 'club.events.create'),
    ('club_manager', 'club', 'event.read'),
    ('club_manager', 'club', 'event.manage'),
    ('club_manager', 'club', 'person.protection.set'),
    ('club_manager', 'club', 'person.merge'),
    ('club_manager', 'club', 'club.guardianships.end'),
    ('club_manager', 'club', 'club.history.read'),
    ('club_manager', 'club', 'club.audit.read'),
    ('club_manager', 'club', 'group.history.read'),
    ('club_manager', 'club', 'activity.history.read'),
    ('club_manager', 'club', 'event.history.read'),
    ('club_manager', 'club', 'club.profile_views.read'),
    ('club_manager', 'club', 'club.profile_views.configure'),
    ('club_manager', 'club', 'billing.subscription.read'),
    ('club_manager', 'club', 'billing.subscription.change'),
    ('club_manager', 'club', 'billing.account.manage'),
    ('club_manager', 'club', 'billing.invoices.read'),
    ('club_manager', 'club', 'club.channels.create'),
    ('club_manager', 'club', 'club.documents.manage'),
    ('club_manager', 'club', 'club.announcements.send'),
    ('club_manager', 'club', 'club.carpools.manage'),
    ('club_manager', 'club', 'club.duties.manage'),
    ('club_manager', 'club', 'club.duty_types.manage'),
    ('club_manager', 'club', 'club.plugins.manage'),
    ('club_manager', 'club', 'club.grants.read'),
    ('club_manager', 'club', 'club.background_checks.manage'),
    ('registrar', 'club', 'club.people.details'),
    ('registrar', 'club', 'club.people.contact.edit'),
    ('registrar', 'club', 'club.people.pictures.remove'),
    ('registrar', 'club', 'club.people.protected'),
    ('registrar', 'club', 'club.members.read'),
    ('registrar', 'club', 'club.members.manage'),
    ('registrar', 'club', 'club.members.export'),
    ('registrar', 'club', 'club.members.add'),
    ('registrar', 'club', 'club.members.import'),
    ('registrar', 'club', 'club.join_requests.manage'),
    ('registrar', 'club', 'club.invitations.manage'),
    ('registrar', 'club', 'club.guardians.manage'),
    ('registrar', 'club', 'club.waitlists.read'),
    ('registrar', 'club', 'club.groups.archived.read'),
    ('registrar', 'club', 'club.activities.read'),
    ('registrar', 'club', 'group.members.read'),
    ('registrar', 'club', 'group.activities.read'),
    ('registrar', 'club', 'group.attendance.read'),
    ('registrar', 'club', 'activity.attendance.manage'),
    ('registrar', 'club', 'event.read'),
    ('registrar', 'club', 'event.registrations.read'),
    ('registrar', 'club', 'person.own_login.invite'),
    ('registrar', 'club', 'person.consents.read'),
    ('registrar', 'club', 'person.consents.manage'),
    ('registrar', 'club', 'group.consents.read'),
    ('registrar', 'club', 'person.history.read'),
    ('registrar', 'club', 'group.history.read'),
    ('registrar', 'club', 'activity.history.read'),
    ('registrar', 'club', 'event.history.read'),
    ('registrar', 'club', 'club.members.routine'),
    ('registrar', 'club', 'club.roles.read'),
    ('registrar', 'club', 'club.grants.read'),
    ('registrar', 'club', 'club.grants.report'),
    ('registrar', 'club', 'club.background_checks.manage'),
    ('registrar', 'club', 'club.background_checks.verify'),
    ('chair', 'club', 'club.members.read'),
    ('chair', 'club', 'club.activities.read'),
    ('chair', 'club', 'club.events.create'),
    ('chair', 'club', 'club.managers.claim'),
    ('chair', 'club', 'club.roles.read'),
    ('chair', 'club', 'club.channels.create'),
    ('chair', 'club', 'club.announcements.send'),
    ('chair', 'club', 'club.governing_documents.manage'),
    ('chair', 'club', 'club.governing_documents.adopt'),
    ('vice_chair', 'club', 'club.members.read'),
    ('vice_chair', 'club', 'club.activities.read'),
    ('vice_chair', 'club', 'club.events.create'),
    ('treasurer', 'club', 'club.members.read'),
    ('treasurer', 'club', 'club.activities.read'),
    ('treasurer', 'club', 'club.events.create'),
    ('treasurer', 'club', 'billing.subscription.read'),
    ('treasurer', 'club', 'billing.account.manage'),
    ('treasurer', 'club', 'billing.invoices.read'),
    ('treasurer', 'club', 'club.carpools.manage'),
    ('treasurer', 'club', 'club.expenses.attest'),
    ('treasurer', 'club', 'club.grants.read'),
    ('treasurer', 'club', 'club.grants.report'),
    ('secretary', 'club', 'club.members.read'),
    ('secretary', 'club', 'club.activities.read'),
    ('secretary', 'club', 'club.events.create'),
    ('secretary', 'club', 'club.documents.manage'),
    ('secretary', 'club', 'club.announcements.send'),
    ('secretary', 'club', 'club.governing_documents.manage'),
    ('secretary', 'club', 'club.governing_documents.adopt'),
    ('board_member', 'club', 'club.members.read'),
    ('board_member', 'club', 'club.activities.read'),
    ('board_member', 'club', 'club.events.create'),
    ('deputy_board_member', 'club', 'club.members.read'),
    ('deputy_board_member', 'club', 'club.activities.read'),
    ('deputy_board_member', 'club', 'club.events.create'),
    ('nomination_committee', 'club', NULL),
    ('safeguarding_officer', 'club', 'club.safeguarding.handle'),
    ('safeguarding_officer', 'club', 'club.background_checks.verify'),
    ('communications', 'club', 'club.announcements.send'),
    ('staff', 'club', NULL),
    ('member', 'group', 'group.participate'),
    ('member', 'group', 'group.channels.create'),
    ('head_coach', 'group', 'group.lead'),
    ('head_coach', 'group', 'group.people.details'),
    ('head_coach', 'group', 'person.consents.read'),
    ('head_coach', 'group', 'group.consents.read'),
    ('head_coach', 'group', 'group.activities.manage'),
    ('head_coach', 'group', 'activity.responses.read'),
    ('head_coach', 'group', 'group.channels.create'),
    ('head_coach', 'group', 'group.channels.manage'),
    ('head_coach', 'group', 'group.documents.manage'),
    ('head_coach', 'group', 'group.announcements.send'),
    ('head_coach', 'group', 'group.expenses.attest'),
    ('head_coach', 'group', 'group.duties.manage'),
    ('head_coach', 'group', 'group.sizes.read'),
    ('head_coach', 'group', 'group.dietary.read'),
    ('head_coach', 'group', 'group.jersey_numbers.manage'),
    ('head_coach', 'group', 'group.people.pictures.remove'),
    ('assistant_coach', 'group', 'group.lead'),
    ('assistant_coach', 'group', 'group.people.details'),
    ('assistant_coach', 'group', 'person.consents.read'),
    ('assistant_coach', 'group', 'group.consents.read'),
    ('assistant_coach', 'group', 'group.activities.manage'),
    ('assistant_coach', 'group', 'activity.responses.read'),
    ('assistant_coach', 'group', 'group.channels.create'),
    ('assistant_coach', 'group', 'group.documents.manage'),
    ('assistant_coach', 'group', 'group.announcements.send'),
    ('assistant_coach', 'group', 'group.duties.manage'),
    ('assistant_coach', 'group', 'group.sizes.read'),
    ('assistant_coach', 'group', 'group.dietary.read'),
    ('assistant_coach', 'group', 'group.jersey_numbers.manage'),
    ('team_manager', 'group', 'group.lead'),
    ('team_manager', 'group', 'group.people.details'),
    ('team_manager', 'group', 'person.consents.read'),
    ('team_manager', 'group', 'group.consents.read'),
    ('team_manager', 'group', 'group.activities.manage'),
    ('team_manager', 'group', 'activity.responses.read'),
    ('team_manager', 'group', 'group.channels.create'),
    ('team_manager', 'group', 'group.documents.manage'),
    ('team_manager', 'group', 'group.announcements.send'),
    ('team_manager', 'group', 'group.expenses.attest'),
    ('team_manager', 'group', 'group.duties.manage'),
    ('team_manager', 'group', 'group.sizes.read'),
    ('team_manager', 'group', 'group.dietary.read'),
    ('team_manager', 'group', 'group.jersey_numbers.manage'),
    ('team_manager', 'group', 'group.people.pictures.remove'),
    ('physio', 'group', 'group.lead'),
    ('physio', 'group', 'group.people.details'),
    ('physio', 'group', 'person.consents.read'),
    ('physio', 'group', 'group.consents.read'),
    ('other_leader', 'group', 'group.lead'),
    ('other_leader', 'group', 'group.people.details'),
    ('other_leader', 'group', 'person.consents.read'),
    ('other_leader', 'group', 'group.consents.read'),
    ('other_leader', 'group', 'activity.responses.read'),
    ('treasurer', 'club', 'club.accounting.read'),
    ('treasurer', 'club', 'club.accounting.manage'),
    ('treasurer', 'club', 'club.accounting.close'),
    ('treasurer', 'club', 'club.accounting.sign_reopening'),
    ('chair', 'club', 'club.accounting.read'),
    ('chair', 'club', 'club.accounting.sign_reopening'),
    ('club_manager', 'club', 'club.accounting.read'),
    ('club_manager', 'club', 'club.accounting.sign_reopening'),
    ('auditor', 'club', 'club.accounting.read'),
    ('auditor', 'club', 'club.accounting.sign_reopening'),
    ('auditor', 'club', 'club.accounting.audit'),
    ('treasurer', 'club', 'club.payments.read'),
    ('treasurer', 'club', 'club.payments.manage'),
    ('club_manager', 'club', 'club.payments.read'),
    ('vice_chair', 'club', 'club.accounting.read'),
    ('board_member', 'club', 'club.accounting.read'),
    ('treasurer', 'club', 'club.fees.read'),
    ('treasurer', 'club', 'club.fees.manage'),
    ('club_manager', 'club', 'club.fees.read'),
    ('registrar', 'club', 'club.fees.read'),
    ('head_coach', 'group', 'group.fees.read'),
    ('team_manager', 'group', 'group.fees.read')
  ) AS t (template_key, scope, permission)
$$;
--> statement-breakpoint

INSERT INTO public.club_type_role_permissions (club_type_role_id, permission)
SELECT r.id, t.permission
FROM app.builtin_role_template() t
JOIN public.club_type_roles r ON r.scope = t.scope AND r.key = t.template_key
WHERE t.permission IN ('club.fees.read', 'club.fees.manage', 'group.fees.read')
ON CONFLICT (club_type_role_id, permission) DO NOTHING;

DO $$
DECLARE
  v_club uuid;
BEGIN
  FOR v_club IN SELECT id FROM public.clubs ORDER BY id LOOP
    PERFORM set_config('app.club_id', v_club::text, true);
    WITH added AS (
      INSERT INTO public.role_permissions (club_id, role_id, permission)
      SELECT v_club, r.id, t.permission
      FROM app.builtin_role_template() t
      JOIN public.roles r ON r.club_id = v_club AND r.scope = t.scope AND r.template_key = t.template_key
      WHERE t.permission IN ('club.fees.read', 'club.fees.manage', 'group.fees.read')
      ON CONFLICT (role_id, permission) DO NOTHING
      RETURNING role_id)
    UPDATE public.roles SET version = version + 1
    WHERE club_id = v_club AND id IN (SELECT role_id FROM added);
  END LOOP;
  PERFORM set_config('app.club_id', '', true);
END
$$;
