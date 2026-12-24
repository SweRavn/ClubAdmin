-- What the public pages read (P3.11, ADR 0077). A visitor has no person and no
-- club, and row-level security shows them nothing. These functions are the
-- only way past it: each one opens one club for its own reading, returns a
-- closed projection and closes it again. They return no person's ID, and no
-- family name of a child.
--
-- A club is read when its page is on, or when the caller already works in that
-- club's own context: that is how the preview shows what the page would show.
-- Whether the club has the feature is the entitlement service's question,
-- which the API asks before it answers.

-- Only for the functions of this file (they run as the owner).
CREATE POLICY public_page_lookup ON public.clubs FOR SELECT TO laganda_owner
  USING (app.setting('app.lookup') = 'public_page');
--> statement-breakpoint

-- The ages the consents of the public page follow (country packs' AgeRules; a
-- test compares them): own consent, publication without a guardian, adult.
CREATE FUNCTION app.publication_ages(p_country text)
  RETURNS TABLE (consent_age integer, publication_age integer, adult_age integer)
  LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT 13, CASE p_country WHEN 'SE' THEN 16 ELSE 18 END, app.adult_age(p_country)
$$;

-- Opens a club for reading and returns the context to go back to, or null
-- when its page may not be read. Never granted: whoever calls it must close.
CREATE FUNCTION app.public_scope(p_club uuid) RETURNS text
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_prev text := coalesce(current_setting('app.club_id', true), '');
BEGIN
  IF p_club IS NULL THEN
    RETURN NULL;
  END IF;
  IF v_prev = p_club::text THEN
    RETURN v_prev;
  END IF;
  PERFORM set_config('app.club_id', p_club::text, true);
  IF EXISTS (
    SELECT 1 FROM public.club_public_sites s JOIN public.clubs c ON c.id = s.club_id
    WHERE s.club_id = p_club AND s.turned_on_at IS NOT NULL
      AND c.status = 'active' AND c.access_state <> 'suspended'
  ) THEN
    RETURN v_prev;
  END IF;
  PERFORM set_config('app.club_id', v_prev, true);
  RETURN NULL;
END
$$;

-- The club of an address, only while its page is on.
CREATE FUNCTION app.public_club(p_slug text) RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_club uuid;
  v_prev text;
BEGIN
  PERFORM set_config('app.lookup', 'public_page', true);
  SELECT c.id INTO v_club FROM public.clubs c WHERE c.slug = p_slug;
  PERFORM set_config('app.lookup', v_lookup, true);
  -- Its own context is no reason here: an address is what visitors use.
  IF v_club IS NULL THEN
    RETURN NULL;
  END IF;
  v_prev := coalesce(current_setting('app.club_id', true), '');
  PERFORM set_config('app.club_id', v_club::text, true);
  SELECT c.id INTO v_club FROM public.club_public_sites s JOIN public.clubs c ON c.id = s.club_id
  WHERE s.club_id = v_club AND s.turned_on_at IS NOT NULL
    AND c.status = 'active' AND c.access_state <> 'suspended';
  PERFORM set_config('app.club_id', v_prev, true);
  RETURN v_club;
END
$$;
--> statement-breakpoint

-- Who may be shown now for a purpose (ADR 0077, decisions 4 and 5): not
-- protected by either flag, still in the club, with an open consent that is
-- complete for their age. An unknown birth date counts as a child. The
-- shared package's mayBePublished is the same rule (a test compares them).
-- `p_people` narrows the question; null: everyone in the club.
CREATE FUNCTION app.publishable_people(p_club uuid, p_purpose text, p_people uuid[] DEFAULT NULL)
  RETURNS TABLE (person_id uuid, given_name text, family_name text, child boolean)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_prev text := app.public_scope(p_club);
