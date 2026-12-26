-- What the public pages read of posts and pictures (P3.11 part B, ADR 0077),
-- in the form of 0104: each function opens one club, gives a closed
-- projection and closes it again. No answer holds a person's ID, a child's
-- family name, or a trace of a person or a picture that is left out.

-- Where the federation asks for a consent per picture, pictures with children
-- picked in them are not shown (country packs' childPictures; a test
-- compares them).
CREATE FUNCTION app.child_pictures_shown(p_country text) RETURNS boolean
  LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT p_country = 'SE'
$$;

-- As in 0104, but whether a group is a children's is asked once for each
-- group (OFFSET 0), not once for each place it is used in.
CREATE OR REPLACE FUNCTION app.public_group_states(p_club uuid, p_group uuid DEFAULT NULL)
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
  CROSS JOIN LATERAL (SELECT app.is_childrens_group(g.id) AS childrens OFFSET 0) k
  WHERE g.club_id = p_club AND (p_group IS NULL OR g.id = p_group)
    AND g.archived_at IS NULL
    AND g.kind IN ('section', 'team', 'training_group', 'age_group', 'other')
    AND app.public_block_shown(p_club, 'groups')
    AND NOT EXISTS (SELECT 1 FROM public.public_marks m
      WHERE m.club_id = p_club AND m.item = 'groups' AND m.source_id = g.id AND NOT m.shown)
$$;

-- The pictures of posts that may be shown now. A picture somebody picked has
-- not said yes to (or no longer), or with somebody who is protected, has left
-- or is unknown, is not here; nor one with a child after the club's months.
CREATE FUNCTION app.public_post_pictures(p_club uuid, p_posts uuid[])
  RETURNS TABLE (post_id uuid, picture_id uuid, alt text, width integer, height integer,
    version integer, sort integer, child boolean)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_prev text := app.public_scope(p_club);
BEGIN
  IF v_prev IS NULL THEN
    RETURN;
  END IF;
  RETURN QUERY
  WITH candidates AS MATERIALIZED (
    SELECT pp.*, p.published_at FROM public.public_pictures pp
    JOIN public.public_posts p ON p.id = pp.post_id
    WHERE pp.club_id = p_club AND pp.post_id = ANY (p_posts) AND p.status = 'published'
      AND pp.visibility = 'shown' AND pp.status = 'ready'
      AND (pp.recognisable <> 'others' OR pp.reviewed_at IS NOT NULL)),
  picked AS MATERIALIZED (
    SELECT k.picture_id AS picture, k.person_id AS person FROM public.public_picture_people k
    WHERE k.club_id = p_club AND k.picture_id IN (SELECT c.id FROM candidates c)),
  allowed AS MATERIALIZED (
    SELECT a.person_id AS person, a.child FROM app.publishable_people(p_club, 'photo_publication',
      ARRAY(SELECT person FROM picked)) a)
  SELECT c.post_id, c.id, c.alt, c.width, c.height, c.version, c.position,
    EXISTS (SELECT 1 FROM picked k JOIN allowed a ON a.person = k.person
      WHERE k.picture = c.id AND a.child)
  FROM candidates c JOIN public.clubs club ON club.id = p_club
  WHERE (c.recognisable <> 'picked' OR EXISTS (SELECT 1 FROM picked k WHERE k.picture = c.id))
    AND NOT EXISTS (SELECT 1 FROM picked k LEFT JOIN allowed a ON a.person = k.person
      WHERE k.picture = c.id AND (a.person IS NULL OR (a.child AND (
        NOT app.child_pictures_shown(club.country)
        OR c.published_at < now() - make_interval(months => club.public_children_months)))));
  PERFORM set_config('app.club_id', v_prev, true);
END
$$;

-- The posts that are shown: published, and their part of the page is on. Of
-- one team when given (by its address), else the club's news page, which has
-- the teams' posts too.
CREATE FUNCTION app.public_posts(p_club uuid, p_group_slug text, p_cursor uuid, p_limit integer)
  RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_prev text := app.public_scope(p_club);
  v_group uuid;
  v_at timestamptz;
  v_result jsonb := '[]';
