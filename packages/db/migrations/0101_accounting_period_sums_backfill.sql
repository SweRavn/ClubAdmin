-- The monthly sums of the vouchers posted before 0100 (P3.10, ADR 0076).
-- Year by year, a club's postings wait at their commit while its years are
-- summed and until this migration commits; nothing else waits. A posting
-- made meanwhile is either seen by the sum (it committed first) or adds
-- itself afterwards (it waited), never both: app.rebuild_accounting_period_sums.
-- It replaces what 0100's trigger already added, so running it again
-- changes nothing.
DO $$
DECLARE
  v_club uuid;
  v_year uuid;
BEGIN
  FOR v_club IN SELECT id FROM public.clubs ORDER BY id LOOP
    PERFORM set_config('app.club_id', v_club::text, true);
    FOR v_year IN SELECT id FROM public.accounting_fiscal_years WHERE club_id = v_club ORDER BY id LOOP
      PERFORM app.rebuild_accounting_period_sums(v_year);
    END LOOP;
  END LOOP;
  PERFORM set_config('app.club_id', '', true);
END
$$;
