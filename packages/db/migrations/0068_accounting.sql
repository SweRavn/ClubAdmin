-- P3.5 (ADR 0063): the club's bookkeeping, a complete double-entry system.
-- - `accounting_settings`: one row per club that keeps its books (the
--   template it started from, VAT, the lock and reopening rules, posting
--   rules, attestation: off).
-- - `accounting_fiscal_years`: calendar or broken years with their book
--   currency and method; `open | closed | adopted`; months locked through a
--   date. `accounting_opening_balances`: a year's opening balance per
--   account.
-- - `accounting_accounts`: the club's chart of accounts (from the country
--   pack's template, imported or the club's own).
-- - `accounting_objects`: dimensions (cost centres from groups, projects
--   from events or the club's own).
-- - `accounting_series`, `accounting_vouchers`, `accounting_voucher_lines`,
--   `accounting_voucher_attachments`: vouchers numbered gaplessly per series
--   when posted; a posted voucher and its lines never change (triggers), it
--   balances and it lies in an open year after the locked date.
-- - `accounting_year_adoptions`, `accounting_year_reopenings`,
--   `accounting_year_reopening_signatures`: the adopting body's decision
--   locks a year; an adopted year reopens only by a multi-signature request.
-- - `exchange_rates`: global, the Riksbank's daily rates to SEK, written by
--   the system, read by everyone signed in.
-- - Permissions club.accounting.read / manage / close / sign_reopening
--   (treasurer; the chair and the auditor sign reopenings and read).

CREATE TABLE public.accounting_settings (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs(id),
  -- The country pack's template the chart started from (e.g. se.sports_club), or none.
  template text CONSTRAINT accounting_settings_template CHECK (char_length(template) BETWEEN 1 AND 60),
  vat_enabled boolean NOT NULL DEFAULT false,
  vat_period text NOT NULL DEFAULT 'yearly'
    CONSTRAINT accounting_settings_vat_period CHECK (vat_period IN ('monthly', 'quarterly', 'yearly')),
  -- When a year is locked (ADR 0063): when the adopting body adopts it, or when it is closed.
  lock_rule text NOT NULL CONSTRAINT accounting_settings_lock_rule CHECK (lock_rule IN ('adoption', 'closing')),
  -- Reopening an adopted year: distinct signers needed, and whether one must be an auditor.
  reopen_signatures integer NOT NULL DEFAULT 3
    CONSTRAINT accounting_settings_reopen_signatures CHECK (reopen_signatures BETWEEN 2 AND 5),
  reopen_requires_auditor boolean NOT NULL DEFAULT true,
  -- Named accounts by role ({"bank": "1930", ...}), validated by the shared schema.
  posting_rules jsonb NOT NULL DEFAULT '{}'::jsonb
    CONSTRAINT accounting_settings_posting_rules CHECK (jsonb_typeof(posting_rules) = 'object'),
  -- Attestation (prepared, ADR 0063 decision 17): only {"mode": "off"} today.
  attestation jsonb NOT NULL DEFAULT '{"mode": "off"}'::jsonb
    CONSTRAINT accounting_settings_attestation CHECK (jsonb_typeof(attestation) = 'object'),
  enabled_by_person_id uuid REFERENCES public.people(id),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT accounting_settings_club_unique UNIQUE (club_id)
);
CREATE INDEX accounting_settings_enabled_by_idx ON public.accounting_settings (enabled_by_person_id)
  WHERE enabled_by_person_id IS NOT NULL;

CREATE TABLE public.accounting_fiscal_years (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs(id),
  starts_on date NOT NULL,
  ends_on date NOT NULL,
  -- The book currency (redovisningsvaluta), ISO 4217.
  currency text NOT NULL CONSTRAINT accounting_fiscal_years_currency CHECK (currency ~ '^[A-Z]{3}$'),
  method text NOT NULL CONSTRAINT accounting_fiscal_years_method CHECK (method IN ('cash', 'accrual')),
  status text NOT NULL DEFAULT 'open'
    CONSTRAINT accounting_fiscal_years_status CHECK (status IN ('open', 'closed', 'adopted')),
  -- No posting on or before this date (month locks).
  locked_through date,
  closed_at timestamptz,
  closed_by_person_id uuid REFERENCES public.people(id),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT accounting_fiscal_years_club_id_unique UNIQUE (club_id, id),
  -- Six to eighteen months (Bokföringslagen 3 kap., bokføringsloven).
  CONSTRAINT accounting_fiscal_years_length CHECK (
    ends_on > starts_on AND ends_on < (starts_on + interval '18 months')::date
    AND ends_on >= (starts_on + interval '6 months' - interval '1 day')::date),
  CONSTRAINT accounting_fiscal_years_locked CHECK (
    locked_through IS NULL OR locked_through BETWEEN starts_on AND ends_on),
  CONSTRAINT accounting_fiscal_years_closed CHECK (
    (status = 'open') = (closed_at IS NULL))
);
CREATE UNIQUE INDEX accounting_fiscal_years_start_unique ON public.accounting_fiscal_years (club_id, starts_on);
CREATE INDEX accounting_fiscal_years_closed_by_idx ON public.accounting_fiscal_years (closed_by_person_id)
  WHERE closed_by_person_id IS NOT NULL;

-- Years never overlap within a club.
CREATE FUNCTION app.accounting_years_disjoint() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.accounting_fiscal_years y
             WHERE y.club_id = NEW.club_id AND y.id <> NEW.id
               AND y.starts_on <= NEW.ends_on AND NEW.starts_on <= y.ends_on) THEN
    RAISE EXCEPTION 'fiscal years overlap' USING ERRCODE = 'exclusion_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER accounting_fiscal_years_disjoint BEFORE INSERT OR UPDATE OF starts_on, ends_on
  ON public.accounting_fiscal_years FOR EACH ROW EXECUTE FUNCTION app.accounting_years_disjoint();

