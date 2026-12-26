-- A group's sport comes from its activity profile (ADR 0073 decision 10 as
-- amended). The free text `groups.sport` said the same thing a second time,
-- and a group that has its profile from the group above it or the club had
-- none, so its grant report lacked the sport.
-- - `app.group_sport(group, club)`: the one place that says which sport a
--   group does: that of its own profile, the nearest group above it, or the
--   club. Collections, the open waiting lists and the public pages read it;
--   `app.group_sports(club)` says the same for all of a club's groups at the
--   price of reading them once, for lists and grant reports.
-- - `app.shipped_sport_name` and `app.sport_key` hold what SQL needs to know
--   about the shipped profiles, which are files in packages/shared: their
--   names in the three languages, and the spellings that mean the same sport.
--   Functions and not a table: the names change with a release, never by an
--   operator or a club, and a test compares them with the message catalogue.
-- - A text that names another sport than the group's profile moves to a
--   profile: a shipped one, or one of the club's own with that name.
-- `groups.sport` itself stays, unread and no longer written, so that the
-- previous version can run beside this one or be rolled back to. A later
-- migration drops it.

CREATE FUNCTION app.shipped_sport_name(p_key text, p_locale text) RETURNS text
  LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE
      WHEN split_part(replace(lower(p_locale), '_', '-'), '-', 1) = 'sv' THEN s.sv
      WHEN split_part(replace(lower(p_locale), '_', '-'), '-', 1) IN ('nb', 'nn', 'no') THEN s.nb
      ELSE s.en END
  FROM (VALUES
    ('football', 'Fotboll', 'Football', 'Fotball'),
    ('floorball', 'Innebandy', 'Floorball', 'Innebandy'),
    ('handball', 'Handboll', 'Handball', 'Håndball'),
    ('ice_hockey', 'Ishockey', 'Ice hockey', 'Ishockey'),
    ('basketball', 'Basket', 'Basketball', 'Basketball'),
    ('volleyball', 'Volleyboll', 'Volleyball', 'Volleyball')) AS s (key, sv, en, nb)
  WHERE s.key = p_key
$$;

-- What a sport's name stands for: the key of the shipped profile whatever the
-- language, or the name itself in lower case.
CREATE FUNCTION app.sport_key(p_name text) RETURNS text
  LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce((SELECT s.key FROM (VALUES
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
    ('volleyball', 'volleyball')) AS s (spelling, key)
    WHERE s.spelling = lower(btrim(p_name))), nullif(lower(btrim(p_name)), ''))
$$;

-- With the caller's rights: row-level security applies. Takes the rows, so
-- that a list that has them reads nothing more for a group with a profile of
-- its own or at the top of the tree.
CREATE FUNCTION app.group_sport(g public.groups, c public.clubs) RETURNS text
  LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_key text := g.profile_key;
  v_id uuid := g.profile_id;
BEGIN
  IF v_key IS NULL AND v_id IS NULL AND g.parent_group_id IS NOT NULL THEN
    SELECT up.profile_key, up.profile_id INTO v_key, v_id
    FROM public.group_ancestors a
    JOIN public.groups up ON up.id = a.ancestor_id
    WHERE a.group_id = g.id AND (up.profile_key IS NOT NULL OR up.profile_id IS NOT NULL)
    ORDER BY a.depth LIMIT 1;
  END IF;
  IF v_key IS NULL AND v_id IS NULL THEN
    v_key := c.profile_key;
    v_id := c.profile_id;
  END IF;
  IF v_id IS NOT NULL THEN
    RETURN (SELECT p.content->>'sport' FROM public.activity_profiles p WHERE p.id = v_id);
  END IF;
  RETURN app.shipped_sport_name(v_key, c.default_locale);
END
$$;

-- The same for all of the club's groups, from the top of the tree down: the
-- club, its groups and its profiles are read once each, however many they are.
CREATE FUNCTION app.group_sports(p_club_id uuid) RETURNS TABLE (group_id uuid, sport text)
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH RECURSIVE c AS MATERIALIZED (
    SELECT id, profile_key, profile_id, default_locale FROM public.clubs WHERE id = p_club_id
  ), g AS MATERIALIZED (
    SELECT id, parent_group_id, profile_key, profile_id FROM public.groups WHERE club_id = p_club_id
  ), own AS MATERIALIZED (
    SELECT id, content->>'sport' AS sport FROM public.activity_profiles WHERE club_id = p_club_id
  ), applied AS (
    SELECT g.id,
      CASE WHEN g.profile_key IS NULL AND g.profile_id IS NULL THEN c.profile_key
        ELSE g.profile_key END AS profile_key,
      CASE WHEN g.profile_key IS NULL AND g.profile_id IS NULL THEN c.profile_id
        ELSE g.profile_id END AS profile_id
    FROM g CROSS JOIN c WHERE g.parent_group_id IS NULL
    UNION ALL
    SELECT g.id,
      CASE WHEN g.profile_key IS NULL AND g.profile_id IS NULL THEN up.profile_key
        ELSE g.profile_key END,
      CASE WHEN g.profile_key IS NULL AND g.profile_id IS NULL THEN up.profile_id
        ELSE g.profile_id END
    FROM applied up JOIN g ON g.parent_group_id = up.id
  )
  SELECT a.id, CASE WHEN a.profile_id IS NOT NULL THEN own.sport
      ELSE app.shipped_sport_name(a.profile_key, c.default_locale) END
  FROM applied a CROSS JOIN c LEFT JOIN own ON own.id = a.profile_id
