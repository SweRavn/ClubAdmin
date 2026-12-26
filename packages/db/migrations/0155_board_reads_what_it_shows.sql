-- "Anslagstavlan" across the clubs (P2.3): app.my_announcements() as in 0081,
-- but it looks up whom an announcement is for one at a time, newest first,
-- and stops when the page is full. It used to ask for up to three pages'
-- worth in every group before sorting. The family is looked up once, not
-- once per club. The answer is the same.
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
  -- Looked up once, not once per club.
  v_family uuid[] := app.self_and_wards();
  v_who uuid[];
  v_clubs uuid[];
  v_club uuid;
  v_at timestamptz;
  v_id uuid;
BEGIN
  IF v_me IS NULL THEN
    RETURN;
  END IF;
  -- Themselves and the children whose messages they get.
  v_who := ARRAY(
    SELECT v_me
    UNION
    SELECT g.ward_person_id FROM public.guardianships g
    WHERE g.guardian_person_id = v_me AND g.status = 'active' AND g.valid_to IS NULL
      AND 'receive_messages' = ANY (g.rights));
  SELECT coalesce(array_agg(DISTINCT c), '{}') INTO v_clubs FROM (
    SELECT m.club_id AS c FROM public.club_memberships m
    WHERE m.person_id = ANY (v_family) AND m.valid_to IS NULL
      AND m.status IN ('active', 'paused')
    UNION SELECT gm.club_id FROM public.group_memberships gm
    WHERE gm.person_id = ANY (v_family) AND gm.valid_to IS NULL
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
    WITH my_groups AS MATERIALIZED (
      SELECT r.group_id FROM app.reach_groups_of(v_club, v_who) r),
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
      -- In order first, and only as many audiences looked up as the page needs:
      -- without OFFSET 0 the planner asks for every candidate's before sorting.
      SELECT s.id, s.sent_at FROM (
        SELECT c.id, c.sent_at, c.audience_id FROM candidates c
        ORDER BY c.sent_at DESC, c.id DESC OFFSET 0) s
      WHERE app.audience_includes(s.audience_id, v_me)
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
