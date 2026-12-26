-- The club's data protection contact, part A (P3.31, ADR 0091).
-- - `privacy_cases`: a question about personal data, from a member, a
--   guardian or somebody without an account (their address is sealed), with
--   its last day; `privacy_case_messages`: the conversation, sealed, and who
--   has opened the case. Later parts add kinds of cases, not columns.
-- - The role template `data_protection_contact` in every club type and club:
--   the cases and the logs. `club_role_assignments.data_protection_officer`
--   is the choice "appointed data protection officer"; it ends with the role.
-- - app.privacy_case_handlers(): who gets a case. The API and the worker ask
--   it, so that the list, the reminders and the access agree.
-- - Erasure. app.builtin_role_template() is wrapped and privacy.erase_person()
--   gets one call, as in 0115.
-- Expand only: the previous release keeps working on this schema.
SET LOCAL lock_timeout = '3s';
--> statement-breakpoint

CREATE TABLE public.privacy_cases (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  kind text NOT NULL CONSTRAINT privacy_cases_kind CHECK (kind IN (
    'question', 'access', 'correction', 'erasure', 'objection', 'video_removal')),
  asker_kind text NOT NULL CONSTRAINT privacy_cases_asker_kind CHECK (asker_kind IN ('person', 'outsider')),
  asked_by_person_id uuid REFERENCES public.people (id),
  -- Whom it is about: the asker, or a child they may act for.
  subject_person_id uuid REFERENCES public.people (id),
  -- An outsider's email address (AAD: the row's ID) and the language to answer in.
  address_sealed text,
  locale text,
  -- `contact`, or `managers` when it is about the contact or their family.
  handled_by text NOT NULL DEFAULT 'contact'
    CONSTRAINT privacy_cases_handled_by CHECK (handled_by IN ('contact', 'managers')),
  state text NOT NULL DEFAULT 'waiting'
    CONSTRAINT privacy_cases_state CHECK (state IN ('waiting', 'answered', 'closed')),
  outcome text CONSTRAINT privacy_cases_outcome
    CHECK (outcome IN ('done', 'partly', 'refused', 'withdrawn')),
  -- When the question that waits came; the last day follows from it.
  asked_at timestamptz NOT NULL DEFAULT now(),
  due_at timestamptz NOT NULL,
  answered_at timestamptz,
  closed_at timestamptz,
  -- The reminder before the last day, and the latest one after it.
  reminded_at timestamptz,
  late_told_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT privacy_cases_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT privacy_cases_asker CHECK (CASE asker_kind
    WHEN 'person' THEN asked_by_person_id IS NOT NULL AND subject_person_id IS NOT NULL
      AND address_sealed IS NULL
    ELSE asked_by_person_id IS NULL AND subject_person_id IS NULL
      AND address_sealed IS NOT NULL AND locale IS NOT NULL END),
  CONSTRAINT privacy_cases_closed CHECK (
    (state = 'closed') = (closed_at IS NOT NULL) AND (state = 'closed') = (outcome IS NOT NULL))
);
-- The list: one state of the club, by the last day.
CREATE INDEX privacy_cases_club_state_idx ON public.privacy_cases (club_id, state, due_at, id);
CREATE INDEX privacy_cases_asker_idx ON public.privacy_cases (asked_by_person_id, id)
  WHERE asked_by_person_id IS NOT NULL;
CREATE INDEX privacy_cases_subject_idx ON public.privacy_cases (subject_person_id)
  WHERE subject_person_id IS NOT NULL;
-- How many have come from outside in a day.
CREATE INDEX privacy_cases_outside_idx ON public.privacy_cases (club_id, created_at)
  WHERE asker_kind = 'outsider';
-- The daily job, across the clubs.
CREATE INDEX privacy_cases_due_idx ON public.privacy_cases (due_at) WHERE state = 'waiting';
CREATE INDEX privacy_cases_answered_idx ON public.privacy_cases (answered_at) WHERE state = 'answered';
CREATE INDEX privacy_cases_closed_idx ON public.privacy_cases (closed_at) WHERE state = 'closed';
--> statement-breakpoint