CREATE TABLE public.accounting_accounts (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs(id),
  number text NOT NULL CONSTRAINT accounting_accounts_number CHECK (number ~ '^[0-9]{1,10}$'),
  name text NOT NULL CONSTRAINT accounting_accounts_name CHECK (char_length(btrim(name)) BETWEEN 1 AND 100),
  kind text NOT NULL
    CONSTRAINT accounting_accounts_kind CHECK (kind IN ('asset', 'liability', 'equity', 'income', 'expense')),
  -- The country pack's VAT code lines on this account get by default.
  vat_code text CONSTRAINT accounting_accounts_vat_code CHECK (char_length(vat_code) BETWEEN 1 AND 20),
  -- The tax return's field code (SRU in Sweden), for SIE.
  sru_code text CONSTRAINT accounting_accounts_sru_code CHECK (sru_code ~ '^[0-9]{1,10}$'),
  -- An account kept in a foreign currency (a EUR bank account): revalued at year end.
  currency text CONSTRAINT accounting_accounts_currency CHECK (currency ~ '^[A-Z]{3}$'),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT accounting_accounts_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT accounting_accounts_number_unique UNIQUE (club_id, number)
);

CREATE TABLE public.accounting_objects (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs(id),
  dimension text NOT NULL CONSTRAINT accounting_objects_dimension CHECK (dimension IN ('cost_centre', 'project')),
  -- The object's number in SIE (#OBJEKT).
  code text NOT NULL CONSTRAINT accounting_objects_code CHECK (code ~ '^[A-Za-z0-9_-]{1,20}$'),
  name text NOT NULL CONSTRAINT accounting_objects_name CHECK (char_length(btrim(name)) BETWEEN 1 AND 100),
  group_id uuid,
  event_id uuid,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT accounting_objects_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT accounting_objects_code_unique UNIQUE (club_id, dimension, code),
  CONSTRAINT accounting_objects_group_fk FOREIGN KEY (club_id, group_id) REFERENCES public.groups (club_id, id),
  CONSTRAINT accounting_objects_event_fk FOREIGN KEY (club_id, event_id) REFERENCES public.events (club_id, id),
  CONSTRAINT accounting_objects_link CHECK (
    (dimension = 'cost_centre' AND event_id IS NULL) OR (dimension = 'project' AND group_id IS NULL))
);
CREATE UNIQUE INDEX accounting_objects_group_unique ON public.accounting_objects (group_id)
  WHERE group_id IS NOT NULL;
CREATE UNIQUE INDEX accounting_objects_event_unique ON public.accounting_objects (event_id)
  WHERE event_id IS NOT NULL;

