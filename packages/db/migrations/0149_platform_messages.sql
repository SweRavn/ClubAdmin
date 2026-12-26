-- P3.26 part C (ADR 0084 decisions 7 and 8): messages from the operators to
-- the clubs, with confirmation, and the club managers' contact list for the
-- backup vault.
SET LOCAL lock_timeout = '3s';
--> statement-breakpoint
CREATE TABLE public.platform_messages (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  kind text NOT NULL CONSTRAINT platform_messages_kind CHECK (kind IN ('security', 'operations', 'news')),
  -- The clubs' managers, or everyone in the clubs (news only).
  audience text NOT NULL CONSTRAINT platform_messages_audience CHECK (audience IN ('managers', 'members')),
  all_clubs boolean NOT NULL,
  -- {"sv": {"title", "body"}, "en": …, "nb": …}: each language that is written.
  texts jsonb NOT NULL,
  status text NOT NULL DEFAULT 'draft' CONSTRAINT platform_messages_status
    CHECK (status IN ('draft', 'awaiting_approval', 'sending', 'sent')),
  -- One more for each change of the text or the audience: a confirmation names
  -- the version that was on the screen.
  version integer NOT NULL DEFAULT 1,
  -- Counted by the worker after each change; null until then.
  audience_clubs integer,
  audience_people integer,
  audience_locales text[],
  counted_at timestamptz,
  created_by_person_id uuid NOT NULL REFERENCES public.people(id),
  -- Who asked for it to be sent, and the second operator who approved it.
  sent_by_person_id uuid REFERENCES public.people(id),
  approved_by_person_id uuid REFERENCES public.people(id),
  sent_at timestamptz,
  finished_at timestamptz,
  -- Kept while it is sent and read, so that no page counts the clubs.
  sent_clubs integer NOT NULL DEFAULT 0,
  sent_people integer NOT NULL DEFAULT 0,
  read_people integer NOT NULL DEFAULT 0,
  confirmed_clubs integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT platform_messages_members_news CHECK (audience <> 'members' OR kind = 'news'),
  CONSTRAINT platform_messages_two_operators CHECK (approved_by_person_id <> sent_by_person_id),
  CONSTRAINT platform_messages_sent CHECK (
    (status IN ('sending', 'sent')) = (sent_at IS NOT NULL) AND (sent_at IS NULL OR sent_by_person_id IS NOT NULL))
);
--> statement-breakpoint
-- The clubs of a message: chosen before it is sent, and then how far it has
-- come in each. Counts only.
CREATE TABLE public.platform_message_clubs (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  message_id uuid NOT NULL REFERENCES public.platform_messages(id) ON DELETE CASCADE,
  club_id uuid NOT NULL REFERENCES public.clubs(id),
  sent_at timestamptz,
  recipients integer NOT NULL DEFAULT 0,
  read_by integer NOT NULL DEFAULT 0,
  needs_confirmation boolean NOT NULL DEFAULT false,
  confirmed_at timestamptz,
  reminded_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT platform_message_clubs_unique UNIQUE (message_id, club_id)
);
CREATE INDEX platform_message_clubs_club_idx ON public.platform_message_clubs (club_id);
CREATE INDEX platform_message_clubs_waiting_idx ON public.platform_message_clubs (message_id, club_id)
  WHERE sent_at IS NULL;
CREATE INDEX platform_message_clubs_unconfirmed_idx ON public.platform_message_clubs (message_id, club_id)
  WHERE needs_confirmation AND confirmed_at IS NULL;
--> statement-breakpoint
-- Which managers got it, read it and confirmed it. The managers see their own
-- row; no operator can read any, and no page of the console needs to.
CREATE TABLE public.platform_message_receipts (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  message_id uuid NOT NULL,
  club_id uuid NOT NULL,
  person_id uuid NOT NULL REFERENCES public.people(id),
  sent_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz,
  confirmed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT platform_message_receipts_club_fk FOREIGN KEY (message_id, club_id)
    REFERENCES public.platform_message_clubs (message_id, club_id) ON DELETE CASCADE,
  CONSTRAINT platform_message_receipts_unique UNIQUE (message_id, club_id, person_id)
);
CREATE INDEX platform_message_receipts_person_idx
  ON public.platform_message_receipts (person_id, message_id);
