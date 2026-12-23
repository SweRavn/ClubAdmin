-- Activity profiles (P3.23 part A, ADR 0073): what is special about an
-- activity, in one place.
-- - `activity_profiles`: a club's own profiles (the shipped ones are files in
--   packages/shared, named by key). Archived, not deleted.
-- - `groups`, `clubs` and `club_types` choose a profile; a group without one
--   has that of the nearest group above it, then the club's.
--   `app.group_profiles(ids)` answers with what applies.
-- - `profile_kind` on activities, series and calendar entries: a kind of the
--   profile. Its name is kept in `kind_label`, so that a changed profile
--   does not rename the past; its base kind stays in `kind`.
-- - `profile_fields` on groups, activities and group memberships: the values
--   of the profile's fields, checked by the API.
-- - `group_parts` and `group_part_members`: patrols, voices, lines.
-- - `club_tool_settings`: a club turns a tool on and off, for one profile or
--   for all. The rows for all follow `clubs.match_*` and the other way
--   round while the previous version runs; the columns go in a later
--   migration.
-- - Permission club.activity_profiles.manage: club managers.

CREATE TABLE public.activity_profiles (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  name text NOT NULL CONSTRAINT activity_profiles_name CHECK (char_length(btrim(name)) BETWEEN 1 AND 60),
  content jsonb NOT NULL CONSTRAINT activity_profiles_content
    CHECK (jsonb_typeof(content) = 'object' AND pg_column_size(content) <= 32768),
  archived_at timestamptz,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT activity_profiles_club_id_unique UNIQUE (club_id, id)
);
CREATE UNIQUE INDEX activity_profiles_name_unique
  ON public.activity_profiles (club_id, lower(btrim(name))) WHERE archived_at IS NULL;
SELECT app.enable_tenant_rls('public.activity_profiles'), app.enable_updated_at('public.activity_profiles'),
  history.enable_history('public.activity_profiles');
REVOKE DELETE ON public.activity_profiles FROM laganda_app, laganda_operator;
--> statement-breakpoint

ALTER TABLE public.groups
  ADD COLUMN profile_key text CONSTRAINT groups_profile_key CHECK (profile_key ~ '^[a-z][a-z0-9_]{1,39}$'),
  ADD COLUMN profile_id uuid,
  ADD COLUMN profile_fields jsonb NOT NULL DEFAULT '{}'
    CONSTRAINT groups_profile_fields CHECK (jsonb_typeof(profile_fields) = 'object'),
  ADD CONSTRAINT groups_profile_fk FOREIGN KEY (club_id, profile_id)
    REFERENCES public.activity_profiles (club_id, id),
  ADD CONSTRAINT groups_one_profile CHECK (profile_key IS NULL OR profile_id IS NULL);
CREATE INDEX groups_profile_idx ON public.groups (profile_id) WHERE profile_id IS NOT NULL;
ALTER TABLE public.clubs
  ADD COLUMN profile_key text CONSTRAINT clubs_profile_key CHECK (profile_key ~ '^[a-z][a-z0-9_]{1,39}$'),
  ADD COLUMN profile_id uuid,
  ADD CONSTRAINT clubs_profile_fk FOREIGN KEY (id, profile_id)
    REFERENCES public.activity_profiles (club_id, id),
  ADD CONSTRAINT clubs_one_profile CHECK (profile_key IS NULL OR profile_id IS NULL);
ALTER TABLE public.club_types
  ADD COLUMN profile_key text CONSTRAINT club_types_profile_key CHECK (profile_key ~ '^[a-z][a-z0-9_]{1,39}$');
--> statement-breakpoint

-- A kind of the profile has a name whatever its base kind.
ALTER TABLE public.activities
  ADD COLUMN profile_kind text,
  ADD COLUMN profile_fields jsonb NOT NULL DEFAULT '{}'
    CONSTRAINT activities_profile_fields CHECK (jsonb_typeof(profile_fields) = 'object');
ALTER TABLE public.activities DROP CONSTRAINT activities_kind_label;
ALTER TABLE public.activities ADD CONSTRAINT activities_kind_label CHECK (
  CASE WHEN profile_kind IS NULL
    THEN kind_label IS NULL OR (kind = 'other' AND length(kind_label) BETWEEN 1 AND 60)
    ELSE profile_kind ~ '^[a-z][a-z0-9_]{1,39}$' AND kind_label IS NOT NULL AND length(kind_label) BETWEEN 1 AND 60
  END) NOT VALID;
ALTER TABLE public.activities VALIDATE CONSTRAINT activities_kind_label;
ALTER TABLE public.activity_series
  ADD COLUMN profile_kind text,
  ADD COLUMN kind_label text,
  ADD CONSTRAINT activity_series_profile_kind CHECK (
    CASE WHEN profile_kind IS NULL THEN kind_label IS NULL
      ELSE profile_kind ~ '^[a-z][a-z0-9_]{1,39}$' AND kind_label IS NOT NULL AND length(kind_label) BETWEEN 1 AND 60
    END);
ALTER TABLE public.schedule_entries ADD COLUMN profile_kind text;
--> statement-breakpoint

