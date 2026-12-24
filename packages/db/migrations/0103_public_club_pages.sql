-- Public club pages, part A (P3.11, ADR 0077): what a club and its teams show
-- to everyone, and who may be shown.
-- - `club_public_sites`: the page of a club; a page exists for the public only
--   while `turned_on_at` is set.
-- - `group_public_settings`: a team's address and what it shows.
-- - `public_marks`: single things a club or team shows or hides (an event, a
--   result, a group). Removed when the thing is deleted (its domain event).
-- - `public_contacts`: a role or a function with a function address. Who holds
--   the role is looked up when the page is read.
-- - `public_pictures`: the club's logo; part B adds pictures of posts.
-- - Consents: two purposes, and the second yes for children (decision 5).
-- - Permissions club.public_pages.manage and group.public_page.manage, the
--   feature public_pages in every plan.
-- The functions the public pages read through are in 0104.

CREATE TABLE public.public_pictures (
  id uuid PRIMARY KEY NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  purpose text NOT NULL CONSTRAINT public_pictures_purpose CHECK (purpose IN ('logo')),
  status text DEFAULT 'uploading' NOT NULL
    CONSTRAINT public_pictures_status CHECK (status IN ('uploading', 'processing', 'ready', 'failed')),
  content_type text NOT NULL,
  size integer NOT NULL CONSTRAINT public_pictures_size CHECK (size > 0),
  width integer CONSTRAINT public_pictures_width CHECK (width > 0),
  height integer CONSTRAINT public_pictures_height CHECK (height > 0),
  uploaded_by_person_id uuid REFERENCES public.people (id),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT public_pictures_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT public_pictures_ready_measured
    CHECK (status <> 'ready' OR (width IS NOT NULL AND height IS NOT NULL))
);
CREATE INDEX public_pictures_club_idx ON public.public_pictures (club_id, purpose, created_at);
CREATE INDEX public_pictures_unfinished_idx ON public.public_pictures (created_at)
  WHERE status <> 'ready';
CREATE INDEX public_pictures_uploader_idx ON public.public_pictures (uploaded_by_person_id)
  WHERE uploaded_by_person_id IS NOT NULL;

CREATE TABLE public.club_public_sites (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  turned_on_at timestamptz,
  turned_on_by_person_id uuid REFERENCES public.people (id),
  theme text DEFAULT 'clear' NOT NULL
    CONSTRAINT club_public_sites_theme CHECK (theme IN ('clear', 'bold', 'classic')),
  primary_colour text DEFAULT '#1d4e89' NOT NULL
    CONSTRAINT club_public_sites_primary_colour CHECK (primary_colour ~ '^#[0-9a-f]{6}$'),
  accent_colour text
    CONSTRAINT club_public_sites_accent_colour CHECK (accent_colour ~ '^#[0-9a-f]{6}$'),
  about text CONSTRAINT club_public_sites_about CHECK (char_length(about) BETWEEN 1 AND 5000),
  -- Ordered [{ "key", "shown" }]; keys missing here are shown as the registry says.
  blocks jsonb DEFAULT '[]' NOT NULL
    CONSTRAINT club_public_sites_blocks CHECK (jsonb_typeof(blocks) = 'array'),
  group_items text[] DEFAULT '{}' NOT NULL
    CONSTRAINT club_public_sites_group_items CHECK (group_items <@ ARRAY[
      'leaders', 'squad', 'results', 'match_reports', 'blog', 'upcoming', 'training_times']),
  indexed boolean DEFAULT true NOT NULL,
  logo_picture_id uuid,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT club_public_sites_club_unique UNIQUE (club_id),
  CONSTRAINT club_public_sites_logo_fk FOREIGN KEY (club_id, logo_picture_id)
    REFERENCES public.public_pictures (club_id, id)
);
CREATE INDEX club_public_sites_turned_on_by_idx ON public.club_public_sites (turned_on_by_person_id)
  WHERE turned_on_by_person_id IS NOT NULL;

CREATE TABLE public.group_public_settings (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  group_id uuid NOT NULL,
  slug text NOT NULL CONSTRAINT group_public_settings_slug
    CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length(slug) <= 80),
  items text[] DEFAULT '{}' NOT NULL
    CONSTRAINT group_public_settings_items CHECK (items <@ ARRAY[
      'leaders', 'squad', 'results', 'match_reports', 'blog', 'upcoming', 'training_times']),
  -- Of a children's group: their names, or when and where they will be. Never both.
  shows text DEFAULT 'names' NOT NULL
    CONSTRAINT group_public_settings_shows CHECK (shows IN ('names', 'times')),
  member_posts boolean DEFAULT false NOT NULL,
  introduction text CONSTRAINT group_public_settings_introduction
    CHECK (char_length(introduction) BETWEEN 1 AND 1000),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT group_public_settings_group_unique UNIQUE (group_id),
  CONSTRAINT group_public_settings_slug_unique UNIQUE (club_id, slug),
  CONSTRAINT group_public_settings_group_fk FOREIGN KEY (club_id, group_id)
    REFERENCES public.groups (club_id, id) ON DELETE CASCADE
);

