-- Purchase claims, payout accounts and paying claims in batches (P3.9,
-- ADR 0048 as amended).
-- - `expense_claims` gains the kind `purchase`, club claims (no group),
--   receipts or an explanation, whether the group's cash desk is charged,
--   when and by whom it was paid, and its vouchers.
-- - `expense_claim_lines` gains purchase lines (date, cost category, VAT);
--   `expense_claim_receipts` are documents (ADR 0049) in the club's one
--   hidden receipt folder (`expense_settings`).
-- - `expense_payout_accounts`: a person's account for payouts in the club;
--   the number and the holder's name are encrypted with the club's key
--   (AAD: the row's ID). Record history redacts everything secret.
-- - `expense_payout_batches` (UB-1, UB-2, …) and `expense_payout_items`: a
--   claim is in at most one active batch (partial unique index) and never
--   in one made by its claimant (check).
-- - Team cash desks: a claim charged to a desk is an entry of the desk
--   (`claim_id`), and `owed_minor` is what a desk with its own account or
--   till owes the club for claims paid from the club's account.
-- - The posting roles `duty_buyouts` and `payer_credits` for clubs that
--   keep books already.
-- - Permission club.expenses.pay (treasurer).
-- Expand only: the previous release keeps working on this schema.

ALTER TABLE public.expense_claims DROP CONSTRAINT expense_claims_kind;
ALTER TABLE public.expense_claims ADD CONSTRAINT expense_claims_kind
  CHECK (kind IN ('mileage', 'purchase')) NOT VALID;
ALTER TABLE public.expense_claims VALIDATE CONSTRAINT expense_claims_kind;
ALTER TABLE public.expense_claims ALTER COLUMN group_id DROP NOT NULL;
ALTER TABLE public.expense_claims
  -- The attester's choice at approval: the group's cash desk bears the cost.
  ADD COLUMN charge_cash_desk boolean NOT NULL DEFAULT false,
  ADD COLUMN paid_on date,
  ADD COLUMN paid_by_person_id uuid REFERENCES public.people (id),
  -- Why and how it was paid outside a batch (by hand).
  ADD COLUMN paid_note text CONSTRAINT expense_claims_paid_note CHECK (char_length(paid_note) <= 200),
  -- The batch it is in (or was paid in); none once the batch is cancelled.
  ADD COLUMN payout_batch_id uuid,
  -- The voucher of the approval (accrual method) and, paid outside a batch, of the payment.
  ADD COLUMN voucher_id uuid,
  ADD COLUMN paid_voucher_id uuid,
  ADD COLUMN receipt_status text NOT NULL DEFAULT 'not_needed' CONSTRAINT expense_claims_receipt_status
    CHECK (receipt_status IN ('attached', 'explained', 'not_needed')),
  ADD COLUMN explanation text CONSTRAINT expense_claims_explanation CHECK (char_length(explanation) <= 1000),
  -- The app's key: a repeated submission returns the claim already made.
  ADD COLUMN idempotency_key uuid;
ALTER TABLE public.expense_claims
  ADD CONSTRAINT expense_claims_paid CHECK ((status = 'paid') = (paid_on IS NOT NULL)) NOT VALID,
  ADD CONSTRAINT expense_claims_not_paid_own CHECK (paid_by_person_id IS DISTINCT FROM claimant_person_id) NOT VALID,
  ADD CONSTRAINT expense_claims_mileage_group CHECK (kind <> 'mileage' OR group_id IS NOT NULL) NOT VALID,
  ADD CONSTRAINT expense_claims_purchase_receipt CHECK (kind <> 'purchase'
    OR receipt_status = 'attached' OR explanation IS NOT NULL) NOT VALID,
  ADD CONSTRAINT expense_claims_desk_group CHECK (NOT charge_cash_desk OR group_id IS NOT NULL) NOT VALID,
  ADD CONSTRAINT expense_claims_voucher_fk FOREIGN KEY (club_id, voucher_id)
    REFERENCES public.accounting_vouchers (club_id, id) NOT VALID,
  ADD CONSTRAINT expense_claims_paid_voucher_fk FOREIGN KEY (club_id, paid_voucher_id)
    REFERENCES public.accounting_vouchers (club_id, id) NOT VALID;
ALTER TABLE public.expense_claims VALIDATE CONSTRAINT expense_claims_paid;
ALTER TABLE public.expense_claims VALIDATE CONSTRAINT expense_claims_not_paid_own;
ALTER TABLE public.expense_claims VALIDATE CONSTRAINT expense_claims_mileage_group;
ALTER TABLE public.expense_claims VALIDATE CONSTRAINT expense_claims_purchase_receipt;
ALTER TABLE public.expense_claims VALIDATE CONSTRAINT expense_claims_desk_group;
ALTER TABLE public.expense_claims VALIDATE CONSTRAINT expense_claims_voucher_fk;
ALTER TABLE public.expense_claims VALIDATE CONSTRAINT expense_claims_paid_voucher_fk;
-- The batch's selection: approved claims in no batch, oldest decision first.
CREATE INDEX expense_claims_payable_idx ON public.expense_claims (club_id, decided_at, id)
  WHERE status IN ('approved', 'exported') AND payout_batch_id IS NULL;
-- A budget's outcome: the claims paid in a period (ADR 0076).
CREATE INDEX expense_claims_paid_on_idx ON public.expense_claims (club_id, paid_on) WHERE paid_on IS NOT NULL;
CREATE UNIQUE INDEX expense_claims_idempotency ON public.expense_claims (club_id, claimant_person_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE INDEX expense_claims_batch_idx ON public.expense_claims (payout_batch_id) WHERE payout_batch_id IS NOT NULL;
CREATE INDEX expense_claims_paid_by_idx ON public.expense_claims (paid_by_person_id) WHERE paid_by_person_id IS NOT NULL;
CREATE INDEX expense_claims_voucher_idx ON public.expense_claims (voucher_id) WHERE voucher_id IS NOT NULL;
CREATE INDEX expense_claims_paid_voucher_idx ON public.expense_claims (paid_voucher_id) WHERE paid_voucher_id IS NOT NULL;
--> statement-breakpoint

ALTER TABLE public.expense_claim_lines
  ADD COLUMN kind text NOT NULL DEFAULT 'drive' CONSTRAINT expense_claim_lines_kind CHECK (kind IN ('drive', 'purchase')),
  ADD COLUMN spent_on date,
  ADD COLUMN category_id uuid,
  -- VAT included in the amount, when the club accounts for VAT.
  ADD COLUMN vat_minor bigint NOT NULL DEFAULT 0
    CONSTRAINT expense_claim_lines_vat CHECK (vat_minor >= 0 AND vat_minor <= amount_minor);
ALTER TABLE public.expense_claim_lines ALTER COLUMN quantity DROP NOT NULL;
ALTER TABLE public.expense_claim_lines ALTER COLUMN unit_amount_minor DROP NOT NULL;
ALTER TABLE public.expense_claim_lines
  ADD CONSTRAINT expense_claim_lines_shape CHECK (
    (kind = 'drive' AND quantity IS NOT NULL AND unit_amount_minor IS NOT NULL AND category_id IS NULL)
    OR (kind = 'purchase' AND spent_on IS NOT NULL AND category_id IS NOT NULL AND amount_minor > 0)) NOT VALID,
  ADD CONSTRAINT expense_claim_lines_category_fk FOREIGN KEY (club_id, category_id)
    REFERENCES public.cash_desk_categories (club_id, id) NOT VALID;
ALTER TABLE public.expense_claim_lines VALIDATE CONSTRAINT expense_claim_lines_shape;
ALTER TABLE public.expense_claim_lines VALIDATE CONSTRAINT expense_claim_lines_category_fk;
CREATE INDEX expense_claim_lines_category_idx ON public.expense_claim_lines (category_id) WHERE category_id IS NOT NULL;
--> statement-breakpoint

CREATE TABLE public.expense_settings (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  -- The one hidden folder of the claims' receipts, created on first use.
  receipt_folder_id uuid,
  -- The next payout batch's number (UB-1, UB-2, …), taken under this row's lock.
  next_batch_number integer NOT NULL DEFAULT 1
    CONSTRAINT expense_settings_next_batch CHECK (next_batch_number >= 1),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT expense_settings_club_unique UNIQUE (club_id),
  CONSTRAINT expense_settings_folder_fk FOREIGN KEY (club_id, receipt_folder_id)
    REFERENCES public.document_folders (club_id, id)
);
CREATE INDEX expense_settings_folder_idx ON public.expense_settings (receipt_folder_id)
  WHERE receipt_folder_id IS NOT NULL;

CREATE TABLE public.expense_claim_receipts (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  claim_id uuid NOT NULL,
  document_id uuid NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT expense_claim_receipts_claim_fk FOREIGN KEY (club_id, claim_id)
    REFERENCES public.expense_claims (club_id, id) ON DELETE CASCADE,
  CONSTRAINT expense_claim_receipts_document_fk FOREIGN KEY (club_id, document_id)
    REFERENCES public.documents (club_id, id),
  CONSTRAINT expense_claim_receipts_unique UNIQUE (claim_id, document_id)
);
CREATE INDEX expense_claim_receipts_document_idx ON public.expense_claim_receipts (document_id);
--> statement-breakpoint

CREATE TABLE public.expense_payout_accounts (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  person_id uuid NOT NULL REFERENCES public.people (id),
  kind text NOT NULL CONSTRAINT expense_payout_accounts_kind
    CHECK (kind IN ('se_account', 'bankgiro', 'plusgiro', 'no_account', 'iban')),
  -- Sealed with the club's data key; the additional data is this row's ID.
  number_encrypted text NOT NULL,
  holder_encrypted text NOT NULL,
  last_digits text NOT NULL CONSTRAINT expense_payout_accounts_last_digits CHECK (last_digits ~ '^[0-9A-Z]{1,4}$'),
  -- A keyed hash of the kind and number (per club), to notice a changed account.
  fingerprint text NOT NULL CONSTRAINT expense_payout_accounts_fingerprint CHECK (char_length(fingerprint) BETWEEN 16 AND 128),
  changed_at timestamptz DEFAULT now() NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT expense_payout_accounts_person_unique UNIQUE (club_id, person_id)
);
CREATE INDEX expense_payout_accounts_person_idx ON public.expense_payout_accounts (person_id);
--> statement-breakpoint

CREATE TABLE public.expense_payout_batches (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  number integer NOT NULL CONSTRAINT expense_payout_batches_number CHECK (number >= 1),
  method text NOT NULL CONSTRAINT expense_payout_batches_method CHECK (method IN ('bank_file', 'manual', 'swish')),
  -- The payment plugin of a swish batch.
  provider text CONSTRAINT expense_payout_batches_provider CHECK (provider ~ '^[a-z]{2,}(\.[a-z0-9-]+)+$'),
  status text NOT NULL DEFAULT 'draft'
    CONSTRAINT expense_payout_batches_status CHECK (status IN ('draft', 'sent', 'paid', 'cancelled')),
  -- The day the bank is asked to pay.
  pay_on date NOT NULL,
  currency text NOT NULL CONSTRAINT expense_payout_batches_currency CHECK (currency ~ '^[A-Z]{3}$'),
  total_minor bigint NOT NULL CONSTRAINT expense_payout_batches_total CHECK (total_minor > 0),
  -- Payments (one per claimant), not claims.
  payment_count integer NOT NULL CONSTRAINT expense_payout_batches_count CHECK (payment_count >= 1),
  -- The payment file last downloaded (never stored).
  file_sha256 text CONSTRAINT expense_payout_batches_file CHECK (file_sha256 ~ '^[0-9a-f]{64}$'),
  sent_at timestamptz,
  paid_on date,
  cancelled_at timestamptz,
  cancel_reason text CONSTRAINT expense_payout_batches_cancel_reason CHECK (char_length(cancel_reason) <= 200),
  voucher_id uuid,
  idempotency_key uuid,
  created_by_person_id uuid REFERENCES public.people (id),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT expense_payout_batches_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT expense_payout_batches_number_unique UNIQUE (club_id, number),
  CONSTRAINT expense_payout_batches_voucher_fk FOREIGN KEY (club_id, voucher_id)
    REFERENCES public.accounting_vouchers (club_id, id),
  CONSTRAINT expense_payout_batches_provider_method CHECK ((method = 'swish') = (provider IS NOT NULL)),
  CONSTRAINT expense_payout_batches_paid CHECK ((status = 'paid') = (paid_on IS NOT NULL)),
  CONSTRAINT expense_payout_batches_cancelled CHECK ((status = 'cancelled') = (cancelled_at IS NOT NULL))
);
CREATE INDEX expense_payout_batches_club_idx ON public.expense_payout_batches (club_id, id);
CREATE INDEX expense_payout_batches_status_idx ON public.expense_payout_batches (club_id, status, id);
CREATE UNIQUE INDEX expense_payout_batches_idempotency ON public.expense_payout_batches (club_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE INDEX expense_payout_batches_created_by_idx ON public.expense_payout_batches (created_by_person_id)
  WHERE created_by_person_id IS NOT NULL;
CREATE INDEX expense_payout_batches_voucher_idx ON public.expense_payout_batches (voucher_id)
  WHERE voucher_id IS NOT NULL;

CREATE TABLE public.expense_payout_items (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  batch_id uuid NOT NULL,
  claim_id uuid NOT NULL,
  person_id uuid NOT NULL REFERENCES public.people (id),
  -- Who made the batch: never the claimant.
  created_by_person_id uuid REFERENCES public.people (id),
  -- One payment per claimant: the same ID on all their claims in the batch.
  payout_id uuid NOT NULL,
  amount_minor bigint NOT NULL CONSTRAINT expense_payout_items_amount CHECK (amount_minor > 0),
  -- The account as it was when the batch was made (none: paid by hand or Swish).
  last_digits text CONSTRAINT expense_payout_items_last_digits CHECK (last_digits ~ '^[0-9A-Z]{1,4}$'),
  fingerprint text CONSTRAINT expense_payout_items_fingerprint CHECK (char_length(fingerprint) BETWEEN 16 AND 128),
  provider_reference text CONSTRAINT expense_payout_items_reference CHECK (char_length(provider_reference) BETWEEN 1 AND 200),
  status text NOT NULL DEFAULT 'pending'
    CONSTRAINT expense_payout_items_status CHECK (status IN ('pending', 'paid', 'failed', 'cancelled')),
  error_code text CONSTRAINT expense_payout_items_error CHECK (error_code ~ '^[a-z][a-z0-9_.]{0,63}$'),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT expense_payout_items_batch_fk FOREIGN KEY (club_id, batch_id)
    REFERENCES public.expense_payout_batches (club_id, id),
  CONSTRAINT expense_payout_items_claim_fk FOREIGN KEY (club_id, claim_id)
    REFERENCES public.expense_claims (club_id, id),
  CONSTRAINT expense_payout_items_not_own CHECK (created_by_person_id IS DISTINCT FROM person_id)
);
-- A claim is paid once: in one batch that is neither cancelled nor failed.
CREATE UNIQUE INDEX expense_payout_items_claim_unique ON public.expense_payout_items (claim_id)
  WHERE status IN ('pending', 'paid');
CREATE INDEX expense_payout_items_batch_idx ON public.expense_payout_items (batch_id, id);
CREATE INDEX expense_payout_items_claim_idx ON public.expense_payout_items (claim_id);
CREATE INDEX expense_payout_items_person_idx ON public.expense_payout_items (person_id, id);
CREATE INDEX expense_payout_items_created_by_idx ON public.expense_payout_items (created_by_person_id)
  WHERE created_by_person_id IS NOT NULL;
ALTER TABLE public.expense_claims ADD CONSTRAINT expense_claims_batch_fk FOREIGN KEY (club_id, payout_batch_id)
  REFERENCES public.expense_payout_batches (club_id, id);
--> statement-breakpoint

SELECT app.enable_tenant_rls('public.expense_settings'), app.enable_updated_at('public.expense_settings'),
  history.enable_history('public.expense_settings');
SELECT app.enable_tenant_rls('public.expense_claim_receipts'), app.enable_updated_at('public.expense_claim_receipts'),
  history.enable_history('public.expense_claim_receipts');
SELECT app.enable_tenant_rls('public.expense_payout_accounts'), app.enable_updated_at('public.expense_payout_accounts'),
  history.enable_history('public.expense_payout_accounts',
    redact => ARRAY['number_encrypted', 'holder_encrypted', 'last_digits', 'fingerprint']);
SELECT app.enable_tenant_rls('public.expense_payout_batches'), app.enable_updated_at('public.expense_payout_batches'),
  history.enable_history('public.expense_payout_batches');
SELECT app.enable_tenant_rls('public.expense_payout_items'), app.enable_updated_at('public.expense_payout_items'),
  history.enable_history('public.expense_payout_items', redact => ARRAY['last_digits', 'fingerprint']);
-- The job that asks the provider about payouts under way finds them across clubs.
CREATE POLICY system_read ON public.expense_payout_batches FOR SELECT USING (app.is_system());
CREATE INDEX expense_payout_batches_provider_idx ON public.expense_payout_batches (sent_at)
  WHERE method = 'swish' AND status = 'sent';
-- Payout accounts of people who left the club (expenses:retention).
GRANT SELECT, DELETE ON public.expense_payout_accounts TO laganda_retention;
GRANT SELECT ON public.expense_payout_batches, public.expense_payout_items, public.expense_claim_receipts
  TO laganda_retention;
GRANT UPDATE (voucher_id) ON public.expense_payout_batches TO laganda_retention;
--> statement-breakpoint

-- Team cash desks: claims charged to a desk.
ALTER TABLE public.cash_desks ADD COLUMN owed_minor bigint NOT NULL DEFAULT 0
  CONSTRAINT cash_desks_owed CHECK (owed_minor >= 0);
ALTER TABLE public.cash_desk_entries ADD COLUMN claim_id uuid;
ALTER TABLE public.cash_desk_entries ADD CONSTRAINT cash_desk_entries_claim_fk FOREIGN KEY (club_id, claim_id)
  REFERENCES public.expense_claims (club_id, id) NOT VALID;
ALTER TABLE public.cash_desk_entries VALIDATE CONSTRAINT cash_desk_entries_claim_fk;
-- A claim is charged once per category (its lines' costs).
CREATE UNIQUE INDEX cash_desk_entries_claim_unique ON public.cash_desk_entries (claim_id, category_id)
  NULLS NOT DISTINCT WHERE claim_id IS NOT NULL AND reverses_entry_id IS NULL;
ALTER TABLE public.cash_desk_transfers
  -- What the desk owes the club for claims moved to the club's account.
  ADD COLUMN owed boolean NOT NULL DEFAULT false;
ALTER TABLE public.cash_desk_transfers ADD CONSTRAINT cash_desk_transfers_owed
  CHECK (NOT owed OR (NOT held AND from_desk_id IS NOT NULL AND to_desk_id IS NULL)) NOT VALID;
ALTER TABLE public.cash_desk_transfers VALIDATE CONSTRAINT cash_desk_transfers_owed;
--> statement-breakpoint

-- Receipt uploads (cash desks #38, claims): a retried upload with the same
-- key continues with the same document.
ALTER TABLE public.documents ADD COLUMN upload_key text
  CONSTRAINT documents_upload_key CHECK (char_length(upload_key) BETWEEN 1 AND 80);
CREATE UNIQUE INDEX documents_upload_key_unique ON public.documents (folder_id, created_by_person_id, upload_key)
  WHERE upload_key IS NOT NULL AND deleted_at IS NULL;
--> statement-breakpoint

-- "Mina utlägg" with the purchase claims (a new function: the previous
-- release reads app.my_expense_claims).
CREATE FUNCTION app.my_expense_claims_v2(p_cursor uuid, p_limit integer)
  RETURNS TABLE (club_id uuid, club_name text, claim_id uuid, kind text, group_id uuid,
    group_name text, activity_id uuid, amount_minor bigint, currency text, status text,
    routed_to_person_id uuid, decided_by_person_id uuid, decided_at timestamptz, reason text,
    created_at timestamptz, paid_on date, receipt_status text, explanation text,
    charge_cash_desk boolean, payout_batch_id uuid, lines jsonb, receipt_ids uuid[])
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_me uuid := app.current_person_id();
  v_prev text := coalesce(current_setting('app.club_id', true), '');
  v_club uuid;
BEGIN
  IF v_me IS NULL THEN
    RETURN;
  END IF;
  -- A guardian who is no member drives for their child's club: the wards' clubs too.
  FOREACH v_club IN ARRAY app.my_clubs_for(app.self_and_wards()) LOOP
    PERFORM set_config('app.club_id', v_club::text, true);
    RETURN QUERY
    SELECT c.club_id, (SELECT cl.name FROM public.clubs cl WHERE cl.id = c.club_id), c.id, c.kind,
      c.group_id, (SELECT g.name FROM public.groups g WHERE g.id = c.group_id), c.activity_id,
      c.amount_minor, c.currency, c.status, c.routed_to_person_id, c.decided_by_person_id,
      c.decided_at, c.reason, c.created_at, c.paid_on, c.receipt_status, c.explanation,
      c.charge_cash_desk, c.payout_batch_id,
      coalesce((SELECT jsonb_agg(jsonb_build_object('id', l.id, 'kind', l.kind, 'offer_id', l.offer_id,
          'description', l.description, 'quantity', l.quantity, 'spent_on', l.spent_on,
          'category_id', l.category_id, 'vat_minor', l.vat_minor,
          'category_names', (SELECT k.names FROM public.cash_desk_categories k WHERE k.id = l.category_id),
          'unit_amount_minor', l.unit_amount_minor, 'amount_minor', l.amount_minor) ORDER BY l.id)
        FROM public.expense_claim_lines l WHERE l.claim_id = c.id), '[]'),
      ARRAY(SELECT r.document_id FROM public.expense_claim_receipts r WHERE r.claim_id = c.id ORDER BY r.id)
    FROM public.expense_claims c
    WHERE c.claimant_person_id = v_me AND c.club_id = v_club
      AND (p_cursor IS NULL OR c.id < p_cursor)
    ORDER BY c.id DESC
    LIMIT p_limit;
  END LOOP;
  PERFORM set_config('app.club_id', v_prev, true);
END
$$;
REVOKE ALL ON FUNCTION app.my_expense_claims_v2(uuid, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.my_expense_claims_v2(uuid, integer) TO laganda_app;
--> statement-breakpoint

-- Clubs that keep books already get the accounts of the new posting roles
-- (new books get them from the country pack's chart): only on a chart from
-- the pack's template, and only where the number is free or of that kind.
DO $$
DECLARE
  v_club record;
  v_role record;
BEGIN
  FOR v_club IN SELECT id FROM public.clubs ORDER BY id LOOP
    PERFORM set_config('app.club_id', v_club.id::text, true);
    FOR v_role IN
      SELECT t.role, t.number, t.name, t.kind, t.vat_code
      FROM public.accounting_settings s
      JOIN (VALUES
        ('se.sports_club', 'duty_buyouts', '3060', 'Friköp av arbetspass', 'income', NULL::text),
        ('se.sports_club', 'payer_credits', '2420', 'Tillgodohavanden betalare', 'liability', NULL),
        ('no.sports_club', 'duty_buyouts', '3170', 'Frikjøp av dugnad', 'income', NULL),
        ('no.sports_club', 'payer_credits', '2980', 'Tilgodehavende betalere', 'liability', NULL)
      ) AS t (template, role, number, name, kind, vat_code) ON t.template = s.template
      WHERE s.club_id = v_club.id AND NOT s.posting_rules ? t.role
    LOOP
      INSERT INTO public.accounting_accounts (club_id, number, name, kind, vat_code)
      VALUES (v_club.id, v_role.number, v_role.name, v_role.kind, v_role.vat_code)
      ON CONFLICT (club_id, number) DO NOTHING;
      UPDATE public.accounting_settings s
      SET posting_rules = s.posting_rules || jsonb_build_object(v_role.role, v_role.number)
      WHERE s.club_id = v_club.id AND EXISTS (
        SELECT 1 FROM public.accounting_accounts a
        WHERE a.club_id = v_club.id AND a.number = v_role.number AND a.kind = v_role.kind AND a.active);
    END LOOP;
  END LOOP;
  PERFORM set_config('app.club_id', '', true);
END
$$;
--> statement-breakpoint

-- The new permission, added to the template as it is when this runs.
ALTER FUNCTION app.builtin_role_template() RENAME TO builtin_role_template_before_0111;
CREATE FUNCTION app.builtin_role_template()
  RETURNS TABLE (template_key text, scope text, permission text)
  LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT * FROM app.builtin_role_template_before_0111()
  UNION ALL
  SELECT * FROM (VALUES
    ('treasurer', 'club', 'club.expenses.pay')
  ) AS t (template_key, scope, permission)
$$;
--> statement-breakpoint

INSERT INTO public.club_type_role_permissions (club_type_role_id, permission)
SELECT r.id, t.permission
FROM app.builtin_role_template() t
JOIN public.club_type_roles r ON r.scope = t.scope AND r.key = t.template_key
WHERE t.permission = 'club.expenses.pay'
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
      WHERE t.permission = 'club.expenses.pay'
      ON CONFLICT (role_id, permission) DO NOTHING
      RETURNING role_id)
    UPDATE public.roles SET version = version + 1
    WHERE club_id = v_club AND id IN (SELECT DISTINCT role_id FROM added);
  END LOOP;
  PERFORM set_config('app.club_id', '', true);
END
$$;
--> statement-breakpoint

-- Erasing a person: also the treasurer's note on a claim paid by hand and the
-- payout accounts. The function as it is when this runs, changed where its
-- lines are: other migrations add to it too.
DO $patch$
DECLARE
  v_definition text := pg_get_functiondef('privacy.erase_person(uuid, text, boolean)'::regprocedure);
  v_old1 CONSTANT text := $old$  UPDATE public.expense_claims SET reason = NULL
  WHERE claimant_person_id = p_person_id AND reason IS NOT NULL;
  v_changed := v_changed OR FOUND;
$old$;
  v_new1 CONSTANT text := $new$  UPDATE public.expense_claims SET reason = NULL, paid_note = NULL
  WHERE claimant_person_id = p_person_id AND (reason IS NOT NULL OR paid_note IS NOT NULL);
  v_changed := v_changed OR FOUND;
$new$;
  v_old2 CONSTANT text := $old$v_claim_keys CONSTANT text[] := ARRAY['reason'];$old$;
  v_new2 CONSTANT text := $new$v_claim_keys CONSTANT text[] := ARRAY['reason', 'paid_note'];$new$;
  -- Where 0110 adds its lines; kept, so that later migrations find it too.
  v_before CONSTANT text := E'\n  -- "Download my data" requests (P1.8b)';
  v_accounts CONSTANT text := $new$
  -- Payout accounts (P3.9): a paid batch keeps only the last four digits and the fingerprint.
  DELETE FROM public.expense_payout_accounts WHERE person_id = p_person_id;
  v_changed := v_changed OR FOUND;
$new$;
BEGIN
  IF array_length(string_to_array(v_definition, v_old1), 1) <> 2
    OR array_length(string_to_array(v_definition, v_old2), 1) <> 2
    OR array_length(string_to_array(v_definition, v_before), 1) <> 2 THEN
    RAISE EXCEPTION 'privacy.erase_person() has changed: add the lines of this migration by hand';
  END IF;
  EXECUTE replace(replace(replace(v_definition, v_old1, v_new1), v_old2, v_new2),
    v_before, v_accounts || v_before);
END
$patch$;
--> statement-breakpoint

-- The same for a member who left (in the same way).
DO $patch$
DECLARE
  v_definition text := pg_get_functiondef('privacy.purge_former_member(uuid, uuid, boolean)'::regprocedure);
  v_old1 CONSTANT text := $old$  DELETE FROM public.badge_awards WHERE club_id = p_club_id AND person_id = p_person_id;
$old$;
  v_new1 CONSTANT text := $new$  DELETE FROM public.badge_awards WHERE club_id = p_club_id AND person_id = p_person_id;
  -- Their account for payouts (P3.9; the daily job normally took it before).
  DELETE FROM public.expense_payout_accounts WHERE club_id = p_club_id AND person_id = p_person_id;
$new$;
BEGIN
  IF array_length(string_to_array(v_definition, v_old1), 1) <> 2 THEN
    RAISE EXCEPTION 'privacy.purge_former_member() has changed: add the lines of this migration by hand';
  END IF;
  EXECUTE replace(v_definition, v_old1, v_new1);
END
$patch$;
