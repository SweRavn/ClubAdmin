-- Training content shared between clubs (P3.13 part C, ADR 0078): snapshots
-- under a licence, never a window into another club's library.
-- - `shared_training_items` (global): one per item a club has shared, with
--   what the list shows and filters on. `reach`: `clubs` is everyone signed
--   in on this installation; `public` comes with the public pages (part D).
--   `withdrawn` by the club; `hidden` by an operator (part D).
-- - `shared_training_versions` (global): what was shared, each time, under
--   its licence and with a checksum. Never changed: a session's blocks point
--   at the exercises' shared versions (`sharedVersionId`), which keep their
--   own licence and credit.
-- - `shared_training_pictures` (global): the snapshot's pictures, copied by
--   the worker to keys of their own.
-- - `training_publications` (club-owned): which version of the club's own
--   item each shared version was made from. The only link between the two.
-- - A session's block and an activity's or a series' plan can have a shared
--   version instead of one of the club's own.
-- No person is stored: the credit is the club's name; who shared something
-- is in the club's audit log.

CREATE TABLE public.shared_training_items (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  publisher_club_id uuid NOT NULL REFERENCES public.clubs (id),
  -- The club's name when it last shared the item (others cannot read the club).
  publisher_name text NOT NULL CONSTRAINT shared_training_items_publisher
    CHECK (char_length(publisher_name) BETWEEN 1 AND 200),
  kind text NOT NULL CONSTRAINT shared_training_items_kind CHECK (kind IN ('exercise', 'session')),
  reach text NOT NULL CONSTRAINT shared_training_items_reach CHECK (reach IN ('clubs', 'public')),
  status text NOT NULL DEFAULT 'listed'
    CONSTRAINT shared_training_items_status CHECK (status IN ('listed', 'withdrawn', 'hidden')),
  current_version_id uuid NOT NULL,
  -- The current version's, as are the columns below.
  licence text NOT NULL CONSTRAINT shared_training_items_licence
    CHECK (licence IN ('cc-by-4.0', 'cc-by-sa-4.0', 'view-only')),
  title text NOT NULL CONSTRAINT shared_training_items_title CHECK (char_length(title) BETWEEN 1 AND 120),
  language text NOT NULL CONSTRAINT shared_training_items_language CHECK (language ~ '^[a-z]{2}$'),
  profile_key text CONSTRAINT shared_training_items_profile CHECK (profile_key ~ '^[a-z][a-z0-9_]{1,39}$'),
  purpose text CONSTRAINT shared_training_items_purpose CHECK (char_length(purpose) <= 2000),
  age_from smallint,
  age_to smallint,
  players_from smallint,
  players_to smallint,
  minutes smallint,
  tags text[] NOT NULL DEFAULT '{}',
  search text GENERATED ALWAYS AS (lower(title || ' ' || coalesce(purpose, ''))) STORED,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);
-- The list, the newest first: a page never reads what is withdrawn or hidden.
CREATE INDEX shared_training_items_listed_idx ON public.shared_training_items (id) WHERE status = 'listed';
--> statement-breakpoint
CREATE TABLE public.shared_training_versions (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  item_id uuid NOT NULL REFERENCES public.shared_training_items (id),
  number integer NOT NULL CONSTRAINT shared_training_versions_number CHECK (number >= 1),
  licence text NOT NULL CONSTRAINT shared_training_versions_licence
    CHECK (licence IN ('cc-by-4.0', 'cc-by-sa-4.0', 'view-only')),
  content jsonb NOT NULL
    CONSTRAINT shared_training_versions_content CHECK (jsonb_typeof(content) = 'object'),
  -- A session's parts: [{ minutes, text, sharedVersionId }].
  blocks jsonb NOT NULL DEFAULT '[]'
    CONSTRAINT shared_training_versions_blocks CHECK (jsonb_typeof(blocks) = 'array'),
  -- What it builds on; its own credit is the item's publisher.
  credits jsonb NOT NULL DEFAULT '[]'
    CONSTRAINT shared_training_versions_credits CHECK (jsonb_typeof(credits) = 'array'),
  checksum text NOT NULL CONSTRAINT shared_training_versions_checksum CHECK (checksum ~ '^[0-9a-f]{64}$'),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT shared_training_versions_item_unique UNIQUE (item_id, id),
  CONSTRAINT shared_training_versions_once UNIQUE (item_id, number)
);
ALTER TABLE public.shared_training_items ADD CONSTRAINT shared_training_items_current_version_fk
  FOREIGN KEY (id, current_version_id) REFERENCES public.shared_training_versions (item_id, id)
  DEFERRABLE INITIALLY DEFERRED;