BEGIN
  IF v_prev IS NULL THEN
    RETURN;
  END IF;
  RETURN QUERY
  SELECT p.id, p.given_name,
    -- A child's family name never leaves the database this way.
    CASE WHEN a.years >= ages.adult_age THEN p.family_name END,
    coalesce(a.years < ages.adult_age, true)
  FROM public.consents c
  JOIN public.clubs club ON club.id = c.club_id
  CROSS JOIN LATERAL app.publication_ages(club.country) ages
  JOIN public.people p ON p.id = c.person_id
  JOIN public.club_profiles cp ON cp.club_id = c.club_id AND cp.person_id = c.person_id
  CROSS JOIN LATERAL (SELECT extract(year FROM age(
    (now() AT TIME ZONE club.time_zone)::date::timestamp, p.birth_date::timestamp))::integer) a (years)
  WHERE c.club_id = p_club AND c.purpose = p_purpose AND c.revoked_at IS NULL
    AND (p_people IS NULL OR c.person_id = ANY (p_people))
    AND NOT p.protected_identity AND NOT cp.protected_identity_club
    AND p.anonymized_at IS NULL AND p.merged_into_person_id IS NULL AND p.deceased_at IS NULL
    AND (EXISTS (SELECT 1 FROM public.club_memberships m
                 WHERE m.club_id = p_club AND m.person_id = c.person_id AND m.valid_to IS NULL
                   AND m.status IN ('active', 'paused'))
      OR EXISTS (SELECT 1 FROM public.club_role_assignments r
                 WHERE r.club_id = p_club AND r.person_id = c.person_id AND r.valid_to IS NULL)
      OR EXISTS (SELECT 1 FROM public.group_memberships g
                 WHERE g.club_id = p_club AND g.person_id = c.person_id AND g.valid_to IS NULL))
    AND CASE
      WHEN a.years >= ages.adult_age THEN c.source <> 'guardian'
      -- A function of the club is an adult's.
      WHEN p_purpose = 'contact_publication' THEN false
      -- One guardian said no last: that guardian has not said yes again.
      WHEN c.withdrawn_by_guardian_person_id IS NOT NULL THEN false
      WHEN a.years IS NULL OR a.years < ages.consent_age
        THEN c.source <> 'self' OR c.guardian_confirmed_at IS NOT NULL
      WHEN a.years < ages.publication_age
        THEN c.source <> 'guardian' AND c.guardian_confirmed_at IS NOT NULL
      ELSE c.source <> 'guardian'
    END;
  PERFORM set_config('app.club_id', v_prev, true);
END
$$;

-- A children's group: someone who takes part is below the adult age or has no
-- birth date, or its birth years reach below the adult age.
CREATE FUNCTION app.is_childrens_group(p_group uuid) RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(greatest(g.birth_year_from, g.birth_year_to)
      >= extract(year FROM now() AT TIME ZONE c.time_zone)::integer - app.adult_age(c.country), false)
    OR EXISTS (
      SELECT 1 FROM public.group_memberships m JOIN public.people p ON p.id = m.person_id
      WHERE m.club_id = g.club_id AND m.group_id = g.id AND m.valid_to IS NULL AND m.participates
        AND (p.birth_date IS NULL OR p.birth_date > (now() AT TIME ZONE c.time_zone)::date
          - make_interval(years => app.adult_age(c.country))))
  FROM public.groups g JOIN public.clubs c ON c.id = g.club_id
  WHERE g.id = p_group
$$;

-- Whether a part of the club's page is shown (its block; the registry's
-- default where the club has not chosen).
CREATE FUNCTION app.public_block_shown(p_club uuid, p_key text) RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(
    (SELECT (b ->> 'shown')::boolean FROM public.club_public_sites s,
       jsonb_array_elements(s.blocks) b
     WHERE s.club_id = p_club AND b ->> 'key' = p_key LIMIT 1),
    p_key IN ('about', 'groups', 'contacts')
      AND EXISTS (SELECT 1 FROM public.club_public_sites s WHERE s.club_id = p_club))
$$;

