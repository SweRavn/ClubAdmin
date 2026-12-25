-- Posts and pictures on the public club pages (P3.11 part B, ADR 0077).
-- - `public_posts`: a match report, a team's post or the club's news. The
--   worker checks what is sent in and publishes it, or says why it waits.
--   `pending` is a change under review: what is shown stays until it passes.
-- - `public_post_mentions`: who is written about with @. The text holds a
--   token and never a name, so that a name can go without the text.
-- - `public_pictures` gets the pictures of posts: who is in them, faces to
--   hide, and whether they are shown, held back or reported.
-- - `public_reports`: what visitors report, without who they are.
-- - Permissions club.public_posts.publish and group.public_posts.publish;
--   erasure; the notification category `website`. The functions the public
--   pages read through are in 0118.

CREATE TABLE public.public_posts (
  -- Made on the writer's device: sending twice makes one post.
  id uuid PRIMARY KEY NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  group_id uuid,
  kind text NOT NULL CONSTRAINT public_posts_kind CHECK (kind IN ('match_report', 'blog', 'news')),
  activity_id uuid,
  announcement_id uuid,
  title text NOT NULL CONSTRAINT public_posts_title CHECK (char_length(btrim(title)) BETWEEN 1 AND 120),
  -- The shared Markdown subset; people are @{token} (public_post_mentions).
  body text NOT NULL CONSTRAINT public_posts_body CHECK (char_length(btrim(body)) BETWEEN 1 AND 10000),
  author_person_id uuid REFERENCES public.people (id),
  status text DEFAULT 'draft' NOT NULL CONSTRAINT public_posts_status
    CHECK (status IN ('draft', 'submitted', 'waiting', 'published', 'returned', 'withdrawn')),
  waiting_reason text CONSTRAINT public_posts_waiting_reason CHECK (waiting_reason IN
    ('needs_approval', 'minor_author', 'name_in_text', 'match_not_over', 'club_approves')),
  -- { "title", "body", "status" } of a change to a published post.
  pending jsonb CONSTRAINT public_posts_pending CHECK (jsonb_typeof(pending) = 'object'),
  -- What whoever sent it in may publish without anyone else.
  submitted_as text DEFAULT 'writer' NOT NULL
    CONSTRAINT public_posts_submitted_as CHECK (submitted_as IN ('writer', 'group', 'club')),
  submitted_at timestamptz,
  approved_by_person_id uuid REFERENCES public.people (id),
  approved_at timestamptz,
  returned_message text
    CONSTRAINT public_posts_returned_message CHECK (char_length(returned_message) BETWEEN 1 AND 500),
  -- A children's match is told about once it is over.
  publish_after timestamptz,
  published_at timestamptz,
  -- Never made of a team's title: a name in an address could not be taken back.
  slug text CONSTRAINT public_posts_slug
    CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length(slug) <= 100),
  -- Which text this is: whoever approves says which one they have read.
  revision integer DEFAULT 1 NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT public_posts_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT public_posts_slug_unique UNIQUE (club_id, slug),
  CONSTRAINT public_posts_news_is_the_clubs CHECK ((kind = 'news') = (group_id IS NULL)),
  CONSTRAINT public_posts_activity_only_reports CHECK (activity_id IS NULL OR kind = 'match_report'),
  CONSTRAINT public_posts_never_own_approval
    CHECK (approved_by_person_id IS NULL OR author_person_id IS NULL
      OR approved_by_person_id <> author_person_id),
  CONSTRAINT public_posts_published
    CHECK (status <> 'published' OR (published_at IS NOT NULL AND slug IS NOT NULL)),
  CONSTRAINT public_posts_group_fk FOREIGN KEY (club_id, group_id)
    REFERENCES public.groups (club_id, id) ON DELETE CASCADE,
  CONSTRAINT public_posts_activity_fk FOREIGN KEY (activity_id)
    REFERENCES public.activities (id) ON DELETE SET NULL,
  CONSTRAINT public_posts_announcement_fk FOREIGN KEY (club_id, announcement_id)
    REFERENCES public.announcements (club_id, id) ON DELETE SET NULL (announcement_id)
);
CREATE INDEX public_posts_club_published_idx ON public.public_posts (club_id, published_at DESC, id DESC)
  WHERE status = 'published';