BEGIN
  IF v_prev IS NULL THEN
    RETURN NULL;
  END IF;
  IF p_group_slug IS NOT NULL THEN
    SELECT s.group_id INTO v_group FROM public.group_public_settings s
    WHERE s.club_id = p_club AND s.slug = p_group_slug;
  END IF;
  IF p_cursor IS NOT NULL THEN
    SELECT p.published_at INTO v_at FROM public.public_posts p
    WHERE p.club_id = p_club AND p.id = p_cursor AND p.status = 'published';
  END IF;
  IF (p_group_slug IS NULL AND app.public_block_shown(p_club, 'news') OR v_group IS NOT NULL)
    AND (p_cursor IS NULL OR v_at IS NOT NULL) THEN
    WITH states AS MATERIALIZED (
      SELECT st.* FROM app.public_group_states(p_club, v_group) st
      WHERE st.items && ARRAY['match_reports', 'blog']),
    page AS MATERIALIZED (
      SELECT p.id, p.slug, p.kind, p.title, p.published_at, p.group_id FROM public.public_posts p
      WHERE p.club_id = p_club AND p.status = 'published'
        AND (v_group IS NULL OR p.group_id = v_group)
        AND (v_at IS NULL OR (p.published_at, p.id) < (v_at, p_cursor))
        AND CASE WHEN p.group_id IS NULL THEN true
          ELSE EXISTS (SELECT 1 FROM states st WHERE st.group_id = p.group_id
            AND CASE p.kind WHEN 'match_report' THEN 'match_reports' ELSE 'blog' END
              = ANY (st.items)) END
      ORDER BY p.published_at DESC, p.id DESC LIMIT least(p_limit, 51)),
    pictures AS MATERIALIZED (
      SELECT * FROM app.public_post_pictures(p_club, ARRAY(SELECT id FROM page)))
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'slug', p.slug, 'kind', p.kind,
        'title', p.title, 'publishedAt', p.published_at,
        'group', (SELECT jsonb_build_object('slug', st.slug, 'name', g.name)
          FROM states st JOIN public.groups g ON g.id = st.group_id WHERE st.group_id = p.group_id),
        'picture', (SELECT jsonb_build_object('id', x.picture_id, 'alt', x.alt, 'width', x.width,
            'height', x.height, 'version', x.version)
          FROM pictures x WHERE x.post_id = p.id ORDER BY x.sort, x.picture_id LIMIT 1))
      ORDER BY p.published_at DESC, p.id DESC), '[]')
    INTO v_result FROM page p;
  END IF;
  PERFORM set_config('app.club_id', v_prev, true);
  RETURN v_result;
END
$$;

-- One post by its address; null when there is none that is shown. In the text
-- @{0}, @{1} are the entries of `people`: a name, or null for somebody who
-- may not be named (any more); @{} is somebody who was taken away.
CREATE FUNCTION app.public_post(p_club uuid, p_slug text) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_prev text := app.public_scope(p_club);
  v_post public.public_posts;
  v_state record;
  v_club record;
  v_old boolean;
  v_no_child boolean;
  v_body text;
  v_people jsonb := '[]';
  v_names jsonb;
  v_child boolean := false;
  v_mention record;
  v_index integer := 0;
  v_author jsonb;
  v_pictures jsonb;
  v_match jsonb;
  v_result jsonb;