-- The club's groups that have a page, with what each one shows now: what it
-- turned on, the club allows and its members' ages allow. Boards, committees,
-- volunteers and collections have none.
CREATE FUNCTION app.public_group_states(p_club uuid, p_group uuid DEFAULT NULL)
  RETURNS TABLE (group_id uuid, slug text, introduction text, childrens boolean, shows text,
    items text[])
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT g.id, s.slug, s.introduction, k.childrens, s.shows,
    ARRAY(SELECT i FROM unnest(s.items) i
      WHERE i = ANY (site.group_items)
        AND CASE i
          WHEN 'squad' THEN (c.public_squads = 'all'
              OR (c.public_squads = 'adults' AND NOT k.childrens))
            AND (NOT k.childrens OR s.shows = 'names')
          WHEN 'training_times' THEN NOT k.childrens OR s.shows = 'times'
          ELSE true END
      ORDER BY i)
  FROM public.groups g
  JOIN public.clubs c ON c.id = g.club_id
  JOIN public.club_public_sites site ON site.club_id = g.club_id
  JOIN public.group_public_settings s ON s.group_id = g.id
  CROSS JOIN LATERAL (SELECT app.is_childrens_group(g.id) AS childrens) k
  WHERE g.club_id = p_club AND (p_group IS NULL OR g.id = p_group)
    AND g.archived_at IS NULL
    AND g.kind IN ('section', 'team', 'training_group', 'age_group', 'other')
    AND app.public_block_shown(p_club, 'groups')
    AND NOT EXISTS (SELECT 1 FROM public.public_marks m
      WHERE m.club_id = p_club AND m.item = 'groups' AND m.source_id = g.id AND NOT m.shown)
$$;
--> statement-breakpoint

-- The page itself: name, look, texts and what has a block.
CREATE FUNCTION app.public_site(p_club uuid) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_prev text := app.public_scope(p_club);
  v_result jsonb;
BEGIN
  IF v_prev IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT jsonb_build_object(
    'clubId', c.id, 'name', c.name, 'shortName', c.short_name, 'slug', c.slug,
    'locale', c.default_locale, 'country', c.country, 'timeZone', c.time_zone,
    'theme', s.theme, 'primaryColour', s.primary_colour, 'accentColour', s.accent_colour,
    'about', s.about, 'blocks', s.blocks, 'indexed', s.indexed,
    'logo', (SELECT jsonb_build_object('id', p.id, 'width', p.width, 'height', p.height)
      FROM public.public_pictures p
      WHERE p.club_id = c.id AND p.id = s.logo_picture_id AND p.status = 'ready'))
  INTO v_result
  FROM public.clubs c JOIN public.club_public_sites s ON s.club_id = c.id
  WHERE c.id = p_club;
  PERFORM set_config('app.club_id', v_prev, true);
  RETURN v_result;
END
$$;

-- The club's groups (or one, by its address), with whether there is room or a
-- queue where the group says so in public.
CREATE FUNCTION app.public_groups(p_club uuid, p_slug text DEFAULT NULL) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_prev text := app.public_scope(p_club);
  v_group uuid;
  v_places boolean;
  v_result jsonb;