CREATE INDEX public_posts_group_published_idx ON public.public_posts (group_id, published_at DESC, id DESC)
  WHERE status = 'published';
-- One shown report per match and team.
CREATE UNIQUE INDEX public_posts_one_report ON public.public_posts (activity_id, group_id)
  WHERE kind = 'match_report' AND status = 'published';
CREATE INDEX public_posts_waiting_idx ON public.public_posts (club_id, submitted_at)
  WHERE waiting_reason IS NOT NULL;
CREATE INDEX public_posts_club_idx ON public.public_posts (club_id, id DESC);
CREATE INDEX public_posts_group_idx ON public.public_posts (group_id, id DESC);
CREATE INDEX public_posts_author_idx ON public.public_posts (author_person_id, created_at)
  WHERE author_person_id IS NOT NULL;
CREATE INDEX public_posts_author_club_idx ON public.public_posts (author_person_id, club_id, id DESC)
  WHERE author_person_id IS NOT NULL;
CREATE INDEX public_posts_approved_by_idx ON public.public_posts (approved_by_person_id)
  WHERE approved_by_person_id IS NOT NULL;
CREATE INDEX public_posts_activity_idx ON public.public_posts (activity_id)
  WHERE activity_id IS NOT NULL;
CREATE INDEX public_posts_announcement_idx ON public.public_posts (club_id, announcement_id)
  WHERE announcement_id IS NOT NULL;

-- Counted here and not by the code that writes: the API, the worker, somebody
-- who is taken out and an erasure all change the text.
CREATE FUNCTION app.public_post_revision() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  NEW.revision := OLD.revision + 1;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER public_posts_revision BEFORE UPDATE ON public.public_posts FOR EACH ROW
  WHEN ((OLD.title, OLD.body, OLD.activity_id, OLD.pending - 'status')
    IS DISTINCT FROM (NEW.title, NEW.body, NEW.activity_id, NEW.pending - 'status'))
  EXECUTE FUNCTION app.public_post_revision();
--> statement-breakpoint

CREATE TABLE public.public_post_mentions (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  post_id uuid NOT NULL,
  -- As written in the text. Merging duplicate people moves person_id only.
  token uuid NOT NULL,
  person_id uuid NOT NULL REFERENCES public.people (id),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT public_post_mentions_unique UNIQUE (post_id, token),
  CONSTRAINT public_post_mentions_post_fk FOREIGN KEY (club_id, post_id)
    REFERENCES public.public_posts (club_id, id) ON DELETE CASCADE
);
CREATE INDEX public_post_mentions_person_idx ON public.public_post_mentions
  (person_id, club_id, id DESC);
--> statement-breakpoint

ALTER TABLE public.public_pictures
  DROP CONSTRAINT public_pictures_purpose,
  ADD CONSTRAINT public_pictures_purpose CHECK (purpose IN ('logo', 'post')),
  ADD COLUMN post_id uuid,
  ADD COLUMN visibility text DEFAULT 'held' NOT NULL CONSTRAINT public_pictures_visibility
    CHECK (visibility IN ('held', 'shown', 'hidden', 'removed')),
  ADD COLUMN held_reason text CONSTRAINT public_pictures_held_reason CHECK (held_reason IN
    ('consent_missing', 'protected', 'others_recognisable', 'not_available_in_country',
     'not_ready', 'needs_approval')),
  -- Since when it is not shown: held back for 30 days, then deleted.
  ADD COLUMN held_at timestamptz,
  ADD COLUMN recognisable text CONSTRAINT public_pictures_recognisable
    CHECK (recognisable IN ('nobody', 'picked', 'others')),
  -- [{ "x", "y", "width", "height" }], each from 0 to 1 of the picture.
  ADD COLUMN masks jsonb DEFAULT '[]' NOT NULL CONSTRAINT public_pictures_masks
    CHECK (jsonb_typeof(masks) = 'array' AND jsonb_array_length(masks) <= 20),
  ADD COLUMN alt text CONSTRAINT public_pictures_alt CHECK (char_length(btrim(alt)) BETWEEN 1 AND 250),
  ADD COLUMN position integer DEFAULT 0 NOT NULL,
  -- A new face hidden is a new picture at the same address: browsers must ask for it.
  ADD COLUMN version integer DEFAULT 1 NOT NULL,
  -- Which answers these are (alt, recognisable, masks, who is picked, the file).
  ADD COLUMN revision integer DEFAULT 1 NOT NULL,
  ADD COLUMN stored_bytes bigint DEFAULT 0 NOT NULL
    CONSTRAINT public_pictures_stored_bytes CHECK (stored_bytes >= 0),
  ADD COLUMN reviewed_by_person_id uuid REFERENCES public.people (id),
  ADD COLUMN reviewed_at timestamptz,
  -- Reported, looked at and shown again: an anonymous report does not hide it twice.
  ADD COLUMN restored_at timestamptz,
  ADD CONSTRAINT public_pictures_post_fk FOREIGN KEY (club_id, post_id)
    REFERENCES public.public_posts (club_id, id) ON DELETE CASCADE,
  ADD CONSTRAINT public_pictures_of_a_post CHECK (
    CASE purpose WHEN 'post' THEN post_id IS NOT NULL AND recognisable IS NOT NULL
      AND (alt IS NOT NULL OR visibility = 'removed')
    ELSE post_id IS NULL END);