CREATE TABLE public.privacy_case_messages (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  case_id uuid NOT NULL,
  -- `opened`: the author opened the case for the first time.
  kind text NOT NULL DEFAULT 'message'
    CONSTRAINT privacy_case_messages_kind CHECK (kind IN ('message', 'opened')),
  from_club boolean NOT NULL,
  author_person_id uuid REFERENCES public.people (id),
  -- The asker sees who answered, not only the role.
  shows_name boolean NOT NULL DEFAULT false,
  -- What was written (AAD: the row's ID).
  body_sealed text,
  -- An answer on its way to an outsider: the address and the text, sealed with
  -- the key the worker has; emptied when it is sent.
  email_sealed text,
  emailed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT privacy_case_messages_case_fk FOREIGN KEY (club_id, case_id)
    REFERENCES public.privacy_cases (club_id, id) ON DELETE CASCADE,
  CONSTRAINT privacy_case_messages_body CHECK ((kind = 'message') = (body_sealed IS NOT NULL))
);
CREATE INDEX privacy_case_messages_case_idx ON public.privacy_case_messages (club_id, case_id, id);
-- One per person, by the lock on the case: two people who turn out to be one
-- may both have opened it before they are merged.
CREATE INDEX privacy_case_messages_opened_idx
  ON public.privacy_case_messages (case_id, author_person_id) WHERE kind = 'opened';
CREATE INDEX privacy_case_messages_author_idx ON public.privacy_case_messages (author_person_id)
  WHERE author_person_id IS NOT NULL;
-- An answer that never went (the daily job takes the sealed address away).
CREATE INDEX privacy_case_messages_unsent_idx ON public.privacy_case_messages (created_at)
  WHERE email_sealed IS NOT NULL;
--> statement-breakpoint

SELECT app.enable_updated_at('public.privacy_cases'), app.enable_tenant_rls('public.privacy_cases'),
  history.enable_history('public.privacy_cases', redact => ARRAY['address_sealed']);
SELECT app.enable_updated_at('public.privacy_case_messages'),
  app.enable_tenant_rls('public.privacy_case_messages'),
  history.enable_history('public.privacy_case_messages', redact => ARRAY['body_sealed', 'email_sealed']);
-- "My questions", in every club; and the daily job finds the clubs with something to do.
CREATE POLICY own_read ON public.privacy_cases FOR SELECT TO laganda_app
  USING (asked_by_person_id = app.current_person_id());
CREATE POLICY system_read ON public.privacy_cases FOR SELECT TO laganda_app USING (app.is_system());
CREATE POLICY system_read ON public.privacy_case_messages FOR SELECT TO laganda_app USING (app.is_system());
--> statement-breakpoint

-- Whether the person with the role is the club's appointed data protection officer.
ALTER TABLE public.club_role_assignments ADD COLUMN data_protection_officer boolean NOT NULL DEFAULT false;
ALTER TABLE public.club_role_assignments DROP CONSTRAINT club_role_assignments_role;
ALTER TABLE public.club_role_assignments ADD CONSTRAINT club_role_assignments_role CHECK (role IN (
  'chair', 'vice_chair', 'treasurer', 'secretary', 'board_member', 'deputy_board_member', 'auditor',
  'nomination_committee', 'club_manager', 'registrar', 'safeguarding_officer', 'communications',
  'data_protection_contact', 'staff')) NOT VALID;
ALTER TABLE public.club_role_assignments VALIDATE CONSTRAINT club_role_assignments_role;
ALTER TABLE public.invitations DROP CONSTRAINT invitations_role_preset;
ALTER TABLE public.invitations ADD CONSTRAINT invitations_role_preset CHECK (role_preset IS NULL
  OR role_preset IN ('chair', 'vice_chair', 'treasurer', 'secretary', 'board_member',
  'deputy_board_member', 'auditor', 'nomination_committee', 'club_manager', 'registrar',
  'safeguarding_officer', 'communications', 'data_protection_contact', 'staff')) NOT VALID;
ALTER TABLE public.invitations VALIDATE CONSTRAINT invitations_role_preset;

DO $$
DECLARE
  v_definition text := pg_get_functiondef('app.club_role_assignments_role()'::regprocedure);
  v_before CONSTANT text := '''safeguarding_officer'', ''communications'')';
BEGIN
  IF strpos(v_definition, v_before) = 0 THEN
    RAISE EXCEPTION 'app.club_role_assignments_role() has changed: add data_protection_contact by hand';
  END IF;
  EXECUTE replace(v_definition, v_before,
    '''safeguarding_officer'', ''communications'', ''data_protection_contact'')');