ALTER TABLE public.group_memberships
  ADD COLUMN profile_fields jsonb NOT NULL DEFAULT '{}'
    CONSTRAINT group_memberships_profile_fields CHECK (jsonb_typeof(profile_fields) = 'object');

CREATE TABLE public.group_parts (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  group_id uuid NOT NULL,
  name text NOT NULL CONSTRAINT group_parts_name CHECK (char_length(btrim(name)) BETWEEN 1 AND 60),
  sort_order smallint NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT group_parts_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT group_parts_group_fk FOREIGN KEY (club_id, group_id) REFERENCES public.groups (club_id, id)
    ON DELETE CASCADE
);
CREATE INDEX group_parts_group_idx ON public.group_parts (group_id, sort_order);
CREATE TABLE public.group_part_members (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  part_id uuid NOT NULL,
  membership_id uuid NOT NULL REFERENCES public.group_memberships (id) ON DELETE CASCADE,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  -- In at most one part of the group.
  CONSTRAINT group_part_members_membership_unique UNIQUE (membership_id),
  CONSTRAINT group_part_members_part_fk FOREIGN KEY (club_id, part_id)
    REFERENCES public.group_parts (club_id, id) ON DELETE CASCADE
);
CREATE INDEX group_part_members_part_idx ON public.group_part_members (part_id);
SELECT app.enable_tenant_rls('public.group_parts'), app.enable_updated_at('public.group_parts'),
  history.enable_history('public.group_parts');
SELECT app.enable_tenant_rls('public.group_part_members'), app.enable_updated_at('public.group_part_members'),
  history.enable_history('public.group_part_members');
--> statement-breakpoint

CREATE TABLE public.club_tool_settings (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  tool text NOT NULL CONSTRAINT club_tool_settings_tool CHECK (tool ~ '^[a-z][a-z0-9_]{1,39}$'),
  -- For one profile; both NULL: for every profile that offers the tool.
  profile_key text CONSTRAINT club_tool_settings_profile_key CHECK (profile_key ~ '^[a-z][a-z0-9_]{1,39}$'),
  profile_id uuid,
  enabled boolean NOT NULL,
  settings jsonb NOT NULL DEFAULT '{}' CONSTRAINT club_tool_settings_settings
    CHECK (jsonb_typeof(settings) = 'object' AND pg_column_size(settings) <= 8192),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT club_tool_settings_unique UNIQUE NULLS NOT DISTINCT (club_id, tool, profile_key, profile_id),
  CONSTRAINT club_tool_settings_one_profile CHECK (profile_key IS NULL OR profile_id IS NULL),
  CONSTRAINT club_tool_settings_profile_fk FOREIGN KEY (club_id, profile_id)
    REFERENCES public.activity_profiles (club_id, id)
);
SELECT app.enable_tenant_rls('public.club_tool_settings'), app.enable_updated_at('public.club_tool_settings'),
  history.enable_history('public.club_tool_settings');
--> statement-breakpoint

-- While `clubs.match_*` exist, a rule for all profiles and its column say the
-- same, whichever version of the API wrote it. The comparisons end the round trip.
CREATE FUNCTION app.club_match_columns_to_tools() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  INSERT INTO public.club_tool_settings AS s (club_id, tool, enabled)
  SELECT NEW.id, t.tool, t.enabled
  FROM (VALUES ('playing_time', NEW.match_playing_time, OLD.match_playing_time),
    ('notes', NEW.match_notes, OLD.match_notes),
    ('score', NEW.match_score, OLD.match_score)) AS t (tool, enabled, previous)
  WHERE t.enabled IS DISTINCT FROM t.previous
  ON CONFLICT (club_id, tool, profile_key, profile_id) DO UPDATE SET enabled = EXCLUDED.enabled
    WHERE s.enabled IS DISTINCT FROM EXCLUDED.enabled;
  RETURN NULL;
END
$$;
CREATE TRIGGER clubs_match_tools AFTER UPDATE OF match_playing_time, match_notes, match_score
  ON public.clubs FOR EACH ROW EXECUTE FUNCTION app.club_match_columns_to_tools();
CREATE FUNCTION app.club_tools_to_match_columns() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_row public.club_tool_settings := CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  -- Nothing said: on.
  v_enabled boolean := CASE WHEN TG_OP = 'DELETE' THEN true ELSE NEW.enabled END;
BEGIN
  IF v_row.profile_key IS NOT NULL OR v_row.profile_id IS NOT NULL THEN
    RETURN NULL;
  END IF;
  UPDATE public.clubs SET match_playing_time = v_enabled
  WHERE id = v_row.club_id AND v_row.tool = 'playing_time' AND match_playing_time <> v_enabled;
  UPDATE public.clubs SET match_notes = v_enabled
  WHERE id = v_row.club_id AND v_row.tool = 'notes' AND match_notes <> v_enabled;
  UPDATE public.clubs SET match_score = v_enabled
  WHERE id = v_row.club_id AND v_row.tool = 'score' AND match_score <> v_enabled;
  RETURN NULL;
END
$$;
CREATE TRIGGER club_tool_settings_match_columns AFTER INSERT OR UPDATE OR DELETE
  ON public.club_tool_settings FOR EACH ROW EXECUTE FUNCTION app.club_tools_to_match_columns();
