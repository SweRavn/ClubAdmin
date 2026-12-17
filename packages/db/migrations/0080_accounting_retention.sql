-- Retention of the club's books and team cash desks (issues #28 and #37,
-- ADR 0063 decision 12, ADR 0068): the worker's daily `accounting:retention`
-- (through the retention role, clubadmin_retention) tells those who read
-- the books 90 days before a fiscal year's retention ends, then deletes the
-- whole year; cash desk rows of the same period go too.
-- - `accounting_fiscal_years.purge_notice_sent_at`: the notice was sent
--   (once per year).
-- - `cash_desks.purged_minor`: the sum of the entries retention deleted, so
--   that a balance through a date (a reconciliation) stays right.
-- - `app.purge_fiscal_year(year)` and `app.purge_cash_desk(desk, through)`:
--   the only paths past the immutability triggers. Only the retention role
--   may run them (the API never connects as it); they set
--   `app.purge_fiscal_year` for their transaction, and the triggers let the
--   retention role delete a posted voucher, its lines and attachments only
--   while that year is being purged: a whole year, never a single voucher.
--   Rows outside the year that refer to its vouchers (a later year's
--   reversal, payments, fee invoices, cash desk entries kept with a later
--   reversal) lose the reference.
-- - Record history keeps the deleted rows for its own period (ADR 0017),
--   as for the other retention jobs.

ALTER TABLE public.accounting_fiscal_years ADD COLUMN purge_notice_sent_at timestamptz;
ALTER TABLE public.cash_desks ADD COLUMN purged_minor bigint NOT NULL DEFAULT 0;
-- The job's candidates: years by their end, across clubs (keyset by end and ID).
CREATE INDEX accounting_fiscal_years_ends_idx ON public.accounting_fiscal_years (ends_on, id);
--> statement-breakpoint

-- A posted voucher is never changed or deleted, except by retention: a whole
-- year at a time (app.purge_fiscal_year), and the reference of a later
-- year's reversal to a purged voucher is cleared.
CREATE OR REPLACE FUNCTION app.accounting_guard_voucher() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_year record;
  v_sum numeric;
  v_lines integer;
  v_purging boolean := current_user = 'clubadmin_retention'
    AND coalesce(current_setting('app.purge_fiscal_year', true), '') <> '';
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status = 'posted' AND NOT (v_purging
      AND current_setting('app.purge_fiscal_year', true) = OLD.fiscal_year_id::text) THEN
      RAISE EXCEPTION 'voucher % is posted and kept', OLD.id USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = 'posted' THEN
    -- Only the people columns may change (merging duplicate people moves
    -- them), and retention clears a reversal's reference to a purged voucher.
    IF NEW.status IS DISTINCT FROM OLD.status OR NEW.number IS DISTINCT FROM OLD.number
      OR NEW.date IS DISTINCT FROM OLD.date OR NEW.text IS DISTINCT FROM OLD.text
      OR NEW.series_id IS DISTINCT FROM OLD.series_id OR NEW.fiscal_year_id IS DISTINCT FROM OLD.fiscal_year_id
      OR NEW.counterpart_name IS DISTINCT FROM OLD.counterpart_name
      OR NEW.source IS DISTINCT FROM OLD.source OR NEW.source_id IS DISTINCT FROM OLD.source_id
      OR (NEW.reverses_voucher_id IS DISTINCT FROM OLD.reverses_voucher_id
        AND NOT (v_purging AND NEW.reverses_voucher_id IS NULL))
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

-- The lines of a posted voucher never change; retention deletes them with
-- their year only.
CREATE OR REPLACE FUNCTION app.accounting_guard_lines() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.accounting_vouchers v
    WHERE v.id = coalesce(NEW.voucher_id, OLD.voucher_id) AND v.status = 'posted'
      AND NOT (TG_OP = 'DELETE' AND current_user = 'clubadmin_retention'
        AND current_setting('app.purge_fiscal_year', true) = v.fiscal_year_id::text)) THEN
    RAISE EXCEPTION 'the lines of a posted voucher cannot be changed' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.voucher_id IS DISTINCT FROM OLD.voucher_id THEN
    RAISE EXCEPTION 'a line stays on its voucher' USING ERRCODE = 'check_violation';
  END IF;
  RETURN coalesce(NEW, OLD);
END
$$;

