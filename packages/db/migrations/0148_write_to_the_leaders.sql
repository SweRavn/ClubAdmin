-- P3.33 part A: "Write to the leaders" (ADR 0047, "Writing to the leaders").
-- - `clubs.write_to_leaders`: a club turns it on and off (on by default).
-- - `chats.leaders_of_group_id`: a closed chat between one person (who
--   created it) and every leader of the group. One per person and group: the
--   API looks for it before it makes one (no unique index, as merging two
--   people may leave two; the latest is used).
-- - Members with the reason `group_leader` follow the group's leaders.

ALTER TABLE public.clubs ADD COLUMN write_to_leaders boolean NOT NULL DEFAULT true;
--> statement-breakpoint

ALTER TABLE public.chats ADD COLUMN leaders_of_group_id uuid;
ALTER TABLE public.chats ADD CONSTRAINT chats_leaders_of_group_fk
  FOREIGN KEY (leaders_of_group_id) REFERENCES public.groups (id) NOT VALID;
ALTER TABLE public.chats VALIDATE CONSTRAINT chats_leaders_of_group_fk;
CREATE INDEX chats_leaders_of_group_idx
  ON public.chats (leaders_of_group_id, created_by_person_id)
  WHERE leaders_of_group_id IS NOT NULL;
--> statement-breakpoint

ALTER TABLE public.chat_members DROP CONSTRAINT chat_members_reason;
ALTER TABLE public.chat_members ADD CONSTRAINT chat_members_reason CHECK (reason IN (
  'creator', 'added', 'joined', 'group', 'guardian_auto', 'guardian_joined', 'leader_joined',
  'group_tree', 'collection', 'group_leader')) NOT VALID;
ALTER TABLE public.chat_members VALIDATE CONSTRAINT chat_members_reason;
--> statement-breakpoint