--> statement-breakpoint
CREATE TABLE public.shared_training_pictures (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  version_id uuid NOT NULL REFERENCES public.shared_training_versions (id),
  sort_order smallint NOT NULL,
  alt text NOT NULL CONSTRAINT shared_training_pictures_alt CHECK (char_length(btrim(alt)) BETWEEN 1 AND 300),
  width integer NOT NULL CONSTRAINT shared_training_pictures_width CHECK (width >= 1),
  height integer NOT NULL CONSTRAINT shared_training_pictures_height CHECK (height >= 1),
  -- `processing` until the worker has copied the images.
  status text NOT NULL DEFAULT 'processing'
    CONSTRAINT shared_training_pictures_status CHECK (status IN ('processing', 'ready')),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT shared_training_pictures_order UNIQUE (version_id, sort_order)
);
--> statement-breakpoint
CREATE TABLE public.training_publications (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  item_id uuid NOT NULL,
  version_id uuid NOT NULL,
  shared_item_id uuid NOT NULL REFERENCES public.shared_training_items (id),
  shared_version_id uuid NOT NULL REFERENCES public.shared_training_versions (id),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT training_publications_once UNIQUE (shared_version_id),
  CONSTRAINT training_publications_item_fk FOREIGN KEY (club_id, item_id)
    REFERENCES public.training_items (club_id, id) ON DELETE CASCADE,
  CONSTRAINT training_publications_version_fk FOREIGN KEY (club_id, version_id)
    REFERENCES public.training_item_versions (club_id, id) ON DELETE CASCADE
);
CREATE INDEX training_publications_item_idx ON public.training_publications (item_id, id);
CREATE INDEX training_publications_version_idx ON public.training_publications (version_id);
CREATE INDEX training_publications_shared_item_idx ON public.training_publications (shared_item_id);
-- How much a club has shared today.
CREATE INDEX training_publications_club_idx ON public.training_publications (club_id, created_at);
--> statement-breakpoint

-- Who reads what is shared (ADR 0023): everyone signed in what is listed.
-- What was withdrawn stays readable under a Creative Commons licence, which
-- cannot be taken back, for the plans that have it (the API offers it to
-- nobody else); view-only content does not. Hidden: only the club that
-- shared it, operators and the system.
CREATE FUNCTION app.can_read_shared_training(p_status text, p_licence text, p_publisher uuid)
  RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT app.is_system() OR app.is_platform_operator()
    OR (app.current_person_id() IS NOT NULL
        AND (p_status = 'listed' OR (p_status = 'withdrawn' AND p_licence <> 'view-only')
          OR p_publisher = app.current_club_id()))
$$;
--> statement-breakpoint

ALTER TABLE public.shared_training_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shared_training_items FORCE ROW LEVEL SECURITY;
-- An earlier version's licence can be another than the item's: a withdrawn
-- item is found through it, and the version's policy decides.
CREATE POLICY shared_training_items_read ON public.shared_training_items FOR SELECT
  USING (app.can_read_shared_training(status, 'any', publisher_club_id));
CREATE POLICY shared_training_items_insert ON public.shared_training_items FOR INSERT
  WITH CHECK (publisher_club_id = app.current_club_id() AND status = 'listed');
-- The club's own, unless an operator has hidden it.
CREATE POLICY shared_training_items_update ON public.shared_training_items FOR UPDATE
  USING (app.is_platform_operator()
    OR (publisher_club_id = app.current_club_id() AND status <> 'hidden'))
  WITH CHECK (app.is_platform_operator()
    OR (publisher_club_id = app.current_club_id() AND status <> 'hidden'));
REVOKE DELETE ON public.shared_training_items FROM laganda_app, laganda_operator;
SELECT app.enable_updated_at('public.shared_training_items'),
  history.enable_history('public.shared_training_items');
--> statement-breakpoint

ALTER TABLE public.shared_training_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shared_training_versions FORCE ROW LEVEL SECURITY;
-- A scalar subquery, never EXISTS: where it expects many rows, the planner
-- answers an EXISTS by hashing every item on the installation, this one only by key.
CREATE POLICY shared_training_versions_read ON public.shared_training_versions FOR SELECT
  USING ((SELECT app.can_read_shared_training(i.status, shared_training_versions.licence, i.publisher_club_id)
    FROM public.shared_training_items i WHERE i.id = shared_training_versions.item_id));
CREATE POLICY shared_training_versions_insert ON public.shared_training_versions FOR INSERT
  WITH CHECK (EXISTS (SELECT 1 FROM public.shared_training_items i
    WHERE i.id = shared_training_versions.item_id AND i.publisher_club_id = app.current_club_id()
      AND i.status <> 'hidden'));
REVOKE UPDATE, DELETE ON public.shared_training_versions FROM laganda_app, laganda_operator;
SELECT app.enable_updated_at('public.shared_training_versions'),
  history.enable_history('public.shared_training_versions');
--> statement-breakpoint