--> statement-breakpoint

-- The profile that applies to each group: its own, that of the nearest group
-- above it, or the club's (`from_group_id` NULL). A group without a row has
-- the general one. With the caller's rights: row-level security applies.
CREATE FUNCTION app.group_profiles(p_group_ids uuid[])
  RETURNS TABLE (group_id uuid, profile_key text, profile_id uuid, from_group_id uuid,
    from_group_name text)
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT g.id, coalesce(a.profile_key, c.profile_key),
    CASE WHEN a.id IS NULL THEN c.profile_id ELSE a.profile_id END, a.id, a.name
  FROM public.groups g
  JOIN public.clubs c ON c.id = g.club_id
  LEFT JOIN LATERAL (
    SELECT up.id, up.name, up.profile_key, up.profile_id
    FROM public.group_ancestors ga
    JOIN public.groups up ON up.id = ga.ancestor_id
    WHERE ga.group_id = g.id AND (up.profile_key IS NOT NULL OR up.profile_id IS NOT NULL)
    ORDER BY ga.depth LIMIT 1) a ON true
  WHERE g.id = ANY (p_group_ids)
    AND (a.id IS NOT NULL OR c.profile_key IS NOT NULL OR c.profile_id IS NOT NULL)
$$;
REVOKE ALL ON FUNCTION app.group_profiles(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.group_profiles(uuid[]) TO laganda_app, laganda_operator;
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
    ('club_manager', 'club', 'club.automations.manage'),
    ('club_manager', 'club', 'club.watches.read'),
    ('chair', 'club', 'club.watches.read'),
    ('vice_chair', 'club', 'club.watches.read'),
    ('secretary', 'club', 'club.watches.read'),
    ('treasurer', 'club', 'club.watches.read'),
    ('board_member', 'club', 'club.watches.read'),
    ('deputy_board_member', 'club', 'club.watches.read'),
    ('communications', 'club', 'club.watches.read'),
    ('club_manager', 'club', 'club.watches.manage'),
    ('chair', 'club', 'club.watches.manage'),
    ('secretary', 'club', 'club.watches.manage'),
    ('communications', 'club', 'club.watches.manage'),
    ('team_manager', 'group', 'group.cash_desk.manage'),
    ('team_manager', 'group', 'group.cash_desk.read'),
    ('head_coach', 'group', 'group.cash_desk.read'),
    ('treasurer', 'club', 'club.cash_desks.read'),
    ('treasurer', 'club', 'club.cash_desks.manage'),
    ('chair', 'club', 'club.cash_desks.read'),
    ('vice_chair', 'club', 'club.cash_desks.read'),
    ('auditor', 'club', 'club.cash_desks.read'),
    ('treasurer', 'club', 'club.automations.manage'),
    ('head_coach', 'group', 'group.playing_time.manage'),
    ('assistant_coach', 'group', 'group.playing_time.manage'),
    ('club_manager', 'club', 'club.match_formats.manage'),
    ('head_coach', 'group', 'group.match_score.record'),
    ('assistant_coach', 'group', 'group.match_score.record'),
    ('team_manager', 'group', 'group.match_score.record'),
    ('club_manager', 'club', 'club.activity_profiles.manage')
  ) AS t (template_key, scope, permission)
$$;
--> statement-breakpoint

INSERT INTO public.club_type_role_permissions (club_type_role_id, permission)
SELECT r.id, t.permission
FROM app.builtin_role_template() t
JOIN public.club_type_roles r ON r.scope = t.scope AND r.key = t.template_key
WHERE t.permission = 'club.activity_profiles.manage'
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
      WHERE t.permission = 'club.activity_profiles.manage'
      ON CONFLICT (role_id, permission) DO NOTHING
      RETURNING role_id)
    UPDATE public.roles SET version = version + 1
    WHERE club_id = v_club AND id IN (SELECT DISTINCT role_id FROM added);
    -- A tool that is off stays off.
    INSERT INTO public.club_tool_settings (club_id, tool, enabled)
    SELECT c.id, t.tool, false
    FROM public.clubs c
    CROSS JOIN LATERAL (VALUES ('playing_time', c.match_playing_time), ('notes', c.match_notes),
      ('score', c.match_score)) AS t (tool, enabled)
    WHERE c.id = v_club AND NOT t.enabled;
    -- A group whose sport plainly names a shipped profile gets it. The text
    -- itself stays: grants, collections and the club search read it.
    UPDATE public.groups g SET profile_key = s.profile_key
    FROM (VALUES
    ('fotboll', 'football'),
    ('fotball', 'football'),
    ('football', 'football'),
    ('soccer', 'football'),
    ('innebandy', 'floorball'),
    ('innebandi', 'floorball'),
    ('floorball', 'floorball'),
    ('handboll', 'handball'),
    ('håndball', 'handball'),
    ('handball', 'handball'),
    ('ishockey', 'ice_hockey'),
    ('ice hockey', 'ice_hockey'),
    ('ice-hockey', 'ice_hockey'),
    ('basket', 'basketball'),
    ('basketboll', 'basketball'),
    ('basketball', 'basketball'),
    ('volleyboll', 'volleyball'),
    ('volleyball', 'volleyball')) AS s (spelling, profile_key)
    WHERE g.club_id = v_club AND lower(btrim(g.sport)) = s.spelling;
  END LOOP;
  PERFORM set_config('app.club_id', '', true);