BEGIN
  IF v_prev IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT * INTO v_post FROM public.public_posts p
  WHERE p.club_id = p_club AND p.slug = p_slug AND p.status = 'published';
  IF FOUND THEN
    SELECT st.*, g.name INTO v_state FROM app.public_group_states(p_club, v_post.group_id) st
    JOIN public.groups g ON g.id = st.group_id WHERE v_post.group_id IS NOT NULL;
    IF (CASE v_post.kind WHEN 'news' THEN app.public_block_shown(p_club, 'news')
      WHEN 'match_report' THEN 'match_reports' = ANY (v_state.items)
      ELSE 'blog' = ANY (v_state.items) END) THEN
      SELECT c.country, c.time_zone, c.public_children_months INTO v_club
      FROM public.clubs c WHERE c.id = p_club;
      v_old := v_post.published_at < now() - make_interval(months => v_club.public_children_months);
      -- A children's team that tells when and where it will be names no child.
      v_no_child := v_old OR coalesce(v_state.childrens AND v_state.shows = 'times', false);

      -- Everyone the post may name, in one question.
      SELECT coalesce(jsonb_object_agg(pp.person_id, jsonb_build_object('givenName', pp.given_name,
          'familyName', pp.family_name, 'child', pp.child)), '{}')
      INTO v_names
      FROM app.publishable_people(p_club, 'name_publication',
        ARRAY(SELECT m.person_id FROM public.public_post_mentions m
              WHERE m.club_id = p_club AND m.post_id = v_post.id) || v_post.author_person_id) pp
      WHERE NOT (pp.child AND v_no_child);

      v_body := v_post.body;
      FOR v_mention IN SELECT m.token, m.person_id FROM public.public_post_mentions m
        WHERE m.club_id = p_club AND m.post_id = v_post.id ORDER BY m.token
      LOOP
        IF strpos(v_body, '@{' || v_mention.token || '}') > 0 THEN
          v_body := replace(v_body, '@{' || v_mention.token || '}', '@{' || v_index || '}');
          v_people := v_people || jsonb_build_array(v_names -> v_mention.person_id::text);
          v_child := v_child OR coalesce((v_names -> v_mention.person_id::text ->> 'child')::boolean, false);
          v_index := v_index + 1;
        END IF;
      END LOOP;
      -- A token nobody answers for is somebody who may not be named.
      v_body := regexp_replace(v_body,
        '@\{[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}\}', '@{}', 'g');
      v_author := v_names -> v_post.author_person_id::text;
      v_child := v_child OR coalesce((v_author ->> 'child')::boolean, false);

      SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.picture_id, 'alt', x.alt,
          'width', x.width, 'height', x.height, 'version', x.version)
          ORDER BY x.sort, x.picture_id), '[]'), v_child OR coalesce(bool_or(x.child), false)
      INTO v_pictures, v_child
      FROM app.public_post_pictures(p_club, ARRAY[v_post.id]) x;

      SELECT jsonb_build_object('on', (a.starts_at AT TIME ZONE v_club.time_zone)::date,
        'opponent', a.opponent, 'homeAway', a.home_away, 'competition', a.competition,
        'result', CASE WHEN 'results' = ANY (v_state.items) AND NOT EXISTS (
            SELECT 1 FROM public.public_marks k WHERE k.club_id = p_club AND k.item = 'results'
              AND k.source_id = a.id AND NOT k.shown)
          THEN (SELECT r.result FROM public.match_records r
            WHERE r.club_id = p_club AND r.activity_id = a.id AND r.group_id = v_post.group_id
              AND r.status = 'finished') END)
      INTO v_match
      FROM public.activities a WHERE a.club_id = p_club AND a.id = v_post.activity_id;

      v_result := jsonb_build_object('slug', v_post.slug, 'kind', v_post.kind,
        'title', v_post.title, 'body', v_body, 'people', v_people, 'author', v_author,
        'publishedAt', v_post.published_at, 'pictures', v_pictures, 'match', v_match,
        'childrens', coalesce(v_state.childrens, false), 'showsChild', v_child,
        'group', CASE WHEN v_post.group_id IS NOT NULL
          THEN jsonb_build_object('slug', v_state.slug, 'name', v_state.name) END);
    END IF;
  END IF;
  PERFORM set_config('app.club_id', v_prev, true);
  RETURN v_result;
END
$$;

-- Whether a picture is shown on the club's page now (the logo, or a picture of
-- a post that is shown), and which version of it. Null: it is not.
CREATE FUNCTION app.public_picture_version(p_club uuid, p_picture uuid) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_prev text := app.public_scope(p_club);
  v_post record;
  v_version integer;
BEGIN
  IF v_prev IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT pp.version INTO v_version FROM public.public_pictures pp
  JOIN public.club_public_sites s ON s.club_id = pp.club_id AND s.logo_picture_id = pp.id
  WHERE pp.club_id = p_club AND pp.id = p_picture AND pp.status = 'ready';
  IF v_version IS NULL THEN
    SELECT p.id, p.kind, p.group_id INTO v_post FROM public.public_pictures pp
    JOIN public.public_posts p ON p.id = pp.post_id
    WHERE pp.club_id = p_club AND pp.id = p_picture AND p.status = 'published';
    IF FOUND AND (CASE WHEN v_post.group_id IS NULL THEN app.public_block_shown(p_club, 'news')
      ELSE EXISTS (SELECT 1 FROM app.public_group_states(p_club, v_post.group_id) st
        WHERE CASE v_post.kind WHEN 'match_report' THEN 'match_reports' ELSE 'blog' END
          = ANY (st.items)) END) THEN
      SELECT x.version INTO v_version FROM app.public_post_pictures(p_club, ARRAY[v_post.id]) x
      WHERE x.picture_id = p_picture;
    END IF;
  END IF;
  PERFORM set_config('app.club_id', v_prev, true);
  RETURN v_version;
