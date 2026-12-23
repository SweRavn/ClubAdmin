-- Repertoire (P3.23 part B, ADR 0073): what a choir or an orchestra plays,
-- its sheet music and the order at a concert.
-- - `repertoire_works`: a group's works. The groups below it use them too, so
--   a section holds what its choirs share. Archived, not deleted: an earlier
--   concert keeps its order.
-- - `repertoire_work_documents`: the sheet music, documents in the archive
--   (ADR 0049), which decides who reads them.
-- - `activity_works`: an activity's works in order. No people in any of them.

CREATE TABLE public.repertoire_works (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  group_id uuid NOT NULL,
  title text NOT NULL CONSTRAINT repertoire_works_title CHECK (char_length(btrim(title)) BETWEEN 1 AND 120),
  composer text CONSTRAINT repertoire_works_composer CHECK (char_length(btrim(composer)) BETWEEN 1 AND 120),
  arranger text CONSTRAINT repertoire_works_arranger CHECK (char_length(btrim(arranger)) BETWEEN 1 AND 120),
  minutes smallint CONSTRAINT repertoire_works_minutes CHECK (minutes BETWEEN 1 AND 600),
  notes text CONSTRAINT repertoire_works_notes CHECK (char_length(notes) BETWEEN 1 AND 1000),
  archived_at timestamptz,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT repertoire_works_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT repertoire_works_group_fk FOREIGN KEY (club_id, group_id) REFERENCES public.groups (club_id, id)
);
CREATE INDEX repertoire_works_group_idx ON public.repertoire_works (group_id, id) WHERE archived_at IS NULL;
--> statement-breakpoint
CREATE TABLE public.repertoire_work_documents (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  work_id uuid NOT NULL,
  document_id uuid NOT NULL REFERENCES public.documents (id) ON DELETE CASCADE,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT repertoire_work_documents_unique UNIQUE (work_id, document_id),
  CONSTRAINT repertoire_work_documents_work_fk FOREIGN KEY (club_id, work_id)
    REFERENCES public.repertoire_works (club_id, id) ON DELETE CASCADE
);
CREATE INDEX repertoire_work_documents_document_idx ON public.repertoire_work_documents (document_id);
--> statement-breakpoint
CREATE TABLE public.activity_works (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  activity_id uuid NOT NULL REFERENCES public.activities (id) ON DELETE CASCADE,
  work_id uuid NOT NULL,
  sort_order smallint NOT NULL,
  note text CONSTRAINT activity_works_note CHECK (char_length(btrim(note)) BETWEEN 1 AND 200),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT activity_works_work_fk FOREIGN KEY (club_id, work_id)
    REFERENCES public.repertoire_works (club_id, id)
);
CREATE INDEX activity_works_activity_idx ON public.activity_works (activity_id, sort_order);
CREATE INDEX activity_works_work_idx ON public.activity_works (work_id);
--> statement-breakpoint
SELECT app.enable_tenant_rls('public.repertoire_works'), app.enable_updated_at('public.repertoire_works'),
  history.enable_history('public.repertoire_works');
SELECT app.enable_tenant_rls('public.repertoire_work_documents'),
  app.enable_updated_at('public.repertoire_work_documents'), history.enable_history('public.repertoire_work_documents');
SELECT app.enable_tenant_rls('public.activity_works'), app.enable_updated_at('public.activity_works'),
  history.enable_history('public.activity_works');
REVOKE DELETE ON public.repertoire_works FROM laganda_app, laganda_operator;
