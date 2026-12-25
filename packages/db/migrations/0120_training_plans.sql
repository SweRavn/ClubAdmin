-- Training plans on activities and series (P3.13 part B, ADR 0078): what a
-- leader has chosen from the training library for one session, or for a
-- series from a date on.
-- - A row points at a version, which never changes: a newer one is used when
--   a leader chooses it. Several rows are read in `sort_order`.
-- - An activity shows its own rows, otherwise its series' rows with the
--   latest `from_date` on or before its day.
-- - A row without a version says "no plan" (this time, or from this date),
--   so that an activity can differ from its series.
-- - Deleted with the activity or the series. `ActivityHooks.seriesSplitInTx`
--   brings a series' plans along when "this and following" makes a new one.
-- No people: who changed a plan is in the audit log.

CREATE TABLE public.activity_training_plans (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  activity_id uuid NOT NULL REFERENCES public.activities (id) ON DELETE CASCADE,
  sort_order smallint NOT NULL,
  version_id uuid,
  note text CONSTRAINT activity_training_plans_note CHECK (char_length(btrim(note)) BETWEEN 1 AND 500),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT activity_training_plans_order UNIQUE (activity_id, sort_order),
  CONSTRAINT activity_training_plans_none CHECK (version_id IS NOT NULL OR (sort_order = 0 AND note IS NULL)),
  CONSTRAINT activity_training_plans_version_fk FOREIGN KEY (club_id, version_id)
    REFERENCES public.training_item_versions (club_id, id)
);
CREATE INDEX activity_training_plans_version_idx ON public.activity_training_plans (version_id)
  WHERE version_id IS NOT NULL;
--> statement-breakpoint
CREATE TABLE public.series_training_plans (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  series_id uuid NOT NULL REFERENCES public.activity_series (id) ON DELETE CASCADE,
  from_date date NOT NULL,
  sort_order smallint NOT NULL,
  version_id uuid,
  note text CONSTRAINT series_training_plans_note CHECK (char_length(btrim(note)) BETWEEN 1 AND 500),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT series_training_plans_order UNIQUE (series_id, from_date, sort_order),
  CONSTRAINT series_training_plans_none CHECK (version_id IS NOT NULL OR (sort_order = 0 AND note IS NULL)),
  CONSTRAINT series_training_plans_version_fk FOREIGN KEY (club_id, version_id)
    REFERENCES public.training_item_versions (club_id, id)
);
CREATE INDEX series_training_plans_version_idx ON public.series_training_plans (version_id)
  WHERE version_id IS NOT NULL;
--> statement-breakpoint
SELECT app.enable_tenant_rls('public.activity_training_plans'),
  app.enable_updated_at('public.activity_training_plans'), history.enable_history('public.activity_training_plans');
SELECT app.enable_tenant_rls('public.series_training_plans'),
  app.enable_updated_at('public.series_training_plans'), history.enable_history('public.series_training_plans');
