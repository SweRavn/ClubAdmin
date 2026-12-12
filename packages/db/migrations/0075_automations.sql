-- Automations and applets (P3.18, ADR 0066): "when this happens, do that".
-- - `applets` and `applet_versions` (global): the catalogue. Official applets
--   (no publishing club) come from the repository's applets/ folder at
--   deploy; a club's own applets are visible to that club only until an
--   operator approves one it offered. A version's manifest never changes.
-- - `automation_installations`: an applet version installed in a club with
--   its parameters, on or off, acting as the person who installed or last
--   changed it; `trigger_key` lets an event find its installations with one
--   lookup (club, trigger) among the enabled ones.
-- - `automation_runs`: one per installation and occurrence (a unique key:
--   a retried job never acts twice), the step reached and when the next is
--   due; `automation_messages`: a message step's texts (the club's own,
--   variables unfilled) and who it is about. Both are logs: no record
--   history, deleted after 90 days (maintainer decision 5).
-- - `outbox.events.caused_by`: events written by an automation's run (or a
--   bulk change) say so (`app.caused_by`), and automations ignore them
--   (depth 1, decision 7).
-- - "Från föreningen": the notification category `club`; assigned tasks of
--   kind `automation` about a person; chat messages of kind `club` (the
--   club speaking in a group's channel, no sender).
-- - Permission club.automations.manage (club manager).

ALTER TABLE public.notifications DROP CONSTRAINT notifications_category;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_category CHECK (category IN (
  'schedule', 'responses', 'leader', 'events', 'membership', 'club_admin', 'family', 'account',
  'waitlist', 'chat', 'documents', 'announcements', 'carpool', 'duties', 'club')) NOT VALID;
ALTER TABLE public.notifications VALIDATE CONSTRAINT notifications_category;
--> statement-breakpoint

ALTER TABLE public.tasks DROP CONSTRAINT tasks_kind;
ALTER TABLE public.tasks ADD CONSTRAINT tasks_kind
  CHECK (kind IN ('action_item', 'duty_shift', 'automation')) NOT VALID;
ALTER TABLE public.tasks VALIDATE CONSTRAINT tasks_kind;
-- The person an automation's task is about, shown through the presenter.
ALTER TABLE public.tasks ADD COLUMN about_person_id uuid REFERENCES public.people (id);
--> statement-breakpoint

ALTER TABLE public.chat_messages DROP CONSTRAINT chat_messages_kind;
ALTER TABLE public.chat_messages ADD CONSTRAINT chat_messages_kind
  CHECK (kind IN ('text', 'system', 'club')) NOT VALID;
ALTER TABLE public.chat_messages VALIDATE CONSTRAINT chat_messages_kind;
--> statement-breakpoint

ALTER TABLE outbox.events ADD COLUMN caused_by text
  DEFAULT nullif(current_setting('app.caused_by', true), '');
--> statement-breakpoint

CREATE TABLE public.applets (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  key text NOT NULL CONSTRAINT applets_key CHECK (key ~ '^[a-z0-9]+(\.[a-z0-9-]+){1,4}$' AND char_length(key) <= 100),
  -- Null for official applets (the repository's applets/ folder).
  publisher_club_id uuid REFERENCES public.clubs (id),
  -- The publishing club's name when listed (other clubs cannot read the club).
  publisher_name text CONSTRAINT applets_publisher_name CHECK (char_length(publisher_name) <= 200),
  status text NOT NULL DEFAULT 'private' CONSTRAINT applets_status
    CHECK (status IN ('private', 'submitted', 'approved', 'rejected', 'withdrawn', 'blocked')),
  trigger_key text NOT NULL CONSTRAINT applets_trigger_key CHECK (char_length(trigger_key) <= 60),
  review_note text CONSTRAINT applets_review_note CHECK (char_length(review_note) <= 500),
  -- Set when first approved: from then on readable by every club, so that a
  -- later withdrawal leaves its installations working (with a notice).
  listed_at timestamptz,
  created_by_person_id uuid REFERENCES public.people (id),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT applets_key_unique UNIQUE (key),
  CONSTRAINT applets_official CHECK (publisher_club_id IS NOT NULL OR status IN ('approved', 'blocked')),
  CONSTRAINT applets_listed CHECK (status NOT IN ('approved', 'blocked') OR listed_at IS NOT NULL)
);
CREATE INDEX applets_publisher_idx ON public.applets (publisher_club_id, id) WHERE publisher_club_id IS NOT NULL;
CREATE INDEX applets_listed_idx ON public.applets (id) WHERE status = 'approved';
CREATE INDEX applets_submitted_idx ON public.applets (updated_at, id) WHERE status = 'submitted';
--> statement-breakpoint

CREATE TABLE public.applet_versions (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  applet_id uuid NOT NULL REFERENCES public.applets (id),
  version text NOT NULL CONSTRAINT applet_versions_version
    CHECK (version ~ '^(0|[1-9][0-9]{0,3})\.(0|[1-9][0-9]{0,3})\.(0|[1-9][0-9]{0,3})$'),
  -- Validated by the shared Zod schema; never changed once written.
  manifest jsonb NOT NULL,
  checksum text NOT NULL CONSTRAINT applet_versions_checksum CHECK (checksum ~ '^[0-9a-f]{64}$'),
  created_by_person_id uuid REFERENCES public.people (id),
  reviewed_by_person_id uuid REFERENCES public.people (id),
  reviewed_at timestamptz,
  review_note text CONSTRAINT applet_versions_review_note CHECK (char_length(review_note) <= 500),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT applet_versions_unique UNIQUE (applet_id, version)
);
CREATE INDEX applet_versions_applet_idx ON public.applet_versions (applet_id, id);
--> statement-breakpoint

-- The catalogue (ADR 0023): official and approved applets for everyone
-- signed in; a club's own (and offered) applets for that club; everything
-- for operators (review) and the system (loading the official ones).
CREATE FUNCTION app.can_read_applet(p_publisher uuid, p_listed_at timestamptz) RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT app.is_system() OR app.is_platform_operator()
    OR (app.current_person_id() IS NOT NULL
        AND (p_listed_at IS NOT NULL OR p_publisher = app.current_club_id()))
$$;
--> statement-breakpoint

-- Keys are unique across clubs, but a club cannot read another's private
-- applets: whether a key is taken, without saying whose. applets is forced
-- under RLS, also for its owner, so the function opens a narrow read path
-- while it runs (app.lookup, as in 0007_joining.sql).
CREATE FUNCTION app.applet_key_taken(p_key text) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_taken boolean;
BEGIN
  PERFORM set_config('app.lookup', 'applet_key', true);
  SELECT EXISTS (SELECT 1 FROM public.applets WHERE key = p_key) INTO v_taken;
  PERFORM set_config('app.lookup', '', true);
  RETURN v_taken;
END
$$;
--> statement-breakpoint

ALTER TABLE public.applets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.applets FORCE ROW LEVEL SECURITY;
CREATE POLICY applets_read ON public.applets FOR SELECT
  USING (app.can_read_applet(publisher_club_id, listed_at));
CREATE POLICY lookup_read ON public.applets FOR SELECT
  USING (app.setting('app.lookup') = 'applet_key');
CREATE POLICY applets_insert ON public.applets FOR INSERT
  WITH CHECK (app.is_system() OR (publisher_club_id IS NOT NULL AND publisher_club_id = app.current_club_id()));
CREATE POLICY applets_update ON public.applets FOR UPDATE
  USING (app.is_system() OR app.is_platform_operator()
    OR (publisher_club_id IS NOT NULL AND publisher_club_id = app.current_club_id()))
  WITH CHECK (app.is_system() OR app.is_platform_operator()
    OR (publisher_club_id IS NOT NULL AND publisher_club_id = app.current_club_id()));
REVOKE DELETE ON public.applets FROM clubadmin_app;
SELECT app.enable_updated_at('public.applets'), history.enable_history('public.applets');
--> statement-breakpoint

ALTER TABLE public.applet_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.applet_versions FORCE ROW LEVEL SECURITY;
CREATE POLICY applet_versions_read ON public.applet_versions FOR SELECT
  USING (EXISTS (SELECT 1 FROM public.applets a WHERE a.id = applet_id));
CREATE POLICY applet_versions_insert ON public.applet_versions FOR INSERT
  WITH CHECK (app.is_system() OR EXISTS (SELECT 1 FROM public.applets a
    WHERE a.id = applet_id AND a.publisher_club_id = app.current_club_id()));
-- Only the review fields change, by operators.
CREATE POLICY applet_versions_review ON public.applet_versions FOR UPDATE
  USING (app.is_system() OR app.is_platform_operator())
  WITH CHECK (app.is_system() OR app.is_platform_operator());
REVOKE DELETE ON public.applet_versions FROM clubadmin_app;
SELECT app.enable_updated_at('public.applet_versions'), history.enable_history('public.applet_versions');
--> statement-breakpoint

CREATE TABLE public.automation_installations (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  applet_version_id uuid NOT NULL REFERENCES public.applet_versions (id),
  -- The version's trigger, so that an event finds its installations at once.
  trigger_key text NOT NULL CONSTRAINT automation_installations_trigger_key CHECK (char_length(trigger_key) <= 60),
  name text NOT NULL CONSTRAINT automation_installations_name CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  -- IDs of groups, roles and documents, texts, numbers: never personal data beyond IDs.
  parameters jsonb NOT NULL DEFAULT '{}',
  enabled boolean NOT NULL DEFAULT true,
  -- Acts with this person's permissions, checked at every run (decision 6).
  run_as_person_id uuid NOT NULL REFERENCES public.people (id),
  paused_reason text CONSTRAINT automation_installations_paused_reason
    CHECK (paused_reason IN ('permission_lapsed', 'failures', 'blocked', 'not_entitled')),
  failures integer NOT NULL DEFAULT 0 CONSTRAINT automation_installations_failures CHECK (failures >= 0),
  last_run_at timestamptz,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT automation_installations_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT automation_installations_paused CHECK (paused_reason IS NULL OR NOT enabled)
);
CREATE INDEX automation_installations_trigger_idx ON public.automation_installations (club_id, trigger_key)
  WHERE enabled;
CREATE INDEX automation_installations_club_idx ON public.automation_installations (club_id, id);
CREATE INDEX automation_installations_version_idx ON public.automation_installations (applet_version_id);
CREATE INDEX automation_installations_run_as_idx ON public.automation_installations (run_as_person_id);
-- Date triggers and schedules: the daily job's installations across clubs.
CREATE INDEX automation_installations_timed_idx ON public.automation_installations (trigger_key, club_id)
  WHERE enabled AND (trigger_key LIKE 'schedule.%' OR trigger_key IN ('invoice.overdue', 'background_check.expires'));
--> statement-breakpoint

CREATE TABLE public.automation_runs (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL,
  installation_id uuid NOT NULL,
  -- One run per installation and occurrence (decision 7).
  occurrence_key text NOT NULL CONSTRAINT automation_runs_occurrence_key CHECK (char_length(occurrence_key) <= 200),
  subject_type text NOT NULL CONSTRAINT automation_runs_subject_type
    CHECK (subject_type IN ('person', 'payment', 'invoice', 'claim', 'event', 'activity', 'document', 'club')),
  subject_id uuid,
  -- The person the occurrence is about (merging people, the run log).
  subject_person_id uuid REFERENCES public.people (id),
  -- IDs and values the variables are filled from (group, role, event, date, amount).
  context jsonb NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'scheduled' CONSTRAINT automation_runs_status
    CHECK (status IN ('scheduled', 'waiting_confirmation', 'done', 'skipped', 'failed')),
  reason_code text CONSTRAINT automation_runs_reason CHECK (char_length(reason_code) <= 40),
  step integer NOT NULL DEFAULT 0 CONSTRAINT automation_runs_step CHECK (step BETWEEN 0 AND 10),
  recipients integer CONSTRAINT automation_runs_recipients CHECK (recipients >= 0),
  next_step_at timestamptz,
  confirmed_by_person_id uuid REFERENCES public.people (id),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT automation_runs_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT automation_runs_installation_fk FOREIGN KEY (club_id, installation_id)
    REFERENCES public.automation_installations (club_id, id) ON DELETE CASCADE,
  CONSTRAINT automation_runs_occurrence_unique UNIQUE (installation_id, occurrence_key),
  CONSTRAINT automation_runs_due CHECK (status <> 'scheduled' OR next_step_at IS NOT NULL)
);
CREATE INDEX automation_runs_log_idx ON public.automation_runs (installation_id, id);
CREATE INDEX automation_runs_due_idx ON public.automation_runs (next_step_at) WHERE status = 'scheduled';
CREATE INDEX automation_runs_club_day_idx ON public.automation_runs (club_id, created_at);
CREATE INDEX automation_runs_subject_person_idx ON public.automation_runs (subject_person_id)
  WHERE subject_person_id IS NOT NULL;
--> statement-breakpoint

CREATE TABLE public.automation_messages (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL,
  run_id uuid NOT NULL,
  step integer NOT NULL CONSTRAINT automation_messages_step CHECK (step BETWEEN 0 AND 10),
  -- `subject`: the subject or their guardians; `notice`: role holders or group owners.
  kind text NOT NULL CONSTRAINT automation_messages_kind CHECK (kind IN ('subject', 'notice')),
  welcome boolean NOT NULL DEFAULT false,
  -- The club's texts per language, variables not filled in (no personal data).
  title jsonb NOT NULL,
  body jsonb NOT NULL,
  -- The variables' values other than people's names (club, group, role,
  -- event and document names, a date, an amount, a link), filled at the run.
  "values" jsonb NOT NULL DEFAULT '{}',
  document_ids uuid[] NOT NULL DEFAULT '{}' CONSTRAINT automation_messages_documents CHECK (cardinality(document_ids) <= 10),
  -- Who receives a notice: the holders of a role, or the owners of a group.
  role_id uuid,
  group_id uuid,
  about_person_id uuid REFERENCES public.people (id),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT automation_messages_run_fk FOREIGN KEY (club_id, run_id)
    REFERENCES public.automation_runs (club_id, id) ON DELETE CASCADE,
  CONSTRAINT automation_messages_step_unique UNIQUE (run_id, step)
);
CREATE INDEX automation_messages_about_idx ON public.automation_messages (about_person_id)
  WHERE about_person_id IS NOT NULL;
--> statement-breakpoint

SELECT app.enable_tenant_rls('public.automation_installations'),
  app.enable_updated_at('public.automation_installations'),
  history.enable_history('public.automation_installations');
SELECT app.enable_tenant_rls('public.automation_runs'), app.enable_updated_at('public.automation_runs');
SELECT app.enable_tenant_rls('public.automation_messages'), app.enable_updated_at('public.automation_messages');
-- System jobs across clubs (the runner's due runs, timed triggers, pausing a
-- blocked applet's installations) find the clubs with work, then act club
-- by club.
CREATE POLICY system_read ON public.automation_installations FOR SELECT USING (app.is_system());
CREATE POLICY system_read ON public.automation_runs FOR SELECT USING (app.is_system());
--> statement-breakpoint

CREATE OR REPLACE FUNCTION app.builtin_role_template()
  RETURNS TABLE (template_key text, scope text, permission text)
  LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT * FROM (VALUES
    ('club_manager', 'club', 'club.settings.update'),
    ('club_manager', 'club', 'club.programmes.manage'),
    ('club_manager', 'club', 'club.people.pictures.remove'),
    ('club_manager', 'club', 'club.sizes.read'),
    ('club_manager', 'club', 'club.roles.manage'),
    ('club_manager', 'club', 'club.roles.read'),
    ('club_manager', 'club', 'club.people.protected'),
    ('club_manager', 'club', 'club.people.contact.edit'),
    ('club_manager', 'club', 'club.members.read'),
    ('club_manager', 'club', 'club.join_requests.manage'),
    ('club_manager', 'club', 'club.invitations.manage'),
    ('club_manager', 'club', 'club.waitlists.read'),
    ('club_manager', 'club', 'club.groups.archived.read'),
    ('club_manager', 'club', 'club.groups.create'),
    ('club_manager', 'club', 'group.update'),
    ('club_manager', 'club', 'group.owners.manage'),
    ('club_manager', 'club', 'group.members.read'),
    ('club_manager', 'club', 'group.members.manage'),
    ('club_manager', 'club', 'group.waitlist.manage'),
    ('club_manager', 'club', 'group.activities.read'),
    ('club_manager', 'club', 'group.activities.manage'),
    ('club_manager', 'club', 'club.activities.read'),
    ('club_manager', 'club', 'club.locations.manage'),
    ('club_manager', 'club', 'club.locations.create'),
    ('club_manager', 'club', 'club.events.create'),
    ('club_manager', 'club', 'event.read'),
    ('club_manager', 'club', 'event.manage'),
    ('club_manager', 'club', 'person.protection.set'),
    ('club_manager', 'club', 'person.merge'),
    ('club_manager', 'club', 'club.guardianships.end'),
    ('club_manager', 'club', 'club.history.read'),
    ('club_manager', 'club', 'club.audit.read'),
    ('club_manager', 'club', 'group.history.read'),
    ('club_manager', 'club', 'activity.history.read'),
    ('club_manager', 'club', 'event.history.read'),
    ('club_manager', 'club', 'club.profile_views.read'),
    ('club_manager', 'club', 'club.profile_views.configure'),
    ('club_manager', 'club', 'billing.subscription.read'),
    ('club_manager', 'club', 'billing.subscription.change'),
    ('club_manager', 'club', 'billing.account.manage'),
    ('club_manager', 'club', 'billing.invoices.read'),
    ('club_manager', 'club', 'club.channels.create'),
    ('club_manager', 'club', 'club.documents.manage'),
    ('club_manager', 'club', 'club.announcements.send'),
    ('club_manager', 'club', 'club.carpools.manage'),
    ('club_manager', 'club', 'club.duties.manage'),
    ('club_manager', 'club', 'club.duty_types.manage'),
    ('club_manager', 'club', 'club.plugins.manage'),
    ('club_manager', 'club', 'club.grants.read'),
    ('club_manager', 'club', 'club.background_checks.manage'),
    ('registrar', 'club', 'club.people.details'),
    ('registrar', 'club', 'club.people.contact.edit'),
    ('registrar', 'club', 'club.people.pictures.remove'),
    ('registrar', 'club', 'club.people.protected'),
    ('registrar', 'club', 'club.members.read'),
    ('registrar', 'club', 'club.members.manage'),
    ('registrar', 'club', 'club.members.export'),
    ('registrar', 'club', 'club.members.add'),
    ('registrar', 'club', 'club.members.import'),
    ('registrar', 'club', 'club.join_requests.manage'),
    ('registrar', 'club', 'club.invitations.manage'),
    ('registrar', 'club', 'club.guardians.manage'),
    ('registrar', 'club', 'club.waitlists.read'),
    ('registrar', 'club', 'club.groups.archived.read'),
    ('registrar', 'club', 'club.activities.read'),
    ('registrar', 'club', 'group.members.read'),
    ('registrar', 'club', 'group.activities.read'),
    ('registrar', 'club', 'group.attendance.read'),
    ('registrar', 'club', 'activity.attendance.manage'),
    ('registrar', 'club', 'event.read'),
    ('registrar', 'club', 'event.registrations.read'),
    ('registrar', 'club', 'person.own_login.invite'),
    ('registrar', 'club', 'person.consents.read'),
    ('registrar', 'club', 'person.consents.manage'),
    ('registrar', 'club', 'group.consents.read'),
    ('registrar', 'club', 'person.history.read'),
    ('registrar', 'club', 'group.history.read'),
    ('registrar', 'club', 'activity.history.read'),
    ('registrar', 'club', 'event.history.read'),
    ('registrar', 'club', 'club.members.routine'),
    ('registrar', 'club', 'club.roles.read'),
    ('registrar', 'club', 'club.grants.read'),
    ('registrar', 'club', 'club.grants.report'),
    ('registrar', 'club', 'club.background_checks.manage'),
    ('registrar', 'club', 'club.background_checks.verify'),
    ('chair', 'club', 'club.members.read'),
    ('chair', 'club', 'club.activities.read'),
    ('chair', 'club', 'club.events.create'),
    ('chair', 'club', 'club.managers.claim'),
    ('chair', 'club', 'club.roles.read'),
    ('chair', 'club', 'club.channels.create'),
    ('chair', 'club', 'club.announcements.send'),
    ('chair', 'club', 'club.governing_documents.manage'),
    ('chair', 'club', 'club.governing_documents.adopt'),
    ('vice_chair', 'club', 'club.members.read'),
    ('vice_chair', 'club', 'club.activities.read'),
    ('vice_chair', 'club', 'club.events.create'),
    ('treasurer', 'club', 'club.members.read'),
    ('treasurer', 'club', 'club.activities.read'),
    ('treasurer', 'club', 'club.events.create'),
    ('treasurer', 'club', 'billing.subscription.read'),
    ('treasurer', 'club', 'billing.account.manage'),
    ('treasurer', 'club', 'billing.invoices.read'),
    ('treasurer', 'club', 'club.carpools.manage'),
    ('treasurer', 'club', 'club.expenses.attest'),
    ('treasurer', 'club', 'club.grants.read'),
    ('treasurer', 'club', 'club.grants.report'),
    ('secretary', 'club', 'club.members.read'),
    ('secretary', 'club', 'club.activities.read'),
    ('secretary', 'club', 'club.events.create'),
    ('secretary', 'club', 'club.documents.manage'),
    ('secretary', 'club', 'club.announcements.send'),
    ('secretary', 'club', 'club.governing_documents.manage'),
    ('secretary', 'club', 'club.governing_documents.adopt'),
    ('board_member', 'club', 'club.members.read'),
    ('board_member', 'club', 'club.activities.read'),
    ('board_member', 'club', 'club.events.create'),
    ('deputy_board_member', 'club', 'club.members.read'),
    ('deputy_board_member', 'club', 'club.activities.read'),
    ('deputy_board_member', 'club', 'club.events.create'),
    ('nomination_committee', 'club', NULL),
    ('safeguarding_officer', 'club', 'club.safeguarding.handle'),
    ('safeguarding_officer', 'club', 'club.background_checks.verify'),
    ('communications', 'club', 'club.announcements.send'),
    ('staff', 'club', NULL),
    ('member', 'group', 'group.participate'),
    ('member', 'group', 'group.channels.create'),
    ('head_coach', 'group', 'group.lead'),
    ('head_coach', 'group', 'group.people.details'),
    ('head_coach', 'group', 'person.consents.read'),
    ('head_coach', 'group', 'group.consents.read'),
    ('head_coach', 'group', 'group.activities.manage'),
    ('head_coach', 'group', 'activity.responses.read'),
    ('head_coach', 'group', 'group.channels.create'),
    ('head_coach', 'group', 'group.channels.manage'),
    ('head_coach', 'group', 'group.documents.manage'),
    ('head_coach', 'group', 'group.announcements.send'),
    ('head_coach', 'group', 'group.expenses.attest'),
    ('head_coach', 'group', 'group.duties.manage'),
    ('head_coach', 'group', 'group.sizes.read'),
    ('head_coach', 'group', 'group.dietary.read'),
    ('head_coach', 'group', 'group.jersey_numbers.manage'),
    ('head_coach', 'group', 'group.people.pictures.remove'),
    ('assistant_coach', 'group', 'group.lead'),
    ('assistant_coach', 'group', 'group.people.details'),
    ('assistant_coach', 'group', 'person.consents.read'),
    ('assistant_coach', 'group', 'group.consents.read'),
    ('assistant_coach', 'group', 'group.activities.manage'),
    ('assistant_coach', 'group', 'activity.responses.read'),
    ('assistant_coach', 'group', 'group.channels.create'),
    ('assistant_coach', 'group', 'group.documents.manage'),
    ('assistant_coach', 'group', 'group.announcements.send'),
    ('assistant_coach', 'group', 'group.duties.manage'),
    ('assistant_coach', 'group', 'group.sizes.read'),
    ('assistant_coach', 'group', 'group.dietary.read'),
    ('assistant_coach', 'group', 'group.jersey_numbers.manage'),
    ('team_manager', 'group', 'group.lead'),
    ('team_manager', 'group', 'group.people.details'),
    ('team_manager', 'group', 'person.consents.read'),
    ('team_manager', 'group', 'group.consents.read'),
    ('team_manager', 'group', 'group.activities.manage'),
    ('team_manager', 'group', 'activity.responses.read'),
    ('team_manager', 'group', 'group.channels.create'),
    ('team_manager', 'group', 'group.documents.manage'),
    ('team_manager', 'group', 'group.announcements.send'),
    ('team_manager', 'group', 'group.expenses.attest'),
    ('team_manager', 'group', 'group.duties.manage'),
    ('team_manager', 'group', 'group.sizes.read'),
    ('team_manager', 'group', 'group.dietary.read'),
    ('team_manager', 'group', 'group.jersey_numbers.manage'),
    ('team_manager', 'group', 'group.people.pictures.remove'),
    ('physio', 'group', 'group.lead'),
    ('physio', 'group', 'group.people.details'),
    ('physio', 'group', 'person.consents.read'),
    ('physio', 'group', 'group.consents.read'),
    ('other_leader', 'group', 'group.lead'),
    ('other_leader', 'group', 'group.people.details'),
    ('other_leader', 'group', 'person.consents.read'),
    ('other_leader', 'group', 'group.consents.read'),
    ('other_leader', 'group', 'activity.responses.read'),
    ('treasurer', 'club', 'club.accounting.read'),
    ('treasurer', 'club', 'club.accounting.manage'),
    ('treasurer', 'club', 'club.accounting.close'),
    ('treasurer', 'club', 'club.accounting.sign_reopening'),
    ('chair', 'club', 'club.accounting.read'),
    ('chair', 'club', 'club.accounting.sign_reopening'),
    ('club_manager', 'club', 'club.accounting.read'),
    ('club_manager', 'club', 'club.accounting.sign_reopening'),
    ('auditor', 'club', 'club.accounting.read'),
    ('auditor', 'club', 'club.accounting.sign_reopening'),
    ('auditor', 'club', 'club.accounting.audit'),
    ('treasurer', 'club', 'club.payments.read'),
    ('treasurer', 'club', 'club.payments.manage'),
    ('club_manager', 'club', 'club.payments.read'),
    ('vice_chair', 'club', 'club.accounting.read'),
    ('board_member', 'club', 'club.accounting.read'),
    ('treasurer', 'club', 'club.fees.read'),
    ('treasurer', 'club', 'club.fees.manage'),
    ('club_manager', 'club', 'club.fees.read'),
    ('registrar', 'club', 'club.fees.read'),
    ('head_coach', 'group', 'group.fees.read'),
    ('team_manager', 'group', 'group.fees.read'),
    ('club_manager', 'club', 'club.automations.manage')
  ) AS t (template_key, scope, permission)
$$;
--> statement-breakpoint

INSERT INTO public.club_type_role_permissions (club_type_role_id, permission)
SELECT r.id, t.permission
FROM app.builtin_role_template() t
JOIN public.club_type_roles r ON r.scope = t.scope AND r.key = t.template_key
WHERE t.permission = 'club.automations.manage'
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
      WHERE t.permission = 'club.automations.manage'
      ON CONFLICT (role_id, permission) DO NOTHING
      RETURNING role_id)
    UPDATE public.roles SET version = version + 1
    WHERE club_id = v_club AND id IN (SELECT role_id FROM added);
  END LOOP;
  PERFORM set_config('app.club_id', '', true);
END
$$;