END
$$;

-- What a report is about: the ID of a post that is shown.
CREATE FUNCTION app.public_post_id(p_club uuid, p_slug text) RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_prev text := app.public_scope(p_club);
  v_id uuid;
BEGIN
  IF v_prev IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT p.id INTO v_id FROM public.public_posts p
  WHERE p.club_id = p_club AND p.slug = p_slug AND p.status = 'published';
  PERFORM set_config('app.club_id', v_prev, true);
  RETURN v_id;
END
$$;
-- "Här syns du" (GET /me/public-appearances): where the caller and their
-- wards are written about, in a picture, or the writer, in every club, also
-- one they have left; newest first. `path` is null while it is not shown.
-- With an ID, only that one. Squads, on the first page, go with the consent.
CREATE FUNCTION app.public_appearances(p_cursor uuid, p_limit integer, p_id uuid DEFAULT NULL)
  RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_prev text := coalesce(current_setting('app.club_id', true), '');
  v_people uuid[] := ARRAY(SELECT app.current_person_id()
    UNION SELECT g.ward_person_id FROM public.guardianships g
    WHERE g.guardian_person_id = app.current_person_id() AND g.status = 'active'
      AND g.valid_to IS NULL);
  v_before uuid := coalesce(p_cursor, 'ffffffff-ffff-ffff-ffff-ffffffffffff');
  v_items jsonb := '[]';
  v_squads jsonb := '[]';
  v_part jsonb;
  v_club uuid;
