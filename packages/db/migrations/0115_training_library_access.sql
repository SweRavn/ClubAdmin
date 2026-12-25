-- The training library's permission and erasure (P3.13 part A, ADR 0078).
-- - `club.training_library.manage`: club managers change and archive
--   everybody's items. Reading and writing follow from planning a group's
--   activities (derived; no row here).
-- - Erasure: the author is taken away; what the club was shown stays, what
--   only the author saw goes.
-- - The club's history page passes over the tables it does not show (this
--   library's among them) in the index, without reading their rows.
-- app.builtin_role_template() is kept under another name and wrapped, and
-- privacy.erase_person() gets one call, as in 0110: neither is repeated, so
-- that they keep what earlier migrations added. Both keep the text that later
-- migrations look for to add their own.

ALTER FUNCTION app.builtin_role_template() RENAME TO builtin_role_template_before_0115;
CREATE FUNCTION app.builtin_role_template()
  RETURNS TABLE (template_key text, scope text, permission text)
  LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT * FROM app.builtin_role_template_before_0115()
  UNION ALL
  SELECT * FROM (VALUES
    ('club_manager', 'club', 'club.training_library.manage')
  ) AS t (template_key, scope, permission)
$$;
--> statement-breakpoint

INSERT INTO public.club_type_role_permissions (club_type_role_id, permission)
SELECT r.id, t.permission
FROM app.builtin_role_template() t
JOIN public.club_type_roles r ON r.scope = t.scope AND r.key = t.template_key
WHERE t.permission = 'club.training_library.manage'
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
      WHERE t.permission = 'club.training_library.manage'
      ON CONFLICT (role_id, permission) DO NOTHING
      RETURNING role_id)
    UPDATE public.roles SET version = version + 1
    WHERE club_id = v_club AND id IN (SELECT DISTINCT role_id FROM added);
  END LOOP;
  PERFORM set_config('app.club_id', '', true);
END
$$;
--> statement-breakpoint

GRANT DELETE, UPDATE (created_by_person_id) ON public.training_items TO laganda_retention;
GRANT UPDATE (created_by_person_id) ON public.training_item_versions TO laganda_retention;
GRANT UPDATE (uploaded_by_person_id, unused_since) ON public.training_pictures TO laganda_retention;
--> statement-breakpoint

-- What a person wrote in the training library. Whether anything changed.
CREATE FUNCTION privacy.erase_person_training(p_person_id uuid) RETURNS boolean
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_changed boolean := false;
BEGIN
  -- What only the author saw. The worker deletes its pictures, unless a copy
  -- has them. Sessions before the exercises in them.
  UPDATE public.training_pictures SET unused_since = now()
  WHERE unused_since IS NULL AND id IN (
    SELECT vp.picture_id FROM public.training_items i
    JOIN public.training_item_versions v ON v.item_id = i.id
    JOIN public.training_version_pictures vp ON vp.version_id = v.id
    WHERE i.created_by_person_id = p_person_id AND i.shown_at IS NULL);
  DELETE FROM public.training_items
  WHERE created_by_person_id = p_person_id AND shown_at IS NULL AND kind = 'session';
  v_changed := v_changed OR FOUND;
  DELETE FROM public.training_items i
  WHERE i.created_by_person_id = p_person_id AND i.shown_at IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM public.training_item_versions v
      JOIN public.training_session_blocks b ON b.exercise_version_id = v.id
      WHERE v.item_id = i.id);
  v_changed := v_changed OR FOUND;

  -- The rest is the club's, without its author.
  UPDATE public.training_items SET created_by_person_id = NULL WHERE created_by_person_id = p_person_id;
  v_changed := v_changed OR FOUND;
  UPDATE public.training_item_versions SET created_by_person_id = NULL
  WHERE created_by_person_id = p_person_id;
  v_changed := v_changed OR FOUND;
  UPDATE public.training_pictures SET uploaded_by_person_id = NULL
  WHERE uploaded_by_person_id = p_person_id;
  v_changed := v_changed OR FOUND;
  RETURN v_changed;
END
$$;
REVOKE EXECUTE ON FUNCTION privacy.erase_person_training(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION privacy.erase_person_training(uuid) TO laganda_retention;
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
    E'\n  -- The training library (P3.13, ADR 0078): what they wrote there.'
    || E'\n  v_changed := privacy.erase_person_training(p_person_id) OR v_changed;\n' || v_before);
END
$$;
--> statement-breakpoint

-- The club-wide history names the tables it shows. With the table last in the
-- index PostgreSQL checks it there: a thousand hidden changes cost some index
-- pages, not a thousand rows. It replaces the index with the same order (as
-- many indexes for the trigger to keep). Built as in 0022: only the current
-- month's partition takes writes, and they wait while its index is built.
CREATE INDEX record_changes_club_table_idx
  ON history.record_changes (club_id, changed_at DESC, id DESC, table_name);
--> statement-breakpoint
DROP INDEX history.record_changes_club_keyset_idx;