BEGIN
  IF v_prev IS NULL THEN
    RETURN NULL;
  END IF;
  IF p_slug IS NOT NULL THEN
    SELECT s.group_id INTO v_group FROM public.group_public_settings s
    WHERE s.club_id = p_club AND s.slug = p_slug;
  END IF;
  IF p_slug IS NULL OR v_group IS NOT NULL THEN
    v_places := app.public_block_shown(p_club, 'open_places');
    SELECT coalesce(jsonb_agg(jsonb_build_object(
      'slug', st.slug, 'name', g.name, 'kind', g.kind, 'sport', g.sport,
      'section', CASE WHEN parent.kind = 'section' THEN parent.name END,
      'birthYearFrom', g.birth_year_from, 'birthYearTo', g.birth_year_to,
      'genderCategory', g.gender_category, 'level', g.level,
      'introduction', st.introduction, 'childrens', st.childrens, 'shows', st.shows,
      'items', to_jsonb(st.items),
      'places', CASE WHEN v_places AND g.waitlist_visible_publicly AND g.admission_mode = 'waitlist'
          AND c.join_policy <> 'invite_only'
        THEN (SELECT CASE WHEN pl.capacity IS NOT NULL AND pl.occupied >= pl.capacity
            OR EXISTS (SELECT 1 FROM public.group_waitlist_entries w
              WHERE w.group_id = g.id AND w.status = 'waiting')
            THEN 'queue' ELSE 'open' END
          FROM app.group_places(g.id) pl) END)
      ORDER BY parent.name NULLS FIRST, g.name, g.id), '[]')
    INTO v_result
    FROM (SELECT * FROM app.public_group_states(p_club, v_group) LIMIT 300) st
    JOIN public.groups g ON g.id = st.group_id
    JOIN public.clubs c ON c.id = g.club_id
    LEFT JOIN public.groups parent ON parent.club_id = g.club_id AND parent.id = g.parent_group_id;
  END IF;
  PERFORM set_config('app.club_id', v_prev, true);
  RETURN coalesce(v_result, '[]');
END
$$;

-- One team's squad: jersey number and first name, for adults the full name.
-- Who is missing, and that anyone is, is not said. Null: the team shows none.
CREATE FUNCTION app.public_squad(p_club uuid, p_slug text) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_prev text := app.public_scope(p_club);
  v_group uuid;
  v_result jsonb;
BEGIN
  IF v_prev IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT st.group_id INTO v_group FROM public.group_public_settings s
  CROSS JOIN LATERAL app.public_group_states(p_club, s.group_id) st
  WHERE s.club_id = p_club AND s.slug = p_slug AND 'squad' = ANY (st.items);
  IF v_group IS NOT NULL THEN
    WITH squad AS (
      SELECT m.person_id, min(m.jersey_number) AS jersey_number
      FROM public.group_memberships m
      WHERE m.club_id = p_club AND m.group_id = v_group AND m.valid_to IS NULL
        AND m.participates AND NOT m.guest
      GROUP BY m.person_id)
    SELECT coalesce(jsonb_agg(jsonb_build_object('jerseyNumber', q.jersey_number,
        'givenName', pp.given_name, 'familyName', pp.family_name, 'child', pp.child)
      ORDER BY q.jersey_number NULLS LAST, pp.given_name, pp.family_name), '[]')
    INTO v_result
    FROM squad q
    JOIN app.publishable_people(p_club, 'name_publication',
      ARRAY(SELECT person_id FROM squad)) pp ON pp.person_id = q.person_id;
  END IF;
  PERFORM set_config('app.club_id', v_prev, true);
  RETURN v_result;
END
$$;

-- A team's leaders: the roles that lead, each with those who may be named.
CREATE FUNCTION app.public_leaders(p_club uuid, p_slug text) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_prev text := app.public_scope(p_club);
  v_group uuid;
  v_result jsonb;
BEGIN
  IF v_prev IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT st.group_id INTO v_group FROM public.group_public_settings s
  CROSS JOIN LATERAL app.public_group_states(p_club, s.group_id) st
  WHERE s.club_id = p_club AND s.slug = p_slug AND 'leaders' = ANY (st.items);
  IF v_group IS NOT NULL THEN
    WITH leaders AS (
      SELECT DISTINCT m.role_id, m.person_id FROM public.group_memberships m
      WHERE m.club_id = p_club AND m.group_id = v_group AND m.valid_to IS NULL
        AND m.leads AND NOT m.guest),
    named AS (
      SELECT * FROM app.publishable_people(p_club, 'contact_publication',
        ARRAY(SELECT person_id FROM leaders)))
    SELECT coalesce(jsonb_agg(jsonb_build_object('roleKey', r.template_key, 'roleNames', r.names,
        'people', (SELECT coalesce(jsonb_agg(jsonb_build_object('givenName', n.given_name,
            'familyName', n.family_name, 'child', n.child) ORDER BY n.given_name, n.family_name), '[]')
          FROM leaders l JOIN named n ON n.person_id = l.person_id WHERE l.role_id = r.id))
      ORDER BY r.sort_order, r.id), '[]')
    INTO v_result
    FROM public.roles r WHERE r.club_id = p_club AND r.id IN (SELECT role_id FROM leaders);
  END IF;
  PERFORM set_config('app.club_id', v_prev, true);
  RETURN v_result;
