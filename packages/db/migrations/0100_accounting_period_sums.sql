-- Monthly sums of the books (P3.10, ADR 0076): what each account, cost
-- centre and project was debited and credited per month of a fiscal year,
-- so that a budget's follow-up, a section's money summary and the income
-- statement read tens of rows instead of the year's voucher lines.
-- - Derived from the posted vouchers; written only by the trigger below and
--   by app.rebuild_accounting_period_sums (SECURITY DEFINER; the
--   applications may only read), so every path that posts is covered: the
--   API, a SIE import, a closing or a reversal (all of them new vouchers),
--   and an older version of the API during a rolling deploy.
-- - The trigger is deferred to the commit of the posting transaction. The
--   sums are rows that many postings share; taken in the middle of a
--   transaction they could deadlock with the locks a payment, a cash desk
--   or a voucher series takes afterwards. At commit nothing else is locked
--   any more, and one lock per club puts its postings in order.
-- - The sums of the vouchers posted before this migration come with 0101.
--   Nothing reads the table before both have run.

CREATE TABLE public.accounting_period_sums (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  fiscal_year_id uuid NOT NULL,
  -- The first day of the calendar month of the vouchers' dates.
  month date NOT NULL CONSTRAINT accounting_period_sums_month CHECK (extract(day FROM month) = 1),
  -- No foreign keys for these three: the lines have them, and checking them
  -- here would lock rows at commit.
  account_id uuid NOT NULL,
  cost_centre_id uuid,
  project_id uuid,
  debit_minor bigint NOT NULL DEFAULT 0 CONSTRAINT accounting_period_sums_debit CHECK (debit_minor >= 0),
  credit_minor bigint NOT NULL DEFAULT 0 CONSTRAINT accounting_period_sums_credit CHECK (credit_minor >= 0),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  -- Goes with its year (app.purge_fiscal_year).
  CONSTRAINT accounting_period_sums_year_fk FOREIGN KEY (club_id, fiscal_year_id)
    REFERENCES public.accounting_fiscal_years (club_id, id) ON DELETE CASCADE,
  CONSTRAINT accounting_period_sums_unique UNIQUE NULLS NOT DISTINCT
    (fiscal_year_id, month, account_id, cost_centre_id, project_id)
);
-- A group's cost centre over the months (a team's budget, the money summary).
CREATE INDEX accounting_period_sums_cost_centre_idx
  ON public.accounting_period_sums (cost_centre_id, month) WHERE cost_centre_id IS NOT NULL;
-- The club's months across fiscal years (a budget with a period of its own).
CREATE INDEX accounting_period_sums_month_idx ON public.accounting_period_sums (club_id, month);
--> statement-breakpoint

SELECT app.enable_tenant_rls('public.accounting_period_sums'),
  app.enable_updated_at('public.accounting_period_sums');
REVOKE INSERT, UPDATE, DELETE ON public.accounting_period_sums FROM laganda_app, laganda_operator;
--> statement-breakpoint

-- One posting transaction of a club at a time writes its sums; a rebuild waits for it and it for a rebuild.
CREATE FUNCTION app.lock_accounting_period_sums(p_club uuid) RETURNS void
  LANGUAGE sql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
  SELECT pg_advisory_xact_lock(hashtextextended('accounting_period_sums:' || p_club::text, 0))
$$;
REVOKE ALL ON FUNCTION app.lock_accounting_period_sums(uuid) FROM PUBLIC;

-- Adds a voucher that was just posted. Posted vouchers and their lines never
-- change, so each is added exactly once.
CREATE FUNCTION app.add_voucher_to_period_sums() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_club text := current_setting('app.club_id', true);
BEGIN
  -- At commit the transaction may have moved on to another club.
  PERFORM set_config('app.club_id', NEW.club_id::text, true);
  -- The year first (its foreign key), so that nobody waits for it with the club's lock.
  PERFORM 1 FROM public.accounting_fiscal_years WHERE id = NEW.fiscal_year_id FOR KEY SHARE;
  PERFORM app.lock_accounting_period_sums(NEW.club_id);
  INSERT INTO public.accounting_period_sums AS s
    (club_id, fiscal_year_id, month, account_id, cost_centre_id, project_id, debit_minor, credit_minor)
  SELECT NEW.club_id, NEW.fiscal_year_id, date_trunc('month', NEW.date)::date,
    l.account_id, l.cost_centre_id, l.project_id,
    sum(greatest(l.amount_minor, 0)), sum(greatest(-l.amount_minor, 0))
  FROM public.accounting_voucher_lines l
  WHERE l.voucher_id = NEW.id
  GROUP BY l.account_id, l.cost_centre_id, l.project_id
  ON CONFLICT ON CONSTRAINT accounting_period_sums_unique DO UPDATE
    SET debit_minor = s.debit_minor + EXCLUDED.debit_minor,
      credit_minor = s.credit_minor + EXCLUDED.credit_minor;
  PERFORM set_config('app.club_id', coalesce(v_club, ''), true);
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION app.add_voucher_to_period_sums() FROM PUBLIC;