$$;

-- For a collection's rule: a function of its own keeps the rule's other
-- comparisons free of queries.
CREATE FUNCTION app.group_does_sport(g public.groups, p_sport text) RETURNS boolean
  LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RETURN coalesce((SELECT app.sport_key(app.group_sport(g, c)) = app.sport_key(p_sport)
    FROM public.clubs c WHERE c.id = g.club_id), false);
END
$$;
--> statement-breakpoint

-- STABLE, not IMMUTABLE any longer: the sport is looked up.
CREATE OR REPLACE FUNCTION app.collection_rule_matches(r public.group_collection_rules, g public.groups)
  RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT g.archived_at IS NULL AND g.kind <> 'collection'
    AND (r.kinds IS NULL OR g.kind = ANY (r.kinds))
    AND (r.gender_category IS NULL OR g.gender_category = r.gender_category)
    AND (r.birth_year_from IS NULL OR coalesce(g.birth_year_from, g.birth_year_to) >= r.birth_year_from)
    AND (r.birth_year_to IS NULL OR coalesce(g.birth_year_to, g.birth_year_from) <= r.birth_year_to)
    AND (r.level IS NULL OR lower(g.level) = lower(r.level))
    AND (r.sport IS NULL OR app.group_does_sport(g, r.sport))
$$;
--> statement-breakpoint

-- As before (0024), with the sport from the profile. The club's scope is
-- taken for the query, as the public pages do: the profiles and the tree are
-- read with it.
CREATE OR REPLACE FUNCTION app.club_open_groups(p_club_id uuid)
  RETURNS TABLE (id uuid, name text, kind text, parent_name text, sport text,
                 birth_year_from smallint, birth_year_to smallint, gender_category text,
                 level text, full_now boolean, waiting_count integer)
  LANGUAGE plpgsql VOLATILE
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_club text := coalesce(current_setting('app.club_id', true), '');
BEGIN
  IF app.current_person_id() IS NULL OR p_club_id IS NULL THEN
    RETURN;
  END IF;
  PERFORM set_config('app.lookup', 'open_groups', true),
    set_config('app.club_id', p_club_id::text, true);
  RETURN QUERY
  SELECT g.id, g.name, g.kind, p.name, app.group_sport(g, c), g.birth_year_from, g.birth_year_to,
    g.gender_category, g.level,
    coalesce(pl.capacity IS NOT NULL AND pl.occupied >= pl.capacity, false),
    (SELECT count(*)::int FROM public.group_waitlist_entries w
     WHERE w.group_id = g.id AND w.status = 'waiting')
  FROM public.clubs c
  JOIN public.groups g ON g.club_id = c.id
  LEFT JOIN public.groups p ON p.club_id = g.club_id AND p.id = g.parent_group_id
  LEFT JOIN LATERAL app.group_places(g.id) pl ON true
  WHERE c.id = p_club_id AND c.status = 'active' AND c.join_policy <> 'invite_only'
    AND c.access_state <> 'suspended'
    AND g.archived_at IS NULL AND g.admission_mode = 'waitlist' AND g.waitlist_visible_publicly
  ORDER BY g.name, g.id
  LIMIT 200;
  PERFORM set_config('app.lookup', '', true), set_config('app.club_id', v_club, true);
END
$$;
--> statement-breakpoint

-- As before (0104), with the sport from the profile.
CREATE OR REPLACE FUNCTION app.public_groups(p_club uuid, p_slug text DEFAULT NULL) RETURNS jsonb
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
      'slug', st.slug, 'name', g.name, 'kind', g.kind, 'sport', app.group_sport(g, c),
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
--> statement-breakpoint