CREATE TABLE public.accounting_opening_balances (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs(id),
  fiscal_year_id uuid NOT NULL,
  account_id uuid NOT NULL,
  -- Minor units of the year's book currency; debit positive.
  amount_minor bigint NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT accounting_opening_balances_year_fk FOREIGN KEY (club_id, fiscal_year_id)
    REFERENCES public.accounting_fiscal_years (club_id, id),
  CONSTRAINT accounting_opening_balances_account_fk FOREIGN KEY (club_id, account_id)
    REFERENCES public.accounting_accounts (club_id, id),
  CONSTRAINT accounting_opening_balances_unique UNIQUE (fiscal_year_id, account_id)
);
CREATE INDEX accounting_opening_balances_account_idx ON public.accounting_opening_balances (account_id);

CREATE TABLE public.accounting_series (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs(id),
  fiscal_year_id uuid NOT NULL,
  code text NOT NULL CONSTRAINT accounting_series_code CHECK (code ~ '^[A-Z0-9]{1,4}$'),
  name text NOT NULL CONSTRAINT accounting_series_name CHECK (char_length(btrim(name)) BETWEEN 1 AND 60),
  -- The number the next posted voucher gets (taken under the row lock).
  next_number integer NOT NULL DEFAULT 1 CONSTRAINT accounting_series_next CHECK (next_number >= 1),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT accounting_series_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT accounting_series_year_fk FOREIGN KEY (club_id, fiscal_year_id)
    REFERENCES public.accounting_fiscal_years (club_id, id),
  CONSTRAINT accounting_series_code_unique UNIQUE (fiscal_year_id, code)
);

CREATE TABLE public.accounting_vouchers (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs(id),
  fiscal_year_id uuid NOT NULL,
  series_id uuid NOT NULL,
  -- Gapless per series, set when posted.
  number integer CONSTRAINT accounting_vouchers_number CHECK (number >= 1),
  date date NOT NULL,
  text text NOT NULL CONSTRAINT accounting_vouchers_text CHECK (char_length(btrim(text)) BETWEEN 1 AND 200),
  -- draft → posted today; attestation (ADR 0063 decision 17) adds states by widening this check.
  status text NOT NULL DEFAULT 'draft' CONSTRAINT accounting_vouchers_status CHECK (status IN ('draft', 'posted')),
  -- The counterpart: a person (shown through the presenter) or a name (a company).
  counterpart_person_id uuid REFERENCES public.people(id),
  counterpart_name text CONSTRAINT accounting_vouchers_counterpart_name
    CHECK (char_length(btrim(counterpart_name)) BETWEEN 1 AND 120),
  -- What posted it automatically (e.g. payment, P3.6) and its ID: posted once.
  source text CONSTRAINT accounting_vouchers_source CHECK (source ~ '^[a-z][a-z0-9_.]{0,39}$'),
  source_id uuid,
  -- The voucher this one corrects by reversing it.
  reverses_voucher_id uuid,
  registered_by_person_id uuid REFERENCES public.people(id),
  posted_by_person_id uuid REFERENCES public.people(id),
  posted_at timestamptz,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT accounting_vouchers_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT accounting_vouchers_year_fk FOREIGN KEY (club_id, fiscal_year_id)
    REFERENCES public.accounting_fiscal_years (club_id, id),
  CONSTRAINT accounting_vouchers_series_fk FOREIGN KEY (club_id, series_id)
    REFERENCES public.accounting_series (club_id, id),
  CONSTRAINT accounting_vouchers_reverses_fk FOREIGN KEY (club_id, reverses_voucher_id)
    REFERENCES public.accounting_vouchers (club_id, id),
  CONSTRAINT accounting_vouchers_counterpart CHECK (counterpart_person_id IS NULL OR counterpart_name IS NULL),
  CONSTRAINT accounting_vouchers_source_pair CHECK ((source IS NULL) = (source_id IS NULL)),
  CONSTRAINT accounting_vouchers_posted CHECK (
    (status = 'posted') = (number IS NOT NULL) AND (status = 'posted') = (posted_at IS NOT NULL))
);
CREATE UNIQUE INDEX accounting_vouchers_number_unique ON public.accounting_vouchers (series_id, number)
  WHERE number IS NOT NULL;
CREATE UNIQUE INDEX accounting_vouchers_source_unique ON public.accounting_vouchers (club_id, source, source_id)
  WHERE source IS NOT NULL;
-- The voucher list of a year (keyset by date and ID), drafts first in the UI.
CREATE INDEX accounting_vouchers_year_idx ON public.accounting_vouchers (fiscal_year_id, date, id);
CREATE INDEX accounting_vouchers_year_status_idx ON public.accounting_vouchers (fiscal_year_id, status, id);
CREATE INDEX accounting_vouchers_reverses_idx ON public.accounting_vouchers (reverses_voucher_id)
  WHERE reverses_voucher_id IS NOT NULL;
