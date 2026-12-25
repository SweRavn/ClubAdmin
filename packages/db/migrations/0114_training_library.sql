-- The club's training library (P3.13 part A, ADR 0078): exercises and
-- session plans that the club's leaders write.
-- - `training_items`: one per exercise or session plan. The filter columns
--   repeat the current version's. `shown_at`: when the author showed it to
--   the club's leaders; until then only the author sees it.
-- - `training_item_versions`: what it said each time it was saved. Never
--   changed or deleted by the app: plans and activities point at a version.
--   `credits` says what a copy was made from (ADR 0078 decision 6).
-- - `training_session_blocks`, `training_version_pictures`: a version's
--   blocks and pictures as rows, so that "used in" and rights can be checked.
-- - `training_pictures`: drawings and photos, stored by ID as profile
--   pictures are. `unused_since`: no version has it (yet); the worker
--   deletes it after a day.
-- The person columns are who wrote it, never credit outside the club.

CREATE TABLE public.training_items (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  kind text NOT NULL CONSTRAINT training_items_kind CHECK (kind IN ('exercise', 'session')),
  status text NOT NULL DEFAULT 'draft'
    CONSTRAINT training_items_status CHECK (status IN ('draft', 'club', 'archived')),
  shown_at timestamptz,
  current_version_id uuid NOT NULL,
  title text NOT NULL CONSTRAINT training_items_title CHECK (char_length(btrim(title)) BETWEEN 1 AND 120),
  language text NOT NULL CONSTRAINT training_items_language CHECK (language ~ '^[a-z]{2}$'),
  profile_key text CONSTRAINT training_items_profile CHECK (profile_key ~ '^[a-z][a-z0-9_]{1,39}$'),
  purpose text CONSTRAINT training_items_purpose CHECK (char_length(purpose) <= 2000),
  age_from smallint,
  age_to smallint,
  players_from smallint,
  players_to smallint,
  minutes smallint CONSTRAINT training_items_minutes CHECK (minutes BETWEEN 1 AND 600),
  tags text[] NOT NULL DEFAULT '{}',
  search text GENERATED ALWAYS AS (lower(title || ' ' || coalesce(purpose, ''))) STORED,
  created_by_person_id uuid REFERENCES public.people (id),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT training_items_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT training_items_shown CHECK (status <> 'club' OR shown_at IS NOT NULL),
  CONSTRAINT training_items_ages CHECK (age_from >= 0 AND age_to <= 120 AND age_from <= age_to),
  CONSTRAINT training_items_players
    CHECK (players_from >= 1 AND players_to <= 200 AND players_from <= players_to)
);
CREATE INDEX training_items_club_idx ON public.training_items (club_id, status, id);
CREATE INDEX training_items_created_by_idx ON public.training_items (created_by_person_id, club_id, id);
--> statement-breakpoint
CREATE TABLE public.training_item_versions (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  item_id uuid NOT NULL,
  number integer NOT NULL CONSTRAINT training_item_versions_number CHECK (number >= 1),
  content jsonb NOT NULL
    CONSTRAINT training_item_versions_content CHECK (jsonb_typeof(content) = 'object'),
  credits jsonb NOT NULL DEFAULT '[]'
    CONSTRAINT training_item_versions_credits CHECK (jsonb_typeof(credits) = 'array'),
  created_by_person_id uuid REFERENCES public.people (id),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT training_item_versions_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT training_item_versions_item_unique UNIQUE (item_id, id),
  CONSTRAINT training_item_versions_once UNIQUE (item_id, number),
  CONSTRAINT training_item_versions_item_fk FOREIGN KEY (club_id, item_id)
    REFERENCES public.training_items (club_id, id) ON DELETE CASCADE
);
CREATE INDEX training_item_versions_created_by_idx ON public.training_item_versions (created_by_person_id)
  WHERE created_by_person_id IS NOT NULL;
-- An item always has a version of its own: both are written in one transaction.
ALTER TABLE public.training_items ADD CONSTRAINT training_items_current_version_fk
  FOREIGN KEY (id, current_version_id) REFERENCES public.training_item_versions (item_id, id)
  DEFERRABLE INITIALLY DEFERRED;