END
$$;

-- A team's latest results: only matches that are over, only the figures.
CREATE FUNCTION app.public_results(p_club uuid, p_slug text, p_limit integer) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_prev text := app.public_scope(p_club);
  v_group uuid;
  v_result jsonb;
BEGIN
  IF v_prev IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT st.group_id INTO v_group FROM public.group_public_settings s
  CROSS JOIN LATERAL app.public_group_states(p_club, s.group_id) st
  WHERE s.club_id = p_club AND s.slug = p_slug AND 'results' = ANY (st.items);
  IF v_group IS NOT NULL THEN
    SELECT coalesce(jsonb_agg(x.result ORDER BY x.starts_at DESC, x.id), '[]') INTO v_result
    FROM (
      SELECT a.id, a.starts_at, jsonb_build_object(
        'on', (a.starts_at AT TIME ZONE c.time_zone)::date,
        'opponent', a.opponent, 'homeAway', a.home_away, 'competition', a.competition,
        'result', r.result) AS result
      FROM public.match_records r
      JOIN public.activities a ON a.club_id = r.club_id AND a.id = r.activity_id
      JOIN public.clubs c ON c.id = r.club_id
      WHERE r.club_id = p_club AND r.group_id = v_group AND r.status = 'finished'
        AND r.result IS NOT NULL AND a.status = 'scheduled'
        AND NOT EXISTS (SELECT 1 FROM public.public_marks m WHERE m.club_id = p_club
          AND m.item = 'results' AND m.source_id = a.id AND NOT m.shown)
      ORDER BY r.finished_at DESC LIMIT least(p_limit, 50)) x;
  END IF;
  PERFORM set_config('app.club_id', v_prev, true);
  RETURN v_result;
END
$$;

-- A team's coming matches. A children's team that shows names tells only the
-- opponent and the day. A match that has begun is not here: it is seen again
-- when it has a result.
CREATE FUNCTION app.public_upcoming(p_club uuid, p_slug text, p_limit integer) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_prev text := app.public_scope(p_club);
  v_group uuid;
  v_only_day boolean;
  v_result jsonb;
BEGIN
  IF v_prev IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT st.group_id, st.childrens AND st.shows = 'names' INTO v_group, v_only_day
  FROM public.group_public_settings s
  CROSS JOIN LATERAL app.public_group_states(p_club, s.group_id) st
  WHERE s.club_id = p_club AND s.slug = p_slug AND 'upcoming' = ANY (st.items);
  IF v_group IS NOT NULL THEN
    SELECT coalesce(jsonb_agg(x.item ORDER BY x.starts_at, x.id), '[]') INTO v_result
    FROM (
      SELECT a.id, a.starts_at, jsonb_build_object(
          'on', (a.starts_at AT TIME ZONE c.time_zone)::date, 'opponent', a.opponent)
        || CASE WHEN v_only_day THEN '{}'::jsonb ELSE jsonb_build_object(
          'startsAt', a.starts_at, 'homeAway', a.home_away, 'competition', a.competition,
          'place', coalesce(l.name, a.location_text)) END AS item
      FROM public.activity_groups ag
      JOIN public.activities a ON a.club_id = ag.club_id AND a.id = ag.activity_id
      JOIN public.clubs c ON c.id = a.club_id
      LEFT JOIN public.locations l ON l.club_id = a.club_id AND l.id = a.location_id
      WHERE ag.club_id = p_club AND ag.group_id = v_group AND a.kind = 'match'
        AND a.status = 'scheduled' AND NOT a.invitees_only
        AND a.starts_at > now() AND a.starts_at < now() + interval '60 days'
      ORDER BY a.starts_at, a.id LIMIT least(p_limit, 50)) x;
  END IF;
  PERFORM set_config('app.club_id', v_prev, true);
  RETURN v_result;