--> statement-breakpoint
SELECT app.enable_updated_at(t) FROM unnest(ARRAY['public.platform_messages',
  'public.platform_message_clubs', 'public.platform_message_receipts']::regclass[]) t;
SELECT history.enable_history('public.platform_messages', ignore => ARRAY['audience_clubs',
  'audience_people', 'audience_locales', 'counted_at', 'sent_clubs', 'sent_people', 'read_people',
  'confirmed_clubs']);
--> statement-breakpoint
ALTER TABLE public.platform_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_messages FORCE ROW LEVEL SECURITY;
ALTER TABLE public.platform_message_clubs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_message_clubs FORCE ROW LEVEL SECURITY;
ALTER TABLE public.platform_message_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_message_receipts FORCE ROW LEVEL SECURITY;

-- The worker counts, sends, reminds and deletes.
CREATE POLICY system_all ON public.platform_messages TO laganda_app
  USING (app.is_system()) WITH CHECK (app.is_system());
CREATE POLICY system_all ON public.platform_message_clubs TO laganda_app
  USING (app.is_system()) WITH CHECK (app.is_system());
CREATE POLICY system_all ON public.platform_message_receipts TO laganda_app
  USING (app.is_system()) WITH CHECK (app.is_system());

-- Operators with `messages`; what has been sent is never changed.
CREATE POLICY operator_read ON public.platform_messages FOR SELECT TO laganda_app
  USING ((SELECT app.has_operator_capability('messages')));
CREATE POLICY operator_insert ON public.platform_messages FOR INSERT TO laganda_app
  WITH CHECK (status = 'draft' AND created_by_person_id = app.current_person_id()
    AND (SELECT app.has_operator_capability('messages')));
CREATE POLICY operator_update ON public.platform_messages FOR UPDATE TO laganda_app
  USING (status IN ('draft', 'awaiting_approval') AND (SELECT app.has_operator_capability('messages')))
  WITH CHECK ((SELECT app.has_operator_capability('messages')));
CREATE POLICY operator_delete ON public.platform_messages FOR DELETE TO laganda_app
  USING (status IN ('draft', 'awaiting_approval') AND (SELECT app.has_operator_capability('messages')));
-- `clubs` too: a club's page says what it has not confirmed.
CREATE POLICY operator_read ON public.platform_message_clubs FOR SELECT TO laganda_app
  USING ((SELECT app.has_operator_capability('messages')) OR (SELECT app.has_operator_capability('clubs')));
CREATE POLICY operator_insert ON public.platform_message_clubs FOR INSERT TO laganda_app
  WITH CHECK (sent_at IS NULL AND (SELECT app.has_operator_capability('messages'))
    AND EXISTS (SELECT 1 FROM public.platform_messages m
      WHERE m.id = message_id AND m.status IN ('draft', 'awaiting_approval')));
CREATE POLICY operator_delete ON public.platform_message_clubs FOR DELETE TO laganda_app
  USING (sent_at IS NULL AND (SELECT app.has_operator_capability('messages'))
    AND EXISTS (SELECT 1 FROM public.platform_messages m
      WHERE m.id = message_id AND m.status IN ('draft', 'awaiting_approval')));

-- The reader: a manager with a receipt, or a member with its notice.
CREATE POLICY own_read ON public.platform_message_receipts FOR SELECT TO laganda_app
  USING (person_id = app.current_person_id() AND app.current_actor_kind() = 'person');