--> statement-breakpoint
CREATE TABLE public.training_session_blocks (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  version_id uuid NOT NULL,
  sort_order smallint NOT NULL,
  minutes smallint NOT NULL CONSTRAINT training_session_blocks_minutes CHECK (minutes BETWEEN 1 AND 600),
  text text CONSTRAINT training_session_blocks_text CHECK (char_length(btrim(text)) BETWEEN 1 AND 2000),
  exercise_version_id uuid,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT training_session_blocks_order UNIQUE (version_id, sort_order),
  CONSTRAINT training_session_blocks_filled CHECK (exercise_version_id IS NOT NULL OR text IS NOT NULL),
  CONSTRAINT training_session_blocks_version_fk FOREIGN KEY (club_id, version_id)
    REFERENCES public.training_item_versions (club_id, id) ON DELETE CASCADE,
  CONSTRAINT training_session_blocks_exercise_fk FOREIGN KEY (club_id, exercise_version_id)
    REFERENCES public.training_item_versions (club_id, id)
);
CREATE INDEX training_session_blocks_exercise_idx ON public.training_session_blocks (exercise_version_id)
  WHERE exercise_version_id IS NOT NULL;
--> statement-breakpoint
CREATE TABLE public.training_pictures (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  status text NOT NULL DEFAULT 'uploading'
    CONSTRAINT training_pictures_status CHECK (status IN ('uploading', 'processing', 'ready', 'failed')),
  content_type text NOT NULL
    CONSTRAINT training_pictures_content_type CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp')),
  size integer NOT NULL CONSTRAINT training_pictures_size CHECK (size BETWEEN 1 AND 10485760),
  width integer,
  height integer,
  unused_since timestamptz DEFAULT now(),
  uploaded_by_person_id uuid REFERENCES public.people (id),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT training_pictures_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT training_pictures_ready CHECK (status <> 'ready' OR (width >= 1 AND height >= 1))
);
CREATE INDEX training_pictures_uploader_idx ON public.training_pictures (uploaded_by_person_id, created_at);
CREATE INDEX training_pictures_unused_idx ON public.training_pictures (club_id, unused_since)
  WHERE unused_since IS NOT NULL;
--> statement-breakpoint
CREATE TABLE public.training_version_pictures (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  version_id uuid NOT NULL,
  picture_id uuid NOT NULL,
  sort_order smallint NOT NULL,
  -- What the picture shows, for those who do not see it.
  alt text CONSTRAINT training_version_pictures_alt CHECK (char_length(btrim(alt)) BETWEEN 1 AND 300),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT training_version_pictures_order UNIQUE (version_id, sort_order),
  CONSTRAINT training_version_pictures_version_fk FOREIGN KEY (club_id, version_id)
    REFERENCES public.training_item_versions (club_id, id) ON DELETE CASCADE,
  CONSTRAINT training_version_pictures_picture_fk FOREIGN KEY (club_id, picture_id)
    REFERENCES public.training_pictures (club_id, id)
);
CREATE INDEX training_version_pictures_picture_idx ON public.training_version_pictures (picture_id);
--> statement-breakpoint
SELECT app.enable_tenant_rls('public.training_items'), app.enable_updated_at('public.training_items'),
  history.enable_history('public.training_items');
SELECT app.enable_tenant_rls('public.training_item_versions'),
  app.enable_updated_at('public.training_item_versions'), history.enable_history('public.training_item_versions');
SELECT app.enable_tenant_rls('public.training_session_blocks'),
  app.enable_updated_at('public.training_session_blocks'), history.enable_history('public.training_session_blocks');
SELECT app.enable_tenant_rls('public.training_pictures'), app.enable_updated_at('public.training_pictures'),
  history.enable_history('public.training_pictures');
SELECT app.enable_tenant_rls('public.training_version_pictures'),
  app.enable_updated_at('public.training_version_pictures'),
  history.enable_history('public.training_version_pictures');

-- Versions are append only. Who wrote one can change (duplicate people merged,
-- an erasure); what it says cannot. An unused draft goes with its versions
-- through the item's cascade.
REVOKE UPDATE, DELETE ON public.training_item_versions, public.training_session_blocks,
  public.training_version_pictures FROM laganda_app, laganda_operator;
GRANT UPDATE (created_by_person_id) ON public.training_item_versions TO laganda_app;