END
$$;

-- A team's training times: weekday, time and place of the trainings of the
-- coming two weeks.
CREATE FUNCTION app.public_training_times(p_club uuid, p_slug text) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_prev text := app.public_scope(p_club);
  v_group uuid;
  v_result jsonb;
BEGIN
  IF v_prev IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT st.group_id INTO v_group FROM public.group_public_settings s
  CROSS JOIN LATERAL app.public_group_states(p_club, s.group_id) st
  WHERE s.club_id = p_club AND s.slug = p_slug AND 'training_times' = ANY (st.items);
  IF v_group IS NOT NULL THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('weekday', x.weekday, 'from', x.starts,
      'to', x.ends, 'place', x.place) ORDER BY x.weekday, x.starts, x.place), '[]')
    INTO v_result
    FROM (
      SELECT DISTINCT extract(isodow FROM a.starts_at AT TIME ZONE c.time_zone)::integer AS weekday,
        to_char(a.starts_at AT TIME ZONE c.time_zone, 'HH24:MI') AS starts,
        to_char(a.ends_at AT TIME ZONE c.time_zone, 'HH24:MI') AS ends,
        coalesce(l.name, a.location_text) AS place
      FROM public.activity_groups ag
      JOIN public.activities a ON a.club_id = ag.club_id AND a.id = ag.activity_id
      JOIN public.clubs c ON c.id = a.club_id
      LEFT JOIN public.locations l ON l.club_id = a.club_id AND l.id = a.location_id
      WHERE ag.club_id = p_club AND ag.group_id = v_group AND a.kind = 'training'
        AND a.series_id IS NOT NULL AND NOT a.detached AND NOT a.all_day
        AND a.status = 'scheduled' AND NOT a.invitees_only
        AND a.starts_at > now() AND a.starts_at < now() + interval '14 days'
      LIMIT 50) x;
  END IF;
  PERFORM set_config('app.club_id', v_prev, true);
  RETURN v_result;
END
$$;
--> statement-breakpoint

-- Coming events the club has marked as public, a page at a time (keyset on
-- start and ID). An event of a children's group that shows names tells only
-- its title and day; the club's own events always tell time and place.
CREATE FUNCTION app.public_events(p_club uuid, p_slug text, p_after uuid, p_limit integer)
  RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_prev text := app.public_scope(p_club);
  v_group uuid;
  v_after timestamptz;
  v_result jsonb;
