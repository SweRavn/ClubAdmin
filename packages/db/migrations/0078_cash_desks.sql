-- Team cash desks (P3.8, lagkassa): a group's money, kept in the club's
-- name and, where the club keeps them here, in its books.
-- - `cash_desks`: one per group (unique), where the money is (`holding`:
--   the club's account, an own account or a till), the asset account, the
--   running balance (`balance_minor`, changed only under the desk's row
--   lock with each entry, never summed), contributions held in the club's
--   account for the desk (`held_minor`), the entries' next number (L-1,
--   L-2, ...), the receipt folder (documents, ADR 0049), whether the
--   families see the summary, and the date reconciled through.
-- - `cash_desk_categories`: the club's income and cost categories (seeded
--   from the country pack), each with an account or a posting role and a
--   VAT code.
-- - `cash_desk_entries`: the ledger. Never edited or deleted (a trigger):
--   a mistake is reversed by a new entry. Only the voucher, the receipt
--   status (with its explanation), the people (merging) and updated_at
--   change; only the retention role deletes.
-- - `cash_desk_entry_receipts`: an entry's receipts (documents).
-- - `cash_desk_contributions` and `cash_desk_contribution_shares`: a
--   contribution (lagbidrag) asks each person for an amount through one
--   P3.6 payment request (purpose `cash_desk_contribution`).
-- - `cash_desk_transfers`: between desks or a desk and the club, two
--   entries and one voucher (or held money moved to the desk's account).
-- - `cash_desk_reconciliations`: a desk's balance through a date against
--   the bank statement or the counted cash.
-- - Permissions group.cash_desk.manage (team managers),
--   group.cash_desk.read (head coaches, team managers),
--   club.cash_desks.read (treasurer, chair, vice chair, auditor) and
--   club.cash_desks.manage (treasurer).

CREATE TABLE public.cash_desk_categories (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  kind text NOT NULL CONSTRAINT cash_desk_categories_kind CHECK (kind IN ('income', 'cost')),
  names jsonb NOT NULL CONSTRAINT cash_desk_categories_names CHECK (names ?& ARRAY['sv', 'en', 'nb']),
  account_number text CONSTRAINT cash_desk_categories_account CHECK (account_number ~ '^[0-9]{1,10}$'),
  posting_role text CONSTRAINT cash_desk_categories_role
    CHECK (posting_role IN ('cash_desk_income', 'cash_desk_contributions', 'cash_desk_costs')),
  vat_code text NOT NULL CONSTRAINT cash_desk_categories_vat CHECK (char_length(vat_code) BETWEEN 1 AND 40),
  active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  -- The country pack's default it was seeded from (e.g. income.sales).
  pack_key text CONSTRAINT cash_desk_categories_pack_key CHECK (char_length(pack_key) <= 40),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT cash_desk_categories_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT cash_desk_categories_target CHECK (account_number IS NOT NULL OR posting_role IS NOT NULL)
);
CREATE INDEX cash_desk_categories_club_idx ON public.cash_desk_categories (club_id, kind, sort_order, id);
CREATE UNIQUE INDEX cash_desk_categories_pack_unique ON public.cash_desk_categories (club_id, pack_key)
  WHERE pack_key IS NOT NULL;
--> statement-breakpoint

CREATE TABLE public.cash_desks (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  group_id uuid NOT NULL,
  name text NOT NULL CONSTRAINT cash_desks_name CHECK (char_length(btrim(name)) BETWEEN 1 AND 100),
  status text NOT NULL DEFAULT 'active' CONSTRAINT cash_desks_status CHECK (status IN ('active', 'closed')),
  holding text NOT NULL CONSTRAINT cash_desks_holding CHECK (holding IN ('club_account', 'own_account', 'cash')),
  asset_account_number text CONSTRAINT cash_desks_asset_account CHECK (asset_account_number ~ '^[0-9]{1,10}$'),
  currency text NOT NULL CONSTRAINT cash_desks_currency CHECK (currency ~ '^[A-Z]{3}$'),
  balance_minor bigint NOT NULL DEFAULT 0,
  held_minor bigint NOT NULL DEFAULT 0 CONSTRAINT cash_desks_held CHECK (held_minor >= 0),
  next_entry_number integer NOT NULL DEFAULT 1 CONSTRAINT cash_desks_next_number CHECK (next_entry_number >= 1),
  receipt_folder_id uuid,
  shares_summary boolean NOT NULL DEFAULT false,
  reconciled_through date,
  closed_at timestamptz,
  created_by_person_id uuid REFERENCES public.people (id),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT cash_desks_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT cash_desks_group_unique UNIQUE (group_id),
  CONSTRAINT cash_desks_group_fk FOREIGN KEY (club_id, group_id) REFERENCES public.groups (club_id, id),
  CONSTRAINT cash_desks_folder_fk FOREIGN KEY (club_id, receipt_folder_id)
    REFERENCES public.document_folders (club_id, id),
  CONSTRAINT cash_desks_closed CHECK ((status = 'closed') = (closed_at IS NOT NULL))
);
-- The overview: a club's desks (keyset by ID).
CREATE INDEX cash_desks_club_idx ON public.cash_desks (club_id, status, id);
CREATE INDEX cash_desks_folder_idx ON public.cash_desks (receipt_folder_id) WHERE receipt_folder_id IS NOT NULL;
CREATE INDEX cash_desks_created_by_idx ON public.cash_desks (created_by_person_id)
  WHERE created_by_person_id IS NOT NULL;
--> statement-breakpoint

CREATE TABLE public.cash_desk_contributions (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  desk_id uuid NOT NULL,
  title text NOT NULL CONSTRAINT cash_desk_contributions_title CHECK (char_length(btrim(title)) BETWEEN 1 AND 100),
  description text CONSTRAINT cash_desk_contributions_description CHECK (char_length(description) <= 1000),
  amount_minor integer NOT NULL CONSTRAINT cash_desk_contributions_amount CHECK (amount_minor > 0),
  currency text NOT NULL CONSTRAINT cash_desk_contributions_currency CHECK (currency ~ '^[A-Z]{3}$'),
  due_date date NOT NULL,
  status text NOT NULL DEFAULT 'open' CONSTRAINT cash_desk_contributions_status
    CHECK (status IN ('open', 'closed', 'cancelled')),
  -- The app's key: a repeated confirmation returns the contribution already made.
  idempotency_key uuid,
  last_reminded_on date,
  created_by_person_id uuid REFERENCES public.people (id),
  cancelled_at timestamptz,
  cancelled_by_person_id uuid REFERENCES public.people (id),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT cash_desk_contributions_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT cash_desk_contributions_desk_fk FOREIGN KEY (club_id, desk_id) REFERENCES public.cash_desks (club_id, id)
);
CREATE INDEX cash_desk_contributions_desk_idx ON public.cash_desk_contributions (desk_id, id DESC);
CREATE UNIQUE INDEX cash_desk_contributions_idempotency ON public.cash_desk_contributions (desk_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
-- The daily automation job: open contributions by due date.
CREATE INDEX cash_desk_contributions_due_idx ON public.cash_desk_contributions (club_id, due_date)
  WHERE status = 'open';
CREATE INDEX cash_desk_contributions_created_by_idx ON public.cash_desk_contributions (created_by_person_id)
  WHERE created_by_person_id IS NOT NULL;
CREATE INDEX cash_desk_contributions_cancelled_by_idx ON public.cash_desk_contributions (cancelled_by_person_id)
  WHERE cancelled_by_person_id IS NOT NULL;
--> statement-breakpoint

CREATE TABLE public.cash_desk_contribution_shares (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  contribution_id uuid NOT NULL,
  desk_id uuid NOT NULL,
  person_id uuid NOT NULL REFERENCES public.people (id),
  payment_request_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'open' CONSTRAINT cash_desk_contribution_shares_status
    CHECK (status IN ('open', 'paid', 'cancelled', 'refunded')),
  paid_at timestamptz,
  cancelled_at timestamptz,
  -- Only keepers and the treasurer see it (it may reveal hardship).
  cancellation_reason text CONSTRAINT cash_desk_contribution_shares_reason CHECK (char_length(cancellation_reason) <= 500),
  cancelled_by_person_id uuid REFERENCES public.people (id),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT cash_desk_contribution_shares_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT cash_desk_contribution_shares_contribution_fk FOREIGN KEY (club_id, contribution_id)
    REFERENCES public.cash_desk_contributions (club_id, id),
  CONSTRAINT cash_desk_contribution_shares_desk_fk FOREIGN KEY (club_id, desk_id)
    REFERENCES public.cash_desks (club_id, id),
  CONSTRAINT cash_desk_contribution_shares_request_fk FOREIGN KEY (club_id, payment_request_id)
    REFERENCES public.payment_requests (club_id, id),
  CONSTRAINT cash_desk_contribution_shares_person_unique UNIQUE (contribution_id, person_id),
  CONSTRAINT cash_desk_contribution_shares_request_unique UNIQUE (payment_request_id)
);
CREATE INDEX cash_desk_contribution_shares_contribution_idx
  ON public.cash_desk_contribution_shares (contribution_id, status, id);
CREATE INDEX cash_desk_contribution_shares_person_idx ON public.cash_desk_contribution_shares (person_id, status);
CREATE INDEX cash_desk_contribution_shares_desk_idx ON public.cash_desk_contribution_shares (desk_id, status);
CREATE INDEX cash_desk_contribution_shares_cancelled_by_idx
  ON public.cash_desk_contribution_shares (cancelled_by_person_id) WHERE cancelled_by_person_id IS NOT NULL;
--> statement-breakpoint

CREATE TABLE public.cash_desk_transfers (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  -- Null: the club.
  from_desk_id uuid,
  to_desk_id uuid,
  amount_minor integer NOT NULL CONSTRAINT cash_desk_transfers_amount CHECK (amount_minor > 0),
  currency text NOT NULL CONSTRAINT cash_desk_transfers_currency CHECK (currency ~ '^[A-Z]{3}$'),
  transfer_date date NOT NULL,
  text text NOT NULL CONSTRAINT cash_desk_transfers_text CHECK (char_length(btrim(text)) BETWEEN 1 AND 200),
  -- Contributions held in the club's account moved to the desk's own account or till.
  held boolean NOT NULL DEFAULT false,
  from_entry_id uuid,
  to_entry_id uuid,
  voucher_id uuid,
  by_person_id uuid REFERENCES public.people (id),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT cash_desk_transfers_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT cash_desk_transfers_from_fk FOREIGN KEY (club_id, from_desk_id) REFERENCES public.cash_desks (club_id, id),
  CONSTRAINT cash_desk_transfers_to_fk FOREIGN KEY (club_id, to_desk_id) REFERENCES public.cash_desks (club_id, id),
  CONSTRAINT cash_desk_transfers_voucher_fk FOREIGN KEY (club_id, voucher_id)
    REFERENCES public.accounting_vouchers (club_id, id),
  CONSTRAINT cash_desk_transfers_sides CHECK (
    (from_desk_id IS NOT NULL OR to_desk_id IS NOT NULL) AND from_desk_id IS DISTINCT FROM to_desk_id),
  CONSTRAINT cash_desk_transfers_held CHECK (NOT held OR (from_desk_id IS NULL AND to_desk_id IS NOT NULL))
);
CREATE INDEX cash_desk_transfers_from_idx ON public.cash_desk_transfers (from_desk_id, id) WHERE from_desk_id IS NOT NULL;
CREATE INDEX cash_desk_transfers_to_idx ON public.cash_desk_transfers (to_desk_id, id) WHERE to_desk_id IS NOT NULL;
CREATE INDEX cash_desk_transfers_voucher_idx ON public.cash_desk_transfers (voucher_id) WHERE voucher_id IS NOT NULL;
CREATE INDEX cash_desk_transfers_by_idx ON public.cash_desk_transfers (by_person_id) WHERE by_person_id IS NOT NULL;
--> statement-breakpoint

CREATE TABLE public.cash_desk_entries (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  desk_id uuid NOT NULL,
  -- L-1, L-2, ... per desk (written on the receipt).
  number integer NOT NULL CONSTRAINT cash_desk_entries_number CHECK (number >= 1),
  entry_date date NOT NULL,
  kind text NOT NULL CONSTRAINT cash_desk_entries_kind
    CHECK (kind IN ('deposit', 'cost', 'contribution', 'transfer_in', 'transfer_out', 'opening', 'reversal')),
  -- Signed: money in positive, out negative.
  amount_minor integer NOT NULL,
  currency text NOT NULL CONSTRAINT cash_desk_entries_currency CHECK (currency ~ '^[A-Z]{3}$'),
  category_id uuid,
  text text NOT NULL CONSTRAINT cash_desk_entries_text CHECK (char_length(btrim(text)) BETWEEN 1 AND 200),
  -- An outside party (a shop, a cup organiser), never a member.
  payee text CONSTRAINT cash_desk_entries_payee CHECK (char_length(payee) <= 100),
  -- A contribution's person (shown through the presenter).
  person_id uuid REFERENCES public.people (id),
  contribution_id uuid,
  share_id uuid,
  payment_id uuid,
  refund_id uuid,
  transfer_id uuid,
  reverses_entry_id uuid,
  reversal_reason text CONSTRAINT cash_desk_entries_reversal_reason CHECK (char_length(reversal_reason) <= 200),
  receipt_status text NOT NULL CONSTRAINT cash_desk_entries_receipt_status
    CHECK (receipt_status IN ('attached', 'explained', 'not_needed', 'missing')),
  explanation text CONSTRAINT cash_desk_entries_explanation CHECK (char_length(explanation) <= 1000),
  voucher_id uuid,
  idempotency_key uuid,
  recorded_by_person_id uuid REFERENCES public.people (id),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT cash_desk_entries_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT cash_desk_entries_desk_fk FOREIGN KEY (club_id, desk_id) REFERENCES public.cash_desks (club_id, id),
  CONSTRAINT cash_desk_entries_category_fk FOREIGN KEY (club_id, category_id)
    REFERENCES public.cash_desk_categories (club_id, id),
  CONSTRAINT cash_desk_entries_contribution_fk FOREIGN KEY (club_id, contribution_id)
    REFERENCES public.cash_desk_contributions (club_id, id),
  CONSTRAINT cash_desk_entries_share_fk FOREIGN KEY (club_id, share_id)
    REFERENCES public.cash_desk_contribution_shares (club_id, id),
  CONSTRAINT cash_desk_entries_payment_fk FOREIGN KEY (club_id, payment_id) REFERENCES public.payments (club_id, id),
  CONSTRAINT cash_desk_entries_refund_fk FOREIGN KEY (club_id, refund_id)
    REFERENCES public.payment_refunds (club_id, id),
  CONSTRAINT cash_desk_entries_transfer_fk FOREIGN KEY (club_id, transfer_id)
    REFERENCES public.cash_desk_transfers (club_id, id),
  CONSTRAINT cash_desk_entries_reverses_fk FOREIGN KEY (club_id, reverses_entry_id)
    REFERENCES public.cash_desk_entries (club_id, id),
  CONSTRAINT cash_desk_entries_voucher_fk FOREIGN KEY (club_id, voucher_id)
    REFERENCES public.accounting_vouchers (club_id, id),
  CONSTRAINT cash_desk_entries_number_unique UNIQUE (desk_id, number),
  CONSTRAINT cash_desk_entries_sign CHECK (
    (kind IN ('deposit', 'contribution', 'transfer_in') AND amount_minor > 0)
    OR (kind IN ('cost', 'transfer_out') AND amount_minor < 0)
    OR (kind IN ('opening', 'reversal'))),
  CONSTRAINT cash_desk_entries_reversal CHECK ((kind = 'reversal') = (reverses_entry_id IS NOT NULL))
);
-- The ledger: a desk's entries by date (keyset), and the period's totals. The
-- club leads so that the tenant policy is an index condition too (otherwise
-- the planner ANDs the club's whole (club_id, id) index into a desk's scan).
CREATE INDEX cash_desk_entries_desk_idx ON public.cash_desk_entries (club_id, desk_id, entry_date DESC, id DESC);
-- The overview's costs without a receipt or an explanation.
CREATE INDEX cash_desk_entries_missing_idx ON public.cash_desk_entries (club_id, desk_id, id)
  WHERE receipt_status = 'missing';
-- An entry is reversed once; a refund may reverse a paid contribution in parts.
CREATE UNIQUE INDEX cash_desk_entries_reverses_unique ON public.cash_desk_entries (reverses_entry_id)
  WHERE reverses_entry_id IS NOT NULL AND refund_id IS NULL;
CREATE INDEX cash_desk_entries_reverses_idx ON public.cash_desk_entries (reverses_entry_id)
  WHERE reverses_entry_id IS NOT NULL;
CREATE UNIQUE INDEX cash_desk_entries_idempotency ON public.cash_desk_entries (desk_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
-- A provider's payment and each refund are recorded once.
CREATE UNIQUE INDEX cash_desk_entries_payment_unique ON public.cash_desk_entries (payment_id)
  WHERE payment_id IS NOT NULL AND refund_id IS NULL;
CREATE UNIQUE INDEX cash_desk_entries_refund_unique ON public.cash_desk_entries (refund_id)
  WHERE refund_id IS NOT NULL;
CREATE INDEX cash_desk_entries_category_idx ON public.cash_desk_entries (category_id) WHERE category_id IS NOT NULL;
CREATE INDEX cash_desk_entries_person_idx ON public.cash_desk_entries (person_id) WHERE person_id IS NOT NULL;
CREATE INDEX cash_desk_entries_contribution_idx ON public.cash_desk_entries (contribution_id)
  WHERE contribution_id IS NOT NULL;
CREATE INDEX cash_desk_entries_share_idx ON public.cash_desk_entries (share_id) WHERE share_id IS NOT NULL;
CREATE INDEX cash_desk_entries_transfer_idx ON public.cash_desk_entries (transfer_id) WHERE transfer_id IS NOT NULL;
CREATE INDEX cash_desk_entries_voucher_idx ON public.cash_desk_entries (voucher_id) WHERE voucher_id IS NOT NULL;
CREATE INDEX cash_desk_entries_recorded_by_idx ON public.cash_desk_entries (recorded_by_person_id, desk_id, entry_date)
  WHERE recorded_by_person_id IS NOT NULL;
--> statement-breakpoint

ALTER TABLE public.cash_desk_transfers
  ADD CONSTRAINT cash_desk_transfers_from_entry_fk FOREIGN KEY (club_id, from_entry_id)
    REFERENCES public.cash_desk_entries (club_id, id),
  ADD CONSTRAINT cash_desk_transfers_to_entry_fk FOREIGN KEY (club_id, to_entry_id)
    REFERENCES public.cash_desk_entries (club_id, id);
CREATE INDEX cash_desk_transfers_from_entry_idx ON public.cash_desk_transfers (from_entry_id)
  WHERE from_entry_id IS NOT NULL;
CREATE INDEX cash_desk_transfers_to_entry_idx ON public.cash_desk_transfers (to_entry_id)
  WHERE to_entry_id IS NOT NULL;
--> statement-breakpoint

CREATE TABLE public.cash_desk_entry_receipts (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  entry_id uuid NOT NULL,
  document_id uuid NOT NULL,
  added_by_person_id uuid REFERENCES public.people (id),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT cash_desk_entry_receipts_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT cash_desk_entry_receipts_entry_fk FOREIGN KEY (club_id, entry_id)
    REFERENCES public.cash_desk_entries (club_id, id),
  CONSTRAINT cash_desk_entry_receipts_document_fk FOREIGN KEY (club_id, document_id)
    REFERENCES public.documents (club_id, id),
  CONSTRAINT cash_desk_entry_receipts_unique UNIQUE (entry_id, document_id)
);
CREATE INDEX cash_desk_entry_receipts_document_idx ON public.cash_desk_entry_receipts (document_id);
CREATE INDEX cash_desk_entry_receipts_added_by_idx ON public.cash_desk_entry_receipts (added_by_person_id)
  WHERE added_by_person_id IS NOT NULL;
--> statement-breakpoint

CREATE TABLE public.cash_desk_reconciliations (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  desk_id uuid NOT NULL,
  through_date date NOT NULL,
  -- The bank statement's balance or the counted cash on that date.
  statement_minor bigint NOT NULL,
  desk_balance_minor bigint NOT NULL,
  difference_minor bigint NOT NULL,
  note text CONSTRAINT cash_desk_reconciliations_note CHECK (char_length(note) <= 1000),
  by_person_id uuid REFERENCES public.people (id),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT cash_desk_reconciliations_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT cash_desk_reconciliations_desk_fk FOREIGN KEY (club_id, desk_id) REFERENCES public.cash_desks (club_id, id)
);
CREATE INDEX cash_desk_reconciliations_desk_idx ON public.cash_desk_reconciliations (desk_id, through_date DESC, id DESC);
CREATE INDEX cash_desk_reconciliations_by_idx ON public.cash_desk_reconciliations (by_person_id)
  WHERE by_person_id IS NOT NULL;
--> statement-breakpoint

SELECT app.enable_tenant_rls('public.cash_desk_categories'), app.enable_updated_at('public.cash_desk_categories'),
  history.enable_history('public.cash_desk_categories');
SELECT app.enable_tenant_rls('public.cash_desks'), app.enable_updated_at('public.cash_desks'),
  history.enable_history('public.cash_desks');
SELECT app.enable_tenant_rls('public.cash_desk_contributions'), app.enable_updated_at('public.cash_desk_contributions'),
  history.enable_history('public.cash_desk_contributions');
SELECT app.enable_tenant_rls('public.cash_desk_contribution_shares'),
  app.enable_updated_at('public.cash_desk_contribution_shares'),
  history.enable_history('public.cash_desk_contribution_shares');
SELECT app.enable_tenant_rls('public.cash_desk_transfers'), app.enable_updated_at('public.cash_desk_transfers'),
  history.enable_history('public.cash_desk_transfers');
SELECT app.enable_tenant_rls('public.cash_desk_entries'), app.enable_updated_at('public.cash_desk_entries'),
  history.enable_history('public.cash_desk_entries');
SELECT app.enable_tenant_rls('public.cash_desk_entry_receipts'), app.enable_updated_at('public.cash_desk_entry_receipts'),
  history.enable_history('public.cash_desk_entry_receipts');
SELECT app.enable_tenant_rls('public.cash_desk_reconciliations'),
  app.enable_updated_at('public.cash_desk_reconciliations'),
  history.enable_history('public.cash_desk_reconciliations');
--> statement-breakpoint

-- Entries are never edited or deleted: only the voucher (posting after the
-- entry), the receipt status with its explanation (a receipt added later),
-- the people (merging duplicates) and updated_at change; only the
-- retention role deletes.
CREATE FUNCTION app.cash_desk_entries_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF current_user <> 'clubadmin_retention' THEN
      RAISE EXCEPTION 'cash desk entry % is kept', OLD.id USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF NEW.club_id IS DISTINCT FROM OLD.club_id OR NEW.desk_id IS DISTINCT FROM OLD.desk_id
    OR NEW.number IS DISTINCT FROM OLD.number OR NEW.entry_date IS DISTINCT FROM OLD.entry_date
    OR NEW.kind IS DISTINCT FROM OLD.kind OR NEW.amount_minor IS DISTINCT FROM OLD.amount_minor
    OR NEW.currency IS DISTINCT FROM OLD.currency OR NEW.category_id IS DISTINCT FROM OLD.category_id
    OR NEW.text IS DISTINCT FROM OLD.text OR NEW.payee IS DISTINCT FROM OLD.payee
    OR NEW.contribution_id IS DISTINCT FROM OLD.contribution_id OR NEW.share_id IS DISTINCT FROM OLD.share_id
    OR NEW.payment_id IS DISTINCT FROM OLD.payment_id OR NEW.refund_id IS DISTINCT FROM OLD.refund_id
    OR NEW.transfer_id IS DISTINCT FROM OLD.transfer_id
    OR NEW.reverses_entry_id IS DISTINCT FROM OLD.reverses_entry_id
    OR NEW.reversal_reason IS DISTINCT FROM OLD.reversal_reason
    OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
    OR (OLD.voucher_id IS NOT NULL AND NEW.voucher_id IS DISTINCT FROM OLD.voucher_id)
    OR (OLD.explanation IS NOT NULL AND NEW.explanation IS DISTINCT FROM OLD.explanation) THEN
    RAISE EXCEPTION 'cash desk entry % cannot be changed', OLD.id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER cash_desk_entries_guard BEFORE UPDATE OR DELETE ON public.cash_desk_entries
  FOR EACH ROW EXECUTE FUNCTION app.cash_desk_entries_guard();
--> statement-breakpoint

-- Retention: the records, by the country pack's accounting rules.
GRANT SELECT, DELETE ON public.cash_desk_entries, public.cash_desk_entry_receipts,
  public.cash_desk_transfers, public.cash_desk_reconciliations, public.cash_desk_contribution_shares,
  public.cash_desk_contributions TO clubadmin_retention;
--> statement-breakpoint

-- New purposes: contributions are payment requests; receipts are documents.
ALTER TABLE public.payment_requests DROP CONSTRAINT payment_requests_purpose;
ALTER TABLE public.payment_requests ADD CONSTRAINT payment_requests_purpose
  CHECK (purpose IN ('event_registration', 'invoice', 'cash_desk_contribution')) NOT VALID;
ALTER TABLE public.payment_requests VALIDATE CONSTRAINT payment_requests_purpose;
ALTER TABLE public.document_folders DROP CONSTRAINT document_folders_purpose;
ALTER TABLE public.document_folders ADD CONSTRAINT document_folders_purpose
  CHECK (purpose IN ('files', 'notices', 'series', 'receipts')) NOT VALID;
ALTER TABLE public.document_folders VALIDATE CONSTRAINT document_folders_purpose;
--> statement-breakpoint

-- Automations (P3.18): a contribution's share as a run's subject, and the
-- date trigger cash_desk.contribution_due in the daily job's index.
ALTER TABLE public.automation_runs DROP CONSTRAINT automation_runs_subject_type;
ALTER TABLE public.automation_runs ADD CONSTRAINT automation_runs_subject_type
  CHECK (subject_type IN ('person', 'payment', 'invoice', 'cash_desk_contribution', 'claim', 'event',
    'activity', 'document', 'club')) NOT VALID;
ALTER TABLE public.automation_runs VALIDATE CONSTRAINT automation_runs_subject_type;
DROP INDEX public.automation_installations_timed_idx;
CREATE INDEX automation_installations_timed_idx ON public.automation_installations (trigger_key, club_id)
  WHERE enabled AND (trigger_key LIKE 'schedule.%'
    OR trigger_key IN ('invoice.overdue', 'background_check.expires', 'cash_desk.contribution_due'));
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
    ('team_manager', 'group', 'group.fees.read'),
    ('club_manager', 'club', 'club.automations.manage'),
    ('club_manager', 'club', 'club.watches.read'),
    ('chair', 'club', 'club.watches.read'),
    ('vice_chair', 'club', 'club.watches.read'),
    ('secretary', 'club', 'club.watches.read'),
    ('treasurer', 'club', 'club.watches.read'),
    ('board_member', 'club', 'club.watches.read'),
    ('deputy_board_member', 'club', 'club.watches.read'),
    ('communications', 'club', 'club.watches.read'),
    ('club_manager', 'club', 'club.watches.manage'),
    ('chair', 'club', 'club.watches.manage'),
    ('secretary', 'club', 'club.watches.manage'),
    ('communications', 'club', 'club.watches.manage'),
    ('team_manager', 'group', 'group.cash_desk.manage'),
    ('team_manager', 'group', 'group.cash_desk.read'),
    ('head_coach', 'group', 'group.cash_desk.read'),
    ('treasurer', 'club', 'club.cash_desks.read'),
    ('treasurer', 'club', 'club.cash_desks.manage'),
    ('chair', 'club', 'club.cash_desks.read'),
    ('vice_chair', 'club', 'club.cash_desks.read'),
    ('auditor', 'club', 'club.cash_desks.read')
  ) AS t (template_key, scope, permission)
$$;--> statement-breakpoint

INSERT INTO public.club_type_role_permissions (club_type_role_id, permission)
SELECT r.id, t.permission
FROM app.builtin_role_template() t
JOIN public.club_type_roles r ON r.scope = t.scope AND r.key = t.template_key
WHERE t.permission IN ('group.cash_desk.manage', 'group.cash_desk.read', 'club.cash_desks.read',
  'club.cash_desks.manage')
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
      WHERE t.permission IN ('group.cash_desk.manage', 'group.cash_desk.read', 'club.cash_desks.read',
        'club.cash_desks.manage')
      ON CONFLICT (role_id, permission) DO NOTHING
      RETURNING role_id)
    UPDATE public.roles SET version = version + 1
    WHERE club_id = v_club AND id IN (SELECT DISTINCT role_id FROM added);
  END LOOP;
  PERFORM set_config('app.club_id', '', true);
END
$$;