END
$$;
--> statement-breakpoint

ALTER FUNCTION app.builtin_role_template() RENAME TO builtin_role_template_before_0152;
CREATE FUNCTION app.builtin_role_template()
  RETURNS TABLE (template_key text, scope text, permission text)
  LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT * FROM app.builtin_role_template_before_0152()
  UNION ALL
  SELECT * FROM (VALUES
    ('data_protection_contact', 'club', 'club.privacy.cases.manage'),
    ('data_protection_contact', 'club', 'club.audit.read'),
    ('data_protection_contact', 'club', 'club.profile_views.read')
  ) AS t (template_key, scope, permission)
$$;
--> statement-breakpoint

-- The role in every club type, after the safeguarding officer.
INSERT INTO public.club_type_roles (club_type_id, key, scope, locked, sort_order)
SELECT ct.id, 'data_protection_contact', 'club', false,
  coalesce((SELECT r.sort_order FROM public.club_type_roles r
    WHERE r.club_type_id = ct.id AND r.scope = 'club' AND r.key = 'safeguarding_officer'), 100)
FROM public.club_types ct
WHERE NOT EXISTS (SELECT 1 FROM public.club_type_roles r
  WHERE r.club_type_id = ct.id AND r.scope = 'club' AND r.key = 'data_protection_contact');
INSERT INTO public.club_type_role_permissions (club_type_role_id, permission)
SELECT r.id, t.permission
FROM app.builtin_role_template() t
JOIN public.club_type_roles r ON r.scope = t.scope AND r.key = t.template_key
WHERE t.template_key = 'data_protection_contact'
ON CONFLICT (club_type_role_id, permission) DO NOTHING;

-- And in every club, without anybody in it.
DO $$
DECLARE
  v_club uuid;
BEGIN
  FOR v_club IN SELECT id FROM public.clubs ORDER BY id LOOP
    PERFORM set_config('app.club_id', v_club::text, true);
    INSERT INTO public.roles (club_id, scope, template_key, locked, sort_order)
    VALUES (v_club, 'club', 'data_protection_contact', false,
      coalesce((SELECT r.sort_order FROM public.roles r
        WHERE r.club_id = v_club AND r.scope = 'club' AND r.template_key = 'safeguarding_officer'), 100))
    ON CONFLICT (club_id, scope, template_key) WHERE template_key IS NOT NULL DO NOTHING;
    INSERT INTO public.role_permissions (club_id, role_id, permission)
    SELECT v_club, r.id, t.permission
    FROM app.builtin_role_template() t
    JOIN public.roles r ON r.club_id = v_club AND r.scope = t.scope AND r.template_key = t.template_key
    WHERE t.template_key = 'data_protection_contact'
    ON CONFLICT (role_id, permission) DO NOTHING;
  END LOOP;
  PERFORM set_config('app.club_id', '', true);
END
$$;
--> statement-breakpoint

-- Who has something to do with the club's cases, by what their roles hold.
CREATE FUNCTION app.privacy_case_duty(p_club uuid, OUT contacts uuid[], OUT managers uuid[], OUT chairs uuid[])
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  -- The few roles with these permissions first, by the club's own index: not
  -- every role anybody holds, looked up one permission at a time.
  WITH rp AS MATERIALIZED (
    SELECT role_id, permission FROM public.role_permissions
    WHERE club_id = p_club
      AND permission IN ('club.privacy.cases.manage', 'club.roles.manage', 'club.managers.claim')
  )
  SELECT
    coalesce(array_agg(DISTINCT r.person_id) FILTER (WHERE rp.permission = 'club.privacy.cases.manage'), '{}'),
    coalesce(array_agg(DISTINCT r.person_id) FILTER (WHERE rp.permission = 'club.roles.manage'), '{}'),
    coalesce(array_agg(DISTINCT r.person_id) FILTER (WHERE rp.permission = 'club.managers.claim'), '{}')
  FROM public.club_role_assignments r
  JOIN rp ON rp.role_id = r.role_id
  WHERE r.club_id = p_club AND r.valid_to IS NULL
$$;