-- Makes a year's sums again from its posted vouchers; returns the rows
-- written. Safe while others post: a posting that has written its sums but
-- not committed keeps the club's lock, so this waits and then sees its
-- voucher; one that waits for the lock is not seen and adds itself after.
CREATE FUNCTION app.rebuild_accounting_period_sums(p_year uuid) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_club uuid;
  v_rows integer;
BEGIN
  SELECT club_id INTO v_club FROM public.accounting_fiscal_years
  WHERE id = p_year AND club_id = app.current_club_id() FOR KEY SHARE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  -- The statements after this one see what the lock's last holder committed.
  PERFORM app.lock_accounting_period_sums(v_club);
  DELETE FROM public.accounting_period_sums WHERE fiscal_year_id = p_year;
  INSERT INTO public.accounting_period_sums
    (club_id, fiscal_year_id, month, account_id, cost_centre_id, project_id, debit_minor, credit_minor)
  SELECT v_club, p_year, date_trunc('month', v.date)::date, l.account_id, l.cost_centre_id, l.project_id,
    sum(greatest(l.amount_minor, 0)), sum(greatest(-l.amount_minor, 0))
  FROM public.accounting_vouchers v
  JOIN public.accounting_voucher_lines l ON l.voucher_id = v.id
  WHERE v.fiscal_year_id = p_year AND v.status = 'posted'
  GROUP BY 3, l.account_id, l.cost_centre_id, l.project_id;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows;
END
$$;
REVOKE ALL ON FUNCTION app.rebuild_accounting_period_sums(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.rebuild_accounting_period_sums(uuid) TO laganda_app;

-- How many of a year's sums differ from its lines (0: none), in one
-- statement and so in one snapshot: a posting and its sums commit together.
CREATE FUNCTION app.accounting_period_sums_mismatches(p_year uuid) RETURNS integer
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT count(*)::integer FROM (
    SELECT date_trunc('month', v.date)::date AS month, l.account_id, l.cost_centre_id, l.project_id,
      sum(greatest(l.amount_minor, 0)) AS debit, sum(greatest(-l.amount_minor, 0)) AS credit
    FROM public.accounting_vouchers v
    JOIN public.accounting_voucher_lines l ON l.voucher_id = v.id
    WHERE v.fiscal_year_id = p_year AND v.status = 'posted'
    GROUP BY 1, l.account_id, l.cost_centre_id, l.project_id) a
  FULL JOIN (
    SELECT month, account_id, cost_centre_id, project_id, debit_minor AS debit, credit_minor AS credit
    FROM public.accounting_period_sums WHERE fiscal_year_id = p_year) b
    ON a.month = b.month AND a.account_id = b.account_id
      AND coalesce(a.cost_centre_id, '00000000-0000-0000-0000-000000000000')
        = coalesce(b.cost_centre_id, '00000000-0000-0000-0000-000000000000')
      AND coalesce(a.project_id, '00000000-0000-0000-0000-000000000000')
        = coalesce(b.project_id, '00000000-0000-0000-0000-000000000000')
  WHERE a.debit IS DISTINCT FROM b.debit OR a.credit IS DISTINCT FROM b.credit
$$;
REVOKE ALL ON FUNCTION app.accounting_period_sums_mismatches(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.accounting_period_sums_mismatches(uuid) TO laganda_app;
--> statement-breakpoint

-- Waits for the postings under way and holds new ones for a moment: from
-- here every posting adds itself.
CREATE CONSTRAINT TRIGGER accounting_vouchers_period_sums
  AFTER UPDATE ON public.accounting_vouchers
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'posted')
  EXECUTE FUNCTION app.add_voucher_to_period_sums();
CREATE CONSTRAINT TRIGGER accounting_vouchers_period_sums_insert
  AFTER INSERT ON public.accounting_vouchers
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (NEW.status = 'posted')
  EXECUTE FUNCTION app.add_voucher_to_period_sums();