-- The leaders of a group that p_writer reaches by writing to them: everyone
-- who leads the group now, except the writer. A leader who is a child is
-- left out when an adult writes who is not their full guardian (ADR 0047:
-- an adult never writes to someone else's child this way). Protected people
-- are marked: they are offered the chat, never added (ADR 0022). IDs only.
CREATE FUNCTION app.chat_group_leaders(p_group uuid, p_writer uuid)
  RETURNS TABLE (person_id uuid, protected boolean)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  WITH g AS (
    SELECT gr.id, gr.club_id,
      (now() AT TIME ZONE 'UTC')::date - make_interval(years => app.adult_age(cl.country)) AS cutoff
    FROM public.groups gr JOIN public.clubs cl ON cl.id = gr.club_id
    WHERE gr.id = p_group AND gr.club_id = app.current_club_id())
  SELECT DISTINCT p.id,
    p.protected_identity OR coalesce(cp.protected_identity_club, false)
  FROM g
  JOIN public.group_memberships gm ON gm.group_id = g.id AND gm.valid_to IS NULL AND gm.leads
  JOIN public.people p ON p.id = gm.person_id
  LEFT JOIN public.club_profiles cp ON cp.club_id = g.club_id AND cp.person_id = p.id
  WHERE p.id IS DISTINCT FROM p_writer
    AND (NOT coalesce(p.birth_date > g.cutoff, false)
      OR coalesce((SELECT w.birth_date FROM public.people w WHERE w.id = p_writer) > g.cutoff, false)
      OR EXISTS (
        SELECT 1 FROM public.guardianships x
        WHERE x.guardian_person_id = p_writer AND x.ward_person_id = p.id
          AND x.kind IN ('parent', 'legal_guardian') AND x.status = 'active'
          AND x.valid_to IS NULL))
$$;
REVOKE ALL ON FUNCTION app.chat_group_leaders(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.chat_group_leaders(uuid, uuid) TO laganda_app;
--> statement-breakpoint

-- A chat with a group's leaders brought up to who leads the group now:
-- former leaders leave, and with p_add those who lead it now come in, except
-- p_exclude (leaders without the background check a child's chat needs,
-- ADR 0047 rule 9: the API knows them, this function does not). A protected
-- leader who declined is not offered again. The caller runs the guardian
-- rule after it. Returns who was added, offered or removed.
CREATE FUNCTION app.chat_sync_leaders(p_chat uuid, p_add boolean, p_exclude uuid[])
  RETURNS TABLE (person_id uuid, change text)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_club uuid;
  v_group uuid;
  v_writer uuid;
  v_people uuid[];
  v_prot boolean[];
BEGIN
  SELECT c.club_id, c.leaders_of_group_id, c.created_by_person_id INTO v_club, v_group, v_writer
  FROM public.chats c WHERE c.id = p_chat AND c.club_id = app.current_club_id();
  IF v_group IS NULL THEN
    RETURN;
  END IF;
  SELECT coalesce(array_agg(l.person_id), '{}'), coalesce(array_agg(l.protected), '{}')
  INTO v_people, v_prot FROM app.chat_group_leaders(v_group, v_writer) l;

  RETURN QUERY
    UPDATE public.chat_members cm SET status = 'left', left_at = now()
    WHERE cm.chat_id = p_chat AND cm.reason = 'group_leader' AND cm.status <> 'left'
      AND NOT cm.person_id = ANY (v_people)
    RETURNING cm.person_id, 'removed'::text;

  -- A leader who is in it for another reason (a coach who is the writer's
  -- parent) stays as long as they lead the group.
  UPDATE public.chat_members cm SET reason = 'group_leader'
  WHERE cm.chat_id = p_chat AND cm.status = 'active' AND cm.person_id = ANY (v_people)
    AND cm.reason <> 'group_leader';

  IF p_add THEN
    RETURN QUERY
      INSERT INTO public.chat_members AS cm (club_id, chat_id, person_id, status, reason)
      SELECT v_club, p_chat, n.person_id, CASE WHEN n.prot THEN 'offered' ELSE 'active' END,
        'group_leader'
      FROM unnest(v_people, v_prot) AS n(person_id, prot)
      WHERE NOT n.person_id = ANY (coalesce(p_exclude, '{}'))
      ON CONFLICT (chat_id, person_id) DO UPDATE
        SET status = excluded.status, reason = excluded.reason, left_at = NULL,
            removed_by_person_id = NULL, joined_at = now()
      WHERE cm.status = 'left'
        AND NOT (excluded.status = 'offered' AND cm.removed_by_person_id IS NOT DISTINCT FROM cm.person_id)
      RETURNING cm.person_id, CASE WHEN cm.status = 'offered' THEN 'offered' ELSE 'added' END;
  END IF;
END
$$;
REVOKE ALL ON FUNCTION app.chat_sync_leaders(uuid, boolean, uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.chat_sync_leaders(uuid, boolean, uuid[]) TO laganda_app;
--> statement-breakpoint

-- A person's chats in a club (as 0081, with the chats with leaders): the default channels of their
-- groups, of the sections above them and of the collections that include
-- them (only the person is synced there), and of the channels they are in
-- by such a reason; the chats with the leaders of the groups they lead or
-- led (a new leader comes into those without children: a child's chat needs
-- the check the API makes, so they come in the next time the child opens it
-- from the group, or join it themselves); then the guardian rule.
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
    SELECT c.id FROM public.group_memberships gm
    JOIN public.chats c ON c.leaders_of_group_id = gm.group_id
    WHERE gm.club_id = v_club AND gm.person_id = p_person AND gm.valid_to IS NULL AND gm.leads
    UNION
    SELECT cm.chat_id FROM public.chat_members cm
    WHERE cm.club_id = v_club AND cm.person_id = p_person AND cm.reason = 'group_leader'
      AND cm.status <> 'left'
  LOOP
    IF EXISTS (SELECT 1 FROM app.chat_sync_leaders(v_chat,
        (SELECT NOT c.has_children FROM public.chats c WHERE c.id = v_chat), '{}')) THEN
      PERFORM app.chat_enforce_guardians(v_chat);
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

-- An unused chat with the group's leaders goes with the group too (0038).
CREATE OR REPLACE FUNCTION app.chat_drop_unused_group_channel()
  RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  DELETE FROM public.chats c
  WHERE (c.default_for_group_id = OLD.id OR c.leaders_of_group_id = OLD.id)
    AND NOT EXISTS (
      SELECT 1 FROM public.chat_messages m WHERE m.chat_id = c.id AND m.kind = 'text');
  RETURN OLD;
END;
$$;
