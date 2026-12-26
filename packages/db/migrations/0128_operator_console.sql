-- P3.26 part B (ADR 0084): what the operator console reads and records.
-- Numbers are stored by the worker, so that a page never counts a large table.
SET LOCAL lock_timeout = '3s';
--> statement-breakpoint
-- What operators did and why. The audit log says that it happened, and the
-- club sees it there together with the explanation written for its managers;
-- the reason is for the operators only. Kept as long as the audit log. IDs
-- and two typed texts, no names (the form says so).
CREATE TABLE ops.operator_actions (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  created_at timestamptz NOT NULL DEFAULT now(),
  operator_person_id uuid NOT NULL,
  action text NOT NULL,
  club_id uuid,
  resource_type text NOT NULL,
  resource_id uuid,
  -- Null when an applet's review or a new club was decided without one, by an
  -- endpoint older than the console.
  reason text CHECK (char_length(reason) BETWEEN 1 AND 1000),
  -- As on the audit event; null for what touches no club.
  explanation text CHECK (char_length(explanation) BETWEEN 1 AND 500)
);
-- Read by those who may read the club's audit log.
ALTER TABLE audit.events ADD COLUMN explanation text;
ALTER TABLE audit.events ADD CONSTRAINT events_explanation
  CHECK (char_length(explanation) BETWEEN 1 AND 500) NOT VALID;
CREATE INDEX operator_actions_club_idx ON ops.operator_actions (club_id, id) WHERE club_id IS NOT NULL;
CREATE INDEX operator_actions_created_idx ON ops.operator_actions (created_at);
ALTER TABLE ops.operator_actions ENABLE ROW LEVEL SECURITY;
CREATE POLICY operator_read ON ops.operator_actions FOR SELECT TO laganda_app
  USING (app.is_system() OR (SELECT app.is_platform_operator()));
CREATE POLICY operator_insert ON ops.operator_actions FOR INSERT TO laganda_app
  WITH CHECK (operator_person_id = app.current_person_id() AND app.is_platform_operator());
CREATE POLICY retention_delete ON ops.operator_actions FOR DELETE TO laganda_app
  USING (app.is_system());
GRANT SELECT, INSERT, DELETE ON ops.operator_actions TO laganda_app;
--> statement-breakpoint
-- The system's state, one row, rewritten every five minutes.
CREATE TABLE ops.system_status (
  one boolean PRIMARY KEY DEFAULT true CHECK (one),
  measured_at timestamptz NOT NULL,
  vacuum_backlog double precision NOT NULL,
  transaction_id_age double precision NOT NULL,
  statements_slower integer NOT NULL,
  statements_more_pages integer NOT NULL,
  failed_jobs integer NOT NULL,
  failed_emails integer NOT NULL,
  clubs_without_manager integer NOT NULL,
  -- Null with BILLING_ENABLED=false.
  invoices_overdue integer,
  payments_failed integer,
  database_bytes bigint NOT NULL,
  -- The disk the worker runs on; null where it cannot be read.
  disk_free_bytes bigint,
  disk_total_bytes bigint
);
--> statement-breakpoint
-- Every scheduled job with its last run; written by the worker.
CREATE TABLE ops.job_runs (
  task text PRIMARY KEY,
  schedule text NOT NULL,
  every_seconds integer NOT NULL,
  known_since timestamptz NOT NULL DEFAULT now(),
  last_run_at timestamptz,
  last_ok boolean,
  last_ms integer,
  last_success_at timestamptz,
  -- Failures in a row.
  failures integer NOT NULL DEFAULT 0
);
CREATE TABLE ops.app_versions (
  version text PRIMARY KEY,
  first_started_at timestamptz NOT NULL DEFAULT now()
);
-- Per club and per applet, from last night.
CREATE TABLE ops.club_stats (
  club_id uuid PRIMARY KEY,
  measured_at timestamptz NOT NULL,
  members integer NOT NULL,
  managers integer NOT NULL,
  storage_bytes bigint NOT NULL
);
CREATE INDEX club_stats_no_manager_idx ON ops.club_stats (club_id) WHERE managers = 0;
CREATE TABLE ops.applet_stats (
  applet_id uuid PRIMARY KEY,
  measured_at timestamptz NOT NULL,
  clubs integer NOT NULL,
  paused integer NOT NULL,
  runs integer NOT NULL,
  failed integer NOT NULL
);
--> statement-breakpoint
DO $grants$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['system_status', 'job_runs', 'app_versions', 'club_stats', 'applet_stats'] LOOP
    EXECUTE format('ALTER TABLE ops.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY operator_read ON ops.%I FOR SELECT TO laganda_app '
      'USING (app.is_system() OR (SELECT app.is_platform_operator()))', t);
    EXECUTE format('CREATE POLICY system_write ON ops.%I TO laganda_app '
      'USING (app.is_system()) WITH CHECK (app.is_system())', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON ops.%I TO laganda_app', t);
  END LOOP;
END
$grants$;
--> statement-breakpoint
-- The clubs' names and state for operators with `clubs` (a lookup, as billing's).
CREATE POLICY ops_clubs_lookup ON public.clubs FOR SELECT
  USING (app.setting('app.lookup') = 'ops_clubs' AND (SELECT app.has_operator_capability('clubs')));