CREATE INDEX accounting_vouchers_counterpart_idx ON public.accounting_vouchers (counterpart_person_id)
  WHERE counterpart_person_id IS NOT NULL;
CREATE INDEX accounting_vouchers_registered_by_idx ON public.accounting_vouchers (registered_by_person_id)
  WHERE registered_by_person_id IS NOT NULL;
CREATE INDEX accounting_vouchers_posted_by_idx ON public.accounting_vouchers (posted_by_person_id)
  WHERE posted_by_person_id IS NOT NULL;
CREATE INDEX accounting_vouchers_series_idx ON public.accounting_vouchers (series_id);

CREATE TABLE public.accounting_voucher_lines (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs(id),
  voucher_id uuid NOT NULL,
  position integer NOT NULL CONSTRAINT accounting_voucher_lines_position CHECK (position BETWEEN 1 AND 500),
  account_id uuid NOT NULL,
  -- Minor units of the year's book currency; debit positive, credit negative.
  amount_minor bigint NOT NULL CONSTRAINT accounting_voucher_lines_amount CHECK (amount_minor <> 0),
  -- A line in another currency: the original amount, its currency and the rate used
  -- (book currency per unit), from the Riksbank or set by hand.
  original_amount_minor bigint,
  original_currency text CONSTRAINT accounting_voucher_lines_currency CHECK (original_currency ~ '^[A-Z]{3}$'),
  rate numeric(20, 10) CONSTRAINT accounting_voucher_lines_rate CHECK (rate > 0),
  rate_date date,
  rate_source text CONSTRAINT accounting_voucher_lines_rate_source CHECK (rate_source IN ('riksbank', 'manual')),
  vat_code text CONSTRAINT accounting_voucher_lines_vat_code CHECK (char_length(vat_code) BETWEEN 1 AND 20),
  cost_centre_id uuid,
  project_id uuid,
  text text CONSTRAINT accounting_voucher_lines_text CHECK (char_length(btrim(text)) BETWEEN 1 AND 200),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT accounting_voucher_lines_voucher_fk FOREIGN KEY (club_id, voucher_id)
    REFERENCES public.accounting_vouchers (club_id, id) ON DELETE CASCADE,
  CONSTRAINT accounting_voucher_lines_account_fk FOREIGN KEY (club_id, account_id)
    REFERENCES public.accounting_accounts (club_id, id),
  CONSTRAINT accounting_voucher_lines_cost_centre_fk FOREIGN KEY (club_id, cost_centre_id)
    REFERENCES public.accounting_objects (club_id, id),
  CONSTRAINT accounting_voucher_lines_project_fk FOREIGN KEY (club_id, project_id)
    REFERENCES public.accounting_objects (club_id, id),
  CONSTRAINT accounting_voucher_lines_foreign CHECK (
    (original_currency IS NULL) = (original_amount_minor IS NULL)
    AND (original_currency IS NULL) = (rate IS NULL)
    AND (original_currency IS NULL) = (rate_date IS NULL)
    AND (original_currency IS NULL) = (rate_source IS NULL)),
  CONSTRAINT accounting_voucher_lines_position_unique UNIQUE (voucher_id, position)
);
-- The general ledger and balances: an account's lines (joined to their vouchers for the dates).
CREATE INDEX accounting_voucher_lines_account_idx ON public.accounting_voucher_lines (account_id, voucher_id);
CREATE INDEX accounting_voucher_lines_cost_centre_idx ON public.accounting_voucher_lines (cost_centre_id)
  WHERE cost_centre_id IS NOT NULL;
CREATE INDEX accounting_voucher_lines_project_idx ON public.accounting_voucher_lines (project_id)
  WHERE project_id IS NOT NULL;

CREATE TABLE public.accounting_voucher_attachments (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs(id),
  voucher_id uuid NOT NULL,
  document_id uuid NOT NULL,
  added_by_person_id uuid REFERENCES public.people(id),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT accounting_voucher_attachments_voucher_fk FOREIGN KEY (club_id, voucher_id)
    REFERENCES public.accounting_vouchers (club_id, id) ON DELETE CASCADE,
  CONSTRAINT accounting_voucher_attachments_document_fk FOREIGN KEY (club_id, document_id)
    REFERENCES public.documents (club_id, id),
  CONSTRAINT accounting_voucher_attachments_unique UNIQUE (voucher_id, document_id)
);
CREATE INDEX accounting_voucher_attachments_document_idx ON public.accounting_voucher_attachments (document_id);
CREATE INDEX accounting_voucher_attachments_added_by_idx ON public.accounting_voucher_attachments (added_by_person_id)
  WHERE added_by_person_id IS NOT NULL;

