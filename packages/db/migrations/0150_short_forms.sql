-- P3.33 part D: short forms. The parents of a child who was expected and did
-- not come are told when a leader presses "Done" in attendance (ADR 0035),
-- where the club has turned it on; a cancellation says how many hear of it
-- (ADR 0055); a new activity starts with the kind the group added last.
SET LOCAL lock_timeout = '3s';
--> statement-breakpoint
ALTER TABLE public.clubs ADD COLUMN absence_notices boolean NOT NULL DEFAULT false;
--> statement-breakpoint
-- What the guardians were told last about this mark, and when: pressing
-- "Done" twice tells them once, and a mark corrected afterwards is told as
-- the correction it is. Lives and goes with the mark (retention, erasure).
ALTER TABLE public.attendance_records
  ADD COLUMN guardians_told text,
  ADD COLUMN guardians_told_at timestamptz,
  ADD CONSTRAINT attendance_records_guardians_told CHECK (
    (guardians_told IS NULL) = (guardians_told_at IS NULL)
    AND (guardians_told IS NULL OR guardians_told IN ('absent', 'present')));
--> statement-breakpoint
-- The group's newest activities by ID (UUIDv7), without a sort.
CREATE INDEX activity_groups_group_activity_idx
  ON public.activity_groups (club_id, group_id, activity_id);
--> statement-breakpoint
DROP INDEX public.activity_groups_group_idx;
--> statement-breakpoint

-- Which of these people of the current club are children, and whether a
-- guardian hears about their schedule (the rights to messages and to the
-- schedule, and an account): 'guardian'; 'self': only p_except, who asks;
-- 'none'. Someone of age is never here; without a birth date a person with a
-- guardian counts as a child. The accounts are readable only to their own.
CREATE FUNCTION app.children_and_guardians(p_people uuid[], p_except uuid)
  RETURNS TABLE (person_id uuid, reached text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT p.id,
    CASE WHEN g.others THEN 'guardian' WHEN g.self THEN 'self' ELSE 'none' END
  FROM public.club_profiles cp
  JOIN public.clubs c ON c.id = cp.club_id
  JOIN public.people p ON p.id = cp.person_id
  CROSS JOIN LATERAL (
    SELECT count(*) > 0 AS some,
      coalesce(bool_or(w.guardian_person_id = p_except), false) AS self,
      coalesce(bool_or(w.guardian_person_id <> p_except
        AND w.rights @> ARRAY['receive_messages', 'view_schedule']
        AND EXISTS (SELECT 1 FROM public.accounts a WHERE a.person_id = w.guardian_person_id)),
        false) AS others
    FROM public.guardianships w
    WHERE w.ward_person_id = p.id AND w.status = 'active' AND w.valid_to IS NULL
  ) g
  WHERE cp.club_id = app.current_club_id() AND cp.person_id = ANY (p_people)
    AND CASE WHEN p.birth_date IS NULL THEN g.some
      ELSE p.birth_date > (now() AT TIME ZONE c.time_zone)::date
        - make_interval(years => app.adult_age(c.country)) END
$$;
--> statement-breakpoint

-- How many people get a notice about the schedule of these people of the
-- current club: themselves and their guardians, each counted once.
CREATE FUNCTION app.count_schedule_recipients(p_people uuid[]) RETURNS integer
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  WITH concerned AS (
    SELECT cp.person_id FROM public.club_profiles cp
    WHERE cp.club_id = app.current_club_id() AND cp.person_id = ANY (p_people)
  )
  SELECT count(*)::int FROM (
    SELECT person_id FROM concerned
    UNION
    SELECT w.guardian_person_id FROM public.guardianships w
    JOIN concerned c ON c.person_id = w.ward_person_id
    WHERE w.status = 'active' AND w.valid_to IS NULL
      AND w.rights @> ARRAY['receive_messages', 'view_schedule']
  ) r
  WHERE EXISTS (SELECT 1 FROM public.accounts a WHERE a.person_id = r.person_id)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.children_and_guardians(uuid[], uuid),
  app.count_schedule_recipients(uuid[]) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.children_and_guardians(uuid[], uuid),
  app.count_schedule_recipients(uuid[]) TO laganda_app;