CREATE INDEX clubs_restricted_idx ON public.clubs (access_state, id) WHERE access_state <> 'active';
-- The nightly count of managers (person IDs never leave the statement).
CREATE POLICY system_read ON public.club_role_assignments FOR SELECT USING (app.is_system());
--> statement-breakpoint
-- Failed emails and pushes: seen and sent again by operators with
-- `maintenance`. A row holds IDs and a code, never an address or a text.
CREATE INDEX notification_deliveries_failed_idx ON public.notification_deliveries (created_at)
  WHERE status = 'failed';
CREATE POLICY operator_failed_read ON public.notification_deliveries FOR SELECT
  USING (status IN ('failed', 'queued') AND (SELECT app.has_operator_capability('maintenance')));
CREATE POLICY operator_failed_retry ON public.notification_deliveries FOR UPDATE
  USING (status = 'failed' AND (SELECT app.has_operator_capability('maintenance')))
  WITH CHECK (status = 'queued' AND (SELECT app.has_operator_capability('maintenance')));
--> statement-breakpoint
-- Why a job failed, as one of a few words: the error's own text may hold an
-- address or a value, so it never leaves the database.
CREATE FUNCTION ops.error_cause(p_error text) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE
  SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT CASE
    WHEN p_error IS NULL THEN 'unknown'
    WHEN p_error ~* 'deadlock|statement timeout|lock timeout|duplicate key|violates|row-level security|permission denied|Failed query|does not exist|DrizzleQueryError|current transaction is aborted'
      THEN 'database'
    WHEN p_error ~* 'smtp|EAUTH|EENVELOPE|greeting never received|recipients? (were|was)? ?rejected|mail (server|command) failed'
      THEN 'mail'
    WHEN p_error ~* 'clamav|clamd|virus' THEN 'virus_scan'
    WHEN p_error ~* '\mS3\M|NoSuchKey|NoSuchBucket|bucket|object storage' THEN 'storage'
    WHEN p_error ~* 'ECONN|ETIMEDOUT|ESOCKET|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|EPIPE|socket hang up|fetch failed|timed? ?out'
      THEN 'connection'
    WHEN p_error ~* 'ZodError|invalid_type|unrecognized_keys|invalid input|unexpected token' THEN 'input'
    WHEN p_error ~* 'is not set|not configured' THEN 'settings'
    ELSE 'other'
  END
