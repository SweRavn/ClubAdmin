-- Automations for one group, and applets from files (P3.10 part B, ADR 0066
-- as amended, #33, #34).
-- - `automation_installations.group_id`: an installation for a group reacts
--   only to what happens in the group (or below it, for a section) and
--   reaches only its people; null: the whole club, as before. It is removed
--   with the group.
-- - `applets.imported_at`: a manifest that came from a file. Nobody can
--   install it before someone with every permission it needs has read and
--   approved it (`import_reviewed_at`).
-- - Two more date triggers in the daily job's index.

ALTER TABLE public.automation_installations
  ADD COLUMN group_id uuid,
  ADD CONSTRAINT automation_installations_group_fk FOREIGN KEY (club_id, group_id)
    REFERENCES public.groups (club_id, id) ON DELETE CASCADE NOT VALID;
ALTER TABLE public.automation_installations VALIDATE CONSTRAINT automation_installations_group_fk;
--> statement-breakpoint

-- An event finds its installations, a group's among them, at once; a group
-- finds its own.
DROP INDEX public.automation_installations_trigger_idx;
CREATE INDEX automation_installations_trigger_idx
  ON public.automation_installations (club_id, trigger_key, group_id) WHERE enabled;
CREATE INDEX automation_installations_group_idx ON public.automation_installations (club_id, group_id)
  WHERE group_id IS NOT NULL;
DROP INDEX public.automation_installations_timed_idx;
CREATE INDEX automation_installations_timed_idx ON public.automation_installations (trigger_key, club_id)
  WHERE enabled AND (trigger_key LIKE 'schedule.%'
    OR trigger_key IN ('invoice.overdue', 'background_check.expires', 'cash_desk.contribution_due',
      'background_check.missing_before_season', 'grant.deadline'));
--> statement-breakpoint

ALTER TABLE public.applets
  ADD COLUMN imported_at timestamptz,
  ADD COLUMN import_reviewed_at timestamptz,
  ADD COLUMN import_reviewed_by_person_id uuid REFERENCES public.people (id),
  ADD CONSTRAINT applets_import CHECK (import_reviewed_at IS NULL OR imported_at IS NOT NULL);
--> statement-breakpoint

-- "Från föreningen" in the caller's notification settings (P3.10, #34): per
-- club of theirs and their wards' (guardians who receive messages), the names
-- of the enabled automations that send a message to the person it is about. A
-- group's only when one of them is in the group or below it. Names only.
-- Starts from the readers' memberships. `app.lookup` lets the row security of
-- the applets answer without a check of each applet there is.
CREATE FUNCTION app.my_message_automations()
  RETURNS TABLE (club_id uuid, club_name text, name text, group_name text)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_me uuid := app.current_person_id();
  v_people uuid[];
  v_prev text := coalesce(current_setting('app.club_id', true), '');
  v_prev_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_club uuid;
BEGIN
  IF v_me IS NULL THEN
    RETURN;
  END IF;
  SELECT array_prepend(v_me, coalesce(array_agg(g.ward_person_id), '{}')) INTO v_people
  FROM public.guardianships g
  WHERE g.guardian_person_id = v_me AND g.status = 'active' AND g.valid_to IS NULL
    AND 'receive_messages' = ANY (g.rights);
  PERFORM set_config('app.lookup', 'applet_key', true);
  FOREACH v_club IN ARRAY app.my_clubs_for(v_people) LOOP
    PERFORM set_config('app.club_id', v_club::text, true);
    RETURN QUERY
    SELECT v_club, (SELECT cl.name FROM public.clubs cl WHERE cl.id = v_club), i.name,
      (SELECT gr.name FROM public.groups gr WHERE gr.id = i.group_id)
    FROM public.automation_installations i
    JOIN public.applet_versions v ON v.id = i.applet_version_id
    WHERE i.club_id = v_club AND i.enabled
      AND v.manifest -> 'steps' @> '[{"action": "message"}]'
      AND (i.group_id IS NULL OR i.group_id IN (
        SELECT ga.ancestor_id FROM public.group_memberships gm
        JOIN public.group_ancestors ga ON ga.group_id = gm.group_id
        WHERE gm.person_id = ANY (v_people) AND gm.club_id = v_club AND gm.valid_to IS NULL))
    ORDER BY i.name, i.id
    LIMIT 100;
  END LOOP;
  PERFORM set_config('app.club_id', v_prev, true);
  PERFORM set_config('app.lookup', v_prev_lookup, true);
END
$$;
REVOKE ALL ON FUNCTION app.my_message_automations() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.my_message_automations() TO laganda_app;
