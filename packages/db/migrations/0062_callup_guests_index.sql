-- P2.10 (ADR 0056): those called up from outside the activity's groups (ad
-- hoc guests) are marked on `activity_invitees`, so that "My schedule", the
-- roster and the notices read only these rare rows for them (a partial
-- index) instead of every call-up a person ever had. Members of the groups
-- are found through their memberships as before. Set by a trigger on
-- insert, from the memberships valid at the activity's start.

ALTER TABLE public.activity_invitees ADD COLUMN guest boolean NOT NULL DEFAULT false;
--> statement-breakpoint

CREATE FUNCTION app.activity_invitees_guest() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  NEW.guest := NOT EXISTS (
    SELECT 1 FROM public.activities a
    JOIN public.activity_groups ag ON ag.activity_id = a.id
    JOIN public.group_memberships gm ON gm.club_id = ag.club_id AND gm.group_id = ag.group_id
      AND gm.person_id = NEW.person_id AND gm.participates
      AND gm.valid_from <= a.starts_at AND (gm.valid_to IS NULL OR gm.valid_to > a.starts_at)
    WHERE a.id = NEW.activity_id);
  RETURN NEW;
END
$$;
CREATE TRIGGER activity_invitees_guest BEFORE INSERT ON public.activity_invitees
  FOR EACH ROW EXECUTE FUNCTION app.activity_invitees_guest();
--> statement-breakpoint

UPDATE public.activity_invitees i SET guest = true
WHERE NOT EXISTS (
  SELECT 1 FROM public.activities a
  JOIN public.activity_groups ag ON ag.activity_id = a.id
  JOIN public.group_memberships gm ON gm.club_id = ag.club_id AND gm.group_id = ag.group_id
    AND gm.person_id = i.person_id AND gm.participates
    AND gm.valid_from <= a.starts_at AND (gm.valid_to IS NULL OR gm.valid_to > a.starts_at)
  WHERE a.id = i.activity_id);
--> statement-breakpoint

CREATE INDEX activity_invitees_guest_idx ON public.activity_invitees (person_id, activity_id)
  WHERE guest;
--> statement-breakpoint

-- The roster's branch of an activity's guests (by activity).
CREATE INDEX activity_invitees_guest_activity_idx ON public.activity_invitees (activity_id)
  WHERE guest;