CREATE INDEX public_pictures_post_idx ON public.public_pictures (post_id, position, id)
  WHERE post_id IS NOT NULL;
CREATE INDEX public_pictures_held_idx ON public.public_pictures (club_id, held_at)
  WHERE purpose = 'post' AND visibility <> 'shown';
CREATE INDEX public_pictures_reviewed_by_idx ON public.public_pictures (reviewed_by_person_id)
  WHERE reviewed_by_person_id IS NOT NULL;

CREATE TABLE public.public_picture_people (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  picture_id uuid NOT NULL,
  person_id uuid NOT NULL REFERENCES public.people (id),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT public_picture_people_picture_fk FOREIGN KEY (club_id, picture_id)
    REFERENCES public.public_pictures (club_id, id) ON DELETE CASCADE
);
CREATE INDEX public_picture_people_picture_idx ON public.public_picture_people (picture_id, person_id);
CREATE INDEX public_picture_people_person_idx ON public.public_picture_people
  (person_id, club_id, id DESC);

CREATE TABLE public.public_reports (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  post_id uuid NOT NULL,
  -- The picture of the post it is about; null: the post.
  picture_id uuid,
  reason text NOT NULL CONSTRAINT public_reports_reason
    CHECK (reason IN ('me_or_my_child', 'offensive', 'wrong', 'other')),
  message text CONSTRAINT public_reports_message CHECK (char_length(message) BETWEEN 1 AND 500),
  -- The report hid the picture at once (at most five a day in a club).
  hid boolean DEFAULT false NOT NULL,
  handled_by_person_id uuid REFERENCES public.people (id),
  handled_at timestamptz,
  outcome text CONSTRAINT public_reports_outcome CHECK (outcome IN ('kept', 'removed')),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT public_reports_handled CHECK ((handled_at IS NULL) = (outcome IS NULL)),
  CONSTRAINT public_reports_post_fk FOREIGN KEY (club_id, post_id)
    REFERENCES public.public_posts (club_id, id) ON DELETE CASCADE,
  CONSTRAINT public_reports_picture_fk FOREIGN KEY (club_id, picture_id)
    REFERENCES public.public_pictures (club_id, id) ON DELETE CASCADE
);
CREATE INDEX public_reports_post_idx ON public.public_reports (post_id);
CREATE INDEX public_reports_picture_idx ON public.public_reports (picture_id)
  WHERE picture_id IS NOT NULL;
CREATE INDEX public_reports_open_idx ON public.public_reports (club_id, created_at)
  WHERE handled_at IS NULL;
CREATE INDEX public_reports_hid_idx ON public.public_reports (club_id, created_at) WHERE hid;
CREATE INDEX public_reports_created_idx ON public.public_reports (created_at);
CREATE INDEX public_reports_handled_by_idx ON public.public_reports (handled_by_person_id)
  WHERE handled_by_person_id IS NOT NULL;
--> statement-breakpoint

-- Notices about posts and about being shown (category `website`).
ALTER TABLE public.notifications DROP CONSTRAINT notifications_category;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_category CHECK (category IN (
  'schedule', 'responses', 'leader', 'events', 'membership', 'club_admin', 'family', 'account',
  'waitlist', 'chat', 'documents', 'announcements', 'carpool', 'duties', 'club', 'website')) NOT VALID;
