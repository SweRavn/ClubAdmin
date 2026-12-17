-- Sections and collections (P3.20, ADR 0069): one tree of groups for
-- leading and money, collections for reach across it.
-- - `groups.kind` gains `collection`. A collection has no parent and no
--   children, and no group becomes or stops being one (its picks or rule
--   would lose their meaning). The tree is at most five levels below the
--   club (GROUP_MAX_LEVELS), checked on insert and on a move with the whole
--   moved subtree, next to check_group_cycle (0001; its per-club advisory
--   lock is taken first, so moves cannot race past the limit).
-- - `group_ancestors`: the closure of the tree (one row per group and each
--   of its ancestors, itself at depth 0), kept by a trigger on groups in the
--   same transaction (insert; a move rewrites the moved subtree's rows).
--   Derived data (no record history: groups.parent_group_id has it), so
--   "everyone a section reaches" is an index range from the section.
-- - `group_collection_members` (picked groups) and `group_collection_rules`
--   (a rule over the groups' own fields, evaluated when read): a collection
--   has picks or a rule, never both (a trigger).
-- - Who a section or collection reaches (ADR 0069 decision 4: reach, never
--   roles or insight): app.reached_groups, app.collection_groups and
--   app.collection_includes_group; the audience entries `group_tree` and
--   `collection` in app.audience_includes, app.audience_people and
--   app.entries_people, starting from the person's memberships; the board
--   and "Mina dokument" also look at the groups above the person's groups
--   and the collections that include them (app.reach_groups_of).
-- - Chats: a section's and a collection's default channel get the reached
--   members (reason `group_tree` or `collection`), materialised by the
--   existing sync (app.chat_sync_group and app.chat_sync_person, the latter
--   now also for the sections above a person's groups and the collections
--   that include them); the worker re-syncs a channel when its reach
--   changes (outbox `group.reach.changed`).
-- - Cost centres: `accounting_objects.parent_id`. A group's cost centre gets
--   its parent group's as parent (the API creates them up the tree on first
--   use; existing ones are linked here where the parent's exists).

ALTER TABLE public.groups DROP CONSTRAINT groups_kind;
ALTER TABLE public.groups ADD CONSTRAINT groups_kind CHECK (kind IN (
  'section', 'team', 'training_group', 'age_group', 'committee', 'board', 'volunteers', 'other',
  'collection')) NOT VALID;
ALTER TABLE public.groups VALIDATE CONSTRAINT groups_kind;
--> statement-breakpoint

CREATE TABLE public.group_ancestors (
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  group_id uuid NOT NULL,
  ancestor_id uuid NOT NULL,
  -- 0: the group itself; 1: its parent; ...
  depth smallint NOT NULL CONSTRAINT group_ancestors_depth CHECK (depth BETWEEN 0 AND 100),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  PRIMARY KEY (group_id, ancestor_id),
  CONSTRAINT group_ancestors_group_fk FOREIGN KEY (club_id, group_id)
    REFERENCES public.groups (club_id, id) ON DELETE CASCADE,
  CONSTRAINT group_ancestors_ancestor_fk FOREIGN KEY (club_id, ancestor_id)
    REFERENCES public.groups (club_id, id) ON DELETE CASCADE
);
-- Everything below a group (a section's reach, the tree, a move).
CREATE INDEX group_ancestors_ancestor_idx ON public.group_ancestors (club_id, ancestor_id, depth);
SELECT app.enable_tenant_rls('public.group_ancestors'),
  app.enable_updated_at('public.group_ancestors');
--> statement-breakpoint

CREATE TABLE public.group_collection_members (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  collection_id uuid NOT NULL,
  group_id uuid NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT group_collection_members_collection_fk FOREIGN KEY (club_id, collection_id)
    REFERENCES public.groups (club_id, id) ON DELETE CASCADE,
  CONSTRAINT group_collection_members_group_fk FOREIGN KEY (club_id, group_id)
    REFERENCES public.groups (club_id, id) ON DELETE CASCADE,
  CONSTRAINT group_collection_members_unique UNIQUE (collection_id, group_id),
  CONSTRAINT group_collection_members_not_self CHECK (collection_id <> group_id)
);
-- The collections a group is in (a person's reach starts from their groups).
CREATE INDEX group_collection_members_group_idx ON public.group_collection_members (group_id, collection_id);

CREATE TABLE public.group_collection_rules (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  collection_id uuid NOT NULL,
  -- The groups' own fields; every criterion given must match (null: any).
  kinds text[] CONSTRAINT group_collection_rules_kinds CHECK (
    kinds IS NULL OR (cardinality(kinds) BETWEEN 1 AND 10 AND kinds <@ ARRAY[
      'section', 'team', 'training_group', 'age_group', 'committee', 'board', 'volunteers',
      'other']::text[])),
  sport text CONSTRAINT group_collection_rules_sport CHECK (char_length(btrim(sport)) BETWEEN 1 AND 50),
  gender_category text CONSTRAINT group_collection_rules_gender CHECK (
    gender_category IN ('female', 'male', 'mixed', 'open')),
  birth_year_from smallint,
  birth_year_to smallint,
  level text CONSTRAINT group_collection_rules_level CHECK (char_length(btrim(level)) BETWEEN 1 AND 50),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT group_collection_rules_collection_fk FOREIGN KEY (club_id, collection_id)
    REFERENCES public.groups (club_id, id) ON DELETE CASCADE,
  CONSTRAINT group_collection_rules_one UNIQUE (collection_id),
  CONSTRAINT group_collection_rules_years CHECK (
    birth_year_from IS NULL OR birth_year_to IS NULL OR birth_year_to >= birth_year_from),
  -- An empty rule would be the whole club (its own audience entry).
  CONSTRAINT group_collection_rules_some CHECK (num_nonnulls(kinds, sport, gender_category,
    birth_year_from, birth_year_to, level) > 0)
);
CREATE INDEX group_collection_rules_club_idx ON public.group_collection_rules (club_id);

SELECT app.enable_tenant_rls('public.group_collection_members'),
  app.enable_updated_at('public.group_collection_members'),
  history.enable_history('public.group_collection_members');
SELECT app.enable_tenant_rls('public.group_collection_rules'),
  app.enable_updated_at('public.group_collection_rules'),
  history.enable_history('public.group_collection_rules');
--> statement-breakpoint

-- The shape of the tree, after check_group_cycle (alphabetical order; its
-- per-club lock is held): collections stay outside the tree, and no group
-- ends up more than five levels below the club.
CREATE FUNCTION app.check_group_shape() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_parent_level integer;
  v_height integer;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.kind IS DISTINCT FROM OLD.kind
    AND (NEW.kind = 'collection' OR OLD.kind = 'collection') THEN
    RAISE EXCEPTION 'a group cannot become or stop being a collection'
      USING ERRCODE = '23514', CONSTRAINT = 'groups_collection_kind';
  END IF;
  IF NEW.parent_group_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.parent_group_id IS NOT DISTINCT FROM OLD.parent_group_id THEN
    RETURN NEW;
  END IF;
  IF NEW.kind = 'collection'
    OR EXISTS (SELECT 1 FROM public.groups p WHERE p.id = NEW.parent_group_id AND p.kind = 'collection') THEN
    RAISE EXCEPTION 'a collection has no parent and no children'
      USING ERRCODE = '23514', CONSTRAINT = 'groups_collection_nested';
  END IF;
  -- The parent's level below the club (a top-level group is level 1) and
  -- the moved subtree's height (0 for a new group).
  SELECT count(*) INTO v_parent_level FROM public.group_ancestors a
  WHERE a.group_id = NEW.parent_group_id;
  SELECT coalesce(max(a.depth), 0) INTO v_height FROM public.group_ancestors a
  WHERE TG_OP = 'UPDATE' AND a.club_id = NEW.club_id AND a.ancestor_id = NEW.id;
  IF v_parent_level + 1 + v_height > 5 THEN
    RAISE EXCEPTION 'groups nest at most five levels below the club'
      USING ERRCODE = '23514', CONSTRAINT = 'groups_too_deep';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER check_group_shape BEFORE INSERT OR UPDATE OF parent_group_id, kind ON public.groups
  FOR EACH ROW EXECUTE FUNCTION app.check_group_shape();

-- group_ancestors follows the tree in the same transaction.
CREATE FUNCTION app.groups_maintain_ancestors() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.group_ancestors (club_id, group_id, ancestor_id, depth)
    SELECT NEW.club_id, NEW.id, NEW.id, 0
    UNION ALL
    SELECT NEW.club_id, NEW.id, a.ancestor_id, a.depth + 1
    FROM public.group_ancestors a WHERE a.group_id = NEW.parent_group_id;
    RETURN NULL;
  END IF;
  IF NEW.parent_group_id IS NOT DISTINCT FROM OLD.parent_group_id THEN
    RETURN NULL;
  END IF;
  -- The moved subtree loses the ancestors above the moved group ...
  DELETE FROM public.group_ancestors d
  WHERE d.group_id IN (SELECT s.group_id FROM public.group_ancestors s
                       WHERE s.club_id = NEW.club_id AND s.ancestor_id = NEW.id)
    AND d.ancestor_id IN (SELECT u.ancestor_id FROM public.group_ancestors u
                          WHERE u.group_id = NEW.id AND u.depth > 0);
  -- ... and gets the new parent's chain.
  INSERT INTO public.group_ancestors (club_id, group_id, ancestor_id, depth)
  SELECT NEW.club_id, s.group_id, p.ancestor_id, s.depth + p.depth + 1
  FROM public.group_ancestors s
  CROSS JOIN public.group_ancestors p
  WHERE s.club_id = NEW.club_id AND s.ancestor_id = NEW.id AND p.group_id = NEW.parent_group_id;
  RETURN NULL;
END
$$;
CREATE TRIGGER groups_maintain_ancestors AFTER INSERT OR UPDATE OF parent_group_id ON public.groups
  FOR EACH ROW EXECUTE FUNCTION app.groups_maintain_ancestors();

-- Picks belong to a collection and name groups that are not collections; a
-- collection has picks or a rule, not both.
CREATE FUNCTION app.check_collection_parts() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.groups g WHERE g.id = NEW.collection_id AND g.kind = 'collection') THEN
    RAISE EXCEPTION 'not a collection' USING ERRCODE = '23514', CONSTRAINT = 'group_collection_kind';
  END IF;
  IF TG_TABLE_NAME = 'group_collection_members' THEN
    IF EXISTS (SELECT 1 FROM public.groups g WHERE g.id = NEW.group_id AND g.kind = 'collection') THEN
      RAISE EXCEPTION 'a collection does not contain collections'
        USING ERRCODE = '23514', CONSTRAINT = 'group_collection_kind';
    END IF;
    IF EXISTS (SELECT 1 FROM public.group_collection_rules r WHERE r.collection_id = NEW.collection_id) THEN
      RAISE EXCEPTION 'a collection has picks or a rule' USING ERRCODE = '23514',
        CONSTRAINT = 'group_collection_picks_or_rule';
    END IF;
  ELSIF EXISTS (SELECT 1 FROM public.group_collection_members m WHERE m.collection_id = NEW.collection_id) THEN
    RAISE EXCEPTION 'a collection has picks or a rule' USING ERRCODE = '23514',
      CONSTRAINT = 'group_collection_picks_or_rule';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER check_collection_parts BEFORE INSERT OR UPDATE ON public.group_collection_members
  FOR EACH ROW EXECUTE FUNCTION app.check_collection_parts();
CREATE TRIGGER check_collection_parts BEFORE INSERT OR UPDATE ON public.group_collection_rules
  FOR EACH ROW EXECUTE FUNCTION app.check_collection_parts();
--> statement-breakpoint

-- The closure of every club's tree (per club: tenant RLS).
DO $$
DECLARE
  v_club uuid;
BEGIN
  FOR v_club IN SELECT id FROM public.clubs ORDER BY id LOOP
    PERFORM set_config('app.club_id', v_club::text, true);
    INSERT INTO public.group_ancestors (club_id, group_id, ancestor_id, depth)
    WITH RECURSIVE up AS (
      SELECT g.id AS group_id, g.id AS ancestor_id, g.parent_group_id AS next_id, 0 AS depth
      FROM public.groups g WHERE g.club_id = v_club
      UNION ALL
      SELECT up.group_id, p.id, p.parent_group_id, up.depth + 1
      FROM up JOIN public.groups p ON p.id = up.next_id
      WHERE up.depth < 100)
    SELECT v_club, group_id, ancestor_id, depth FROM up
    ON CONFLICT DO NOTHING;
  END LOOP;
  PERFORM set_config('app.club_id', '', true);
END
$$;
--> statement-breakpoint

-- Whether a group's own fields match a collection's rule.
CREATE FUNCTION app.collection_rule_matches(r public.group_collection_rules, g public.groups)
  RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT g.archived_at IS NULL AND g.kind <> 'collection'
    AND (r.kinds IS NULL OR g.kind = ANY (r.kinds))
    AND (r.sport IS NULL OR lower(g.sport) = lower(r.sport))
    AND (r.gender_category IS NULL OR g.gender_category = r.gender_category)
    AND (r.birth_year_from IS NULL OR coalesce(g.birth_year_from, g.birth_year_to) >= r.birth_year_from)
    AND (r.birth_year_to IS NULL OR coalesce(g.birth_year_to, g.birth_year_from) <= r.birth_year_to)
    AND (r.level IS NULL OR lower(g.level) = lower(r.level))
$$;

-- Whether a collection includes the group (picked, or by its rule).
CREATE FUNCTION app.collection_includes_group(p_collection uuid, p_group uuid) RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.group_collection_members m
                 WHERE m.group_id = p_group AND m.collection_id = p_collection)
    OR EXISTS (SELECT 1 FROM public.group_collection_rules r JOIN public.groups g ON g.id = p_group
               WHERE r.collection_id = p_collection AND app.collection_rule_matches(r, g))
$$;
REVOKE ALL ON FUNCTION app.collection_includes_group(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.collection_includes_group(uuid, uuid) TO clubadmin_app;

-- A collection's groups: its picks, or the club's groups its rule matches
-- (by the club's index of active groups).
CREATE FUNCTION app.collection_groups(p_collection uuid) RETURNS TABLE (group_id uuid)
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT m.group_id FROM public.group_collection_members m WHERE m.collection_id = p_collection
  UNION
  SELECT g.id FROM public.group_collection_rules r
  JOIN public.groups g ON g.club_id = r.club_id AND g.archived_at IS NULL
  WHERE r.collection_id = p_collection AND app.collection_rule_matches(r, g)
$$;
REVOKE ALL ON FUNCTION app.collection_groups(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.collection_groups(uuid) TO clubadmin_app;

-- The groups whose members a group reaches: itself and everything below it
-- (a section), or its groups and everything below them (a collection).
CREATE FUNCTION app.reached_groups(p_group uuid) RETURNS TABLE (group_id uuid)
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT a.group_id FROM public.groups g
  JOIN public.group_ancestors a ON a.club_id = g.club_id AND a.ancestor_id = g.id
  WHERE g.id = p_group AND g.kind <> 'collection'
  UNION
  SELECT a.group_id FROM public.groups g
  CROSS JOIN LATERAL app.collection_groups(g.id) c
  JOIN public.group_ancestors a ON a.club_id = g.club_id AND a.ancestor_id = c.group_id
  WHERE g.id = p_group AND g.kind = 'collection'
$$;
REVOKE ALL ON FUNCTION app.reached_groups(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.reached_groups(uuid) TO clubadmin_app;

-- The groups whose announcements and documents may reach the people (the
-- board and "Mina dokument" take their candidates from these): their own
-- groups, and the groups above them and the collections that include one of
-- those when an audience of the club names them with `group_tree` or
-- `collection` (only then can such a group's announcement or file reach
-- someone outside it). The club-wide checks use audience_entries_reach_idx
-- (only such entries), so a club that does not use them pays two index
-- probes. ROWS 10: a person's groups, not a table's (the callers' plans).
CREATE INDEX audience_entries_reach_idx ON public.audience_entries (club_id, kind, group_id)
  WHERE kind IN ('group_tree', 'collection');
CREATE FUNCTION app.reach_groups_of(p_club uuid, p_people uuid[]) RETURNS TABLE (group_id uuid)
  ROWS 10 LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_tree boolean;
  v_coll boolean;
BEGIN
  v_tree := EXISTS (SELECT 1 FROM public.audience_entries e
                    WHERE e.club_id = p_club AND e.kind = 'group_tree');
  v_coll := EXISTS (SELECT 1 FROM public.audience_entries e
                    WHERE e.club_id = p_club AND e.kind = 'collection');
  IF NOT v_tree AND NOT v_coll THEN
    RETURN QUERY SELECT DISTINCT gm.group_id FROM public.group_memberships gm
      WHERE gm.person_id = ANY (p_people) AND gm.club_id = p_club AND gm.valid_to IS NULL;
    RETURN;
  END IF;
  RETURN QUERY
  WITH direct AS MATERIALIZED (
    SELECT DISTINCT gm.group_id AS id FROM public.group_memberships gm
    WHERE gm.person_id = ANY (p_people) AND gm.club_id = p_club AND gm.valid_to IS NULL),
  mine AS MATERIALIZED (
    SELECT DISTINCT a.ancestor_id AS id FROM direct
    JOIN public.group_ancestors a ON a.group_id = direct.id),
  colls AS (
    SELECT m.collection_id AS id FROM mine
    JOIN public.group_collection_members m ON m.group_id = mine.id
    WHERE v_coll
    UNION
    SELECT r.collection_id FROM public.group_collection_rules r
    JOIN public.groups g ON g.id IN (SELECT mine.id FROM mine)
    WHERE v_coll AND r.club_id = p_club AND app.collection_rule_matches(r, g))
  SELECT direct.id FROM direct
  UNION
  SELECT mine.id FROM mine WHERE v_tree AND EXISTS (
    SELECT 1 FROM public.audience_entries e
    WHERE e.club_id = p_club AND e.kind = 'group_tree' AND e.group_id = mine.id)
  UNION
  SELECT colls.id FROM colls WHERE EXISTS (
    SELECT 1 FROM public.audience_entries e
    WHERE e.club_id = p_club AND e.kind = 'collection' AND e.group_id = colls.id);
END
$$;
REVOKE ALL ON FUNCTION app.reach_groups_of(uuid, uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.reach_groups_of(uuid, uuid[]) TO clubadmin_app;
--> statement-breakpoint

-- Audiences (ADR 0049) gain `group_tree` and `collection`.
ALTER TABLE public.audience_entries DROP CONSTRAINT audience_entries_kind;
ALTER TABLE public.audience_entries ADD CONSTRAINT audience_entries_kind
  CHECK (kind IN ('club', 'group', 'group_roles', 'club_role', 'public', 'group_tree', 'collection')) NOT VALID;
ALTER TABLE public.audience_entries VALIDATE CONSTRAINT audience_entries_kind;
ALTER TABLE public.audience_entries DROP CONSTRAINT audience_entries_shape;
ALTER TABLE public.audience_entries ADD CONSTRAINT audience_entries_shape CHECK (
  (kind IN ('club', 'public') AND group_id IS NULL AND role_ids IS NULL AND role_id IS NULL)
  OR (kind IN ('group', 'group_tree', 'collection') AND group_id IS NOT NULL AND role_ids IS NULL
    AND role_id IS NULL)
  OR (kind = 'group_roles' AND group_id IS NOT NULL AND cardinality(role_ids) BETWEEN 1 AND 20
    AND role_id IS NULL)
  OR (kind = 'club_role' AND group_id IS NULL AND role_ids IS NULL AND role_id IS NOT NULL)) NOT VALID;
ALTER TABLE public.audience_entries VALIDATE CONSTRAINT audience_entries_shape;

-- Whether a `group_tree` or `collection` entry reaches the person (or a
-- ward who receives messages through them): a group with its descendants
-- when the person is in a group whose ancestors include it (the person's
-- memberships, then the closure's primary key); a collection when one of
-- those groups or the groups above them is in it. A function of its own, so
-- app.audience_includes keeps its plans for the other kinds (it is called
-- only for these two).
CREATE FUNCTION app.audience_reaches(p_kind text, p_club uuid, p_group uuid, p_person uuid)
  RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH who AS MATERIALIZED (
    SELECT p_person AS person_id
    UNION
    SELECT g.ward_person_id FROM public.guardianships g
    WHERE g.guardian_person_id = p_person AND g.status = 'active' AND g.valid_to IS NULL
      AND 'receive_messages' = ANY (g.rights)),
  mine AS MATERIALIZED (
    SELECT DISTINCT a.ancestor_id FROM who
    JOIN public.group_memberships gm ON gm.person_id = who.person_id
    JOIN public.group_ancestors a ON a.group_id = gm.group_id
    WHERE gm.club_id = p_club AND gm.valid_to IS NULL)
  SELECT CASE p_kind
    WHEN 'group_tree' THEN EXISTS (SELECT 1 FROM mine WHERE mine.ancestor_id = p_group)
    WHEN 'collection' THEN EXISTS (
      SELECT 1 FROM mine WHERE app.collection_includes_group(p_group, mine.ancestor_id))
    ELSE false END
$$;
REVOKE ALL ON FUNCTION app.audience_reaches(text, uuid, uuid, uuid) FROM PUBLIC;

-- As 0042, with the entries `group_tree` and `collection` (app.audience_reaches)
-- in an EXISTS of their own after the others: inside the first one they
-- changed its plan (the folder list read a third more pages).
CREATE OR REPLACE FUNCTION app.audience_includes(p_audience uuid, p_person uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  WITH who AS MATERIALIZED (
    SELECT p_person AS person_id
    UNION
    SELECT g.ward_person_id FROM public.guardianships g
    WHERE g.guardian_person_id = p_person AND g.status = 'active' AND g.valid_to IS NULL
      AND 'receive_messages' = ANY (g.rights)),
  e AS MATERIALIZED (
    SELECT e.kind, e.club_id, e.group_id, e.role_ids, e.role_id
    FROM public.audience_entries e WHERE e.audience_id = p_audience)
  SELECT p_person IS NOT NULL AND EXISTS (
    SELECT 1 FROM e
    WHERE e.kind = 'public'
      OR (e.kind = 'club' AND (
        EXISTS (SELECT 1 FROM public.club_memberships m JOIN who ON who.person_id = m.person_id
                WHERE m.club_id = e.club_id AND m.valid_to IS NULL AND m.status IN ('active', 'paused'))
        OR EXISTS (SELECT 1 FROM public.group_memberships gm JOIN who ON who.person_id = gm.person_id
                   WHERE gm.club_id = e.club_id AND gm.valid_to IS NULL)
        OR EXISTS (SELECT 1 FROM public.club_role_assignments r
                   WHERE r.person_id = p_person AND r.club_id = e.club_id AND r.valid_to IS NULL)))
      OR (e.kind = 'group' AND EXISTS (
        SELECT 1 FROM public.group_memberships gm JOIN who ON who.person_id = gm.person_id
        WHERE gm.group_id = e.group_id AND gm.valid_to IS NULL))
      OR (e.kind = 'group_roles' AND EXISTS (
        SELECT 1 FROM public.group_memberships gm JOIN who ON who.person_id = gm.person_id
        WHERE gm.group_id = e.group_id AND gm.valid_to IS NULL AND gm.role_id = ANY (e.role_ids)))
      OR (e.kind = 'club_role' AND EXISTS (
        SELECT 1 FROM public.club_role_assignments r
        WHERE r.person_id = p_person AND r.role_id = e.role_id AND r.valid_to IS NULL)))
    OR p_person IS NOT NULL AND EXISTS (
      SELECT 1 FROM e WHERE e.kind IN ('group_tree', 'collection')
        AND app.audience_reaches(e.kind, e.club_id, e.group_id, p_person))
$$;

-- The people an audience includes (push for a new document).
CREATE OR REPLACE FUNCTION app.audience_people(p_audience uuid) RETURNS TABLE (person_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  WITH e AS MATERIALIZED (
    SELECT e.kind, e.club_id, e.group_id, e.role_ids, e.role_id
    FROM public.audience_entries e WHERE e.audience_id = p_audience),
  trees AS MATERIALIZED (
    SELECT DISTINCT r.group_id FROM e CROSS JOIN LATERAL app.reached_groups(e.group_id) r
    WHERE e.kind IN ('group_tree', 'collection')),
  direct AS (
    SELECT m.person_id FROM e JOIN public.club_memberships m ON m.club_id = e.club_id
    WHERE e.kind = 'club' AND m.valid_to IS NULL AND m.status IN ('active', 'paused')
    UNION
    SELECT gm.person_id FROM e JOIN public.group_memberships gm ON gm.club_id = e.club_id
    WHERE e.kind = 'club' AND gm.valid_to IS NULL
    UNION
    SELECT gm.person_id FROM e JOIN public.group_memberships gm ON gm.group_id = e.group_id
    WHERE e.kind = 'group' AND gm.valid_to IS NULL
    UNION
    SELECT gm.person_id FROM e JOIN public.group_memberships gm ON gm.group_id = e.group_id
    WHERE e.kind = 'group_roles' AND gm.valid_to IS NULL AND gm.role_id = ANY (e.role_ids)
    UNION
    SELECT gm.person_id FROM trees JOIN public.group_memberships gm ON gm.group_id = trees.group_id
    WHERE gm.valid_to IS NULL),
  roles AS (
    SELECT r.person_id FROM e JOIN public.club_role_assignments r
      ON r.club_id = e.club_id AND (e.kind = 'club' OR (e.kind = 'club_role' AND r.role_id = e.role_id))
    WHERE e.kind IN ('club', 'club_role') AND r.valid_to IS NULL)
  SELECT person_id FROM direct
  UNION
  SELECT g.guardian_person_id FROM direct JOIN public.guardianships g ON g.ward_person_id = direct.person_id
  WHERE g.status = 'active' AND g.valid_to IS NULL AND 'receive_messages' = ANY (g.rights)
  UNION
  SELECT person_id FROM roles
$$;

-- The people an audience given as entries would include (the composer).
CREATE OR REPLACE FUNCTION app.entries_people(p_club uuid, p_entries jsonb) RETURNS TABLE (person_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  WITH e AS MATERIALIZED (
    SELECT x.kind, p_club AS club_id, x."groupId" AS group_id,
      coalesce(x."roleIds", '{}') AS role_ids, x."roleId" AS role_id
    FROM jsonb_to_recordset(p_entries) AS x(kind text, "groupId" uuid, "roleIds" uuid[], "roleId" uuid)),
  trees AS MATERIALIZED (
    SELECT DISTINCT r.group_id FROM e
    JOIN public.groups g ON g.id = e.group_id AND g.club_id = e.club_id
    CROSS JOIN LATERAL app.reached_groups(g.id) r
    WHERE e.kind IN ('group_tree', 'collection')),
  direct AS (
    SELECT m.person_id FROM e JOIN public.club_memberships m ON m.club_id = e.club_id
    WHERE e.kind = 'club' AND m.valid_to IS NULL AND m.status IN ('active', 'paused')
    UNION
    SELECT gm.person_id FROM e JOIN public.group_memberships gm ON gm.club_id = e.club_id
    WHERE e.kind = 'club' AND gm.valid_to IS NULL
    UNION
    SELECT gm.person_id FROM e JOIN public.group_memberships gm
      ON gm.group_id = e.group_id AND gm.club_id = e.club_id
    WHERE e.kind = 'group' AND gm.valid_to IS NULL
    UNION
    SELECT gm.person_id FROM e JOIN public.group_memberships gm
      ON gm.group_id = e.group_id AND gm.club_id = e.club_id
    WHERE e.kind = 'group_roles' AND gm.valid_to IS NULL AND gm.role_id = ANY (e.role_ids)
    UNION
    SELECT gm.person_id FROM trees JOIN public.group_memberships gm
      ON gm.group_id = trees.group_id AND gm.club_id = p_club
    WHERE gm.valid_to IS NULL),
  roles AS (
    SELECT r.person_id FROM e JOIN public.club_role_assignments r
      ON r.club_id = e.club_id AND (e.kind = 'club' OR (e.kind = 'club_role' AND r.role_id = e.role_id))
    WHERE e.kind IN ('club', 'club_role') AND r.valid_to IS NULL)
  SELECT person_id FROM direct
  UNION
  SELECT g.guardian_person_id FROM direct CROSS JOIN LATERAL (
    SELECT g.guardian_person_id FROM public.guardianships g
    WHERE g.ward_person_id = direct.person_id AND g.valid_to IS NULL
      AND g.status = 'active' AND 'receive_messages' = ANY (g.rights)
    OFFSET 0) g
  UNION
  SELECT person_id FROM roles
$$;
--> statement-breakpoint

-- "Anslagstavlan": as 0044, but a person's groups include the groups above
-- them and the collections that include them (app.reach_groups_of), so a
-- section's and a collection's announcements are candidates too.
CREATE OR REPLACE FUNCTION app.my_announcements(p_cursor uuid, p_limit integer, p_pinned boolean)
  RETURNS TABLE (announcement_id uuid, club_id uuid, club_name text, group_id uuid,
    group_name text, title text, body text, channels text[], important boolean,
    pinned_until timestamptz, expires_at timestamptz, sent_at timestamptz,
    edited_at timestamptz, created_by_person_id uuid, is_read boolean)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_me uuid := app.current_person_id();
  v_prev text := coalesce(current_setting('app.club_id', true), '');
  v_clubs uuid[];
  v_club uuid;
  v_at timestamptz;
  v_id uuid;
BEGIN
  IF v_me IS NULL THEN
    RETURN;
  END IF;
  SELECT coalesce(array_agg(DISTINCT c), '{}') INTO v_clubs FROM (
    SELECT m.club_id AS c FROM public.club_memberships m
    WHERE m.person_id = ANY (app.self_and_wards()) AND m.valid_to IS NULL
      AND m.status IN ('active', 'paused')
    UNION SELECT gm.club_id FROM public.group_memberships gm
    WHERE gm.person_id = ANY (app.self_and_wards()) AND gm.valid_to IS NULL
    UNION SELECT r.club_id FROM public.club_role_assignments r
    WHERE r.person_id = v_me AND r.valid_to IS NULL) x;
  IF p_cursor IS NOT NULL AND NOT p_pinned THEN
    FOREACH v_club IN ARRAY v_clubs LOOP
      PERFORM set_config('app.club_id', v_club::text, true);
      SELECT a.sent_at, a.id INTO v_at, v_id FROM public.announcements a WHERE a.id = p_cursor;
      EXIT WHEN v_id IS NOT NULL;
    END LOOP;
    IF v_id IS NULL THEN
      PERFORM set_config('app.club_id', v_prev, true);
      RETURN;
    END IF;
  END IF;
  FOREACH v_club IN ARRAY v_clubs LOOP
    PERFORM set_config('app.club_id', v_club::text, true);
    RETURN QUERY
    WITH who AS MATERIALIZED (
      SELECT v_me AS person_id
      UNION
      SELECT g.ward_person_id FROM public.guardianships g
      WHERE g.guardian_person_id = v_me AND g.status = 'active' AND g.valid_to IS NULL
        AND 'receive_messages' = ANY (g.rights)),
    my_groups AS MATERIALIZED (
      SELECT r.group_id FROM app.reach_groups_of(v_club, ARRAY(SELECT who.person_id FROM who)) r),
    candidates AS (
      SELECT c.* FROM my_groups g CROSS JOIN LATERAL (
        SELECT a.id, a.sent_at, a.audience_id FROM public.announcements a
        WHERE a.group_id = g.group_id AND a.sent_at IS NOT NULL AND a.withdrawn_at IS NULL
          AND (a.expires_at IS NULL OR a.expires_at > now())
          AND (NOT p_pinned OR a.pinned_until > now())
          AND (v_id IS NULL OR (a.sent_at, a.id) < (v_at, v_id))
        ORDER BY a.sent_at DESC, a.id DESC LIMIT p_limit * 3) c
      UNION ALL
      (SELECT a.id, a.sent_at, a.audience_id FROM public.announcements a
       WHERE a.club_id = v_club AND a.group_id IS NULL AND a.sent_at IS NOT NULL
         AND a.withdrawn_at IS NULL AND (a.expires_at IS NULL OR a.expires_at > now())
         AND (NOT p_pinned OR a.pinned_until > now())
         AND (v_id IS NULL OR (a.sent_at, a.id) < (v_at, v_id))
       ORDER BY a.sent_at DESC, a.id DESC LIMIT p_limit * 3)),
    pick AS (
      SELECT c.id, c.sent_at FROM candidates c
      WHERE app.audience_includes(c.audience_id, v_me)
      ORDER BY c.sent_at DESC, c.id DESC
      LIMIT p_limit)
    SELECT a.id, a.club_id, cl.name, a.group_id, g.name, a.title, a.body, a.channels,
      a.important, a.pinned_until, a.expires_at, a.sent_at, a.edited_at,
      a.created_by_person_id, app.announcement_read(a.id, v_me)
    FROM pick
    JOIN public.announcements a ON a.id = pick.id
    JOIN public.clubs cl ON cl.id = a.club_id
    LEFT JOIN public.groups g ON g.id = a.group_id;
  END LOOP;
  PERFORM set_config('app.club_id', v_prev, true);
END
$$;

-- "Mina dokument": as 0043, with the groups above the person's groups and
-- the collections that include them (app.reach_groups_of).
CREATE OR REPLACE FUNCTION app.my_documents(p_cursor uuid, p_limit integer)
  RETURNS TABLE (document_id uuid, club_id uuid, club_name text, group_id uuid, group_name text,
    folder_id uuid, name text, kind text, own_audience boolean, published_at timestamptz,
    updated_at timestamptz, delete_after date, current_version jsonb, is_new boolean)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_me uuid := app.current_person_id();
  v_prev text := coalesce(current_setting('app.club_id', true), '');
  v_clubs uuid[];
  v_club uuid;
  v_at timestamptz;
  v_id uuid;
BEGIN
  IF v_me IS NULL THEN
    RETURN;
  END IF;
  SELECT coalesce(array_agg(DISTINCT c), '{}') INTO v_clubs FROM (
    SELECT m.club_id AS c FROM public.club_memberships m
    WHERE m.person_id = ANY (app.self_and_wards()) AND m.valid_to IS NULL
      AND m.status IN ('active', 'paused')
    UNION SELECT gm.club_id FROM public.group_memberships gm
    WHERE gm.person_id = ANY (app.self_and_wards()) AND gm.valid_to IS NULL
    UNION SELECT r.club_id FROM public.club_role_assignments r
    WHERE r.person_id = v_me AND r.valid_to IS NULL) x;
  IF p_cursor IS NOT NULL THEN
    FOREACH v_club IN ARRAY v_clubs LOOP
      PERFORM set_config('app.club_id', v_club::text, true);
      SELECT d.published_at, d.id INTO v_at, v_id FROM public.documents d WHERE d.id = p_cursor;
      EXIT WHEN v_id IS NOT NULL;
    END LOOP;
    IF v_id IS NULL THEN
      PERFORM set_config('app.club_id', v_prev, true);
      RETURN;
    END IF;
  END IF;
  FOREACH v_club IN ARRAY v_clubs LOOP
    PERFORM set_config('app.club_id', v_club::text, true);
    RETURN QUERY
    WITH who AS MATERIALIZED (
      SELECT v_me AS person_id
      UNION
      SELECT g.ward_person_id FROM public.guardianships g
      WHERE g.guardian_person_id = v_me AND g.status = 'active' AND g.valid_to IS NULL
        AND 'receive_messages' = ANY (g.rights)),
    my_groups AS MATERIALIZED (
      SELECT r.group_id FROM app.reach_groups_of(v_club, ARRAY(SELECT who.person_id FROM who)) r),
    candidates AS (
      SELECT c.* FROM my_groups g CROSS JOIN LATERAL (
        SELECT d.id, d.published_at FROM public.documents d
        WHERE d.group_id = g.group_id AND d.deleted_at IS NULL AND d.published_at IS NOT NULL
          AND (v_id IS NULL OR (d.published_at, d.id) < (v_at, v_id))
        ORDER BY d.published_at DESC, d.id DESC LIMIT p_limit * 3) c
      UNION ALL
      (SELECT d.id, d.published_at FROM public.documents d
       WHERE d.club_id = v_club AND d.group_id IS NULL AND d.deleted_at IS NULL
         AND d.published_at IS NOT NULL
         AND (v_id IS NULL OR (d.published_at, d.id) < (v_at, v_id))
       ORDER BY d.published_at DESC, d.id DESC LIMIT p_limit * 3)),
    pick AS (
      SELECT c.id, c.published_at FROM candidates c
      WHERE app.document_readable(c.id, v_me)
      ORDER BY c.published_at DESC, c.id DESC
      LIMIT p_limit)
    SELECT d.id, d.club_id, cl.name, d.group_id, g.name, d.folder_id, d.name, d.kind,
      d.audience_id IS NOT NULL, d.published_at, d.updated_at, d.delete_after,
      jsonb_build_object('id', v.id, 'document_id', v.document_id, 'number', v.number,
        'object_key', v.object_key, 'file_name', v.file_name, 'size', v.size::text,
        'content_type', v.content_type, 'sha256', v.sha256, 'status', v.status,
        'uploaded_by_person_id', v.uploaded_by_person_id, 'uploaded_at', v.uploaded_at::text,
        'created_at', v.created_at::text),
      d.published_at > coalesce((
        SELECT w.last_seen_at FROM public.document_views w
        WHERE w.person_id = v_me AND w.club_id = d.club_id
          AND w.group_id IS NOT DISTINCT FROM d.group_id), '-infinity')
    FROM pick
    JOIN public.documents d ON d.id = pick.id
    JOIN public.clubs cl ON cl.id = d.club_id
    LEFT JOIN public.groups g ON g.id = d.group_id
    JOIN public.document_versions v ON v.id = d.current_version_id;
  END LOOP;
  PERFORM set_config('app.club_id', v_prev, true);
END
$$;
--> statement-breakpoint

-- Chats: a section's and a collection's default channel reach the reached
-- members (ADR 0069 decision 4), shown with their reason.
ALTER TABLE public.chat_members DROP CONSTRAINT chat_members_reason;
ALTER TABLE public.chat_members ADD CONSTRAINT chat_members_reason CHECK (reason IN (
  'creator', 'added', 'joined', 'group', 'guardian_auto', 'guardian_joined', 'leader_joined',
  'group_tree', 'collection')) NOT VALID;
ALTER TABLE public.chat_members VALIDATE CONSTRAINT chat_members_reason;

-- A group's default channel brought up to who it reaches, for everyone
-- (p_person null) or one person (their membership changed): the group's
-- own members (reason `group`; guests only if the group lets them in), and
-- for a section the members of every group below it (`group_tree`), for a
-- collection the members of its groups and the groups below them
-- (`collection`), each by that group's guest setting. Created on first use.
CREATE FUNCTION app.chat_sync_group_for(p_group uuid, p_person uuid)
  RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_club uuid;
  v_name text;
  v_archived timestamptz;
  v_chat uuid;
  v_kind text;
  v_people uuid[];
  v_prot boolean[];
  v_reasons text[];
BEGIN
  SELECT g.club_id, g.name, g.archived_at, g.kind
  INTO v_club, v_name, v_archived, v_kind
  FROM public.groups g WHERE g.id = p_group;
  IF v_club IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT c.id INTO v_chat FROM public.chats c WHERE c.default_for_group_id = p_group;
  IF v_chat IS NULL THEN
    IF v_archived IS NOT NULL THEN
      RETURN NULL;
    END IF;
    INSERT INTO public.chats (club_id, kind, name, visibility, default_for_group_id)
    VALUES (v_club, 'channel', left(v_name, 80), 'open', p_group)
    RETURNING id INTO v_chat;
    INSERT INTO public.chat_groups (club_id, chat_id, group_id) VALUES (v_club, v_chat, p_group);
  END IF;
  IF v_archived IS NOT NULL THEN
    UPDATE public.chats SET archived_at = coalesce(archived_at, now()) WHERE id = v_chat;
    RETURN v_chat;
  END IF;

  WITH reach AS (
    SELECT p_group AS group_id
    UNION
    SELECT r.group_id FROM app.reached_groups(p_group) r
    WHERE v_kind IN ('section', 'collection')),
  people_now AS (
    SELECT DISTINCT ON (gm.person_id) gm.person_id,
      coalesce(p.protected_identity, false) OR coalesce(cp.protected_identity_club, false) AS prot,
      CASE WHEN gm.group_id = p_group THEN 'group'
           WHEN v_kind = 'collection' THEN 'collection' ELSE 'group_tree' END AS reason
    FROM reach
    JOIN public.group_memberships gm ON gm.group_id = reach.group_id AND gm.club_id = v_club
    JOIN public.groups mg ON mg.id = gm.group_id
    JOIN public.people p ON p.id = gm.person_id
    LEFT JOIN public.club_profiles cp ON cp.club_id = v_club AND cp.person_id = gm.person_id
    WHERE gm.valid_to IS NULL AND (mg.guests_in_channel OR NOT gm.guest)
      AND (p_person IS NULL OR gm.person_id = p_person)
    ORDER BY gm.person_id, (gm.group_id = p_group) DESC)
  SELECT coalesce(array_agg(n.person_id), '{}'), coalesce(array_agg(n.prot), '{}'),
    coalesce(array_agg(n.reason), '{}')
  INTO v_people, v_prot, v_reasons
  FROM people_now n;

  INSERT INTO public.chat_members AS cm (club_id, chat_id, person_id, status, reason)
  SELECT v_club, v_chat, n.person_id, CASE WHEN n.prot THEN 'offered' ELSE 'active' END, n.reason
  FROM unnest(v_people, v_prot, v_reasons) AS n(person_id, prot, reason)
  ON CONFLICT (chat_id, person_id) DO UPDATE
    SET status = excluded.status, reason = excluded.reason, left_at = NULL,
        removed_by_person_id = NULL, joined_at = now()
  WHERE cm.status = 'left' AND cm.removed_by_person_id IS DISTINCT FROM cm.person_id;

  -- Someone reached another way now (moved from a team into the section).
  UPDATE public.chat_members cm SET reason = n.reason
  FROM unnest(v_people, v_reasons) AS n(person_id, reason)
  WHERE cm.chat_id = v_chat AND cm.person_id = n.person_id AND cm.status <> 'left'
    AND cm.reason IN ('group', 'group_tree', 'collection') AND cm.reason <> n.reason;

  UPDATE public.chat_members cm SET status = 'left', left_at = now()
  WHERE cm.chat_id = v_chat AND cm.reason IN ('group', 'group_tree', 'collection')
    AND cm.status <> 'left' AND (p_person IS NULL OR cm.person_id = p_person)
    AND NOT (cm.person_id = ANY (v_people));

  PERFORM app.chat_enforce_guardians(v_chat);
  RETURN v_chat;
END
$$;
REVOKE ALL ON FUNCTION app.chat_sync_group_for(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.chat_sync_group_for(uuid, uuid) TO clubadmin_app;

CREATE OR REPLACE FUNCTION app.chat_sync_group(p_group uuid)
  RETURNS uuid
  LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT app.chat_sync_group_for(p_group, NULL)
$$;

-- A person's chats in a club (as 0037): the default channels of their
-- groups, of the sections above them and of the collections that include
-- them (only the person is synced there), and of the channels they are in
-- by such a reason; then the guardian rule.
CREATE OR REPLACE FUNCTION app.chat_sync_person(p_person uuid)
  RETURNS TABLE (chat_id uuid)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_club uuid := app.current_club_id();
  v_group uuid;
  v_chat uuid;
BEGIN
  IF v_club IS NULL THEN
    RAISE EXCEPTION 'chat_sync_person runs in a club context';
  END IF;
  IF NOT privacy.has_club_relationship(p_person, v_club) THEN
    RETURN QUERY
      UPDATE public.chat_members cm SET status = 'left', left_at = now()
      WHERE cm.club_id = v_club AND cm.person_id = p_person AND cm.status <> 'left'
      RETURNING cm.chat_id;
  END IF;
  FOR v_group IN
    SELECT gm.group_id FROM public.group_memberships gm
    WHERE gm.club_id = v_club AND gm.person_id = p_person AND gm.valid_to IS NULL
    UNION
    SELECT r.group_id FROM app.reach_groups_of(v_club, ARRAY[p_person]) r
    JOIN public.groups g ON g.id = r.group_id
    WHERE g.kind IN ('section', 'collection')
    UNION
    SELECT c.default_for_group_id FROM public.chat_members cm
    JOIN public.chats c ON c.id = cm.chat_id
    WHERE cm.club_id = v_club AND cm.person_id = p_person
      AND cm.reason IN ('group', 'group_tree', 'collection')
      AND cm.status <> 'left' AND c.default_for_group_id IS NOT NULL
  LOOP
    v_chat := app.chat_sync_group_for(v_group, p_person);
    IF v_chat IS NOT NULL THEN
      chat_id := v_chat;
      RETURN NEXT;
    END IF;
  END LOOP;
  FOR v_chat IN
    SELECT DISTINCT cm.chat_id FROM public.chat_members cm
    WHERE cm.club_id = v_club AND cm.status <> 'left'
      AND (cm.person_id = p_person OR cm.person_id IN (
        SELECT g.ward_person_id FROM public.guardianships g
        WHERE g.guardian_person_id = p_person AND g.valid_to IS NULL
        UNION
        SELECT g.guardian_person_id FROM public.guardianships g
        WHERE g.ward_person_id = p_person AND g.valid_to IS NULL))
  LOOP
    IF EXISTS (SELECT 1 FROM app.chat_enforce_guardians(v_chat)) THEN
      chat_id := v_chat;
      RETURN NEXT;
    END IF;
  END LOOP;
END
$$;
--> statement-breakpoint

-- Cost centres in a tree (ADR 0063, ADR 0069 decision 7).
ALTER TABLE public.accounting_objects ADD COLUMN parent_id uuid;
ALTER TABLE public.accounting_objects ADD CONSTRAINT accounting_objects_parent_fk
  FOREIGN KEY (club_id, parent_id) REFERENCES public.accounting_objects (club_id, id) NOT VALID;
ALTER TABLE public.accounting_objects VALIDATE CONSTRAINT accounting_objects_parent_fk;
ALTER TABLE public.accounting_objects ADD CONSTRAINT accounting_objects_parent CHECK (
  parent_id IS NULL OR (parent_id <> id AND dimension = 'cost_centre'));
CREATE INDEX accounting_objects_parent_idx ON public.accounting_objects (parent_id)
  WHERE parent_id IS NOT NULL;

DO $$
DECLARE
  v_club uuid;
BEGIN
  FOR v_club IN SELECT id FROM public.clubs ORDER BY id LOOP
    PERFORM set_config('app.club_id', v_club::text, true);
    UPDATE public.accounting_objects o SET parent_id = p.id
    FROM public.groups g
    JOIN public.accounting_objects p ON p.group_id = g.parent_group_id AND p.dimension = 'cost_centre'
    WHERE o.club_id = v_club AND o.group_id = g.id AND o.dimension = 'cost_centre'
      AND o.parent_id IS NULL;
  END LOOP;
  PERFORM set_config('app.club_id', '', true);
END
$$;
--> statement-breakpoint

-- A move re-parents the group's cost centre in the same transaction (to the
-- new parent group's cost centre, or none until the API creates it).
CREATE FUNCTION app.groups_reparent_cost_centre() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  UPDATE public.accounting_objects o
  SET parent_id = (SELECT p.id FROM public.accounting_objects p
                   WHERE p.group_id = NEW.parent_group_id AND p.dimension = 'cost_centre')
  WHERE o.group_id = NEW.id AND o.dimension = 'cost_centre';
  RETURN NULL;
END
$$;
CREATE TRIGGER groups_reparent_cost_centre AFTER UPDATE OF parent_group_id ON public.groups
  FOR EACH ROW WHEN (NEW.parent_group_id IS DISTINCT FROM OLD.parent_group_id)
  EXECUTE FUNCTION app.groups_reparent_cost_centre();