CREATE TABLE public.accounting_year_adoptions (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs(id),
  fiscal_year_id uuid NOT NULL,
  body text NOT NULL
    CONSTRAINT accounting_year_adoptions_body CHECK (body IN ('annual_meeting', 'extraordinary_meeting', 'board')),
  adopted_on date NOT NULL,
  -- The meeting (an event of the meetings module) and its decision, when recorded there.
  event_id uuid,
  decision_id uuid,
  minutes_document_id uuid,
  audit_report_document_id uuid,
  discharge text CONSTRAINT accounting_year_adoptions_discharge CHECK (discharge IN ('granted', 'refused', 'deferred')),
  recorded_by_person_id uuid REFERENCES public.people(id),
  -- Set when the year is reopened (the adoption stays as the record).
  superseded_at timestamptz,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT accounting_year_adoptions_year_fk FOREIGN KEY (club_id, fiscal_year_id)
    REFERENCES public.accounting_fiscal_years (club_id, id),
  CONSTRAINT accounting_year_adoptions_event_fk FOREIGN KEY (club_id, event_id)
    REFERENCES public.events (club_id, id),
  CONSTRAINT accounting_year_adoptions_decision_fk FOREIGN KEY (decision_id)
    REFERENCES public.meeting_decisions (id),
  CONSTRAINT accounting_year_adoptions_minutes_fk FOREIGN KEY (club_id, minutes_document_id)
    REFERENCES public.documents (club_id, id),
  CONSTRAINT accounting_year_adoptions_report_fk FOREIGN KEY (club_id, audit_report_document_id)
    REFERENCES public.documents (club_id, id)
);
CREATE UNIQUE INDEX accounting_year_adoptions_current ON public.accounting_year_adoptions (fiscal_year_id)
  WHERE superseded_at IS NULL;
CREATE INDEX accounting_year_adoptions_year_idx ON public.accounting_year_adoptions (fiscal_year_id);
CREATE INDEX accounting_year_adoptions_event_idx ON public.accounting_year_adoptions (event_id)
  WHERE event_id IS NOT NULL;
CREATE INDEX accounting_year_adoptions_decision_idx ON public.accounting_year_adoptions (decision_id)
  WHERE decision_id IS NOT NULL;
CREATE INDEX accounting_year_adoptions_minutes_idx ON public.accounting_year_adoptions (minutes_document_id)
  WHERE minutes_document_id IS NOT NULL;
CREATE INDEX accounting_year_adoptions_report_idx ON public.accounting_year_adoptions (audit_report_document_id)
  WHERE audit_report_document_id IS NOT NULL;
CREATE INDEX accounting_year_adoptions_recorded_by_idx ON public.accounting_year_adoptions (recorded_by_person_id)
  WHERE recorded_by_person_id IS NOT NULL;

CREATE TABLE public.accounting_year_reopenings (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs(id),
  fiscal_year_id uuid NOT NULL,
  reason text NOT NULL CONSTRAINT accounting_year_reopenings_reason
    CHECK (char_length(btrim(reason)) BETWEEN 10 AND 2000),
  requested_by_person_id uuid REFERENCES public.people(id),
  -- The rule when asked (the setting may change meanwhile).
  required_signatures integer NOT NULL CONSTRAINT accounting_year_reopenings_required
    CHECK (required_signatures BETWEEN 2 AND 5),
  requires_auditor boolean NOT NULL,
  status text NOT NULL DEFAULT 'pending' CONSTRAINT accounting_year_reopenings_status
    CHECK (status IN ('pending', 'reopened', 'refused', 'withdrawn', 'expired')),
  expires_at timestamptz NOT NULL,
  decided_at timestamptz,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT accounting_year_reopenings_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT accounting_year_reopenings_year_fk FOREIGN KEY (club_id, fiscal_year_id)
    REFERENCES public.accounting_fiscal_years (club_id, id),
  CONSTRAINT accounting_year_reopenings_decided CHECK ((status = 'pending') = (decided_at IS NULL))
);
CREATE UNIQUE INDEX accounting_year_reopenings_pending ON public.accounting_year_reopenings (fiscal_year_id)
  WHERE status = 'pending';
