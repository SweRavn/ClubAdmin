-- Facility booking (P3.15 part A, ADR 0079): the permissions, and erasure.
-- - club.facilities.manage (which places are booked, and how) and
--   club.bookings.decide (requests and blocked times): club managers.
-- - A person's erasure clears what was written on their requests; the
--   requests stay as the anonymised person's.
--
-- app.builtin_role_template() and privacy.erase_person() are long functions
-- that several packages add lines to. This migration adds its lines to the
-- function as it stands in the database instead of repeating it, so that it
-- keeps what earlier migrations added, whatever they are. A later migration
-- that repeats one of them must include these lines (tests compare them).

DO $$
DECLARE
  v_definition text := pg_get_functiondef('app.builtin_role_template()'::regprocedure);
  v_end CONSTANT text := E'\n  ) AS t (template_key, scope, permission)';
BEGIN
  IF strpos(v_definition, v_end) = 0 THEN
    RAISE EXCEPTION 'app.builtin_role_template() has changed: add the lines of this migration by hand';
  END IF;
  EXECUTE replace(v_definition, v_end,
    E',\n    (''club_manager'', ''club'', ''club.facilities.manage''),'
    || E'\n    (''club_manager'', ''club'', ''club.bookings.decide'')' || v_end);
END
$$;
--> statement-breakpoint

INSERT INTO public.club_type_role_permissions (club_type_role_id, permission)
SELECT r.id, t.permission
FROM app.builtin_role_template() t
JOIN public.club_type_roles r ON r.scope = t.scope AND r.key = t.template_key
WHERE t.permission IN ('club.facilities.manage', 'club.bookings.decide')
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
      WHERE t.permission IN ('club.facilities.manage', 'club.bookings.decide')
      ON CONFLICT (role_id, permission) DO NOTHING
      RETURNING role_id)
    UPDATE public.roles SET version = version + 1
    WHERE club_id = v_club AND id IN (SELECT DISTINCT role_id FROM added);
  END LOOP;
  PERFORM set_config('app.club_id', '', true);
END
$$;
--> statement-breakpoint

-- The free text on the requests a person made or rents by, in the record
-- history too. Whether anything changed.
CREATE FUNCTION privacy.erase_person_bookings(p_person_id uuid) RETURNS boolean
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_keys CONSTANT text[] := ARRAY['note', 'reason'];
  v_ids uuid[];
  v_changed boolean;
BEGIN
  -- Also the requests that retention has deleted, whose history is left.
  SELECT array_agg(id) INTO v_ids FROM (
    SELECT id FROM public.booking_requests
    WHERE renter_person_id = p_person_id OR requested_by_person_id = p_person_id
    UNION
    SELECT record_id FROM history.record_changes
    WHERE table_name = 'public.booking_requests' AND operation = 'INSERT'
      AND p_person_id::text IN (new_values ->> 'renter_person_id', new_values ->> 'requested_by_person_id')
  ) ids;
  IF v_ids IS NULL THEN
    RETURN false;
  END IF;
  UPDATE public.booking_requests SET note = NULL, reason = NULL
  WHERE id = ANY (v_ids) AND (note IS NOT NULL OR reason IS NOT NULL);
  v_changed := FOUND;
  UPDATE history.record_changes
  SET old_values = privacy.scrub(old_values, v_keys),
      new_values = privacy.scrub(new_values, v_keys)
  WHERE table_name = 'public.booking_requests' AND record_id = ANY (v_ids);
  RETURN v_changed;
END
$$;
REVOKE EXECUTE ON FUNCTION privacy.erase_person_bookings(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION privacy.erase_person_bookings(uuid) TO laganda_retention;
--> statement-breakpoint

DO $$
DECLARE
  v_definition text := pg_get_functiondef('privacy.erase_person(uuid, text, boolean)'::regprocedure);
  v_before CONSTANT text := E'\n  -- "Download my data" requests (P1.8b)';
BEGIN
  IF strpos(v_definition, v_before) = 0 THEN
    RAISE EXCEPTION 'privacy.erase_person() has changed: add the lines of this migration by hand';
  END IF;
  EXECUTE replace(v_definition, v_before,
    E'\n  -- Facility booking (P3.15, ADR 0079): what was written on their requests.'
    || E'\n  v_changed := privacy.erase_person_bookings(p_person_id) OR v_changed;\n' || v_before);
END
$$;