END
$$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION privacy.erase_person(p_person_id uuid, p_reason text, p_replay boolean DEFAULT false)
  RETURNS boolean
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_people_keys CONSTANT text[] := ARRAY[
    'given_name', 'family_name', 'birth_date', 'personal_identity_number',
    'personal_identity_number_hash', 'phone', 'address'];
  v_account_keys CONSTANT text[] := ARRAY['email', 'idp_subject'];
  v_profile_keys CONSTANT text[] := ARRAY['emergency_contacts', 'notes'];
  v_invitation_keys CONSTANT text[] := ARRAY['email'];
  v_response_keys CONSTANT text[] := ARRAY['note'];
  v_registration_keys CONSTANT text[] := ARRAY['answers', 'sensitive_answers'];
  v_join_keys CONSTANT text[] := ARRAY['message', 'decision_message'];
  v_waitlist_keys CONSTANT text[] := ARRAY['applicant_note', 'owner_note'];
  v_guardianship_keys CONSTANT text[] := ARRAY['consent_note', 'ended_reason'];
  v_consent_keys CONSTANT text[] := ARRAY['club_note'];
  v_carpool_keys CONSTANT text[] := ARRAY['departure_place', 'note'];
  v_claim_keys CONSTANT text[] := ARRAY['reason'];
  v_membership_keys CONSTANT text[] := ARRAY['profile_fields'];
  v_erased_email CONSTANT text := 'erased-' || p_person_id || '@erased.invalid';
  v_email text;
  v_invitation_ids uuid[];
  v_guardian_invitation_ids uuid[];
  v_changed boolean;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.people WHERE id = p_person_id) THEN
    -- Not in this database (for example created after the restore point).
    IF NOT p_replay THEN
      RAISE EXCEPTION 'person % does not exist', p_person_id USING ERRCODE = 'no_data_found';
    END IF;
    RETURN false;
  END IF;

  PERFORM set_config('app.actor_kind', 'system_job', true);
  PERFORM set_config('app.request_id',
    CASE WHEN p_replay THEN 'privacy:ledger-replay' ELSE 'privacy:erasure' END, true);

  IF NOT p_replay THEN
    INSERT INTO privacy.deletion_ledger (person_id, reason)
    VALUES (p_person_id, p_reason)
    ON CONFLICT (person_id) DO NOTHING;
  END IF;

  -- The login address, before it is replaced: invitations sent to it go too.
  SELECT email INTO v_email FROM public.accounts
  WHERE person_id = p_person_id AND email <> v_erased_email;

  UPDATE public.people
  SET given_name = '', family_name = '',
      birth_date = date_trunc('year', birth_date)::date,
      personal_identity_number = NULL, personal_identity_number_hash = NULL,
      phone = NULL, address = NULL, orphaned_since = NULL,
      anonymized_at = coalesce(anonymized_at, now())
  WHERE id = p_person_id
    AND (given_name <> '' OR family_name <> ''
      OR birth_date IS DISTINCT FROM date_trunc('year', birth_date)::date
      OR personal_identity_number IS NOT NULL OR phone IS NOT NULL OR address IS NOT NULL
      OR anonymized_at IS NULL);
  v_changed := FOUND;

  UPDATE public.accounts
  SET email = v_erased_email, idp_subject = NULL, notification_settings = '{}'
  WHERE person_id = p_person_id AND email <> v_erased_email;
  v_changed := v_changed OR FOUND;

  UPDATE public.club_profiles
  SET emergency_contacts = '[]', notes = NULL
  WHERE person_id = p_person_id AND (emergency_contacts <> '[]' OR notes IS NOT NULL);
  v_changed := v_changed OR FOUND;

  -- Invitations sent to the person's email address.
  DELETE FROM public.account_invitations WHERE person_id = p_person_id;
  v_changed := v_changed OR FOUND;
  WITH changed AS (
    UPDATE public.guardian_invitations
    SET email = v_erased_email, revoked_at = coalesce(revoked_at, CASE WHEN accepted_at IS NULL THEN now() END)
    WHERE email <> v_erased_email
      AND (accepted_by_person_id = p_person_id OR (v_email IS NOT NULL AND email = v_email))
    RETURNING id)
  SELECT array_agg(id) INTO v_guardian_invitation_ids FROM changed;
  v_changed := v_changed OR v_guardian_invitation_ids IS NOT NULL;
  WITH changed AS (
    UPDATE public.invitations SET email = v_erased_email
    WHERE v_email IS NOT NULL AND email = v_email
    RETURNING id)
  SELECT array_agg(id) INTO v_invitation_ids FROM changed;
  v_changed := v_changed OR v_invitation_ids IS NOT NULL;

  -- Notes to the leaders on the person's answers (P1.5; they may be about health).
  UPDATE public.activity_responses SET note = NULL
  WHERE person_id = p_person_id AND note IS NOT NULL;
  v_changed := v_changed OR FOUND;

  -- Answers to events' sign-up forms (P1.6): the sensitive ones deleted, the others cleared.
  UPDATE public.event_registrations SET answers = '{}', sensitive_answers = NULL
  WHERE person_id = p_person_id AND (answers <> '{}' OR sensitive_answers IS NOT NULL);
  v_changed := v_changed OR FOUND;

  -- Join requests, waiting lists and guardianships: free text about the person (P1.8a).
  UPDATE public.join_requests SET message = NULL, decision_message = NULL
  WHERE person_id = p_person_id AND (message IS NOT NULL OR decision_message IS NOT NULL);
  v_changed := v_changed OR FOUND;
  UPDATE public.group_waitlist_entries SET applicant_note = NULL, owner_note = NULL
  WHERE person_id = p_person_id AND (applicant_note IS NOT NULL OR owner_note IS NOT NULL);
  v_changed := v_changed OR FOUND;
  UPDATE public.guardianships SET consent_note = NULL, ended_reason = NULL
  WHERE (ward_person_id = p_person_id OR guardian_person_id = p_person_id)
    AND (consent_note IS NOT NULL OR ended_reason IS NOT NULL);
  v_changed := v_changed OR FOUND;

  -- Open consents end with the person (P1.8a); the club's notes on them go.
  UPDATE public.consents
  SET revoked_at = now(), revoked_reason = 'erased', club_note = NULL
  WHERE person_id = p_person_id AND revoked_at IS NULL;
  v_changed := v_changed OR FOUND;
  UPDATE public.consents SET club_note = NULL
  WHERE person_id = p_person_id AND club_note IS NOT NULL;
  v_changed := v_changed OR FOUND;

  -- Notifications (P1.7): the person's inbox, its deliveries (cascade) and
  -- push devices; the person is taken out of others' notices about them.
  DELETE FROM public.notifications WHERE recipient_person_id = p_person_id;
  v_changed := v_changed OR FOUND;
  UPDATE public.notifications SET about_person_ids = array_remove(about_person_ids, p_person_id)
  WHERE about_person_ids @> ARRAY[p_person_id];
  v_changed := v_changed OR FOUND;
  DELETE FROM public.push_devices d USING public.accounts a
  WHERE a.id = d.account_id AND a.person_id = p_person_id;
  v_changed := v_changed OR FOUND;

  -- Calendar feeds (P1.11): the person's feeds and their history; the person
  -- is taken out of others' feeds that name them.
  DELETE FROM history.record_changes h USING public.calendar_feeds f
  WHERE h.table_name = 'public.calendar_feeds' AND h.record_id = f.id AND f.person_id = p_person_id;
  DELETE FROM public.calendar_feeds WHERE person_id = p_person_id;
  v_changed := v_changed OR FOUND;
  UPDATE public.calendar_feeds SET person_ids = array_remove(person_ids, p_person_id)
  WHERE person_ids @> ARRAY[p_person_id];
  v_changed := v_changed OR FOUND;

  -- Protected identity (P1.12): who set a flag; the profile view log names
  -- nobody erased, in any club (the deletion ledger replays this too).
  UPDATE public.people SET protected_identity_set_by_person_id = NULL
  WHERE protected_identity_set_by_person_id = p_person_id;
  v_changed := v_changed OR FOUND;
  UPDATE public.club_profiles SET protected_identity_club_set_by_person_id = NULL
  WHERE protected_identity_club_set_by_person_id = p_person_id;
  v_changed := v_changed OR FOUND;
  IF privacy.anonymize_profile_views(p_person_id, NULL, false) > 0 THEN
    v_changed := true;
  END IF;

  -- Chat (P2.1, ADR 0047): the person leaves every chat; their messages and
  -- reactions stay, shown as from "a former member" (the person row is
  -- anonymised above). Names written in others' messages are not rewritten.
  UPDATE public.chat_members SET status = 'left', left_at = now()
  WHERE person_id = p_person_id AND status <> 'left';
  v_changed := v_changed OR FOUND;

  -- Car pools (P2.5, ADR 0048): the person stays in drives and statistics
  -- as the anonymised person above; the free text of their drives' meeting
  -- place and the note go (they may say where they live).
  UPDATE public.carpool_offers SET departure_place = NULL, note = NULL
  WHERE driver_person_id = p_person_id AND (departure_place IS NOT NULL OR note IS NOT NULL);
  v_changed := v_changed OR FOUND;

  -- Expense claims (P2.5 part B): kept for the accounting (the person is
  -- anonymised above); the attester's reason about the claimant goes.
  UPDATE public.expense_claims SET reason = NULL
  WHERE claimant_person_id = p_person_id AND reason IS NOT NULL;
  v_changed := v_changed OR FOUND;

  -- Volunteer duties (P2.6, ADR 0050): the person's stated unavailability
  -- goes; their shifts stay (as the anonymised person above) for the
  -- quotas and the statistics.
  DELETE FROM public.duty_unavailability WHERE person_id = p_person_id;
  v_changed := v_changed OR FOUND;

  -- Background checks (P2.7, ADR 0051): the records and requests about the
  -- person go; grant reports keep their IDs (the person above is anonymised).
  DELETE FROM public.background_check_requests WHERE person_id = p_person_id;
  v_changed := v_changed OR FOUND;
  DELETE FROM public.background_checks WHERE person_id = p_person_id;
  -- P2.10: a revoked call-up's reason is about the person (ADR 0056).
  DELETE FROM public.activity_callup_revocations WHERE person_id = p_person_id;
  DELETE FROM public.person_clothing_sizes WHERE person_id = p_person_id;
  v_changed := v_changed OR FOUND;
  -- P3.4 (ADR 0062): dietary choices and allergies (sealed).
  DELETE FROM public.person_dietary_needs WHERE person_id = p_person_id;
  v_changed := v_changed OR FOUND;

  -- Match documentation (P3.22, ADR 0072): the events name a place in the
  -- match's list of people; the person is taken out of it and out of the
  -- playing times.
  UPDATE public.match_people SET person_id = NULL WHERE person_id = p_person_id;
  v_changed := v_changed OR FOUND;
  DELETE FROM public.match_playing_times WHERE person_id = p_person_id;
  v_changed := v_changed OR FOUND;
  -- Their notes too; a trigger queues the recordings' deletion.
  DELETE FROM public.match_notes WHERE author_person_id = p_person_id;
  v_changed := v_changed OR FOUND;

  -- Activity profiles (P3.23, ADR 0073): what the profile's fields say about
  -- the person, and the part of the group they were in.
  UPDATE public.group_memberships SET profile_fields = '{}'
  WHERE person_id = p_person_id AND profile_fields <> '{}';
  v_changed := v_changed OR FOUND;
  DELETE FROM public.group_part_members pm USING public.group_memberships gm
  WHERE gm.person_id = p_person_id AND pm.membership_id = gm.id;
  v_changed := v_changed OR FOUND;

  -- Profile pictures (P3.3, ADR 0061): every picture goes; the worker deletes
  -- the stored images (the event carries IDs only). The clubs that showed a
  -- club picture or hid one read their picture rules again.
  INSERT INTO outbox.events (type, club_id, payload, idempotency_key)
  SELECT 'club.pictures.changed', cp.club_id, jsonb_build_object('clubId', cp.club_id),
    'privacy:pictures:' || cp.club_id || ':' || p_person_id || ':' || uuidv7()
  FROM public.club_profiles cp
  WHERE cp.person_id = p_person_id
    AND (cp.picture_id IS NOT NULL OR cp.hidden_picture_id IS NOT NULL);
  UPDATE public.club_profiles SET picture_id = NULL, hidden_picture_id = NULL
  WHERE person_id = p_person_id
    AND (picture_id IS NOT NULL OR hidden_picture_id IS NOT NULL);
  UPDATE public.people SET picture_id = NULL
  WHERE id = p_person_id AND picture_id IS NOT NULL;
  WITH gone AS (
    DELETE FROM public.person_pictures WHERE person_id = p_person_id RETURNING id)
  INSERT INTO outbox.events (type, club_id, payload, idempotency_key)
  SELECT 'person.pictures.deleted', NULL,
    jsonb_build_object('personId', p_person_id, 'pictureIds', jsonb_agg(gone.id)),
    'privacy:pictures:' || p_person_id || ':' || uuidv7()
  FROM gone HAVING count(*) > 0;
  v_changed := v_changed OR FOUND;

  -- "Download my data" requests (P1.8b): the job deleted their files first.
  DELETE FROM public.data_exports
  WHERE subject_person_id = p_person_id OR requested_by_person_id = p_person_id;
  v_changed := v_changed OR FOUND;

  -- Record history, including the rows the statements above just wrote.
  UPDATE history.record_changes
  SET old_values = privacy.scrub(old_values, v_people_keys),
      new_values = privacy.scrub(new_values, v_people_keys)
  WHERE table_name = 'public.people' AND record_id = p_person_id;
  UPDATE history.record_changes h
  SET old_values = privacy.scrub(h.old_values, v_account_keys),
      new_values = privacy.scrub(h.new_values, v_account_keys)
  FROM public.accounts a
  WHERE a.person_id = p_person_id AND h.table_name = 'public.accounts' AND h.record_id = a.id;
  UPDATE history.record_changes h
  SET old_values = privacy.scrub(h.old_values, v_profile_keys),
      new_values = privacy.scrub(h.new_values, v_profile_keys)
  FROM public.club_profiles p
  WHERE p.person_id = p_person_id AND h.table_name = 'public.club_profiles' AND h.record_id = p.id;
  UPDATE history.record_changes
  SET old_values = privacy.scrub(old_values, v_invitation_keys),
      new_values = privacy.scrub(new_values, v_invitation_keys)
  WHERE (table_name = 'public.account_invitations'
         AND p_person_id::text IN (old_values ->> 'person_id', new_values ->> 'person_id'))
     OR (table_name = 'public.guardian_invitations'
         AND (p_person_id::text IN (old_values ->> 'accepted_by_person_id', new_values ->> 'accepted_by_person_id')
              OR record_id = ANY (coalesce(v_guardian_invitation_ids, '{}'))))
     OR (table_name = 'public.invitations' AND record_id = ANY (coalesce(v_invitation_ids, '{}')));

  UPDATE history.record_changes h
  SET old_values = privacy.scrub(h.old_values, v_response_keys),
      new_values = privacy.scrub(h.new_values, v_response_keys)
  FROM public.activity_responses r
  WHERE r.person_id = p_person_id AND h.table_name = 'public.activity_responses'
    AND h.record_id = r.id;

  UPDATE history.record_changes h
  SET old_values = privacy.scrub(h.old_values, v_registration_keys),
      new_values = privacy.scrub(h.new_values, v_registration_keys)
  FROM public.event_registrations r
  WHERE r.person_id = p_person_id AND h.table_name = 'public.event_registrations'
    AND h.record_id = r.id;

  UPDATE history.record_changes h
  SET old_values = privacy.scrub(h.old_values, v_join_keys),
      new_values = privacy.scrub(h.new_values, v_join_keys)
  FROM public.join_requests j
  WHERE j.person_id = p_person_id AND h.table_name = 'public.join_requests' AND h.record_id = j.id;
  UPDATE history.record_changes h
  SET old_values = privacy.scrub(h.old_values, v_waitlist_keys),
      new_values = privacy.scrub(h.new_values, v_waitlist_keys)
  FROM public.group_waitlist_entries w
  WHERE w.person_id = p_person_id AND h.table_name = 'public.group_waitlist_entries'
    AND h.record_id = w.id;
  UPDATE history.record_changes h
  SET old_values = privacy.scrub(h.old_values, v_guardianship_keys),
      new_values = privacy.scrub(h.new_values, v_guardianship_keys)
  FROM public.guardianships g
  WHERE (g.ward_person_id = p_person_id OR g.guardian_person_id = p_person_id)
    AND h.table_name = 'public.guardianships' AND h.record_id = g.id;
  UPDATE history.record_changes h
  SET old_values = privacy.scrub(h.old_values, v_consent_keys),
      new_values = privacy.scrub(h.new_values, v_consent_keys)
  FROM public.consents c
  WHERE c.person_id = p_person_id AND h.table_name = 'public.consents' AND h.record_id = c.id;

  UPDATE history.record_changes h
  SET old_values = privacy.scrub(h.old_values, v_carpool_keys),
      new_values = privacy.scrub(h.new_values, v_carpool_keys)
  FROM public.carpool_offers o
  WHERE o.driver_person_id = p_person_id AND h.table_name = 'public.carpool_offers'
    AND h.record_id = o.id;

  UPDATE history.record_changes h
  SET old_values = privacy.scrub(h.old_values, v_claim_keys),
      new_values = privacy.scrub(h.new_values, v_claim_keys)
  FROM public.expense_claims c
  WHERE c.claimant_person_id = p_person_id AND h.table_name = 'public.expense_claims'
    AND h.record_id = c.id;

  UPDATE history.record_changes h
  SET old_values = privacy.scrub(h.old_values, v_membership_keys),
      new_values = privacy.scrub(h.new_values, v_membership_keys)
  FROM public.group_memberships gm
  WHERE gm.person_id = p_person_id AND h.table_name = 'public.group_memberships'
    AND h.record_id = gm.id;

  IF v_changed THEN
    INSERT INTO audit.events (actor_kind, action, resource_type, resource_id, changed_fields, request_id)
    VALUES ('system_job', 'person.erased', 'person', p_person_id, v_people_keys,
      current_setting('app.request_id', true));
  END IF;
  RETURN v_changed;
