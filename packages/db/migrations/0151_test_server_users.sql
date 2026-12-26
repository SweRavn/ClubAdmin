-- S.4 (ADR 0086): who may switch the app to the test server. Given by
-- operators with `operators` in the console, or on the server
-- (packages/devtools/src/test-users.ts). As platform_operators: ended, never
-- changed; the ended ones are deleted after twelve months.
SET LOCAL lock_timeout = '3s';
--> statement-breakpoint
CREATE TABLE public.test_server_users (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  person_id uuid NOT NULL REFERENCES public.people(id),
  -- What the operators call them; typed, so that the console never reads a
  -- person's record.
  label text NOT NULL CONSTRAINT test_server_users_label CHECK (char_length(label) BETWEEN 1 AND 80),
  -- Why they have it; for the operators, and in the person's own "Download my data".
  reason text NOT NULL CONSTRAINT test_server_users_reason CHECK (char_length(reason) BETWEEN 1 AND 1000),
  valid_from timestamptz NOT NULL DEFAULT now(),
  valid_to timestamptz,
  -- Null when given on the server.
  given_by_person_id uuid REFERENCES public.people(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT test_server_users_valid_period CHECK (valid_to IS NULL OR valid_to >= valid_from)
);
CREATE UNIQUE INDEX test_server_users_open_unique
  ON public.test_server_users (person_id) WHERE valid_to IS NULL;
--> statement-breakpoint
ALTER TABLE public.test_server_users ENABLE ROW LEVEL SECURITY;
-- One's own, for GET /me; the worker's retention and the data export.
CREATE POLICY own_read ON public.test_server_users FOR SELECT
  USING (app.is_system() OR person_id = app.current_person_id());
CREATE POLICY operators_manage ON public.test_server_users TO laganda_app
  USING ((SELECT app.has_operator_capability('operators')))
  WITH CHECK ((SELECT app.has_operator_capability('operators')));
CREATE POLICY system_delete ON public.test_server_users FOR DELETE TO laganda_app
  USING (app.is_system() AND valid_to IS NOT NULL);
CREATE POLICY operator_tooling ON public.test_server_users TO laganda_operator
  USING (true) WITH CHECK (true);
CREATE POLICY retention_access ON public.test_server_users TO laganda_retention
  USING (true) WITH CHECK (true);
REVOKE INSERT, UPDATE, DELETE ON public.test_server_users FROM laganda_app;
REVOKE DELETE ON public.test_server_users FROM laganda_operator;
-- person_id: merging duplicate people (test-server.references.ts).
GRANT INSERT, UPDATE (person_id, valid_to, updated_at), DELETE ON public.test_server_users TO laganda_app;
GRANT SELECT, UPDATE, DELETE ON public.test_server_users TO laganda_retention;
SELECT app.enable_updated_at('public.test_server_users'),
  history.enable_history('public.test_server_users');
--> statement-breakpoint
-- The acting person has the right now: a column of a statement that GET /me
-- runs anyway (the account's preferences).
CREATE FUNCTION app.has_test_server_right() RETURNS boolean
  LANGUAGE sql STABLE
  SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT EXISTS (SELECT 1 FROM public.test_server_users
    WHERE person_id = app.current_person_id() AND valid_to IS NULL)
$$;
GRANT EXECUTE ON FUNCTION app.has_test_server_right() TO laganda_app;
--> statement-breakpoint
-- A person who is erased: the right goes, and its history (typed texts).
CREATE FUNCTION privacy.erase_person_test_server(p_person_id uuid) RETURNS boolean
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_ids uuid[];
BEGIN
  UPDATE public.test_server_users SET given_by_person_id = NULL WHERE given_by_person_id = p_person_id;
  SELECT array_agg(id) INTO v_ids FROM public.test_server_users WHERE person_id = p_person_id;
  IF v_ids IS NULL THEN RETURN false; END IF;
  DELETE FROM public.test_server_users WHERE id = ANY (v_ids);
  DELETE FROM history.record_changes
  WHERE table_name = 'public.test_server_users' AND record_id = ANY (v_ids);
  RETURN true;
END
$$;
REVOKE EXECUTE ON FUNCTION privacy.erase_person_test_server(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION privacy.erase_person_test_server(uuid) TO laganda_retention;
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
    E'\n  -- The switch to the test server (S.4, ADR 0086).'
    || E'\n  v_changed := privacy.erase_person_test_server(p_person_id) OR v_changed;\n' || v_before);
END
$$;