-- Within the club, as every club-owned table (merging duplicate people), but
-- never for an operator acting on a club.
CREATE POLICY club_access ON public.platform_message_receipts TO laganda_app
  USING (club_id = app.current_club_id() AND app.current_actor_kind() = 'person')
  WITH CHECK (club_id = app.current_club_id() AND app.current_actor_kind() = 'person');
CREATE POLICY recipient_read ON public.platform_messages FOR SELECT TO laganda_app
  USING (status IN ('sending', 'sent') AND app.current_actor_kind() = 'person' AND (
    EXISTS (SELECT 1 FROM public.platform_message_receipts r
      WHERE r.person_id = app.current_person_id() AND r.message_id = platform_messages.id)
    OR EXISTS (SELECT 1 FROM public.notifications n
      WHERE n.recipient_person_id = app.current_person_id()
        AND n.dedupe_key = 'platform_message:' || platform_messages.id)));
--> statement-breakpoint
-- The clubs' names for operators with `messages` (a lookup, as ops_clubs).
CREATE POLICY ops_messages_lookup ON public.clubs FOR SELECT
  USING (app.setting('app.lookup') = 'ops_messages'
    AND (SELECT app.has_operator_capability('messages')));
-- Which people hold a permission in every club: counting an audience.
CREATE POLICY system_read ON public.role_permissions FOR SELECT USING (app.is_system());
--> statement-breakpoint
-- The caller has read a message, or confirms it (security): their receipts,
-- the clubs' counts and the message's. The owner writes them, for the caller
-- only. Returns the clubs that are confirmed by this: one manager is enough.
CREATE POLICY mark_read ON public.platform_message_receipts TO laganda_owner USING (true) WITH CHECK (true);
CREATE POLICY mark_read ON public.platform_message_clubs TO laganda_owner USING (true) WITH CHECK (true);
CREATE POLICY mark_read ON public.platform_messages TO laganda_owner USING (true) WITH CHECK (true);
CREATE FUNCTION app.mark_platform_message(p_message uuid, p_confirm boolean) RETURNS SETOF uuid
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_person uuid := app.current_person_id();
  v_confirmed uuid[];
BEGIN
  IF v_person IS NULL OR app.current_actor_kind() IS DISTINCT FROM 'person' THEN
    RETURN;
  END IF;
  WITH mine AS (
    UPDATE public.platform_message_receipts r SET read_at = now()
    WHERE r.message_id = p_message AND r.person_id = v_person AND r.read_at IS NULL
    RETURNING r.club_id
  ), clubs AS (
    UPDATE public.platform_message_clubs c SET read_by = c.read_by + 1
    FROM mine WHERE c.message_id = p_message AND c.club_id = mine.club_id
  )
  UPDATE public.platform_messages m SET read_people = m.read_people + (SELECT count(*) FROM mine)
  WHERE m.id = p_message AND EXISTS (SELECT 1 FROM mine);
  IF NOT p_confirm THEN
    RETURN;
  END IF;
  WITH mine AS (
    UPDATE public.platform_message_receipts r SET confirmed_at = now()
    FROM public.platform_message_clubs c
    WHERE r.message_id = p_message AND r.person_id = v_person AND r.confirmed_at IS NULL
      AND c.message_id = r.message_id AND c.club_id = r.club_id AND c.needs_confirmation
    RETURNING r.club_id
  ), done AS (
    UPDATE public.platform_message_clubs c SET confirmed_at = now()
    FROM mine WHERE c.message_id = p_message AND c.club_id = mine.club_id AND c.confirmed_at IS NULL
    RETURNING c.club_id
  )
  SELECT coalesce(array_agg(club_id), '{}') INTO v_confirmed FROM done;
  IF cardinality(v_confirmed) > 0 THEN
    UPDATE public.platform_messages m SET confirmed_clubs = m.confirmed_clubs + cardinality(v_confirmed)
    WHERE m.id = p_message;
  END IF;
  RETURN QUERY SELECT unnest(v_confirmed);