END
$$;
--> statement-breakpoint

-- As in 0020, and the fields and parts.
CREATE OR REPLACE FUNCTION privacy.purge_former_member(p_club_id uuid, p_person_id uuid, p_now boolean DEFAULT false)
  RETURNS boolean
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_profile_keys CONSTANT text[] := ARRAY['shared_fields', 'emergency_contacts', 'notes'];
  v_consent_keys CONSTANT text[] := ARRAY['club_note'];
  v_response_keys CONSTANT text[] := ARRAY['note'];
  v_join_keys CONSTANT text[] := ARRAY['message', 'decision_message'];
  v_waitlist_keys CONSTANT text[] := ARRAY['applicant_note', 'owner_note'];
  v_registration_keys CONSTANT text[] := ARRAY['answers', 'sensitive_answers'];
  v_membership_keys CONSTANT text[] := ARRAY['profile_fields'];
  v_months integer;
  v_last_end timestamptz;
  v_purged_at timestamptz;
BEGIN
  IF privacy.has_open_relationship(p_club_id, p_person_id) THEN
    RETURN false;
  END IF;
  SELECT max(m.valid_to) INTO v_last_end FROM public.club_memberships m
  WHERE m.club_id = p_club_id AND m.person_id = p_person_id AND m.status = 'left';
  IF v_last_end IS NULL THEN
    RETURN false;
  END IF;
  SELECT c.former_member_retention_months INTO v_months FROM public.clubs c WHERE c.id = p_club_id;
  IF NOT p_now AND v_last_end > now() - make_interval(months => v_months) THEN
    RETURN false;
  END IF;
  SELECT p.club_data_purged_at INTO v_purged_at FROM public.club_profiles p
  WHERE p.club_id = p_club_id AND p.person_id = p_person_id;
  IF v_purged_at IS NOT NULL AND v_purged_at >= v_last_end THEN
    RETURN false;
  END IF;

  PERFORM set_config('app.actor_kind', 'system_job', true);
  PERFORM set_config('app.request_id', 'privacy:retention', true);

  UPDATE public.club_profiles
  SET shared_fields = '{}', emergency_contacts = '[]', notes = NULL, club_data_purged_at = now()
  WHERE club_id = p_club_id AND person_id = p_person_id;
  -- History first: the rows below are deleted or changed and their history keeps the values.
  UPDATE history.record_changes h
  SET old_values = privacy.scrub(h.old_values, v_consent_keys),
      new_values = privacy.scrub(h.new_values, v_consent_keys)
  FROM public.consents c
  WHERE c.club_id = p_club_id AND c.person_id = p_person_id
    AND h.table_name = 'public.consents' AND h.record_id = c.id;
  DELETE FROM public.consents WHERE club_id = p_club_id AND person_id = p_person_id;
  UPDATE public.activity_responses SET note = NULL
  WHERE club_id = p_club_id AND person_id = p_person_id AND note IS NOT NULL;
  UPDATE public.join_requests SET message = NULL, decision_message = NULL
  WHERE club_id = p_club_id AND person_id = p_person_id
    AND (message IS NOT NULL OR decision_message IS NOT NULL);
  UPDATE public.group_waitlist_entries SET applicant_note = NULL, owner_note = NULL
  WHERE club_id = p_club_id AND person_id = p_person_id
    AND (applicant_note IS NOT NULL OR owner_note IS NOT NULL);
  UPDATE public.event_registrations SET answers = '{}', sensitive_answers = NULL
  WHERE club_id = p_club_id AND person_id = p_person_id
    AND (answers <> '{}' OR sensitive_answers IS NOT NULL);
  -- The profile's fields about the member, and their part of the group (P3.23).
  UPDATE public.group_memberships SET profile_fields = '{}'
  WHERE club_id = p_club_id AND person_id = p_person_id AND profile_fields <> '{}';
  DELETE FROM public.group_part_members pm USING public.group_memberships gm
  WHERE gm.club_id = p_club_id AND gm.person_id = p_person_id AND pm.membership_id = gm.id;
  UPDATE history.record_changes h
  SET old_values = privacy.scrub(h.old_values, v_membership_keys),
      new_values = privacy.scrub(h.new_values, v_membership_keys)
  FROM public.group_memberships gm
  WHERE gm.club_id = p_club_id AND gm.person_id = p_person_id
    AND h.table_name = 'public.group_memberships' AND h.record_id = gm.id;

  UPDATE history.record_changes h
  SET old_values = privacy.scrub(h.old_values, v_profile_keys),
      new_values = privacy.scrub(h.new_values, v_profile_keys)
  FROM public.club_profiles p
  WHERE p.club_id = p_club_id AND p.person_id = p_person_id
    AND h.table_name = 'public.club_profiles' AND h.record_id = p.id;
  UPDATE history.record_changes h
  SET old_values = privacy.scrub(h.old_values, v_response_keys),
      new_values = privacy.scrub(h.new_values, v_response_keys)
  FROM public.activity_responses r
  WHERE r.club_id = p_club_id AND r.person_id = p_person_id
    AND h.table_name = 'public.activity_responses' AND h.record_id = r.id;
  UPDATE history.record_changes h
  SET old_values = privacy.scrub(h.old_values, v_join_keys),
      new_values = privacy.scrub(h.new_values, v_join_keys)
  FROM public.join_requests j
  WHERE j.club_id = p_club_id AND j.person_id = p_person_id
    AND h.table_name = 'public.join_requests' AND h.record_id = j.id;
  UPDATE history.record_changes h
  SET old_values = privacy.scrub(h.old_values, v_waitlist_keys),
      new_values = privacy.scrub(h.new_values, v_waitlist_keys)
  FROM public.group_waitlist_entries w
  WHERE w.club_id = p_club_id AND w.person_id = p_person_id
    AND h.table_name = 'public.group_waitlist_entries' AND h.record_id = w.id;
  UPDATE history.record_changes h
  SET old_values = privacy.scrub(h.old_values, v_registration_keys),
      new_values = privacy.scrub(h.new_values, v_registration_keys)
  FROM public.event_registrations r
  WHERE r.club_id = p_club_id AND r.person_id = p_person_id
    AND h.table_name = 'public.event_registrations' AND h.record_id = r.id;

  INSERT INTO audit.events (club_id, actor_kind, action, resource_type, resource_id, changed_fields, request_id)
  VALUES (p_club_id, 'system_job', 'person.club_data.purged', 'person', p_person_id,
    v_profile_keys || ARRAY['consents'], current_setting('app.request_id', true));
  RETURN true;
END
$$;
--> statement-breakpoint

GRANT SELECT, UPDATE ON public.group_memberships TO laganda_retention;
GRANT SELECT, DELETE ON public.group_part_members TO laganda_retention;