ALTER TABLE public.notifications VALIDATE CONSTRAINT notifications_category;
--> statement-breakpoint

SELECT app.enable_tenant_rls(t), app.enable_updated_at(t), history.enable_history(t)
FROM unnest(ARRAY['public.public_posts', 'public.public_post_mentions',
  'public.public_picture_people', 'public.public_reports']::regclass[]) t;
-- An address with a post's ID only: the API finds its club and team, and then
-- asks the policy (as for bookings, 0109).
CREATE POLICY insider_read ON public.public_posts FOR SELECT
  USING (app.current_club_id() IS NULL AND app.has_club_relationship(club_id));
-- What waits for its time, and what the clean-up finds in every club.
CREATE POLICY system_read ON public.public_posts FOR SELECT USING (app.is_system());
CREATE POLICY system_read ON public.public_reports FOR SELECT USING (app.is_system());
-- "Where I am shown" (GET /me/public-appearances), oneself and one's wards.
CREATE POLICY own_appearances ON public.public_post_mentions FOR SELECT
  USING (app.is_self_or_ward(person_id));
CREATE POLICY own_appearances ON public.public_picture_people FOR SELECT
  USING (app.is_self_or_ward(person_id));
CREATE POLICY own_appearances ON public.public_posts FOR SELECT
  USING (app.is_self_or_ward(author_person_id));

-- privacy.erase_person runs as the retention role.
GRANT SELECT, UPDATE, DELETE ON public.public_posts, public.public_pictures TO laganda_retention;
GRANT SELECT, DELETE ON public.public_post_mentions, public.public_picture_people TO laganda_retention;
GRANT SELECT, UPDATE ON public.public_reports TO laganda_retention;

-- The public pages' files count towards the club's storage (documents module).
CREATE FUNCTION app.public_pictures_bytes(p_club uuid) RETURNS bigint
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(sum(CASE WHEN stored_bytes > 0 THEN stored_bytes ELSE size END), 0)::bigint
  FROM public.public_pictures WHERE club_id = p_club AND visibility <> 'removed' AND status <> 'failed'
$$;
--> statement-breakpoint

DO $$
DECLARE
  v_definition text := pg_get_functiondef('app.builtin_role_template()'::regprocedure);
  v_end CONSTANT text := E'\n  ) AS t (template_key, scope, permission)';
BEGIN
  IF strpos(v_definition, v_end) = 0 THEN
    RAISE EXCEPTION 'app.builtin_role_template() has changed: add the lines of this migration by hand';
  END IF;
  EXECUTE replace(v_definition, v_end,
    E',\n    (''club_manager'', ''club'', ''club.public_posts.publish''),'
    || E'\n    (''communications'', ''club'', ''club.public_posts.publish''),'
    || E'\n    (''chair'', ''club'', ''club.public_posts.publish''),'
    || E'\n    (''secretary'', ''club'', ''club.public_posts.publish''),'
    || E'\n    (''head_coach'', ''group'', ''group.public_posts.publish''),'
    || E'\n    (''assistant_coach'', ''group'', ''group.public_posts.publish''),'
    || E'\n    (''team_manager'', ''group'', ''group.public_posts.publish'')' || v_end);
END
$$;
--> statement-breakpoint

INSERT INTO public.club_type_role_permissions (club_type_role_id, permission)
SELECT r.id, t.permission
FROM app.builtin_role_template() t
JOIN public.club_type_roles r ON r.scope = t.scope AND r.key = t.template_key
WHERE t.permission IN ('club.public_posts.publish', 'group.public_posts.publish')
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
      WHERE t.permission IN ('club.public_posts.publish', 'group.public_posts.publish')
      ON CONFLICT (role_id, permission) DO NOTHING
      RETURNING role_id)
    UPDATE public.roles SET version = version + 1
    WHERE club_id = v_club AND id IN (SELECT DISTINCT role_id FROM added);
  END LOOP;
  PERFORM set_config('app.club_id', '', true);
END
$$;
--> statement-breakpoint