END
$$;
REVOKE ALL ON FUNCTION app.mark_platform_message(uuid, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.mark_platform_message(uuid, boolean) TO laganda_app;

-- Somebody else who may approve a message to every member: yes or no.
CREATE POLICY second_operator ON public.platform_operator_capabilities FOR SELECT TO laganda_owner
  USING (capability = 'messages');
CREATE POLICY second_operator ON public.platform_operators FOR SELECT TO laganda_owner
  USING (valid_to IS NULL);
CREATE FUNCTION app.has_other_message_operator() RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT app.has_operator_capability('messages') AND EXISTS (
    SELECT 1 FROM public.platform_operator_capabilities c
    JOIN public.platform_operators o ON o.person_id = c.person_id AND o.valid_to IS NULL
    WHERE c.capability = 'messages' AND c.valid_to IS NULL
      AND c.person_id <> app.current_person_id())
$$;
REVOKE ALL ON FUNCTION app.has_other_message_operator() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.has_other_message_operator() TO laganda_app;
--> statement-breakpoint
ALTER TABLE public.notifications DROP CONSTRAINT notifications_category;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_category CHECK (category IN (
  'schedule', 'responses', 'leader', 'events', 'membership', 'club_admin', 'family', 'account',
  'waitlist', 'chat', 'documents', 'announcements', 'carpool', 'duties', 'club', 'website',
  'platform_news')) NOT VALID;
ALTER TABLE public.notifications VALIDATE CONSTRAINT notifications_category;
--> statement-breakpoint
CREATE FUNCTION ops.csv_text(p_text text) RETURNS text
  LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  -- A cell that a spreadsheet would run as a formula gets an apostrophe.
  SELECT CASE WHEN p_text ~ '^[-=+@\t\r]' THEN '''' || p_text ELSE p_text END
$$;
REVOKE ALL ON FUNCTION ops.csv_text(text) FROM PUBLIC;
-- The club managers' contact details, for the backup vault only
-- (infra/backup/bin/laganda-vault): it pipes them straight to age with the
-- operators' public key. No role of the application may run it, and as the
-- caller's own rights apply, one that could would still read nothing.
-- Someone with a protected identity is there as a mark without details
-- (ADR 0022, ADR 0084: no exception for emergencies).
CREATE FUNCTION ops.manager_contact_list()
  RETURNS TABLE (club text, name text, email text, phone text, note text)
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH managers AS (
    SELECT DISTINCT r.club_id, r.person_id FROM public.club_role_assignments r
    JOIN public.role_permissions rp ON rp.club_id = r.club_id AND rp.role_id = r.role_id
    WHERE r.valid_to IS NULL AND rp.permission = 'club.roles.manage'
  ), listed AS (
    SELECT c.id AS club_id, c.name AS club, p.id AS person_id,
      coalesce(p.protected_identity OR cp.protected_identity_club, false) AS protected,
      concat_ws(' ', p.given_name, p.family_name) AS name, a.email, p.phone
    FROM public.clubs c
    LEFT JOIN managers m ON m.club_id = c.id
    LEFT JOIN public.people p ON p.id = m.person_id
    LEFT JOIN public.club_profiles cp ON cp.club_id = c.id AND cp.person_id = p.id
    LEFT JOIN public.accounts a ON a.person_id = p.id
    WHERE c.status <> 'archived'
  )
  SELECT ops.csv_text(l.club),
    CASE WHEN NOT l.protected THEN ops.csv_text(l.name) END,
    CASE WHEN NOT l.protected THEN ops.csv_text(l.email) END,
    CASE WHEN NOT l.protected THEN ops.csv_text(l.phone) END,
    CASE WHEN l.person_id IS NULL THEN 'no manager'
      WHEN l.protected THEN 'protected identity: reach them in the app or through the club' END
  FROM listed l ORDER BY l.club, l.club_id, l.protected, l.name
$$;
REVOKE ALL ON FUNCTION ops.manager_contact_list() FROM PUBLIC;