-- A posted voucher's attachments can be added (a forgotten receipt), never
-- removed; retention deletes them with their year only.
CREATE OR REPLACE FUNCTION app.accounting_guard_attachments() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.accounting_vouchers v WHERE v.id = OLD.voucher_id AND v.status = 'posted'
      AND NOT (TG_OP = 'DELETE' AND current_user = 'clubadmin_retention'
        AND current_setting('app.purge_fiscal_year', true) = v.fiscal_year_id::text)) THEN
    RAISE EXCEPTION 'the attachments of a posted voucher are kept' USING ERRCODE = 'check_violation';
  END IF;
  RETURN coalesce(NEW, OLD);
END
$$;

-- A signed reopening signature is deleted only with its year.
CREATE OR REPLACE FUNCTION app.accounting_lock_reopening_signature() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF NOT (current_user = 'clubadmin_retention' AND EXISTS (
      SELECT 1 FROM public.accounting_year_reopenings r
      WHERE r.id = OLD.reopening_id
        AND current_setting('app.purge_fiscal_year', true) = r.fiscal_year_id::text)) THEN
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

-- Cash desk entries: as in 0078; retention may also clear the voucher of
-- an entry it keeps (a later entry reverses it) when the voucher's year is
-- purged.
CREATE OR REPLACE FUNCTION app.cash_desk_entries_guard() RETURNS trigger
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
    OR (OLD.voucher_id IS NOT NULL AND NEW.voucher_id IS DISTINCT FROM OLD.voucher_id
      AND NOT (current_user = 'clubadmin_retention' AND NEW.voucher_id IS NULL))
    OR (OLD.explanation IS NOT NULL AND NEW.explanation IS DISTINCT FROM OLD.explanation) THEN
    RAISE EXCEPTION 'cash desk entry % cannot be changed', OLD.id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint

-- Deletes one fiscal year with everything in it. Returns the counts and the
-- documents that were attached to its vouchers (the job deletes those no
-- longer linked anywhere, ADR 0049). No pack keeps books for less than
-- five years, so a younger year is refused whatever the caller computed.
CREATE FUNCTION app.purge_fiscal_year(p_year uuid) RETURNS jsonb
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_year record;
  v_vouchers uuid[];
  v_documents uuid[];
  v_counts jsonb := '{}'::jsonb;
  v_n integer;
BEGIN
  IF current_user <> 'clubadmin_retention' THEN
    RAISE EXCEPTION 'only the retention job purges fiscal years' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT id, club_id, ends_on INTO v_year FROM public.accounting_fiscal_years WHERE id = p_year FOR UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  IF v_year.ends_on >= (current_date - interval '5 years')::date THEN
    RAISE EXCEPTION 'fiscal year % is inside every retention period', p_year USING ERRCODE = 'check_violation';
  END IF;
  PERFORM set_config('app.purge_fiscal_year', p_year::text, true);

  v_vouchers := ARRAY(SELECT id FROM public.accounting_vouchers WHERE fiscal_year_id = p_year);
  v_documents := ARRAY(SELECT DISTINCT document_id FROM public.accounting_voucher_attachments
    WHERE voucher_id = ANY (v_vouchers));
  -- References from outside the year (each by its voucher index).
  UPDATE public.accounting_vouchers SET reverses_voucher_id = NULL
  WHERE reverses_voucher_id = ANY (v_vouchers) AND fiscal_year_id <> p_year;
  UPDATE public.payment_requests SET voucher_id = NULL WHERE voucher_id = ANY (v_vouchers);
  UPDATE public.payments SET voucher_id = NULL WHERE voucher_id = ANY (v_vouchers);
  UPDATE public.payment_refunds SET voucher_id = NULL WHERE voucher_id = ANY (v_vouchers);
  UPDATE public.fee_invoices SET voucher_id = NULL WHERE voucher_id = ANY (v_vouchers);
  UPDATE public.fee_invoice_payments SET voucher_id = NULL WHERE voucher_id = ANY (v_vouchers);
  UPDATE public.fee_invoice_reminders SET voucher_id = NULL WHERE voucher_id = ANY (v_vouchers);
  UPDATE public.cash_desk_entries SET voucher_id = NULL WHERE voucher_id = ANY (v_vouchers);
  UPDATE public.cash_desk_transfers SET voucher_id = NULL WHERE voucher_id = ANY (v_vouchers);

  DELETE FROM public.accounting_voucher_attachments WHERE voucher_id = ANY (v_vouchers);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('attachments', v_n);
  DELETE FROM public.accounting_voucher_lines WHERE voucher_id = ANY (v_vouchers);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('lines', v_n);
  -- Reversals within the year refer to each other: one statement.
  DELETE FROM public.accounting_vouchers WHERE id = ANY (v_vouchers);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('vouchers', v_n);
  DELETE FROM public.accounting_series WHERE fiscal_year_id = p_year;
  DELETE FROM public.accounting_opening_balances WHERE fiscal_year_id = p_year;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('openingBalances', v_n);
  DELETE FROM public.accounting_year_adoptions WHERE fiscal_year_id = p_year;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('adoptions', v_n);
  DELETE FROM public.accounting_year_reopening_signatures s
  USING public.accounting_year_reopenings r
  WHERE s.reopening_id = r.id AND r.fiscal_year_id = p_year;
  DELETE FROM public.accounting_year_reopenings WHERE fiscal_year_id = p_year;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('reopenings', v_n);
  DELETE FROM public.accounting_fiscal_years WHERE id = p_year;
  RETURN v_counts || jsonb_build_object('documentIds', to_jsonb(v_documents));
