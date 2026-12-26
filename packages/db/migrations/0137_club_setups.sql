-- The guide a new club is taken through (ADR 0087): which steps its
-- administrators have been through, together, and whether they are done with
-- it. A club without a row (made before the guide) is not asked; its
-- administrators can still open the guide. No people and no settings: what
-- a step changes is stored where the setting lives.

CREATE TABLE public.club_setups (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  steps_done text[] DEFAULT '{}' NOT NULL,
  state text DEFAULT 'open' NOT NULL
    CONSTRAINT club_setups_state CHECK (state IN ('open', 'finished', 'dismissed')),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT club_setups_club UNIQUE (club_id),
  -- The steps themselves are in packages/shared (CLUB_SETUP_STEPS).
  CONSTRAINT club_setups_steps CHECK (cardinality(steps_done) <= 30)
);
--> statement-breakpoint
SELECT app.enable_tenant_rls('public.club_setups'),
  app.enable_updated_at('public.club_setups'), history.enable_history('public.club_setups');