-- A person who is erased: pictures with them go with their files, what they
-- wrote and never published goes, and published posts stay without them.
CREATE FUNCTION privacy.erase_person_public_posts(p_person_id uuid) RETURNS boolean
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_text CONSTANT text[] := ARRAY['title', 'body', 'pending', 'returned_message'];
  v_alt CONSTANT text[] := ARRAY['alt', 'masks'];
  v_pictures uuid[];
  v_posts uuid[];
  v_clubs uuid[];
  v_changed boolean := false;
BEGIN
  SELECT array_agg(DISTINCT club_id) INTO v_clubs FROM (
    SELECT club_id FROM public.public_picture_people WHERE person_id = p_person_id
    UNION ALL SELECT club_id FROM public.public_post_mentions WHERE person_id = p_person_id
    UNION ALL SELECT club_id FROM public.public_posts WHERE author_person_id = p_person_id) c;

  -- What they wrote and nobody has seen.
  SELECT array_agg(id) INTO v_posts FROM public.public_posts
  WHERE author_person_id = p_person_id AND status <> 'published';
  -- Pictures with them, those of their unpublished posts, and those they sent in there.
  SELECT array_agg(id) INTO v_pictures FROM public.public_pictures
  WHERE id IN (SELECT picture_id FROM public.public_picture_people WHERE person_id = p_person_id)
    OR post_id = ANY (v_posts);
  IF v_pictures IS NOT NULL THEN
    INSERT INTO outbox.events (type, club_id, payload, idempotency_key)
    SELECT 'public_pictures.deleted', p.club_id,
      jsonb_build_object('clubId', p.club_id, 'pictureIds', jsonb_agg(p.id)),
      'privacy:public_pictures:' || p.club_id || ':' || uuidv7()
    FROM public.public_pictures p WHERE p.id = ANY (v_pictures) GROUP BY p.club_id;
    DELETE FROM public.public_pictures WHERE id = ANY (v_pictures);
    UPDATE history.record_changes
    SET old_values = privacy.scrub(old_values, v_alt), new_values = privacy.scrub(new_values, v_alt)
    WHERE table_name = 'public.public_pictures' AND record_id = ANY (v_pictures);
    v_changed := true;
  END IF;
  IF v_posts IS NOT NULL THEN
    DELETE FROM public.public_posts WHERE id = ANY (v_posts);
    UPDATE history.record_changes
    SET old_values = privacy.scrub(old_values, v_text), new_values = privacy.scrub(new_values, v_text)
    WHERE table_name = 'public.public_posts' AND record_id = ANY (v_posts);
    v_changed := true;
  END IF;

  -- Where they are written about: the text says "a player" from now on.
  UPDATE public.public_posts p
  SET body = replace(p.body, '@{' || m.token || '}', '@{}'),
      pending = replace(p.pending::text, '@{' || m.token || '}', '@{}')::jsonb
  FROM public.public_post_mentions m
  WHERE m.person_id = p_person_id AND p.id = m.post_id;
  v_changed := v_changed OR FOUND;
  DELETE FROM public.public_post_mentions WHERE person_id = p_person_id;

  UPDATE public.public_posts SET author_person_id = NULL WHERE author_person_id = p_person_id;
  v_changed := v_changed OR FOUND;
  UPDATE public.public_posts SET approved_by_person_id = NULL WHERE approved_by_person_id = p_person_id;
  UPDATE public.public_pictures SET reviewed_by_person_id = NULL WHERE reviewed_by_person_id = p_person_id;
  UPDATE public.public_reports SET handled_by_person_id = NULL WHERE handled_by_person_id = p_person_id;

  -- The clubs' cached pages.
  INSERT INTO outbox.events (type, club_id, payload, idempotency_key)
  SELECT 'club.public_site.changed', c, jsonb_build_object('clubId', c),
    'privacy:public_site:' || c || ':' || uuidv7()
  FROM unnest(v_clubs) c;
  RETURN v_changed;
END
$$;
REVOKE EXECUTE ON FUNCTION privacy.erase_person_public_posts(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION privacy.erase_person_public_posts(uuid) TO laganda_retention;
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
    E'\n  -- Public club pages (P3.11, ADR 0077): posts, mentions and pictures.'
    || E'\n  v_changed := privacy.erase_person_public_posts(p_person_id) OR v_changed;\n' || v_before);
END
$$;
