-- Match documentation (P3.22, ADR 0072): one record per match, an
-- append-only event log that every tool shares, and playing time.
-- - `match_formats` and `match_formations`: a club's own sports and
--   formations (the shipped ones are files in packages/shared, named by
--   key). A formation is the club's or one group's. Archived, not deleted.
-- - `match_records`: one per activity, with its own copy of the format and
--   formation. Status, times and the clock's keeper follow from the events.
-- - `match_people`: the people the match's events name. An event's payload
--   holds this row's ID, never a person's, so merging and erasing people
--   never touches the log. Two rows may be the same person after a merge.
-- - `match_events`: append only (no UPDATE or DELETE for the app roles).
--   A correction is a new event that replaces another.
-- - `match_playing_times`: derived from the events, rewritten in the
--   transaction that stores them.
-- - `clubs.match_playing_time`: a club turns the tool on and off.
-- - Permissions group.playing_time.manage (head and assistant coaches) and
--   club.match_formats.manage (club managers).

ALTER TABLE public.clubs ADD COLUMN match_playing_time boolean NOT NULL DEFAULT true;
--> statement-breakpoint

CREATE TABLE public.match_formats (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  name text NOT NULL CONSTRAINT match_formats_name CHECK (char_length(btrim(name)) BETWEEN 1 AND 60),
  sport text NOT NULL CONSTRAINT match_formats_sport CHECK (char_length(btrim(sport)) BETWEEN 1 AND 50),
  period_kind text NOT NULL CONSTRAINT match_formats_period_kind CHECK (period_kind IN ('time', 'set')),
  period_count smallint NOT NULL CONSTRAINT match_formats_period_count CHECK (period_count BETWEEN 1 AND 12),
  period_seconds integer CONSTRAINT match_formats_period_seconds CHECK (period_seconds BETWEEN 60 AND 10800),
  clock_stops boolean NOT NULL,
  players_on_pitch smallint NOT NULL
    CONSTRAINT match_formats_players CHECK (players_on_pitch BETWEEN 1 AND 20),
  pitch text NOT NULL CONSTRAINT match_formats_pitch
    CHECK (pitch IN ('football', 'floorball', 'handball', 'ice_hockey', 'basketball', 'volleyball', 'plain')),
  archived_at timestamptz,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT match_formats_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT match_formats_length CHECK ((period_kind = 'time') = (period_seconds IS NOT NULL))
);
--> statement-breakpoint

CREATE TABLE public.match_formations (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  group_id uuid,
  format_id uuid,
  format_key text CONSTRAINT match_formations_format_key CHECK (format_key ~ '^[a-z][a-z0-9_]{1,39}$'),
  name text NOT NULL CONSTRAINT match_formations_name CHECK (char_length(btrim(name)) BETWEEN 1 AND 60),
  positions jsonb NOT NULL CONSTRAINT match_formations_positions CHECK (jsonb_typeof(positions) = 'array'),
  archived_at timestamptz,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT match_formations_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT match_formations_group_fk FOREIGN KEY (club_id, group_id) REFERENCES public.groups (club_id, id),
  CONSTRAINT match_formations_format_fk FOREIGN KEY (club_id, format_id)
    REFERENCES public.match_formats (club_id, id),
  CONSTRAINT match_formations_format CHECK ((format_id IS NULL) <> (format_key IS NULL))
);
CREATE INDEX match_formations_club_idx ON public.match_formations (club_id, id);
CREATE INDEX match_formations_group_idx ON public.match_formations (group_id) WHERE group_id IS NOT NULL;
CREATE INDEX match_formations_format_idx ON public.match_formations (format_id) WHERE format_id IS NOT NULL;
--> statement-breakpoint

CREATE TABLE public.match_records (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  activity_id uuid NOT NULL,
  -- The team whose match it is (an activity may have several groups).
  group_id uuid NOT NULL,
  format jsonb NOT NULL CONSTRAINT match_records_format CHECK (jsonb_typeof(format) = 'object'),
  formation jsonb NOT NULL CONSTRAINT match_records_formation CHECK (jsonb_typeof(formation) = 'object'),
  status text NOT NULL DEFAULT 'not_started' CONSTRAINT match_records_status
    CHECK (status IN ('not_started', 'running', 'stopped', 'break', 'finished')),
  clock_keeper uuid,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT match_records_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT match_records_activity_unique UNIQUE (activity_id),
  CONSTRAINT match_records_activity_fk FOREIGN KEY (club_id, activity_id)
    REFERENCES public.activities (club_id, id) ON DELETE CASCADE,
  CONSTRAINT match_records_group_fk FOREIGN KEY (club_id, group_id) REFERENCES public.groups (club_id, id)
);
-- "The same as last time": a team's latest match.
CREATE INDEX match_records_group_idx ON public.match_records (group_id, id DESC);
--> statement-breakpoint