-- Who gets a case. Never the asker, whom it is about, or their guardians:
-- the contacts; else (nobody appointed, or it is about a contact) the club
-- managers who are not contacts; else the chair who is not; and only where a
-- case about the contact would reach nobody, whoever manages the club.
-- SECURITY DEFINER for the guardians: the answer must not depend on whose
-- families the reader may see. It gives nothing but who among p_* is left.
CREATE FUNCTION app.privacy_case_handlers(p_handled_by text, p_asker uuid, p_subject uuid,
    p_contacts uuid[], p_managers uuid[], p_chairs uuid[])
  RETURNS uuid[]
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  WITH own AS (
    SELECT p_asker AS id UNION ALL SELECT p_subject
    UNION ALL
    SELECT g.guardian_person_id FROM public.guardianships g
    WHERE g.ward_person_id IN (p_asker, p_subject) AND g.status = 'active'
  ), who AS (
    SELECT
      ARRAY(SELECT unnest(p_contacts) EXCEPT SELECT id FROM own) AS contacts,
      ARRAY(SELECT unnest(p_managers) EXCEPT SELECT id FROM own EXCEPT SELECT unnest(p_contacts)) AS managers,
      ARRAY(SELECT unnest(p_chairs) EXCEPT SELECT id FROM own EXCEPT SELECT unnest(p_contacts)) AS chairs,
      ARRAY(SELECT unnest(p_managers || p_contacts) EXCEPT SELECT id FROM own) AS anybody
  )
  SELECT CASE
    WHEN p_handled_by = 'contact' AND cardinality(contacts) > 0 THEN contacts
    WHEN cardinality(managers) > 0 THEN managers
    WHEN cardinality(chairs) > 0 THEN chairs
    ELSE anybody END
  FROM who
$$;
REVOKE ALL ON FUNCTION app.privacy_case_duty(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.privacy_case_handlers(text, uuid, uuid, uuid[], uuid[], uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.privacy_case_duty(uuid) TO laganda_app;
GRANT EXECUTE ON FUNCTION app.privacy_case_handlers(text, uuid, uuid, uuid[], uuid[], uuid[]) TO laganda_app;
--> statement-breakpoint

GRANT SELECT, UPDATE ON public.privacy_cases TO laganda_retention;
GRANT SELECT, DELETE ON public.privacy_case_messages TO laganda_retention;
-- The cases a person asked or that are about them: what was written goes, the
-- case stays as the anonymised person's until its time, closed. What they
-- wrote as the club's contact is the club's answer to somebody else.
CREATE FUNCTION privacy.erase_person_privacy_cases(p_person_id uuid) RETURNS boolean
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_ids uuid[];
  v_changed boolean;
BEGIN
  SELECT array_agg(id) INTO v_ids FROM public.privacy_cases
  WHERE asked_by_person_id = p_person_id OR subject_person_id = p_person_id;
  IF v_ids IS NULL THEN
    RETURN false;
  END IF;
  DELETE FROM public.privacy_case_messages m USING public.privacy_cases c
  WHERE c.id = ANY (v_ids) AND m.club_id = c.club_id AND m.case_id = c.id AND m.kind = 'message';
  v_changed := FOUND;
  UPDATE public.privacy_cases SET state = 'closed', closed_at = now(), outcome = 'done'
  WHERE id = ANY (v_ids) AND state <> 'closed';
  RETURN v_changed OR FOUND;
END
$$;
REVOKE EXECUTE ON FUNCTION privacy.erase_person_privacy_cases(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION privacy.erase_person_privacy_cases(uuid) TO laganda_retention;

DO $$
DECLARE
  v_definition text := pg_get_functiondef('privacy.erase_person(uuid, text, boolean)'::regprocedure);
  v_before CONSTANT text := E'\n  -- "Download my data" requests (P1.8b)';
BEGIN
  IF strpos(v_definition, v_before) = 0 THEN
    RAISE EXCEPTION 'privacy.erase_person() has changed: add the lines of this migration by hand';
  END IF;
  EXECUTE replace(v_definition, v_before,
    E'\n  -- Questions about personal data (P3.31, ADR 0091).'
    || E'\n  v_changed := privacy.erase_person_privacy_cases(p_person_id) OR v_changed;\n' || v_before);
END
$$;
