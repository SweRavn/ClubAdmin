-- "Mina uppgifter" says whom a task is about (P3.18, ADR 0066): an
-- automation's task ("Ring Alva, ny medlem") carries the person in
-- `tasks.about_person_id` (0075); app.my_tasks now returns it as its last
-- column. The API shows the person through the presenter (ADR 0022).
-- The return type changes, so the function is dropped and created again
-- in this one transaction; callers select their columns by name, so the
-- running version keeps working during the deploy.
DROP FUNCTION app.my_tasks(uuid, integer, boolean);

CREATE FUNCTION app.my_tasks(p_cursor uuid, p_limit integer, p_open boolean)
  RETURNS TABLE (assignment_id uuid, task_id uuid, club_id uuid, club_name text, group_id uuid,
    group_name text, kind text, title text, description text, due_date date,
    starts_at timestamptz, ends_at timestamptz, person_id uuid, status text,
    marked_at timestamptz, source_activity_id uuid, source_event_id uuid,
    meeting_title text, sort_day date, about_person_id uuid)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_me uuid := app.current_person_id();
  v_people uuid[];
  v_prev text := coalesce(current_setting('app.club_id', true), '');
  v_clubs uuid[];
  v_club uuid;
  v_day date;
  v_id uuid;
BEGIN
  IF v_me IS NULL THEN
    RETURN;
  END IF;
  v_people := app.self_and_wards();
  v_clubs := app.my_clubs_for(v_people);
  IF p_cursor IS NOT NULL THEN
    FOREACH v_club IN ARRAY v_clubs LOOP
      PERFORM set_config('app.club_id', v_club::text, true);
      SELECT coalesce(t.due_date, (t.starts_at AT TIME ZONE 'UTC')::date, 'infinity'::date), a.id
        INTO v_day, v_id
      FROM public.task_assignments a JOIN public.tasks t ON t.id = a.task_id WHERE a.id = p_cursor;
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
    WITH mine AS (
      SELECT a.id, a.task_id, a.person_id, a.status, a.marked_at,
        coalesce(t.due_date, (t.starts_at AT TIME ZONE 'UTC')::date, 'infinity'::date) AS day
      FROM public.task_assignments a JOIN public.tasks t ON t.id = a.task_id
      WHERE a.person_id = ANY (v_people) AND a.club_id = v_club
        AND (a.status = 'planned') = p_open),
    pick AS (
      SELECT * FROM mine
      WHERE v_id IS NULL OR (mine.day, mine.id) > (v_day, v_id)
      ORDER BY mine.day, mine.id LIMIT p_limit)
    SELECT pick.id, t.id, t.club_id, (SELECT cl.name FROM public.clubs cl WHERE cl.id = t.club_id),
      t.group_id, (SELECT g.name FROM public.groups g WHERE g.id = t.group_id), t.kind, t.title,
      t.description, t.due_date, t.starts_at, t.ends_at, pick.person_id, pick.status, pick.marked_at,
      coalesce(i.activity_id, t.source_activity_id), coalesce(i.event_id, t.source_event_id),
      coalesce((SELECT ac.title FROM public.activities ac WHERE ac.id = coalesce(i.activity_id, t.source_activity_id)),
        (SELECT ev.title FROM public.events ev WHERE ev.id = coalesce(i.event_id, t.source_event_id))),
      pick.day, t.about_person_id
    FROM pick JOIN public.tasks t ON t.id = pick.task_id
    LEFT JOIN public.meeting_agenda_items i ON i.id = t.source_agenda_item_id;
  END LOOP;
  PERFORM set_config('app.club_id', v_prev, true);
END
$$;
REVOKE ALL ON FUNCTION app.my_tasks(uuid, integer, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.my_tasks(uuid, integer, boolean) TO clubadmin_app;