CREATE TABLE public.public_marks (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  item text NOT NULL
    CONSTRAINT public_marks_item CHECK (item IN ('groups', 'events', 'results')),
  source_id uuid NOT NULL,
  shown boolean NOT NULL,
  marked_by_person_id uuid REFERENCES public.people (id),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT public_marks_unique UNIQUE (club_id, item, source_id)
);
CREATE INDEX public_marks_marked_by_idx ON public.public_marks (marked_by_person_id)
  WHERE marked_by_person_id IS NOT NULL;

CREATE TABLE public.public_contacts (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  group_id uuid,
  role_id uuid,
  label text CONSTRAINT public_contacts_label CHECK (char_length(btrim(label)) BETWEEN 1 AND 60),
  email text CONSTRAINT public_contacts_email
    CHECK (char_length(email) <= 254 AND email ~ '^[^@\s]+@[^@\s]+$'),
  phone text CONSTRAINT public_contacts_phone CHECK (char_length(phone) BETWEEN 3 AND 30),
  position integer DEFAULT 0 NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT public_contacts_role_or_label CHECK ((role_id IS NULL) <> (label IS NULL)),
  CONSTRAINT public_contacts_group_fk FOREIGN KEY (club_id, group_id)
    REFERENCES public.groups (club_id, id) ON DELETE CASCADE,
  CONSTRAINT public_contacts_role_fk FOREIGN KEY (club_id, role_id)
    REFERENCES public.roles (club_id, id)
);
CREATE INDEX public_contacts_club_idx ON public.public_contacts (club_id, group_id, position);
CREATE INDEX public_contacts_role_idx ON public.public_contacts (club_id, role_id)
  WHERE role_id IS NOT NULL;
--> statement-breakpoint
SELECT app.enable_tenant_rls(t), app.enable_updated_at(t), history.enable_history(t)
FROM unnest(ARRAY['public.public_pictures', 'public.club_public_sites',
  'public.group_public_settings', 'public.public_marks', 'public.public_contacts']::regclass[]) t;
-- The hourly clean-up finds abandoned uploads of every club (it deletes in the club's context).
CREATE POLICY system_read ON public.public_pictures FOR SELECT USING (app.is_system());
--> statement-breakpoint

-- What the club decides (settings registry; club managers).
ALTER TABLE public.clubs
  ADD COLUMN public_squads text DEFAULT 'none' NOT NULL
    CONSTRAINT clubs_public_squads CHECK (public_squads IN ('none', 'adults', 'all')),
  ADD COLUMN public_post_approval text DEFAULT 'team' NOT NULL
    CONSTRAINT clubs_public_post_approval CHECK (public_post_approval IN ('team', 'club')),
  ADD COLUMN public_children_months integer DEFAULT 12 NOT NULL
    CONSTRAINT clubs_public_children_months CHECK (public_children_months BETWEEN 1 AND 36);

-- Consents: names and contacts on the public page, and the guardian's yes
-- beside a child's own (used for the public page only).
ALTER TABLE public.consents
  ADD COLUMN guardian_confirmed_by_person_id uuid REFERENCES public.people (id),
  ADD COLUMN guardian_confirmed_at timestamptz,
  -- The guardian who said no last: only they can say yes again (ADR 0077, decision 5).
  ADD COLUMN withdrawn_by_guardian_person_id uuid REFERENCES public.people (id),
  DROP CONSTRAINT consents_purpose,
  ADD CONSTRAINT consents_purpose CHECK (purpose IN ('photo_publication', 'video_publication',
    'streaming', 'marketing', 'federation_sharing', 'contacts_group', 'contacts_club',
    'name_publication', 'contact_publication'));
CREATE INDEX consents_guardian_confirmed_idx ON public.consents (guardian_confirmed_by_person_id)
  WHERE guardian_confirmed_by_person_id IS NOT NULL;
CREATE INDEX consents_withdrawn_by_guardian_idx
  ON public.consents (withdrawn_by_guardian_person_id)
  WHERE withdrawn_by_guardian_person_id IS NOT NULL;
ALTER TABLE public.consent_texts
  DROP CONSTRAINT consent_texts_purpose,
  ADD CONSTRAINT consent_texts_purpose CHECK (purpose IN ('photo_publication', 'video_publication',
    'streaming', 'marketing', 'federation_sharing', 'contacts_group', 'contacts_club',
    'name_publication', 'contact_publication'));
ALTER TABLE public.clubs
  DROP CONSTRAINT clubs_consent_purposes,
  ADD CONSTRAINT clubs_consent_purposes CHECK (consent_purposes <@ ARRAY['photo_publication',
    'video_publication', 'streaming', 'marketing', 'federation_sharing', 'contacts_group',
    'contacts_club', 'name_publication', 'contact_publication']);

-- The result of a match as it stood when it ended ({ own, opponent, sets }):
-- the matches module writes it with the events, so that nobody has to read a
-- match's log to show it.
ALTER TABLE public.match_records
  ADD COLUMN result jsonb CONSTRAINT match_records_result CHECK (jsonb_typeof(result) = 'object');
CREATE INDEX match_records_results_idx ON public.match_records (club_id, group_id, finished_at DESC)
  WHERE result IS NOT NULL;
--> statement-breakpoint

-- A team's address, made from its name ("Flickor 2017" -> flickor-2017).
CREATE FUNCTION app.public_slug(p_name text) RETURNS text
  LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(nullif(btrim(left(regexp_replace(
    translate(replace(replace(replace(lower(p_name), 'æ', 'ae'), 'ß', 'ss'), 'œ', 'oe'),
      'åäáàâãöøóòôõéèêëüúùûíìîïñçýÿ', 'aaaaaaooooooeeeeuuuuiiiincyy'),
    '[^a-z0-9]+', '-', 'g'), 60), '-'), ''), 'team')
$$;
-- Gives every group of the club that has none its settings (all off) and an
-- address that is free. Runs in the club's own context, under its row-level security.
CREATE FUNCTION app.ensure_group_public_settings(p_club uuid) RETURNS void
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_group record;
  v_base text;
  v_slug text;
  v_n integer;
BEGIN
  FOR v_group IN
    SELECT g.id, g.name FROM public.groups g
    WHERE g.club_id = p_club
      AND NOT EXISTS (SELECT 1 FROM public.group_public_settings s WHERE s.group_id = g.id)
    ORDER BY g.id
  LOOP
    v_base := app.public_slug(v_group.name);
    v_slug := v_base;
    v_n := 1;
    WHILE EXISTS (SELECT 1 FROM public.group_public_settings s
                  WHERE s.club_id = p_club AND s.slug = v_slug) LOOP
      v_n := v_n + 1;
      v_slug := v_base || '-' || v_n;
    END LOOP;
    INSERT INTO public.group_public_settings (club_id, group_id, slug)
    VALUES (p_club, v_group.id, v_slug) ON CONFLICT DO NOTHING;
  END LOOP;
END
$$;
-- A group created in a club that has a page gets its address at once.
CREATE FUNCTION app.groups_public_settings() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.club_public_sites s WHERE s.club_id = NEW.club_id) THEN
    PERFORM app.ensure_group_public_settings(NEW.club_id);
  END IF;
  RETURN NULL;
