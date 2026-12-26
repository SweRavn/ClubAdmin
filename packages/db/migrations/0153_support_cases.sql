-- P3.26 part D (ADR 0084, part D): support cases, and what an operator
-- may see of a club that has given access. Also the operators' part of
-- confirming the suspension of an administrator.
SET LOCAL lock_timeout = '3s';
--> statement-breakpoint
CREATE TABLE public.support_cases (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  club_id uuid NOT NULL REFERENCES public.clubs(id),
  -- Null once the person is erased.
  created_by_person_id uuid REFERENCES public.people(id),
  -- Encrypted (FieldEncryption, the installation's key). Null once its writer is erased.
  subject_sealed text,
  -- The page the case is about: its address without IDs or anything typed.
  page_path text CONSTRAINT support_cases_page CHECK (page_path ~ '^/[a-z0-9/:-]{0,199}$'),
  app_version text NOT NULL,
  -- `open` waits for the support, `waiting` for the club.
  status text NOT NULL DEFAULT 'open'
    CONSTRAINT support_cases_status CHECK (status IN ('open', 'waiting', 'closed')),
  handled_by_person_id uuid REFERENCES public.people(id),
  -- Access given before anybody handled the case is for them only.
  first_handled_by_person_id uuid REFERENCES public.people(id),
  -- Since when it waits for whoever it waits for.
  status_since timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT support_cases_closed CHECK ((status = 'closed') = (closed_at IS NOT NULL)),
  CONSTRAINT support_cases_club_unique UNIQUE (id, club_id)
);
CREATE INDEX support_cases_club_idx ON public.support_cases (club_id, id);
CREATE INDEX support_cases_open_idx ON public.support_cases (id) WHERE status <> 'closed';
CREATE INDEX support_cases_waiting_idx ON public.support_cases (status_since) WHERE status = 'waiting';
CREATE INDEX support_cases_closed_idx ON public.support_cases (closed_at) WHERE status = 'closed';
CREATE INDEX support_cases_created_by_idx ON public.support_cases (created_by_person_id);
--> statement-breakpoint
CREATE TABLE public.support_case_messages (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  case_id uuid NOT NULL,
  club_id uuid NOT NULL,
  from_support boolean NOT NULL,
  author_person_id uuid REFERENCES public.people(id),
  body_sealed text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT support_case_messages_case_fk FOREIGN KEY (case_id, club_id)
    REFERENCES public.support_cases (id, club_id) ON DELETE CASCADE
);
CREATE INDEX support_case_messages_case_idx ON public.support_case_messages (case_id, id);
CREATE INDEX support_case_messages_author_idx ON public.support_case_messages (author_person_id);
--> statement-breakpoint
-- The support's own notes on a case. No policy lets a club read them, also
-- not through its record history (history-columns.ts).
CREATE TABLE public.support_case_notes (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  case_id uuid NOT NULL REFERENCES public.support_cases (id) ON DELETE CASCADE,
  author_person_id uuid REFERENCES public.people(id),
  body_sealed text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX support_case_notes_case_idx ON public.support_case_notes (case_id, id);
--> statement-breakpoint
-- Access belongs to a case from now on, and is for whoever handles it. Rows
-- without a case are from before; they open nothing any more.
ALTER TABLE public.support_access_grants
  ADD COLUMN case_id uuid,
  ALTER COLUMN operator_person_id DROP NOT NULL,
  ALTER COLUMN reason DROP NOT NULL,
  ADD CONSTRAINT support_access_grants_case_fk FOREIGN KEY (case_id, club_id)
    REFERENCES public.support_cases (id, club_id) ON DELETE CASCADE NOT VALID,
  ADD CONSTRAINT support_access_grants_hours CHECK (
    case_id IS NULL OR expires_at <= created_at + interval '72 hours') NOT VALID;
ALTER TABLE public.support_access_grants VALIDATE CONSTRAINT support_access_grants_case_fk;
ALTER TABLE public.support_access_grants VALIDATE CONSTRAINT support_access_grants_hours;
CREATE INDEX support_access_grants_case_idx ON public.support_access_grants (case_id, id)
  WHERE case_id IS NOT NULL;
--> statement-breakpoint
SELECT app.enable_updated_at(t) FROM unnest(ARRAY['public.support_cases',
  'public.support_case_messages', 'public.support_case_notes']::regclass[]) t;
SELECT history.enable_history('public.support_cases', redact => ARRAY['subject_sealed']),
  history.enable_history('public.support_case_messages', redact => ARRAY['body_sealed']),
  history.enable_history('public.support_case_notes', redact => ARRAY['body_sealed']);
--> statement-breakpoint
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['support_cases', 'support_case_messages', 'support_case_notes'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY system_all ON public.%I TO laganda_app USING (app.is_system()) WITH CHECK (app.is_system())', t);
    EXECUTE format('CREATE POLICY retention_access ON public.%I TO laganda_retention USING (true) WITH CHECK (true)', t);
    EXECUTE format('CREATE POLICY operator_read ON public.%I FOR SELECT TO laganda_app USING ((SELECT app.has_operator_capability(''support'')))', t);
  END LOOP;
END
$$;
-- The club, when one of its people acts: never an operator acting on a club.
CREATE POLICY club_access ON public.support_cases TO laganda_app
  USING (club_id = app.current_club_id() AND app.current_actor_kind() = 'person')
  WITH CHECK (club_id = app.current_club_id() AND app.current_actor_kind() = 'person');
CREATE POLICY club_access ON public.support_case_messages TO laganda_app
  USING (club_id = app.current_club_id() AND app.current_actor_kind() = 'person')
  WITH CHECK (club_id = app.current_club_id() AND app.current_actor_kind() = 'person');
-- Nobody writes as the other side.
CREATE POLICY right_side ON public.support_case_messages AS RESTRICTIVE FOR INSERT TO laganda_app
  WITH CHECK (from_support = (app.current_actor_kind() = 'operator') OR app.is_system());

CREATE POLICY operator_update ON public.support_cases FOR UPDATE TO laganda_app
  USING ((SELECT app.has_operator_capability('support')) AND club_id = app.current_club_id())
  WITH CHECK (club_id = app.current_club_id());
CREATE POLICY operator_insert ON public.support_case_messages FOR INSERT TO laganda_app
  WITH CHECK ((SELECT app.has_operator_capability('support')) AND club_id = app.current_club_id()
    AND from_support AND author_person_id = app.current_person_id());
CREATE POLICY operator_insert ON public.support_case_notes FOR INSERT TO laganda_app
  WITH CHECK ((SELECT app.has_operator_capability('support'))
    AND author_person_id = app.current_person_id());
-- How many cases a club has open, for operators with `clubs` (a count on its page).
CREATE POLICY clubs_operator_count ON public.support_cases FOR SELECT TO laganda_app
  USING (status <> 'closed' AND club_id = app.current_club_id()
    AND (SELECT app.has_operator_capability('clubs')));
-- The names of clubs that have written, for operators with `support` (a lookup, as ops_clubs).
CREATE POLICY ops_support_lookup ON public.clubs FOR SELECT
  USING (app.setting('app.lookup') = 'ops_support' AND (SELECT app.has_operator_capability('support'))
    AND EXISTS (SELECT 1 FROM public.support_cases s WHERE s.club_id = clubs.id));
REVOKE DELETE ON public.support_case_messages, public.support_case_notes FROM laganda_app;
GRANT SELECT, UPDATE ON public.support_cases, public.support_case_messages, public.support_case_notes
  TO laganda_retention;
--> statement-breakpoint
-- Only a person of the club gives access or takes it back; operators read
-- that it is there. (Before: any transaction in the club could write it.)
DROP POLICY tenant_isolation ON public.support_access_grants;
DROP POLICY own_relationships ON public.support_access_grants;
CREATE POLICY club_access ON public.support_access_grants TO laganda_app
  USING (club_id = app.current_club_id() AND app.current_actor_kind() = 'person')
  WITH CHECK (club_id = app.current_club_id() AND app.current_actor_kind() = 'person');
CREATE POLICY system_all ON public.support_access_grants TO laganda_app
  USING (app.is_system()) WITH CHECK (app.is_system());
CREATE POLICY operator_read ON public.support_access_grants FOR SELECT TO laganda_app
  USING ((SELECT app.has_operator_capability('support')));
GRANT DELETE ON public.support_access_grants TO laganda_app;
GRANT UPDATE (revoked_at) ON public.support_access_grants TO laganda_retention;
CREATE POLICY system_deletes ON public.support_access_grants AS RESTRICTIVE FOR DELETE TO laganda_app
  USING (app.is_system());
CREATE POLICY system_deletes ON public.support_cases AS RESTRICTIVE FOR DELETE TO laganda_app
  USING (app.is_system());
--> statement-breakpoint
-- Until when a case's access is open; null when it is not. It is for the one
-- who handled the case when it was given (or handles it first), so taking a
-- case over does not bring it along, and it ends with the case, when it is
-- taken back, on time, and when whoever gave it may no longer give it. Asked
-- before every read. In the club's scope (withTenant).
CREATE FUNCTION app.support_access_until(p_case uuid) RETURNS timestamptz
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT g.expires_at FROM public.support_access_grants g
  JOIN public.support_cases c ON c.id = g.case_id AND c.club_id = g.club_id
  WHERE g.case_id = p_case AND g.club_id = app.current_club_id()
    AND g.revoked_at IS NULL AND g.expires_at > clock_timestamp()
    AND c.status <> 'closed'
    AND c.handled_by_person_id IS NOT DISTINCT FROM coalesce(g.operator_person_id, c.first_handled_by_person_id)
    AND EXISTS (
      SELECT 1 FROM public.club_role_assignments r
      JOIN public.role_permissions rp ON rp.club_id = r.club_id AND rp.role_id = r.role_id
      WHERE r.club_id = g.club_id AND r.person_id = g.granted_by_person_id AND r.valid_to IS NULL
        AND rp.permission = 'club.support.manage')
  ORDER BY g.id DESC LIMIT 1
$$;
REVOKE ALL ON FUNCTION app.support_access_until(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.support_access_until(uuid) TO laganda_app;

-- What the support calls the one who handles a case: the club reads it, as it
-- gives this person access. Null before somebody handles it.
CREATE POLICY handler_label ON public.support_cases FOR SELECT TO laganda_owner USING (true);
CREATE FUNCTION app.support_handler_label(p_case uuid) RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(o.label, '?') FROM public.support_cases c
  LEFT JOIN public.platform_operators o ON o.person_id = c.handled_by_person_id AND o.valid_to IS NULL
  WHERE c.id = p_case AND c.club_id = app.current_club_id() AND c.handled_by_person_id IS NOT NULL
$$;
REVOKE ALL ON FUNCTION app.support_handler_label(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.support_handler_label(uuid) TO laganda_app;
--> statement-breakpoint
-- A grant no longer makes an operator somebody of the club: it opened the
-- register, the rosters, documents and chats of the whole club, and nothing
-- of it was logged.
CREATE OR REPLACE FUNCTION app.has_club_relationship(p_club uuid) RETURNS boolean
  LANGUAGE plpgsql STABLE
  AS $$
DECLARE
  v_me uuid := app.current_person_id();
BEGIN
  IF v_me IS NULL THEN
    RETURN false;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.club_memberships m
    WHERE m.club_id = p_club AND m.person_id = ANY (app.self_and_wards())
      AND m.valid_to IS NULL AND m.status IN ('active', 'paused')
  ) THEN
    RETURN true;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.club_role_assignments r
    WHERE r.club_id = p_club AND r.person_id = v_me AND r.valid_to IS NULL
  ) THEN
    RETURN true;
  END IF;
  RETURN EXISTS (
    SELECT 1 FROM public.employments e
    WHERE e.club_id = p_club AND e.person_id = v_me
      AND e.starts_on <= current_date AND (e.ends_on IS NULL OR e.ends_on >= current_date)
  );
END
$$;
CREATE OR REPLACE FUNCTION app.related_club_ids() RETURNS uuid[]
  LANGUAGE sql STABLE
  SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT CASE WHEN app.current_person_id() IS NULL THEN '{}'::uuid[] ELSE ARRAY(
    SELECT m.club_id FROM public.club_memberships m
    WHERE m.person_id = ANY (app.self_and_wards()) AND m.valid_to IS NULL
      AND m.status IN ('active', 'paused')
    UNION
    SELECT r.club_id FROM public.club_role_assignments r
    WHERE r.person_id = app.current_person_id() AND r.valid_to IS NULL
    UNION
    SELECT e.club_id FROM public.employments e
    WHERE e.person_id = app.current_person_id()
      AND e.starts_on <= current_date AND (e.ends_on IS NULL OR e.ends_on >= current_date)
  ) END
$$;
--> statement-breakpoint
-- Suspensions of an administrator that wait for an operator: the club has two
-- administrators or fewer, and the operator is neither of the two people it
-- is about. IDs and codes; never who.
CREATE FUNCTION ops.suspensions_to_confirm() RETURNS TABLE (
    id uuid, club_id uuid, club_name text, reason text, demote boolean, created_at timestamptz, expires_at timestamptz)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_me uuid := app.current_person_id();
  v_kind text := app.setting('app.actor_kind');
  v_lookup text := app.setting('app.lookup');
BEGIN
  IF NOT coalesce(app.has_operator_capability('clubs'), false) THEN
    RETURN;
  END IF;
  PERFORM set_config('app.actor_kind', 'system_job', true);
  PERFORM set_config('app.lookup', 'administrator_jobs', true);
  RETURN QUERY
  SELECT s.id, s.club_id, c.name, s.reason, s.demote, s.created_at, s.expires_at
  FROM public.administrator_suspensions s
  JOIN public.clubs c ON c.id = s.club_id
  WHERE s.status = 'requested' AND s.expires_at > now()
    AND v_me NOT IN (s.target_person_id, s.requested_by_person_id)
    AND (SELECT count(*) FILTER (WHERE a.counts) FROM app.club_administrators(s.club_id) a) <= 2
  ORDER BY s.expires_at, s.id LIMIT 100;
  PERFORM set_config('app.lookup', coalesce(v_lookup, ''), true);
  PERFORM set_config('app.actor_kind', coalesce(v_kind, ''), true);
END
$$;
REVOKE ALL ON FUNCTION ops.suspensions_to_confirm() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ops.suspensions_to_confirm() TO laganda_app;
--> statement-breakpoint
-- `club.support.manage`: club managers. Added to the template as it is when
-- this runs, as in 0121.
ALTER FUNCTION app.builtin_role_template() RENAME TO builtin_role_template_before_0153;
CREATE FUNCTION app.builtin_role_template()
  RETURNS TABLE (template_key text, scope text, permission text)
  LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT * FROM app.builtin_role_template_before_0153()
  UNION ALL SELECT 'club_manager', 'club', 'club.support.manage'
$$;
--> statement-breakpoint
INSERT INTO public.club_type_role_permissions (club_type_role_id, permission)
SELECT r.id, t.permission
FROM app.builtin_role_template() t
JOIN public.club_type_roles r ON r.scope = t.scope AND r.key = t.template_key
WHERE t.permission = 'club.support.manage'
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
      WHERE t.permission = 'club.support.manage'
      ON CONFLICT (role_id, permission) DO NOTHING
      RETURNING role_id)
    UPDATE public.roles SET version = version + 1
    WHERE club_id = v_club AND id IN (SELECT DISTINCT role_id FROM added);
  END LOOP;
  PERFORM set_config('app.club_id', '', true);
END
$$;
--> statement-breakpoint
-- A person who is erased: what they wrote to the support goes, the case stays
-- as a row until it is deleted with the others (docs/gdpr.md).
CREATE FUNCTION privacy.erase_person_support(p_person_id uuid) RETURNS boolean
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_changed boolean := false;
BEGIN
  UPDATE public.support_case_messages SET body_sealed = NULL, author_person_id = NULL
  WHERE author_person_id = p_person_id AND NOT from_support;
  v_changed := v_changed OR FOUND;
  UPDATE public.support_case_messages SET author_person_id = NULL WHERE author_person_id = p_person_id;
  UPDATE public.support_case_notes SET author_person_id = NULL WHERE author_person_id = p_person_id;
  UPDATE public.support_cases SET subject_sealed = NULL, created_by_person_id = NULL
  WHERE created_by_person_id = p_person_id;
  v_changed := v_changed OR FOUND;
  UPDATE public.support_cases SET handled_by_person_id = NULL WHERE handled_by_person_id = p_person_id;
  UPDATE public.support_cases SET first_handled_by_person_id = NULL WHERE first_handled_by_person_id = p_person_id;
  UPDATE public.support_access_grants SET revoked_at = now()
  WHERE p_person_id IN (granted_by_person_id, operator_person_id) AND revoked_at IS NULL;
  RETURN v_changed;
END
$$;
REVOKE EXECUTE ON FUNCTION privacy.erase_person_support(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION privacy.erase_person_support(uuid) TO laganda_retention;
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
    E'\n  -- Support cases (P3.26 part D, ADR 0084).'
    || E'\n  v_changed := privacy.erase_person_support(p_person_id) OR v_changed;\n' || v_before);
END
$$;