END
$$;
REVOKE ALL ON FUNCTION app.purge_fiscal_year(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.purge_fiscal_year(uuid) TO clubadmin_retention;

-- Deletes a desk's rows dated through a date: entries (with their receipt
-- links), transfers with both their entries, reconciliations, and closed
-- or cancelled contributions with their shares once no entry refers to
-- them. An entry a later entry reverses stays with it, a transfer stays
-- while one of its entries stays; open contributions stay. A closed desk
-- with nothing left is deleted. The deleted entries' sum is kept on their
-- desks (purged_minor). Returns the counts and the receipts' documents.
CREATE FUNCTION app.purge_cash_desk(p_desk uuid, p_through date) RETURNS jsonb
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_desk record;
  v_entries uuid[];
  v_transfers uuid[];
  v_contributions uuid[];
  v_documents uuid[];
  v_size integer;
  v_counts jsonb := '{}'::jsonb;
  v_n integer;
  v_m integer;
BEGIN
  IF current_user <> 'clubadmin_retention' THEN
    RAISE EXCEPTION 'only the retention job purges cash desks' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_through >= (current_date - interval '5 years')::date THEN
    RAISE EXCEPTION 'cash desk rows through % are inside every retention period', p_through
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT id, club_id, status, closed_at INTO v_desk FROM public.cash_desks WHERE id = p_desk FOR UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  v_transfers := ARRAY(
    SELECT t.id FROM public.cash_desk_transfers t
    WHERE t.from_desk_id = p_desk AND t.transfer_date <= p_through
    UNION
    SELECT t.id FROM public.cash_desk_transfers t
    WHERE t.to_desk_id = p_desk AND t.transfer_date <= p_through);
  v_entries := ARRAY(
    SELECT e.id FROM public.cash_desk_entries e
    WHERE e.club_id = v_desk.club_id AND e.desk_id = p_desk AND e.entry_date <= p_through
    UNION
    SELECT e.id FROM public.cash_desk_entries e WHERE e.transfer_id = ANY (v_transfers));
  LOOP
    v_size := cardinality(v_entries) + cardinality(v_transfers);
    -- An entry a kept entry reverses stays (it goes with that entry).
    v_entries := ARRAY(
      SELECT x FROM unnest(v_entries) AS x
      WHERE NOT EXISTS (
        SELECT 1 FROM public.cash_desk_entries r
        WHERE r.reverses_entry_id = x AND r.id <> ALL (v_entries)));
    -- A transfer goes with all its entries, a transfer's entry with its transfer.
    v_transfers := ARRAY(
      SELECT t FROM unnest(v_transfers) AS t
      WHERE NOT EXISTS (
        SELECT 1 FROM public.cash_desk_entries e WHERE e.transfer_id = t AND e.id <> ALL (v_entries)));
    v_entries := ARRAY(
      SELECT e.id FROM public.cash_desk_entries e
      WHERE e.id = ANY (v_entries) AND (e.transfer_id IS NULL OR e.transfer_id = ANY (v_transfers)));
    EXIT WHEN cardinality(v_entries) + cardinality(v_transfers) = v_size;
  END LOOP;

  v_documents := ARRAY(SELECT DISTINCT document_id FROM public.cash_desk_entry_receipts
    WHERE entry_id = ANY (v_entries));
  UPDATE public.cash_desks d SET purged_minor = d.purged_minor + s.total
  FROM (SELECT desk_id, sum(amount_minor) AS total FROM public.cash_desk_entries
        WHERE id = ANY (v_entries) GROUP BY desk_id) s
  WHERE d.id = s.desk_id AND s.total <> 0;
  DELETE FROM public.cash_desk_entry_receipts WHERE entry_id = ANY (v_entries);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('receipts', v_n);
  -- Entries and transfers refer to each other: one statement.
  WITH t AS (DELETE FROM public.cash_desk_transfers WHERE id = ANY (v_transfers) RETURNING 1),
    e AS (DELETE FROM public.cash_desk_entries WHERE id = ANY (v_entries) RETURNING 1)
  SELECT (SELECT count(*) FROM t), (SELECT count(*) FROM e) INTO v_n, v_m;
  v_counts := v_counts || jsonb_build_object('transfers', v_n, 'entries', v_m);
  DELETE FROM public.cash_desk_reconciliations WHERE desk_id = p_desk AND through_date <= p_through;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('reconciliations', v_n);

  v_contributions := ARRAY(
    SELECT c.id FROM public.cash_desk_contributions c
    WHERE c.desk_id = p_desk AND c.status <> 'open' AND c.due_date <= p_through
      AND c.updated_at < (p_through + 1)::timestamptz
      AND NOT EXISTS (SELECT 1 FROM public.cash_desk_entries e WHERE e.contribution_id = c.id));
  DELETE FROM public.cash_desk_contribution_shares WHERE contribution_id = ANY (v_contributions);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('shares', v_n);
  DELETE FROM public.cash_desk_contributions WHERE id = ANY (v_contributions);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('contributions', v_n);

  -- A closed desk goes once nothing of it is left.
  IF v_desk.status = 'closed' AND v_desk.closed_at < (p_through + 1)::timestamptz
    AND NOT EXISTS (SELECT 1 FROM public.cash_desk_entries WHERE club_id = v_desk.club_id AND desk_id = p_desk)
    AND NOT EXISTS (SELECT 1 FROM public.cash_desk_contributions WHERE desk_id = p_desk)
    AND NOT EXISTS (SELECT 1 FROM public.cash_desk_contribution_shares WHERE desk_id = p_desk)
    AND NOT EXISTS (SELECT 1 FROM public.cash_desk_transfers WHERE from_desk_id = p_desk)
    AND NOT EXISTS (SELECT 1 FROM public.cash_desk_transfers WHERE to_desk_id = p_desk)
    AND NOT EXISTS (SELECT 1 FROM public.cash_desk_reconciliations WHERE desk_id = p_desk) THEN
    DELETE FROM public.cash_desks WHERE id = p_desk;
    v_counts := v_counts || jsonb_build_object('deskDeleted', true);
  ELSE
    v_counts := v_counts || jsonb_build_object('deskDeleted', false);
  END IF;
  RETURN v_counts || jsonb_build_object('documentIds', to_jsonb(v_documents));
END
$$;
REVOKE ALL ON FUNCTION app.purge_cash_desk(uuid, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.purge_cash_desk(uuid, date) TO clubadmin_retention;
--> statement-breakpoint

-- What the retention role needs beyond 0068 and 0078: clearing references
-- to purged vouchers, the notice mark, the purged sum and closed desks,
-- and marking receipts deleted (ADR 0049: rows kept, objects removed).
GRANT UPDATE (reverses_voucher_id) ON public.accounting_vouchers TO clubadmin_retention;
GRANT UPDATE (voucher_id) ON public.payment_requests, public.payments, public.payment_refunds,
  public.fee_invoices, public.fee_invoice_payments, public.fee_invoice_reminders,
  public.cash_desk_entries, public.cash_desk_transfers TO clubadmin_retention;
GRANT UPDATE (purge_notice_sent_at) ON public.accounting_fiscal_years TO clubadmin_retention;
GRANT UPDATE (purged_minor), DELETE ON public.cash_desks TO clubadmin_retention;
GRANT UPDATE (deleted_at) ON public.documents TO clubadmin_retention;
-- Publishing (the notice, deleted files) checks the idempotency key on conflict.
GRANT SELECT (idempotency_key) ON outbox.events TO clubadmin_retention;