ALTER TABLE public.shared_training_pictures ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shared_training_pictures FORCE ROW LEVEL SECURITY;
CREATE POLICY shared_training_pictures_read ON public.shared_training_pictures FOR SELECT
  USING ((SELECT true FROM public.shared_training_versions v
    WHERE v.id = shared_training_pictures.version_id));
CREATE POLICY shared_training_pictures_insert ON public.shared_training_pictures FOR INSERT
  WITH CHECK (EXISTS (SELECT 1 FROM public.shared_training_versions v
    JOIN public.shared_training_items i ON i.id = v.item_id
    WHERE v.id = shared_training_pictures.version_id AND i.publisher_club_id = app.current_club_id()));
-- The worker, when the images are copied.
CREATE POLICY shared_training_pictures_update ON public.shared_training_pictures FOR UPDATE
  USING (app.is_system()) WITH CHECK (app.is_system());
REVOKE UPDATE, DELETE ON public.shared_training_pictures FROM laganda_app, laganda_operator;
GRANT UPDATE (status) ON public.shared_training_pictures TO laganda_app;
SELECT app.enable_updated_at('public.shared_training_pictures'),
  history.enable_history('public.shared_training_pictures');
--> statement-breakpoint

SELECT app.enable_tenant_rls('public.training_publications'),
  app.enable_updated_at('public.training_publications'), history.enable_history('public.training_publications');
REVOKE UPDATE, DELETE ON public.training_publications FROM laganda_app, laganda_operator;
--> statement-breakpoint

ALTER TABLE public.training_session_blocks
  ADD COLUMN shared_version_id uuid REFERENCES public.shared_training_versions (id),
  DROP CONSTRAINT training_session_blocks_filled,
  ADD CONSTRAINT training_session_blocks_filled
    CHECK (num_nonnulls(exercise_version_id, shared_version_id) <= 1
      AND num_nonnulls(exercise_version_id, shared_version_id, text) >= 1) NOT VALID;
ALTER TABLE public.training_session_blocks VALIDATE CONSTRAINT training_session_blocks_filled;
CREATE INDEX training_session_blocks_shared_idx ON public.training_session_blocks (shared_version_id)
  WHERE shared_version_id IS NOT NULL;
ALTER TABLE public.activity_training_plans
  ADD COLUMN shared_version_id uuid REFERENCES public.shared_training_versions (id),
  DROP CONSTRAINT activity_training_plans_none,
  ADD CONSTRAINT activity_training_plans_none
    CHECK (num_nonnulls(version_id, shared_version_id) = 1
      OR (num_nonnulls(version_id, shared_version_id, note) = 0 AND sort_order = 0)) NOT VALID;
ALTER TABLE public.activity_training_plans VALIDATE CONSTRAINT activity_training_plans_none;
CREATE INDEX activity_training_plans_shared_idx ON public.activity_training_plans (shared_version_id)
  WHERE shared_version_id IS NOT NULL;
ALTER TABLE public.series_training_plans
  ADD COLUMN shared_version_id uuid REFERENCES public.shared_training_versions (id),
  DROP CONSTRAINT series_training_plans_none,
  ADD CONSTRAINT series_training_plans_none
    CHECK (num_nonnulls(version_id, shared_version_id) = 1
      OR (num_nonnulls(version_id, shared_version_id, note) = 0 AND sort_order = 0)) NOT VALID;
ALTER TABLE public.series_training_plans VALIDATE CONSTRAINT series_training_plans_none;
CREATE INDEX series_training_plans_shared_idx ON public.series_training_plans (shared_version_id)
  WHERE shared_version_id IS NOT NULL;
--> statement-breakpoint

-- `club.training_library.share`: club managers and head coaches. Added to
-- the template as it is when this runs, as in 0115.
ALTER FUNCTION app.builtin_role_template() RENAME TO builtin_role_template_before_0121;
CREATE FUNCTION app.builtin_role_template()
  RETURNS TABLE (template_key text, scope text, permission text)
  LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT * FROM app.builtin_role_template_before_0121()
  UNION ALL
  SELECT * FROM (VALUES
    ('club_manager', 'club', 'club.training_library.share'),
    ('head_coach', 'group', 'club.training_library.share')
  ) AS t (template_key, scope, permission)
$$;
--> statement-breakpoint

INSERT INTO public.club_type_role_permissions (club_type_role_id, permission)
SELECT r.id, t.permission
FROM app.builtin_role_template() t
JOIN public.club_type_roles r ON r.scope = t.scope AND r.key = t.template_key
WHERE t.permission = 'club.training_library.share'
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
      WHERE t.permission = 'club.training_library.share'
      ON CONFLICT (role_id, permission) DO NOTHING
      RETURNING role_id)
    UPDATE public.roles SET version = version + 1
    WHERE club_id = v_club AND id IN (SELECT DISTINCT role_id FROM added);
  END LOOP;
  PERFORM set_config('app.club_id', '', true);
END
$$;