CREATE TABLE public.match_people (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  match_record_id uuid NOT NULL,
  -- NULL once the person is erased.
  person_id uuid REFERENCES public.people (id),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT match_people_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT match_people_record_fk FOREIGN KEY (club_id, match_record_id)
    REFERENCES public.match_records (club_id, id) ON DELETE CASCADE
);
CREATE INDEX match_people_record_idx ON public.match_people (match_record_id, person_id);
CREATE INDEX match_people_person_idx ON public.match_people (person_id) WHERE person_id IS NOT NULL;
--> statement-breakpoint

CREATE TABLE public.match_events (
  -- Made on the device (UUIDv7): sending an event again changes nothing.
  id uuid PRIMARY KEY NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  match_record_id uuid NOT NULL,
  tool text NOT NULL CONSTRAINT match_events_tool CHECK (tool ~ '^[a-z][a-z_]{1,39}$'),
  type text NOT NULL CONSTRAINT match_events_type CHECK (type ~ '^[a-z][a-z_]{1,39}$'),
  -- The device's time, and the same moment by the server's clock.
  device_occurred_at timestamptz NOT NULL,
  occurred_at timestamptz NOT NULL,
  device_id uuid NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}' CONSTRAINT match_events_payload
    CHECK (jsonb_typeof(payload) = 'object' AND pg_column_size(payload) <= 8192),
  replaces_event_id uuid,
  recorded_by uuid NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT match_events_record_fk FOREIGN KEY (club_id, match_record_id)
    REFERENCES public.match_records (club_id, id) ON DELETE CASCADE,
  CONSTRAINT match_events_recorded_by_fk FOREIGN KEY (club_id, recorded_by)
    REFERENCES public.match_people (club_id, id)
);
CREATE INDEX match_events_record_idx ON public.match_events (match_record_id, occurred_at, id);
CREATE INDEX match_events_recorded_by_idx ON public.match_events (recorded_by);
--> statement-breakpoint

CREATE TABLE public.match_playing_times (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  match_record_id uuid NOT NULL,
  person_id uuid NOT NULL REFERENCES public.people (id),
  group_id uuid NOT NULL,
  played_on date NOT NULL,
  seconds integer NOT NULL CONSTRAINT match_playing_times_seconds CHECK (seconds >= 0),
  periods smallint NOT NULL CONSTRAINT match_playing_times_periods CHECK (periods >= 0),
  started boolean NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT match_playing_times_person_unique UNIQUE (match_record_id, person_id),
  CONSTRAINT match_playing_times_record_fk FOREIGN KEY (club_id, match_record_id)
    REFERENCES public.match_records (club_id, id) ON DELETE CASCADE,
  CONSTRAINT match_playing_times_group_fk FOREIGN KEY (club_id, group_id)
    REFERENCES public.groups (club_id, id)
);
-- The season summary: a team's rows within the season's dates.
CREATE INDEX match_playing_times_group_idx ON public.match_playing_times (group_id, played_on, person_id);
-- A person's own export, and erasure.
CREATE INDEX match_playing_times_person_idx ON public.match_playing_times (person_id);
--> statement-breakpoint

SELECT app.enable_tenant_rls('public.match_formats'), app.enable_updated_at('public.match_formats'),
  history.enable_history('public.match_formats');
SELECT app.enable_tenant_rls('public.match_formations'), app.enable_updated_at('public.match_formations'),
  history.enable_history('public.match_formations');
SELECT app.enable_tenant_rls('public.match_records'), app.enable_updated_at('public.match_records'),
  history.enable_history('public.match_records');
SELECT app.enable_tenant_rls('public.match_people'), app.enable_updated_at('public.match_people'),
  history.enable_history('public.match_people');
-- The log is its own history, and playing times are derived from it
-- (packages/db/src/history-exclusions.ts).
SELECT app.enable_tenant_rls('public.match_events'), app.enable_updated_at('public.match_events');
SELECT app.enable_tenant_rls('public.match_playing_times'), app.enable_updated_at('public.match_playing_times');
REVOKE UPDATE, DELETE ON public.match_events FROM laganda_app, laganda_operator;
REVOKE DELETE ON public.match_formats, public.match_formations, public.match_records, public.match_people
  FROM laganda_app, laganda_operator;
GRANT SELECT, UPDATE ON public.match_people TO laganda_retention;
GRANT SELECT, DELETE ON public.match_playing_times TO laganda_retention;
--> statement-breakpoint

