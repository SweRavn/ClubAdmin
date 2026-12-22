-- Notes at a match (P3.22 part B, ADR 0072 decision 8): spoken or written,
-- their author's own unless shared with the team's coaches. Gone 180 days
-- after the match, or when the author takes them away, without a trace: no
-- record history. The recording is an object named by the note's ID; the
-- worker scans it before it can be heard, and deletes it after the note.
-- - `clubs.match_notes`: a club turns the tool on and off.

ALTER TABLE public.clubs ADD COLUMN match_notes boolean NOT NULL DEFAULT true;
--> statement-breakpoint

CREATE TABLE public.match_notes (
  -- Made on the device (UUIDv7): sending a note again changes nothing.
  id uuid PRIMARY KEY NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  activity_id uuid NOT NULL,
  -- The team whose coaches a shared note is for.
  group_id uuid NOT NULL,
  author_person_id uuid NOT NULL REFERENCES public.people (id),
  shared boolean NOT NULL DEFAULT false,
  text text CONSTRAINT match_notes_text CHECK (char_length(btrim(text)) BETWEEN 1 AND 2000),
  occurred_at timestamptz NOT NULL,
  audio_status text CONSTRAINT match_notes_audio_status
    CHECK (audio_status IN ('uploading', 'processing', 'ready', 'failed')),
  audio_seconds smallint CONSTRAINT match_notes_audio_seconds CHECK (audio_seconds BETWEEN 1 AND 60),
  audio_size integer CONSTRAINT match_notes_audio_size CHECK (audio_size BETWEEN 1 AND 2097152),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT match_notes_activity_fk FOREIGN KEY (club_id, activity_id)
    REFERENCES public.activities (club_id, id) ON DELETE CASCADE,
  CONSTRAINT match_notes_group_fk FOREIGN KEY (club_id, group_id) REFERENCES public.groups (club_id, id),
  CONSTRAINT match_notes_audio CHECK (
    (audio_status IS NULL) = (audio_seconds IS NULL) AND (audio_status IS NULL) = (audio_size IS NULL)),
  CONSTRAINT match_notes_content CHECK (text IS NOT NULL OR audio_status IS NOT NULL)
);
CREATE INDEX match_notes_activity_idx ON public.match_notes (activity_id, occurred_at, id);
CREATE INDEX match_notes_author_idx ON public.match_notes (author_person_id);
-- Retention, and recordings whose upload never finished.
CREATE INDEX match_notes_club_occurred_idx ON public.match_notes (club_id, occurred_at);
CREATE INDEX match_notes_uploading_idx ON public.match_notes (created_at) WHERE audio_status = 'uploading';
--> statement-breakpoint

SELECT app.enable_tenant_rls('public.match_notes'), app.enable_updated_at('public.match_notes');
GRANT SELECT, DELETE ON public.match_notes TO laganda_retention;
--> statement-breakpoint

-- However a note goes (its author, retention, erasure, the activity), its
-- recording goes too.
CREATE FUNCTION app.match_note_deleted() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  INSERT INTO outbox.events (type, club_id, payload, idempotency_key)
  VALUES ('match.note.deleted', OLD.club_id,
    jsonb_build_object('clubId', OLD.club_id, 'noteId', OLD.id), 'match.note.deleted:' || uuidv7());
  RETURN NULL;
END
$$;
REVOKE EXECUTE ON FUNCTION app.match_note_deleted() FROM PUBLIC;
CREATE TRIGGER match_notes_deleted AFTER DELETE ON public.match_notes
  FOR EACH ROW WHEN (OLD.audio_status IS NOT NULL) EXECUTE FUNCTION app.match_note_deleted();
--> statement-breakpoint

-- Erasure: the function of 0086 with the notes.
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
  -- Their notes too; a trigger queues the recordings' deletion.
  DELETE FROM public.match_notes WHERE author_person_id = p_person_id;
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