REVOKE ALL ON FUNCTION app.shipped_sport_name(text, text), app.sport_key(text),
  app.group_sport(public.groups, public.clubs), app.group_sports(uuid),
  app.group_does_sport(public.groups, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.shipped_sport_name(text, text), app.sport_key(text),
  app.group_sport(public.groups, public.clubs), app.group_sports(uuid),
  app.group_does_sport(public.groups, text)
  TO laganda_app, laganda_operator;
--> statement-breakpoint

-- The texts that are there. From the top of the tree down, since a group
-- above decides what the ones below it have. The same sport as the profile's,
-- in any spelling: nothing to do. Another of the shipped sports: that
-- profile. Any other: a profile of the club's own with that sport, one for
-- each text, with the words, kinds and tools of "Another sport" (or of the
-- club's own profile that the group had). A choir or a scout troop does no
-- sport and keeps its profile. The column is left as it is.
DO $$
DECLARE
  v_club public.clubs;
  v_group public.groups;
  v_groups uuid[];
  v_group_id uuid;
  v_text text;
  v_wanted text;
  v_key text;
  v_id uuid;
  v_content jsonb;
  v_own uuid;
  v_lang text;
BEGIN
  FOR v_club IN SELECT * FROM public.clubs ORDER BY id LOOP
    PERFORM set_config('app.club_id', v_club.id::text, true);
    v_lang := split_part(lower(v_club.default_locale), '-', 1);
    v_lang := CASE WHEN v_lang IN ('no', 'nn') THEN 'nb' ELSE v_lang END;
    SELECT array_agg(g.id ORDER BY (SELECT count(*) FROM public.group_ancestors a
      WHERE a.group_id = g.id), g.id) INTO v_groups
    FROM public.groups g WHERE g.club_id = v_club.id AND btrim(g.sport) <> '';
    FOREACH v_group_id IN ARRAY coalesce(v_groups, '{}') LOOP
      SELECT * INTO v_group FROM public.groups WHERE id = v_group_id;
      v_text := left(btrim(v_group.sport), 50);
      v_wanted := app.sport_key(v_text);
      CONTINUE WHEN app.sport_key(app.group_sport(v_group, v_club)) = v_wanted;
      v_key := NULL; v_id := NULL; v_content := NULL;
      SELECT gp.profile_key, gp.profile_id INTO v_key, v_id
      FROM app.group_profiles(ARRAY[v_group_id]) gp;
      IF v_id IS NOT NULL THEN
        SELECT p.content INTO v_content FROM public.activity_profiles p WHERE p.id = v_id;
      END IF;
      CONTINUE WHEN v_key IN ('choir', 'orchestra', 'music_teaching', 'scout_troop')
        OR v_content->>'family' IN ('music', 'scouting');
      IF app.shipped_sport_name(v_wanted, 'en') IS NOT NULL THEN
        UPDATE public.groups SET profile_key = v_wanted, profile_id = NULL WHERE id = v_group_id;
        CONTINUE;
      END IF;
      SELECT p.id INTO v_own FROM public.activity_profiles p
      WHERE p.club_id = v_club.id AND p.archived_at IS NULL
        AND app.sport_key(p.content->>'sport') = v_wanted
      ORDER BY p.created_at, p.id LIMIT 1;
      IF v_own IS NULL THEN
        v_content := coalesce(v_content, jsonb_build_object(
          'family', 'sport',
          'words', CASE v_lang
            WHEN 'sv' THEN '{"member": {"key": null, "one": "Deltagare", "many": "Deltagare"},
              "leader": {"key": null, "one": "Tränare", "many": "Tränare"},
              "part": {"key": null, "one": "Träningsgrupp", "many": "Träningsgrupper"}}'::jsonb
            WHEN 'nb' THEN '{"member": {"key": null, "one": "Deltaker", "many": "Deltakere"},
              "leader": {"key": null, "one": "Trener", "many": "Trenere"},
              "part": {"key": null, "one": "Treningsgruppe", "many": "Treningsgrupper"}}'::jsonb
            ELSE '{"member": {"key": null, "one": "Participant", "many": "Participants"},
              "leader": {"key": null, "one": "Coach", "many": "Coaches"},
              "part": {"key": null, "one": "Training group", "many": "Training groups"}}'::jsonb END,
          'kinds', jsonb_build_array(
            jsonb_build_object('key', 'own_competition', 'base', 'other', 'name',
              CASE v_lang WHEN 'sv' THEN 'Tävling' WHEN 'nb' THEN 'Konkurranse' ELSE 'Competition' END),
            jsonb_build_object('key', 'own_training_camp', 'base', 'other', 'name',
              CASE v_lang WHEN 'sv' THEN 'Träningsläger' WHEN 'nb' THEN 'Treningsleir' ELSE 'Training camp' END)),
          'fields', '[]'::jsonb,
          -- A beach team in a volleyball club keeps its rule cards.
          'tools', '["playing_time", "score", "notes", "training_plans"]'::jsonb
            || CASE WHEN v_key = 'volleyball' THEN '["rules"]'::jsonb ELSE '[]'::jsonb END))
          || jsonb_build_object('family', 'sport', 'sport', v_text);
        -- A profile of another sport may have the name already.
        IF EXISTS (SELECT 1 FROM public.activity_profiles p WHERE p.club_id = v_club.id
            AND p.archived_at IS NULL AND lower(btrim(p.name)) = lower(v_text)) THEN
          v_text := v_text || ' (2)';
        END IF;
        INSERT INTO public.activity_profiles (club_id, name, content)
        VALUES (v_club.id, v_text, v_content || jsonb_build_object('name', v_text))
        RETURNING id INTO v_own;
      END IF;
      UPDATE public.groups SET profile_key = NULL, profile_id = v_own WHERE id = v_group_id;
    END LOOP;
  END LOOP;
  PERFORM set_config('app.club_id', '', true);
END
$$;