-- Retention: playing time follows attendance.
CREATE OR REPLACE FUNCTION app.purge_expired_attendance(OUT responses bigint, OUT attendance bigint)
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_club uuid := app.current_club_id();
  v_cutoff timestamptz;
BEGIN
  IF v_club IS NULL OR current_setting('app.actor_kind', true) IS DISTINCT FROM 'system_job' THEN
    RAISE EXCEPTION 'purge_expired_attendance runs as a system job in a club'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT now() - make_interval(months => c.attendance_retention_months) INTO v_cutoff
  FROM public.clubs c WHERE c.id = v_club;

  -- starts_at first (activities_club_starts_idx); an activity ends after it starts.
  DELETE FROM public.activity_responses r
  USING public.activities a
  WHERE a.club_id = v_club AND a.starts_at < v_cutoff AND a.ends_at < v_cutoff
    AND r.club_id = v_club AND r.activity_id = a.id;
  GET DIAGNOSTICS responses = ROW_COUNT;

  DELETE FROM public.attendance_records r
  USING public.activities a
  WHERE a.club_id = v_club AND a.starts_at < v_cutoff AND a.ends_at < v_cutoff
    AND r.club_id = v_club AND r.activity_id = a.id;
  GET DIAGNOSTICS attendance = ROW_COUNT;

  DELETE FROM public.activity_invitees i
  USING public.activities a
  WHERE a.club_id = v_club AND a.starts_at < v_cutoff AND a.ends_at < v_cutoff
    AND i.club_id = v_club AND i.activity_id = a.id;

  DELETE FROM public.activity_invitee_overrides o
  USING public.activities a
  WHERE a.club_id = v_club AND a.starts_at < v_cutoff AND a.ends_at < v_cutoff
    AND o.club_id = v_club AND o.activity_id = a.id;

  DELETE FROM public.activity_callup_revocations v
  USING public.activities a
  WHERE a.club_id = v_club AND a.starts_at < v_cutoff AND a.ends_at < v_cutoff
    AND v.club_id = v_club AND v.activity_id = a.id;

  -- Playing time and the line-ups it comes from (P3.22); the match's clock stays.
  DELETE FROM public.match_playing_times t
  USING public.match_records r, public.activities a
  WHERE a.club_id = v_club AND a.starts_at < v_cutoff AND a.ends_at < v_cutoff
    AND r.club_id = v_club AND r.activity_id = a.id AND t.match_record_id = r.id;
  DELETE FROM public.match_events e
  USING public.match_records r, public.activities a
  WHERE a.club_id = v_club AND a.starts_at < v_cutoff AND a.ends_at < v_cutoff
    AND r.club_id = v_club AND r.activity_id = a.id AND e.match_record_id = r.id
    AND e.tool = 'playing_time';
  DELETE FROM public.match_people p
  USING public.match_records r, public.activities a
  WHERE a.club_id = v_club AND a.starts_at < v_cutoff AND a.ends_at < v_cutoff
    AND r.club_id = v_club AND r.activity_id = a.id AND p.match_record_id = r.id
    AND NOT EXISTS (SELECT 1 FROM public.match_events e
      WHERE e.match_record_id = r.id AND e.recorded_by = p.id);
END
$$;
--> statement-breakpoint

-- Erasure: the function of 0067 with the match's people and playing times.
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

  IF v_changed THEN
    INSERT INTO audit.events (actor_kind, action, resource_type, resource_id, changed_fields, request_id)
    VALUES ('system_job', 'person.erased', 'person', p_person_id, v_people_keys,
      current_setting('app.request_id', true));
  END IF;
  RETURN v_changed;
END
$$;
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
    ('club_manager', 'club', 'club.match_formats.manage')
  ) AS t (template_key, scope, permission)
$$;
--> statement-breakpoint

INSERT INTO public.club_type_role_permissions (club_type_role_id, permission)
SELECT r.id, t.permission
FROM app.builtin_role_template() t
JOIN public.club_type_roles r ON r.scope = t.scope AND r.key = t.template_key
WHERE t.permission IN ('group.playing_time.manage', 'club.match_formats.manage')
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
      WHERE t.permission IN ('group.playing_time.manage', 'club.match_formats.manage')
      ON CONFLICT (role_id, permission) DO NOTHING
      RETURNING role_id)
    UPDATE public.roles SET version = version + 1
    WHERE club_id = v_club AND id IN (SELECT DISTINCT role_id FROM added);
  END LOOP;
  PERFORM set_config('app.club_id', '', true);
END
$$;
