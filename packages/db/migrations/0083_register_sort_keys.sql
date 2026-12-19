-- Issue #47: the member register sorted by name in a club with 10,000
-- members read and sorted every member for each page (people's names are on
-- people, the membership on club_memberships, so no index served the order).
--
-- `register_sort_keys` keeps the register's two name orderings per club and
-- person (the same expressions as app.register_entries.sort_given_name and
-- sort_name), so a page is an index range from the club instead of a sort of
-- the whole club. Derived data, like group_ancestors: kept by triggers in the
-- same transaction, no record history (people and club_memberships have it).
-- - A membership (insert, or moved to another person or club by merging
--   duplicates) adds the person's keys in that club.
-- - A name change rewrites the person's keys in every club.
-- - Deleting the person or the club deletes them (an erased person's names
--   are deleted or overwritten on people, and so here).
-- The application roles may only read; the triggers write as the owner (a
-- name change reaches the person's other clubs too).

CREATE TABLE public.register_sort_keys (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id) ON DELETE CASCADE,
  person_id uuid NOT NULL REFERENCES public.people (id) ON DELETE CASCADE,
  given_key text NOT NULL,
  family_key text NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT register_sort_keys_unique UNIQUE (club_id, person_id)
);
-- The register's pages sorted by first name and by family name.
CREATE INDEX register_sort_keys_given_idx ON public.register_sort_keys (club_id, given_key, person_id);
CREATE INDEX register_sort_keys_family_idx ON public.register_sort_keys (club_id, family_key, person_id);
-- A name change finds the person's keys in every club.
CREATE INDEX register_sort_keys_person_idx ON public.register_sort_keys (person_id);
SELECT app.enable_tenant_rls('public.register_sort_keys'),
  app.enable_updated_at('public.register_sort_keys');
REVOKE INSERT, UPDATE, DELETE ON public.register_sort_keys FROM clubadmin_app, clubadmin_operator;
CREATE POLICY key_maintenance ON public.register_sort_keys TO clubadmin_owner
  USING (true) WITH CHECK (true);
--> statement-breakpoint

CREATE FUNCTION app.register_sort_keys_from_membership() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  INSERT INTO public.register_sort_keys (club_id, person_id, given_key, family_key)
  SELECT NEW.club_id, p.id,
    lower(p.given_name) || ' ' || lower(p.family_name),
    lower(p.family_name) || ' ' || lower(p.given_name)
  FROM public.people p WHERE p.id = NEW.person_id
  ON CONFLICT (club_id, person_id) DO NOTHING;
  RETURN NULL;
END
$$;
CREATE TRIGGER register_sort_keys_from_membership
  AFTER INSERT OR UPDATE OF club_id, person_id ON public.club_memberships
  FOR EACH ROW EXECUTE FUNCTION app.register_sort_keys_from_membership();

CREATE FUNCTION app.register_sort_keys_from_person() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  UPDATE public.register_sort_keys k
  SET given_key = lower(NEW.given_name) || ' ' || lower(NEW.family_name),
      family_key = lower(NEW.family_name) || ' ' || lower(NEW.given_name)
  WHERE k.person_id = NEW.id;
  RETURN NULL;
END
$$;
CREATE TRIGGER register_sort_keys_from_person
  AFTER UPDATE OF given_name, family_name ON public.people
  FOR EACH ROW
  WHEN (OLD.given_name IS DISTINCT FROM NEW.given_name OR OLD.family_name IS DISTINCT FROM NEW.family_name)
  EXECUTE FUNCTION app.register_sort_keys_from_person();
--> statement-breakpoint

INSERT INTO public.register_sort_keys (club_id, person_id, given_key, family_key)
SELECT DISTINCT ON (m.club_id, m.person_id) m.club_id, p.id,
  lower(p.given_name) || ' ' || lower(p.family_name),
  lower(p.family_name) || ' ' || lower(p.given_name)
FROM public.club_memberships m
JOIN public.people p ON p.id = m.person_id
ORDER BY m.club_id, m.person_id
ON CONFLICT (club_id, person_id) DO NOTHING;
--> statement-breakpoint
-- Statistics at once, so the first register pages already use the index.
ANALYZE public.register_sort_keys;
