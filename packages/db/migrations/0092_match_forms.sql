-- Forms of a sport and their rules (P3.24 part A, ADR 0073 decisions 6 and 7).
-- - `match_formats.form`: what a form says beyond a format (ways to play it,
--   court and net, rotation), as the shared schema has it. Empty for every
--   format from before.
-- - Two more drawings of a court: badminton and beach volleyball.
-- - `group_match_formats`: the forms a group plays, in order; the first is
--   suggested at a match. References to shipped forms (key) and the club's
--   own (id); one that is gone is left out when it is read.
-- - `match_rule_notes`: a club's own words on a form's rule card.

ALTER TABLE public.match_formats
  ADD COLUMN form jsonb NOT NULL DEFAULT '{}'
    CONSTRAINT match_formats_form CHECK (jsonb_typeof(form) = 'object'),
  DROP CONSTRAINT match_formats_pitch,
  ADD CONSTRAINT match_formats_pitch CHECK (pitch IN ('football', 'floorball', 'handball',
    'ice_hockey', 'basketball', 'volleyball', 'badminton', 'beach_volleyball', 'plain'));
--> statement-breakpoint

CREATE TABLE public.group_match_formats (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  group_id uuid NOT NULL,
  formats jsonb NOT NULL
    CONSTRAINT group_match_formats_formats CHECK (jsonb_typeof(formats) = 'array'),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT group_match_formats_once UNIQUE (club_id, group_id),
  CONSTRAINT group_match_formats_group_fk FOREIGN KEY (club_id, group_id)
    REFERENCES public.groups (club_id, id) ON DELETE CASCADE
);
CREATE TABLE public.match_rule_notes (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  -- A shipped form's key, or the ID of one of the club's own.
  format text NOT NULL CONSTRAINT match_rule_notes_format CHECK (char_length(format) BETWEEN 1 AND 60),
  text text NOT NULL CONSTRAINT match_rule_notes_text CHECK (char_length(btrim(text)) BETWEEN 1 AND 2000),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT match_rule_notes_once UNIQUE (club_id, format)
);
--> statement-breakpoint

SELECT app.enable_tenant_rls('public.group_match_formats'),
  app.enable_updated_at('public.group_match_formats'),
  history.enable_history('public.group_match_formats');
SELECT app.enable_tenant_rls('public.match_rule_notes'),
  app.enable_updated_at('public.match_rule_notes'),
  history.enable_history('public.match_rule_notes');
