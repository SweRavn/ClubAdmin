-- Training content for everyone, reports of it, and what operators hide
-- (P3.13 part D, ADR 0078).
-- - `shared_training_items.slug`: the public page's address, given the first
--   time the item is shared with everyone and kept after that.
-- - `hidden_*`: why an operator has hidden the item, for the club that shared
--   it; `hidden_from` is the status it goes back to.
-- - `shared_content_reports` (global): what someone reports, with or without
--   an account. No person's ID is stored; an email address only when the
--   reporter wants an answer, and only until it is sent. Read by operators
--   alone; deleted 12 months after the decision.

ALTER TABLE public.shared_training_items
  ADD COLUMN slug text CONSTRAINT shared_training_items_slug_unique UNIQUE
    CONSTRAINT shared_training_items_slug
      CHECK (char_length(slug) <= 100 AND slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  ADD COLUMN hidden_at timestamptz,
  ADD COLUMN hidden_from text CONSTRAINT shared_training_items_hidden_from
    CHECK (hidden_from IN ('listed', 'withdrawn')),
  ADD COLUMN hidden_ground text CONSTRAINT shared_training_items_hidden_ground
    CHECK (hidden_ground IN ('people', 'copyright', 'offensive', 'dangerous', 'other')),
  ADD COLUMN hidden_reason text CONSTRAINT shared_training_items_hidden_reason
    CHECK (char_length(btrim(hidden_reason)) BETWEEN 1 AND 1000),
  ADD CONSTRAINT shared_training_items_public_slug CHECK (reach <> 'public' OR slug IS NOT NULL) NOT VALID,
  ADD CONSTRAINT shared_training_items_hidden
    CHECK (num_nonnulls(hidden_at, hidden_from, hidden_ground, hidden_reason)
      = CASE WHEN status = 'hidden' THEN 4 ELSE 0 END) NOT VALID;
ALTER TABLE public.shared_training_items VALIDATE CONSTRAINT shared_training_items_public_slug;
ALTER TABLE public.shared_training_items VALIDATE CONSTRAINT shared_training_items_hidden;
-- The public list, the newest first.
CREATE INDEX shared_training_items_public_idx ON public.shared_training_items (id)
  WHERE status = 'listed' AND reach = 'public';
--> statement-breakpoint

-- What is shared with everyone is read without an account. As for those
-- signed in (0121): what was withdrawn stays readable under a Creative
-- Commons licence, for the sessions that have it; what is hidden does not.
ALTER POLICY shared_training_items_read ON public.shared_training_items
  USING (app.can_read_shared_training(status, 'any', publisher_club_id)
    OR (reach = 'public' AND status <> 'hidden'));
ALTER POLICY shared_training_versions_read ON public.shared_training_versions
  USING ((SELECT app.can_read_shared_training(i.status, shared_training_versions.licence, i.publisher_club_id)
      OR (i.reach = 'public' AND (i.status = 'listed'
        OR (i.status = 'withdrawn' AND shared_training_versions.licence <> 'view-only')))
    FROM public.shared_training_items i WHERE i.id = shared_training_versions.item_id));
--> statement-breakpoint

CREATE TABLE public.shared_content_reports (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  shared_item_id uuid NOT NULL REFERENCES public.shared_training_items (id),
  reason text NOT NULL CONSTRAINT shared_content_reports_reason
    CHECK (reason IN ('people', 'copyright', 'offensive', 'dangerous', 'other')),
  text text CONSTRAINT shared_content_reports_text CHECK (char_length(text) <= 1000),
  -- For the answer; emptied when it is sent.
  email text CONSTRAINT shared_content_reports_email CHECK (char_length(email) <= 254),
  -- The language of the answer.
  locale text NOT NULL CONSTRAINT shared_content_reports_locale CHECK (locale ~ '^[a-z]{2}$'),
  status text NOT NULL DEFAULT 'open'
    CONSTRAINT shared_content_reports_status CHECK (status IN ('open', 'decided')),
  decision text CONSTRAINT shared_content_reports_decision
    CHECK (decision IN ('hide', 'keep', 'restore')),
  decision_reason text CONSTRAINT shared_content_reports_decision_reason
    CHECK (char_length(btrim(decision_reason)) BETWEEN 1 AND 1000),
  decided_at timestamptz,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT shared_content_reports_other CHECK (reason <> 'other' OR text IS NOT NULL),
  CONSTRAINT shared_content_reports_decided
    CHECK (num_nonnulls(decision, decision_reason, decided_at)
      = CASE WHEN status = 'decided' THEN 3 ELSE 0 END)
);
-- An item's open reports, and the queue: open ones the oldest first, decided ones the newest first.
CREATE INDEX shared_content_reports_item_idx ON public.shared_content_reports (shared_item_id, status);
CREATE INDEX shared_content_reports_queue_idx ON public.shared_content_reports (status, id);
CREATE INDEX shared_content_reports_decided_idx ON public.shared_content_reports (decided_at)
  WHERE decided_at IS NOT NULL;
--> statement-breakpoint
ALTER TABLE public.shared_content_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shared_content_reports FORCE ROW LEVEL SECURITY;
CREATE POLICY shared_content_reports_read ON public.shared_content_reports FOR SELECT
  USING (app.is_system() OR app.is_platform_operator());
-- Written for whoever reports, who may have no account and never reads it again.
CREATE POLICY shared_content_reports_insert ON public.shared_content_reports FOR INSERT
  WITH CHECK (app.is_system() AND status = 'open');
CREATE POLICY shared_content_reports_update ON public.shared_content_reports FOR UPDATE
  USING (app.is_system() OR app.is_platform_operator())
  WITH CHECK (app.is_system() OR app.is_platform_operator());
CREATE POLICY shared_content_reports_delete ON public.shared_content_reports FOR DELETE
  USING (app.is_system());
REVOKE DELETE ON public.shared_content_reports FROM laganda_operator;
SELECT app.enable_updated_at('public.shared_content_reports');