$$;
GRANT EXECUTE ON FUNCTION ops.error_cause(text) TO laganda_app;
--> statement-breakpoint
-- An operator's invitation to become manager (invitations.by_operator, 0127):
-- the club's managers are told, and it opens only after a week while the club
-- has one. The system reads which clubs have an open one, and nothing else.
CREATE INDEX invitations_by_operator_idx ON public.invitations (club_id)
  WHERE by_operator AND revoked_at IS NULL AND accepted_at IS NULL;
CREATE POLICY operator_invitations_read ON public.invitations FOR SELECT
  USING (by_operator AND app.is_system());
-- Somebody who manages the club has opened the app since the invitation was
-- sent: that it happened, never who or when. Goes with the invitation.
CREATE TABLE ops.invitations_seen (
  invitation_id uuid PRIMARY KEY REFERENCES public.invitations (id) ON DELETE CASCADE
);
ALTER TABLE ops.invitations_seen ENABLE ROW LEVEL SECURITY;
CREATE POLICY operator_read ON ops.invitations_seen FOR SELECT TO laganda_app
  USING (app.is_system() OR (SELECT app.has_operator_capability('clubs')));
GRANT SELECT ON ops.invitations_seen TO laganda_app;
--> statement-breakpoint
-- The clubs with an open invitation from an operator, for operators with
-- `clubs`: club IDs only.
CREATE FUNCTION ops.clubs_with_operator_invitation() RETURNS SETOF uuid
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_kind text := app.setting('app.actor_kind');
BEGIN
  IF NOT coalesce(app.has_operator_capability('clubs'), false) THEN
    RETURN;
  END IF;
  PERFORM set_config('app.actor_kind', 'system_job', true);
  RETURN QUERY SELECT DISTINCT i.club_id FROM public.invitations i
    WHERE i.by_operator AND i.revoked_at IS NULL AND i.accepted_at IS NULL AND i.expires_at > now();
  PERFORM set_config('app.actor_kind', coalesce(v_kind, ''), true);
END
$$;
REVOKE ALL ON FUNCTION ops.clubs_with_operator_invitation() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ops.clubs_with_operator_invitation() TO laganda_app;
--> statement-breakpoint
-- Called when the caller opens the app, for the clubs they administer.
CREATE FUNCTION ops.note_manager_active(p_clubs uuid[]) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_person uuid := app.current_person_id();
  v_kind text := app.setting('app.actor_kind');
  v_club_setting text := app.setting('app.club_id');
  v_club uuid;
BEGIN
  IF v_person IS NULL THEN
    RETURN;
  END IF;
  PERFORM set_config('app.actor_kind', 'system_job', true);
  FOR v_club IN
    SELECT DISTINCT i.club_id FROM public.invitations i
    WHERE i.club_id = ANY (p_clubs) AND i.by_operator AND i.revoked_at IS NULL
      AND i.accepted_at IS NULL AND i.expires_at > now()
  LOOP
    PERFORM set_config('app.club_id', v_club::text, true);
    INSERT INTO ops.invitations_seen (invitation_id)
    SELECT i.id FROM public.invitations i
    WHERE i.club_id = v_club AND i.by_operator AND i.revoked_at IS NULL
      AND i.accepted_at IS NULL AND i.expires_at > now()
      AND EXISTS (
        SELECT 1 FROM public.club_role_assignments r
        JOIN public.role_permissions rp ON rp.club_id = r.club_id AND rp.role_id = r.role_id
        WHERE r.club_id = v_club AND r.person_id = v_person AND r.valid_to IS NULL
          AND rp.permission = 'club.roles.manage')
    ON CONFLICT DO NOTHING;
  END LOOP;
  PERFORM set_config('app.actor_kind', coalesce(v_kind, ''), true);
  PERFORM set_config('app.club_id', coalesce(v_club_setting, ''), true);
END
$$;
REVOKE ALL ON FUNCTION ops.note_manager_active(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ops.note_manager_active(uuid[]) TO laganda_app;