BEGIN
  IF v_prev IS NULL THEN
    RETURN NULL;
  END IF;
  IF p_slug IS NOT NULL THEN
    SELECT s.group_id INTO v_group FROM public.group_public_settings s
    WHERE s.club_id = p_club AND s.slug = p_slug;
  END IF;
  IF p_after IS NOT NULL THEN
    SELECT e.starts_at INTO v_after FROM public.events e WHERE e.club_id = p_club AND e.id = p_after;
  END IF;
  IF app.public_block_shown(p_club, 'events') AND (p_slug IS NULL OR v_group IS NOT NULL)
    AND (p_after IS NULL OR v_after IS NOT NULL) THEN
    SELECT coalesce(jsonb_agg(x.item ORDER BY x.starts_at, x.id), '[]') INTO v_result
    FROM (
      SELECT e.id, e.starts_at, jsonb_build_object('id', e.id, 'title', e.title,
          'on', (e.starts_at AT TIME ZONE c.time_zone)::date)
        || CASE WHEN only_day.yes THEN '{}'::jsonb ELSE jsonb_build_object(
          'description', e.description, 'startsAt', e.starts_at, 'endsAt', e.ends_at,
          'place', coalesce(l.name, e.location_text), 'priceText', e.price_text,
          'signUpUntil', CASE WHEN e.registration_closes_at > now()
            THEN e.registration_closes_at END) END AS item
      FROM public.events e
      JOIN public.clubs c ON c.id = e.club_id
      JOIN public.public_marks m ON m.club_id = e.club_id AND m.item = 'events'
        AND m.source_id = e.id AND m.shown
      LEFT JOIN public.locations l ON l.club_id = e.club_id AND l.id = e.location_id
      CROSS JOIN LATERAL (SELECT e.audience = 'groups' AND EXISTS (
        SELECT 1 FROM public.event_groups eg
        LEFT JOIN public.group_public_settings s ON s.group_id = eg.group_id
        WHERE eg.club_id = p_club AND eg.event_id = e.id
          AND coalesce(s.shows, 'names') = 'names' AND app.is_childrens_group(eg.group_id))) only_day (yes)
      WHERE e.club_id = p_club AND e.status = 'published' AND NOT e.invitees_only
        AND e.starts_at > now() - interval '7 days' AND e.ends_at > now()
        AND (v_group IS NULL OR EXISTS (SELECT 1 FROM public.event_groups eg
          WHERE eg.club_id = p_club AND eg.event_id = e.id AND eg.group_id = v_group))
        AND (p_after IS NULL OR (e.starts_at, e.id) > (v_after, p_after))
      ORDER BY e.starts_at, e.id LIMIT least(p_limit, 51)) x;
  END IF;
  PERFORM set_config('app.club_id', v_prev, true);
  RETURN coalesce(v_result, '[]');
END
$$;

-- The club's contacts, or a team's: a role or a function with a function
-- address, and the names of those who hold the role and said yes.
CREATE FUNCTION app.public_contacts(p_club uuid, p_slug text DEFAULT NULL) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_prev text := app.public_scope(p_club);
  v_group uuid;
  v_result jsonb;
BEGIN
  IF v_prev IS NULL THEN
    RETURN NULL;
  END IF;
  IF p_slug IS NOT NULL THEN
    SELECT st.group_id INTO v_group FROM public.group_public_settings s
    CROSS JOIN LATERAL app.public_group_states(p_club, s.group_id) st
    WHERE s.club_id = p_club AND s.slug = p_slug;
  END IF;
  IF app.public_block_shown(p_club, 'contacts') AND (p_slug IS NULL OR v_group IS NOT NULL) THEN
    WITH shown AS (
      SELECT * FROM public.public_contacts k
      WHERE k.club_id = p_club AND k.group_id IS NOT DISTINCT FROM v_group
      ORDER BY k.position, k.id LIMIT 50),
    holders AS (
      SELECT DISTINCT k.id AS contact_id, a.person_id FROM shown k
      JOIN public.club_role_assignments a ON a.club_id = p_club
        AND a.role_id = k.role_id AND a.valid_to IS NULL
      WHERE v_group IS NULL
      UNION
      SELECT k.id, m.person_id FROM shown k
      JOIN public.group_memberships m ON m.club_id = p_club AND m.group_id = k.group_id
        AND m.role_id = k.role_id AND m.valid_to IS NULL
      WHERE v_group IS NOT NULL),
    named AS (
      SELECT * FROM app.publishable_people(p_club, 'contact_publication',
        ARRAY(SELECT person_id FROM holders)))
    SELECT coalesce(jsonb_agg(jsonb_build_object('label', k.label, 'roleKey', r.template_key,
        'roleNames', r.names, 'email', k.email, 'phone', k.phone,
        'people', (SELECT coalesce(jsonb_agg(jsonb_build_object('givenName', n.given_name,
            'familyName', n.family_name, 'child', n.child) ORDER BY n.given_name, n.family_name), '[]')
          FROM holders h JOIN named n ON n.person_id = h.person_id WHERE h.contact_id = k.id))
      ORDER BY k.position, k.id), '[]')
    INTO v_result
    FROM shown k LEFT JOIN public.roles r ON r.club_id = p_club AND r.id = k.role_id;
  END IF;
  PERFORM set_config('app.club_id', v_prev, true);
  RETURN coalesce(v_result, '[]');