CREATE INDEX accounting_year_reopenings_year_idx ON public.accounting_year_reopenings (fiscal_year_id, id);
CREATE INDEX accounting_year_reopenings_requested_by_idx ON public.accounting_year_reopenings (requested_by_person_id)
  WHERE requested_by_person_id IS NOT NULL;
-- The expiry task: pending requests by when they run out.
CREATE INDEX accounting_year_reopenings_expiry_idx ON public.accounting_year_reopenings (expires_at)
  WHERE status = 'pending';

CREATE TABLE public.accounting_year_reopening_signatures (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs(id),
  reopening_id uuid NOT NULL,
  signer_person_id uuid NOT NULL REFERENCES public.people(id),
  -- Why they sign: the role they hold in the club (an auditor counts for the auditor rule).
  role text NOT NULL CONSTRAINT accounting_year_reopening_signatures_role
    CHECK (role IN ('treasurer', 'chair', 'club_manager', 'auditor', 'board_member', 'other')),
  -- Set when they answer (ADR 0049's signing: level, provider, SHA-256 of the request).
  decision text CONSTRAINT accounting_year_reopening_signatures_decision CHECK (decision IN ('approve', 'refuse')),
  level text CONSTRAINT accounting_year_reopening_signatures_level CHECK (level IN ('simple')),
  provider text CONSTRAINT accounting_year_reopening_signatures_provider CHECK (char_length(provider) BETWEEN 1 AND 40),
  sha256 text CONSTRAINT accounting_year_reopening_signatures_sha256 CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  signed_at timestamptz,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT accounting_year_reopening_signatures_reopening_fk FOREIGN KEY (club_id, reopening_id)
    REFERENCES public.accounting_year_reopenings (club_id, id),
  CONSTRAINT accounting_year_reopening_signatures_unique UNIQUE (reopening_id, signer_person_id),
  CONSTRAINT accounting_year_reopening_signatures_signed CHECK (
    (signed_at IS NULL) = (decision IS NULL) AND (signed_at IS NULL) = (level IS NULL)
    AND (signed_at IS NULL) = (provider IS NULL) AND (signed_at IS NULL) = (sha256 IS NULL))
);
-- "Waiting for my signature".
CREATE INDEX accounting_year_reopening_signatures_signer_idx
  ON public.accounting_year_reopening_signatures (signer_person_id) WHERE signed_at IS NULL;
CREATE INDEX accounting_year_reopening_signatures_signer_all_idx
  ON public.accounting_year_reopening_signatures (signer_person_id);
--> statement-breakpoint

SELECT app.enable_tenant_rls('public.accounting_settings'), app.enable_updated_at('public.accounting_settings'),
  history.enable_history('public.accounting_settings');
SELECT app.enable_tenant_rls('public.accounting_fiscal_years'),
  app.enable_updated_at('public.accounting_fiscal_years'), history.enable_history('public.accounting_fiscal_years');
SELECT app.enable_tenant_rls('public.accounting_accounts'), app.enable_updated_at('public.accounting_accounts'),
  history.enable_history('public.accounting_accounts');
SELECT app.enable_tenant_rls('public.accounting_objects'), app.enable_updated_at('public.accounting_objects'),
  history.enable_history('public.accounting_objects');
SELECT app.enable_tenant_rls('public.accounting_opening_balances'),
  app.enable_updated_at('public.accounting_opening_balances'),
  history.enable_history('public.accounting_opening_balances');
SELECT app.enable_tenant_rls('public.accounting_series'), app.enable_updated_at('public.accounting_series'),
  history.enable_history('public.accounting_series');
SELECT app.enable_tenant_rls('public.accounting_vouchers'), app.enable_updated_at('public.accounting_vouchers'),
  history.enable_history('public.accounting_vouchers');
SELECT app.enable_tenant_rls('public.accounting_voucher_lines'),
  app.enable_updated_at('public.accounting_voucher_lines'), history.enable_history('public.accounting_voucher_lines');
SELECT app.enable_tenant_rls('public.accounting_voucher_attachments'),
  app.enable_updated_at('public.accounting_voucher_attachments'),
  history.enable_history('public.accounting_voucher_attachments');
SELECT app.enable_tenant_rls('public.accounting_year_adoptions'),
  app.enable_updated_at('public.accounting_year_adoptions'), history.enable_history('public.accounting_year_adoptions');
SELECT app.enable_tenant_rls('public.accounting_year_reopenings'),
  app.enable_updated_at('public.accounting_year_reopenings'), history.enable_history('public.accounting_year_reopenings');
SELECT app.enable_tenant_rls('public.accounting_year_reopening_signatures'),
  app.enable_updated_at('public.accounting_year_reopening_signatures'),
  history.enable_history('public.accounting_year_reopening_signatures');
-- Retention (accounting:retention) deletes whole years after the country pack's period.
GRANT SELECT, DELETE ON public.accounting_fiscal_years, public.accounting_opening_balances,
  public.accounting_series, public.accounting_vouchers, public.accounting_voucher_lines,
  public.accounting_voucher_attachments, public.accounting_year_adoptions, public.accounting_year_reopenings,
  public.accounting_year_reopening_signatures TO clubadmin_retention;
--> statement-breakpoint

-- A posted voucher is the accounting record: it never changes and is never
-- deleted, except by retention; a correction is a reversing voucher.
CREATE FUNCTION app.accounting_guard_voucher() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_year record;
  v_sum numeric;
  v_lines integer;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status = 'posted' AND current_user <> 'clubadmin_retention' THEN
      RAISE EXCEPTION 'voucher % is posted and kept', OLD.id USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = 'posted' THEN
    -- Only the people columns may change (merging duplicate people moves them).
    IF NEW.status IS DISTINCT FROM OLD.status OR NEW.number IS DISTINCT FROM OLD.number
      OR NEW.date IS DISTINCT FROM OLD.date OR NEW.text IS DISTINCT FROM OLD.text
      OR NEW.series_id IS DISTINCT FROM OLD.series_id OR NEW.fiscal_year_id IS DISTINCT FROM OLD.fiscal_year_id
      OR NEW.counterpart_name IS DISTINCT FROM OLD.counterpart_name
      OR NEW.source IS DISTINCT FROM OLD.source OR NEW.source_id IS DISTINCT FROM OLD.source_id
      OR NEW.reverses_voucher_id IS DISTINCT FROM OLD.reverses_voucher_id
      OR NEW.posted_at IS DISTINCT FROM OLD.posted_at THEN
      RAISE EXCEPTION 'voucher % is posted and locked', OLD.id USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.status = 'posted' THEN
    -- Posting (or inserting as posted): an open year, after the locked date, balanced.
    SELECT status, starts_on, ends_on, locked_through INTO v_year
    FROM public.accounting_fiscal_years WHERE id = NEW.fiscal_year_id;
    IF v_year.status <> 'open' THEN
      RAISE EXCEPTION 'fiscal year is not open' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.date < v_year.starts_on OR NEW.date > v_year.ends_on THEN
      RAISE EXCEPTION 'voucher date outside its fiscal year' USING ERRCODE = 'check_violation';
    END IF;
    IF v_year.locked_through IS NOT NULL AND NEW.date <= v_year.locked_through THEN
      RAISE EXCEPTION 'voucher date is in a locked period' USING ERRCODE = 'check_violation';
    END IF;
    SELECT coalesce(sum(amount_minor), 0), count(*) INTO v_sum, v_lines
    FROM public.accounting_voucher_lines WHERE voucher_id = NEW.id;
    IF v_lines < 2 OR v_sum <> 0 THEN
      RAISE EXCEPTION 'voucher % does not balance', NEW.id USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER accounting_vouchers_guard BEFORE INSERT OR UPDATE OR DELETE ON public.accounting_vouchers
  FOR EACH ROW EXECUTE FUNCTION app.accounting_guard_voucher();

-- The lines of a posted voucher never change.
CREATE FUNCTION app.accounting_guard_lines() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF current_user <> 'clubadmin_retention' AND EXISTS (
    SELECT 1 FROM public.accounting_vouchers v
    WHERE v.id = coalesce(NEW.voucher_id, OLD.voucher_id) AND v.status = 'posted') THEN
    RAISE EXCEPTION 'the lines of a posted voucher cannot be changed' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.voucher_id IS DISTINCT FROM OLD.voucher_id THEN
    RAISE EXCEPTION 'a line stays on its voucher' USING ERRCODE = 'check_violation';
  END IF;
  RETURN coalesce(NEW, OLD);
END
$$;
CREATE TRIGGER accounting_voucher_lines_guard BEFORE INSERT OR UPDATE OR DELETE ON public.accounting_voucher_lines
  FOR EACH ROW EXECUTE FUNCTION app.accounting_guard_lines();

-- A posted voucher's attachments can be added (a forgotten receipt), never removed.
CREATE FUNCTION app.accounting_guard_attachments() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF current_user <> 'clubadmin_retention' AND EXISTS (
    SELECT 1 FROM public.accounting_vouchers v WHERE v.id = OLD.voucher_id AND v.status = 'posted') THEN
    RAISE EXCEPTION 'the attachments of a posted voucher are kept' USING ERRCODE = 'check_violation';
  END IF;
  RETURN coalesce(NEW, OLD);
END
$$;
CREATE TRIGGER accounting_voucher_attachments_guard BEFORE UPDATE OR DELETE
  ON public.accounting_voucher_attachments
  FOR EACH ROW EXECUTE FUNCTION app.accounting_guard_attachments();

-- A signed reopening signature never changes (as document_signatures);
-- merging duplicate people may move the signer.
CREATE FUNCTION app.accounting_lock_reopening_signature() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF current_user <> 'clubadmin_retention' THEN
      RAISE EXCEPTION 'signature % is signed and kept', OLD.id USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF NEW.signed_at IS DISTINCT FROM OLD.signed_at OR NEW.sha256 IS DISTINCT FROM OLD.sha256
    OR NEW.decision IS DISTINCT FROM OLD.decision OR NEW.level IS DISTINCT FROM OLD.level
    OR NEW.reopening_id IS DISTINCT FROM OLD.reopening_id OR NEW.role IS DISTINCT FROM OLD.role THEN
    RAISE EXCEPTION 'signature % is signed and locked', OLD.id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER accounting_year_reopening_signatures_lock BEFORE UPDATE OR DELETE
  ON public.accounting_year_reopening_signatures
  FOR EACH ROW WHEN (OLD.signed_at IS NOT NULL)
  EXECUTE FUNCTION app.accounting_lock_reopening_signature();
--> statement-breakpoint

-- Exchange rates (global): the Riksbank's rate of a currency to SEK for a
-- date, from the banking day it was observed (the latest one on or before
-- the date). Written by the system (fetched outside the tenant's
-- transaction), read by everyone signed in.
CREATE TABLE public.exchange_rates (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  currency text NOT NULL CONSTRAINT exchange_rates_currency CHECK (currency ~ '^[A-Z]{3}$'),
  rate_date date NOT NULL,
  observed_on date NOT NULL,
  -- SEK per one unit of the currency.
  sek_per_unit numeric(20, 10) NOT NULL CONSTRAINT exchange_rates_rate CHECK (sek_per_unit > 0),
  source text NOT NULL CONSTRAINT exchange_rates_source CHECK (source IN ('riksbank')),
  fetched_at timestamptz DEFAULT now() NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT exchange_rates_unique UNIQUE (currency, rate_date),
  CONSTRAINT exchange_rates_observed CHECK (observed_on <= rate_date)
);
ALTER TABLE public.exchange_rates ENABLE ROW LEVEL SECURITY;
CREATE POLICY rates_read ON public.exchange_rates FOR SELECT
  USING (app.current_person_id() IS NOT NULL OR app.is_system() OR app.is_platform_operator());
CREATE POLICY rates_write ON public.exchange_rates FOR INSERT WITH CHECK (app.is_system());
CREATE POLICY rates_update ON public.exchange_rates FOR UPDATE USING (app.is_system()) WITH CHECK (app.is_system());
SELECT app.enable_updated_at('public.exchange_rates'), history.enable_history('public.exchange_rates');
--> statement-breakpoint

-- The built-in template (copied from 0067) with the accounting permissions.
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
    ('vice_chair', 'club', 'club.accounting.read'),
    ('board_member', 'club', 'club.accounting.read')
  ) AS t (template_key, scope, permission)
$$;
--> statement-breakpoint

INSERT INTO public.club_type_role_permissions (club_type_role_id, permission)
SELECT r.id, t.permission
FROM app.builtin_role_template() t
JOIN public.club_type_roles r ON r.scope = t.scope AND r.key = t.template_key
WHERE t.permission LIKE 'club.accounting.%'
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
      WHERE t.permission LIKE 'club.accounting.%'
      ON CONFLICT (role_id, permission) DO NOTHING
      RETURNING role_id)
    UPDATE public.roles SET version = version + 1
    WHERE club_id = v_club AND id IN (SELECT role_id FROM added);
  END LOOP;
  PERFORM set_config('app.club_id', '', true);
END
$$;
