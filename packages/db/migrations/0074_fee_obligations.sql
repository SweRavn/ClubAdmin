-- SPDX-License-Identifier: AGPL-3.0-only
-- P3.7 (ADR 0065, ADR 0041): open member fee invoices block leaving a club
-- and deleting an account, like any other money owed to the club.
-- app.open_fee_invoice_count answers how many invoices a person pays that
-- are neither paid nor credited, in one club. Leaving asks in the club's
-- context; erasure asks as the person (no club context), so the function
-- reads past the tenant policy, but only for the caller and the wards they
-- act for, or inside the club's own context. A count, never amounts.

CREATE FUNCTION app.open_fee_invoice_count(p_club uuid, p_person uuid)
  RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_me uuid := app.current_person_id();
  v_prev text := coalesce(current_setting('app.club_id', true), '');
  v_count integer;
BEGIN
  IF app.current_club_id() IS DISTINCT FROM p_club
    AND (v_me IS NULL OR (p_person <> v_me AND NOT EXISTS (
      SELECT 1 FROM public.guardianships g
      WHERE g.guardian_person_id = v_me AND g.ward_person_id = p_person
        AND g.status = 'active' AND g.valid_to IS NULL AND 'act_on_behalf' = ANY (g.rights))))
  THEN
    RETURN 0;
  END IF;
  -- The tables' policy reads the club from the setting (as app.my_fee_invoices).
  PERFORM set_config('app.club_id', p_club::text, true);
  -- fee_invoices_payer_idx (payer_person_id, club_id, id).
  SELECT count(*)::integer INTO v_count FROM public.fee_invoices i
  WHERE i.payer_person_id = p_person AND i.club_id = p_club AND i.kind = 'invoice'
    AND i.status IN ('open', 'partly_paid');
  PERFORM set_config('app.club_id', v_prev, true);
  RETURN v_count;
END
$$;
REVOKE ALL ON FUNCTION app.open_fee_invoice_count(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.open_fee_invoice_count(uuid, uuid) TO clubadmin_app;