END
$$;
CREATE TRIGGER groups_public_settings AFTER INSERT ON public.groups
  FOR EACH ROW EXECUTE FUNCTION app.groups_public_settings();
--> statement-breakpoint

-- The template of roles gets two permissions. Other packages of Phase 3 add
-- theirs at the same time, so the rows are added to the function as it is now
-- instead of repeating all of it here.
DO $$
DECLARE
  v_body text;
  v_new text;
BEGIN
  SELECT p.prosrc INTO STRICT v_body FROM pg_proc p
  WHERE p.oid = 'app.builtin_role_template()'::regprocedure;
  v_new := regexp_replace(v_body, '\(VALUES\s*\n', E'(VALUES\n'
    || E'    (''club_manager'', ''club'', ''club.public_pages.manage''),\n'
    || E'    (''communications'', ''club'', ''club.public_pages.manage''),\n'
    || E'    (''head_coach'', ''group'', ''group.public_page.manage''),\n'
    || E'    (''team_manager'', ''group'', ''group.public_page.manage''),\n');
  IF v_new = v_body THEN
    RAISE EXCEPTION 'app.builtin_role_template() does not look as expected';
  END IF;
  EXECUTE format('CREATE OR REPLACE FUNCTION app.builtin_role_template() '
    'RETURNS TABLE (template_key text, scope text, permission text) '
    'LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS %L', v_new);
  IF (SELECT count(*) FROM app.builtin_role_template() t
      WHERE t.permission IN ('club.public_pages.manage', 'group.public_page.manage')) <> 4 THEN
    RAISE EXCEPTION 'app.builtin_role_template() lacks the new permissions';
  END IF;
END
$$;
--> statement-breakpoint

INSERT INTO public.club_type_role_permissions (club_type_role_id, permission)
SELECT r.id, t.permission
FROM app.builtin_role_template() t
JOIN public.club_type_roles r ON r.scope = t.scope AND r.key = t.template_key
WHERE t.permission IN ('club.public_pages.manage', 'group.public_page.manage')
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
      WHERE t.permission IN ('club.public_pages.manage', 'group.public_page.manage')
      ON CONFLICT (role_id, permission) DO NOTHING
      RETURNING role_id)
    UPDATE public.roles SET version = version + 1
    WHERE club_id = v_club AND id IN (SELECT DISTINCT role_id FROM added);
  END LOOP;
  PERFORM set_config('app.club_id', '', true);
END
$$;
--> statement-breakpoint

-- In every plan (ADR 0077, decision 25).
INSERT INTO billing.plan_entitlements (plan_id, key, kind, enabled)
SELECT p.id, 'public_pages', 'feature', true FROM billing.plans p WHERE p.kind = 'base'
ON CONFLICT (plan_id, key) DO NOTHING;