END
$$;

-- The newest of the club's public documents (ADR 0049), for the home page.
CREATE FUNCTION app.public_site_documents(p_club uuid, p_limit integer) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_prev text := app.public_scope(p_club);
  v_result jsonb;
BEGIN
  IF v_prev IS NULL THEN
    RETURN NULL;
  END IF;
  IF app.public_block_shown(p_club, 'documents') THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name,
      'publishedAt', x.published_at) ORDER BY x.published_at DESC NULLS LAST, x.id), '[]')
    INTO v_result
    FROM (
      SELECT d.id, d.name, d.published_at FROM app.public_documents(p_club) pd
      JOIN public.documents d ON d.id = pd.document_id
      ORDER BY d.published_at DESC NULLS LAST, d.id LIMIT least(p_limit, 50)) x;
  END IF;
  PERFORM set_config('app.club_id', v_prev, true);
  RETURN coalesce(v_result, '[]');
END
$$;

-- The club's published privacy policy: the version's settings, which the API
-- renders with the template's texts.
CREATE FUNCTION app.public_privacy_policy(p_club uuid) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_prev text := app.public_scope(p_club);
  v_result jsonb;
BEGIN
  IF v_prev IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT jsonb_build_object('version', p.version, 'templateVersion', p.template_version,
    'effectiveFrom', p.effective_from, 'settings', p.settings, 'club', c.name,
    'organizationNumber', c.organization_number, 'email', c.email)
  INTO v_result
  FROM public.club_privacy_policies p JOIN public.clubs c ON c.id = p.club_id
  WHERE p.club_id = p_club ORDER BY p.version DESC LIMIT 1;
  PERFORM set_config('app.club_id', v_prev, true);
  RETURN v_result;
END
$$;
--> statement-breakpoint

REVOKE ALL ON FUNCTION app.publication_ages(text), app.public_scope(uuid), app.public_club(text),
  app.publishable_people(uuid, text, uuid[]), app.is_childrens_group(uuid),
  app.public_block_shown(uuid, text), app.public_group_states(uuid, uuid), app.public_site(uuid),
  app.public_groups(uuid, text), app.public_squad(uuid, text), app.public_leaders(uuid, text),
  app.public_results(uuid, text, integer), app.public_upcoming(uuid, text, integer),
  app.public_training_times(uuid, text), app.public_events(uuid, text, uuid, integer),
  app.public_contacts(uuid, text), app.public_site_documents(uuid, integer),
  app.public_privacy_policy(uuid) FROM PUBLIC;
-- Not app.public_scope: it leaves a club open. app.publication_ages,
-- app.is_childrens_group, app.public_block_shown and app.public_group_states
-- read under the caller's own row-level security.
GRANT EXECUTE ON FUNCTION app.publication_ages(text), app.public_club(text),
  app.publishable_people(uuid, text, uuid[]), app.is_childrens_group(uuid),
  app.public_block_shown(uuid, text), app.public_group_states(uuid, uuid), app.public_site(uuid),
  app.public_groups(uuid, text), app.public_squad(uuid, text), app.public_leaders(uuid, text),
  app.public_results(uuid, text, integer), app.public_upcoming(uuid, text, integer),
  app.public_training_times(uuid, text), app.public_events(uuid, text, uuid, integer),
  app.public_contacts(uuid, text), app.public_site_documents(uuid, integer),
  app.public_privacy_policy(uuid) TO laganda_app;