BEGIN
  PERFORM set_config('app.club_id', '', true);
  FOR v_club IN
    -- From club to club in the indexes, not through every post they are in.
    WITH RECURSIVE hops (person_id, club_id) AS (
      SELECT w.person_id, '00000000-0000-0000-0000-000000000000'::uuid
      FROM unnest(v_people) w (person_id)
      UNION ALL
      SELECT h.person_id, n.club_id FROM hops h CROSS JOIN LATERAL (SELECT least(
          (SELECT m.club_id FROM public.public_post_mentions m
            WHERE m.person_id = h.person_id AND m.club_id > h.club_id ORDER BY m.club_id LIMIT 1),
          (SELECT k.club_id FROM public.public_picture_people k
            WHERE k.person_id = h.person_id AND k.club_id > h.club_id ORDER BY k.club_id LIMIT 1),
          (SELECT p.club_id FROM public.public_posts p
            WHERE p.author_person_id = h.person_id AND p.club_id > h.club_id
            ORDER BY p.club_id LIMIT 1)) AS club_id) n
      WHERE n.club_id IS NOT NULL)
    SELECT DISTINCT hops.club_id FROM hops
    WHERE hops.club_id <> '00000000-0000-0000-0000-000000000000'
  LOOP
    PERFORM set_config('app.club_id', v_club::text, true);
    WITH mine AS MATERIALIZED (
      -- The newest of each person's, by their index: a page of each is enough.
      SELECT f.* FROM unnest(v_people) w (person_id) CROSS JOIN LATERAL (
        (SELECT m.id, 'mention' AS kind, m.person_id, m.post_id, NULL::uuid AS picture_id,
            p.group_id, p.kind AS post_kind,
            p.title, p.slug, p.status, p.published_at
          FROM public.public_post_mentions m JOIN public.public_posts p ON p.id = m.post_id
          WHERE m.club_id = v_club AND m.person_id = w.person_id AND m.id < v_before
            AND (p_id IS NULL OR m.id = p_id) AND p.status = 'published'
          ORDER BY m.id DESC LIMIT p_limit)
        UNION ALL
        (SELECT k.id, 'picture', k.person_id, pp.post_id, pp.id,
            p.group_id, p.kind,
            p.title, p.slug, p.status, p.published_at
          FROM public.public_picture_people k JOIN public.public_pictures pp ON pp.id = k.picture_id
          JOIN public.public_posts p ON p.id = pp.post_id
          WHERE k.club_id = v_club AND k.person_id = w.person_id AND k.id < v_before
            AND (p_id IS NULL OR k.id = p_id) AND p.status = 'published'
          ORDER BY k.id DESC LIMIT p_limit)
        UNION ALL
        (SELECT p.id, 'author', p.author_person_id, p.id, NULL,
            p.group_id, p.kind,
            p.title, p.slug, p.status, p.published_at
          FROM public.public_posts p
          WHERE p.club_id = v_club AND p.author_person_id = w.person_id AND p.id < v_before
            AND (p_id IS NULL OR p.id = p_id) AND p.status <> 'withdrawn'
          ORDER BY p.id DESC LIMIT p_limit)) f),
    page AS MATERIALIZED (
      SELECT * FROM mine ORDER BY id DESC LIMIT p_limit),
    states AS MATERIALIZED (
      SELECT st.* FROM (SELECT DISTINCT group_id FROM page WHERE group_id IS NOT NULL) d
      CROSS JOIN LATERAL app.public_group_states(v_club, d.group_id) st)
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'kind', q.kind, 'personId', q.person_id,
        'postId', q.post_id, 'pictureId', q.picture_id, 'clubId', c.id, 'club', c.name,
        'group', g.name, 'title', q.title, 'publishedAt', q.published_at,
        'path', CASE WHEN q.status = 'published' AND s.turned_on_at IS NOT NULL
            AND CASE q.post_kind WHEN 'news' THEN app.public_block_shown(v_club, 'news')
              WHEN 'match_report' THEN 'match_reports' = ANY (st.items)
              ELSE 'blog' = ANY (st.items) END
          THEN '/c/' || c.slug || '/news/' || q.slug END)), '[]')
    INTO v_part
    FROM page q JOIN public.clubs c ON c.id = v_club
    LEFT JOIN public.club_public_sites s ON s.club_id = c.id
    LEFT JOIN public.groups g ON g.id = q.group_id
    LEFT JOIN states st ON st.group_id = q.group_id;
    v_items := v_items || v_part;
  END LOOP;

  IF p_cursor IS NULL AND p_id IS NULL THEN
    PERFORM set_config('app.club_id', '', true);
    FOR v_club IN
      SELECT DISTINCT c.club_id FROM public.consents c
      WHERE c.person_id = ANY (v_people) AND c.purpose = 'name_publication' AND c.revoked_at IS NULL
    LOOP
      CONTINUE WHEN app.public_scope(v_club) IS NULL;
      PERFORM set_config('app.club_id', v_club::text, true);
      WITH mine AS MATERIALIZED (
        SELECT DISTINCT m.person_id, m.group_id
        FROM app.publishable_people(v_club, 'name_publication', v_people) pp
        JOIN public.group_memberships m ON m.club_id = v_club AND m.person_id = pp.person_id
          AND m.valid_to IS NULL AND m.participates AND NOT m.guest),
      -- Only of their own groups, each once.
      states AS MATERIALIZED (
        SELECT st.* FROM (SELECT DISTINCT group_id FROM mine) d CROSS JOIN LATERAL (
          SELECT * FROM app.public_group_states(v_club, d.group_id) OFFSET 0) st)
      SELECT coalesce(jsonb_agg(jsonb_build_object('personId', m.person_id, 'clubId', c.id,
          'club', c.name, 'group', g.name, 'path', '/c/' || c.slug || '/teams/' || st.slug)), '[]')
      INTO v_part
      FROM mine m JOIN states st ON st.group_id = m.group_id
      JOIN public.groups g ON g.id = m.group_id
      JOIN public.clubs c ON c.id = v_club
      WHERE 'squad' = ANY (st.items);
      v_squads := v_squads || v_part;
      PERFORM set_config('app.club_id', '', true);
    END LOOP;
  END IF;
  PERFORM set_config('app.club_id', v_prev, true);
  RETURN jsonb_build_object('items', v_items, 'squads', v_squads);
END
$$;
--> statement-breakpoint

REVOKE ALL ON FUNCTION app.child_pictures_shown(text), app.public_post_pictures(uuid, uuid[]),
  app.public_posts(uuid, text, uuid, integer), app.public_post(uuid, text),
  app.public_picture_version(uuid, uuid), app.public_post_id(uuid, text),
  app.public_appearances(uuid, integer, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.child_pictures_shown(text), app.public_post_pictures(uuid, uuid[]),
  app.public_posts(uuid, text, uuid, integer), app.public_post(uuid, text),
  app.public_picture_version(uuid, uuid), app.public_post_id(uuid, text),
  app.public_appearances(uuid, integer, uuid) TO laganda_app;
