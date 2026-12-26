-- An expense claim's project, and a cost centre other than its group's
-- (ADR 0048, amendment 2026-12-26): both are the claim's, not a line's, and
-- its postings carry them. Without a cost centre here the group's is used, as
-- before. That a project is a project and a cost centre a cost centre is
-- checked by the service, as for voucher lines. Validated apart from being
-- added, so claims stay writable meanwhile.

ALTER TABLE public.expense_claims
  ADD COLUMN project_id uuid,
  ADD COLUMN cost_centre_id uuid;
ALTER TABLE public.expense_claims
  ADD CONSTRAINT expense_claims_project_fk FOREIGN KEY (club_id, project_id)
    REFERENCES public.accounting_objects (club_id, id) NOT VALID,
  ADD CONSTRAINT expense_claims_cost_centre_fk FOREIGN KEY (club_id, cost_centre_id)
    REFERENCES public.accounting_objects (club_id, id) NOT VALID;
--> statement-breakpoint
ALTER TABLE public.expense_claims VALIDATE CONSTRAINT expense_claims_project_fk;
--> statement-breakpoint
ALTER TABLE public.expense_claims VALIDATE CONSTRAINT expense_claims_cost_centre_fk;
--> statement-breakpoint
-- The list of claims of one project; most claims have none.
CREATE INDEX expense_claims_project_idx ON public.expense_claims (project_id, status, id)
  WHERE project_id IS NOT NULL;
--> statement-breakpoint

-- A cash desk entry's project (ADR 0068, amendment 2026-12-26); its cost
-- centre is always the desk's group's. Written once, as the rest of an entry.
ALTER TABLE public.cash_desk_entries ADD COLUMN project_id uuid;
ALTER TABLE public.cash_desk_entries
  ADD CONSTRAINT cash_desk_entries_project_fk FOREIGN KEY (club_id, project_id)
    REFERENCES public.accounting_objects (club_id, id) NOT VALID;
--> statement-breakpoint
ALTER TABLE public.cash_desk_entries VALIDATE CONSTRAINT cash_desk_entries_project_fk;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.cash_desk_entries_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF current_user <> 'laganda_retention' THEN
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
    OR NEW.project_id IS DISTINCT FROM OLD.project_id
    OR NEW.reverses_entry_id IS DISTINCT FROM OLD.reverses_entry_id
    OR NEW.reversal_reason IS DISTINCT FROM OLD.reversal_reason
    OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
    OR (OLD.voucher_id IS NOT NULL AND NEW.voucher_id IS DISTINCT FROM OLD.voucher_id
      AND NOT (current_user = 'laganda_retention' AND NEW.voucher_id IS NULL))
    OR (OLD.explanation IS NOT NULL AND NEW.explanation IS DISTINCT FROM OLD.explanation) THEN
    RAISE EXCEPTION 'cash desk entry % cannot be changed', OLD.id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint

-- "Mina utlägg" with the project's name: v2 stays for servers still running
-- the version before.
CREATE FUNCTION app.my_expense_claims_v3(p_cursor uuid, p_limit integer)
  RETURNS TABLE (club_id uuid, club_name text, claim_id uuid, kind text, group_id uuid,
    group_name text, activity_id uuid, amount_minor bigint, currency text, status text,
    routed_to_person_id uuid, decided_by_person_id uuid, decided_at timestamptz, reason text,
    created_at timestamptz, paid_on date, receipt_status text, explanation text,
    charge_cash_desk boolean, payout_batch_id uuid, lines jsonb, receipt_ids uuid[],
    project_id uuid, project_name text)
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
      ARRAY(SELECT r.document_id FROM public.expense_claim_receipts r WHERE r.claim_id = c.id ORDER BY r.id),
      c.project_id, (SELECT o.name FROM public.accounting_objects o WHERE o.id = c.project_id)
    FROM public.expense_claims c
    WHERE c.claimant_person_id = v_me AND c.club_id = v_club
      AND (p_cursor IS NULL OR c.id < p_cursor)
    ORDER BY c.id DESC
    LIMIT p_limit;
  END LOOP;
  PERFORM set_config('app.club_id', v_prev, true);
END
$$;
REVOKE ALL ON FUNCTION app.my_expense_claims_v3(uuid, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.my_expense_claims_v3(uuid, integer) TO laganda_app;
