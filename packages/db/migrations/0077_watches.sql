-- Watches (P3.19 part A): a club follows the news of its federations and
-- other sources without visiting their websites.
-- - `watch_sources` (global): a feed URL (RSS or Atom) or a news-source
--   plugin's source (ADR 0051, sites without a feed); the catalogue per
--   country pack (loaded at the API's start, `catalogue_key`), sources a
--   club added (`added_by_club_id`; a URL already known is reused), and
--   the fetch state: status, failures and backoff, ETag/Last-Modified, the
--   next fetch. `followers` counts the clubs following it (kept by a
--   trigger on the subscriptions), so the fetch job and the operators'
--   list need no club's data. Read by everyone signed in for the
--   catalogue, by a club for the sources it added or follows, by the
--   system and operators; written only by the system and operators (a
--   club's feed through app.watch_feed_source).
-- - `watch_items` (global): one row per item and source (unique guid),
--   only the title, link, publication time, a short plain summary and the
--   categories, never the article. Public news of organisations, readable
--   by everyone signed in; written by the system; deleted after a year.
--   No record history (history-exclusions.ts).
-- - `club_watch_subscriptions`: which sources a club follows, with up to
--   ten keywords (an item matches when its title, summary or categories
--   contain one, ignoring case; none: every item).
-- - `club_watch_item_states`: an item read, handled or forwarded as an
--   announcement draft (ADR 0053) in the club.
-- - Permissions club.watches.read (the board, communications) and
--   club.watches.manage (club manager, chair, secretary, communications).

CREATE TABLE public.watch_sources (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  kind text NOT NULL CONSTRAINT watch_sources_kind CHECK (kind IN ('feed', 'plugin')),
  -- The feed's URL; for a plugin source the page its items come from.
  url text NOT NULL CONSTRAINT watch_sources_url CHECK (url ~ '^https://' AND char_length(url) <= 2000),
  plugin_key text CONSTRAINT watch_sources_plugin_key CHECK (char_length(plugin_key) <= 100),
  plugin_source text CONSTRAINT watch_sources_plugin_source CHECK (char_length(plugin_source) <= 40),
  -- The country pack's key of a catalogue entry (e.g. se.rf).
  catalogue_key text CONSTRAINT watch_sources_catalogue_key
    CHECK (catalogue_key ~ '^[a-z0-9]+(\.[a-z0-9-]+){1,3}$' AND char_length(catalogue_key) <= 100),
  -- Null: any country.
  country text CONSTRAINT watch_sources_country CHECK (country ~ '^[A-Z]{2}$'),
  catalogue boolean NOT NULL DEFAULT false,
  added_by_club_id uuid REFERENCES public.clubs (id),
  -- The catalogue's name in sv, en and nb; a club's feed is named by its own title.
  name jsonb CONSTRAINT watch_sources_name CHECK (name ?& ARRAY['sv', 'en', 'nb']),
  title text CONSTRAINT watch_sources_title CHECK (char_length(title) <= 300),
  status text NOT NULL DEFAULT 'active' CONSTRAINT watch_sources_status
    CHECK (status IN ('active', 'failing', 'dead', 'disabled')),
  failures integer NOT NULL DEFAULT 0 CONSTRAINT watch_sources_failures CHECK (failures >= 0),
  -- The last failure's code (e.g. timeout, bad_status, parse), for operators.
  last_error text CONSTRAINT watch_sources_last_error CHECK (char_length(last_error) <= 40),
  followers integer NOT NULL DEFAULT 0 CONSTRAINT watch_sources_followers CHECK (followers >= 0),
  last_fetched_at timestamptz,
  last_success_at timestamptz,
  next_fetch_at timestamptz NOT NULL DEFAULT now(),
  etag text CONSTRAINT watch_sources_etag CHECK (char_length(etag) <= 500),
  last_modified text CONSTRAINT watch_sources_last_modified CHECK (char_length(last_modified) <= 100),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT watch_sources_kind_fields CHECK (
    (kind = 'feed' AND plugin_key IS NULL AND plugin_source IS NULL)
    OR (kind = 'plugin' AND plugin_key IS NOT NULL AND plugin_source IS NOT NULL AND catalogue)),
  CONSTRAINT watch_sources_origin CHECK (
    (catalogue AND added_by_club_id IS NULL AND name IS NOT NULL)
    OR (NOT catalogue AND added_by_club_id IS NOT NULL))
);
-- A URL is fetched once for every club following it.
CREATE UNIQUE INDEX watch_sources_feed_url_key ON public.watch_sources (url) WHERE kind = 'feed';
CREATE UNIQUE INDEX watch_sources_plugin_key_key ON public.watch_sources (plugin_key, plugin_source)
  WHERE kind = 'plugin';
CREATE UNIQUE INDEX watch_sources_catalogue_key_key ON public.watch_sources (catalogue_key)
  WHERE catalogue_key IS NOT NULL;
-- The fetch job: sources due that someone follows.
CREATE INDEX watch_sources_due_idx ON public.watch_sources (next_fetch_at)
  WHERE status <> 'disabled' AND followers > 0;
-- A country's catalogue.
CREATE INDEX watch_sources_catalogue_idx ON public.watch_sources (country, id) WHERE catalogue;
CREATE INDEX watch_sources_added_by_idx ON public.watch_sources (added_by_club_id)
  WHERE added_by_club_id IS NOT NULL;
-- Retention: clubs' sources nobody follows any more.
CREATE INDEX watch_sources_unfollowed_idx ON public.watch_sources (updated_at)
  WHERE NOT catalogue AND followers = 0;
--> statement-breakpoint

CREATE TABLE public.watch_items (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  source_id uuid NOT NULL REFERENCES public.watch_sources (id) ON DELETE CASCADE,
  -- The feed's guid (or link); a plugin's stable key.
  guid text NOT NULL CONSTRAINT watch_items_guid CHECK (char_length(guid) BETWEEN 1 AND 500),
  title text NOT NULL CONSTRAINT watch_items_title CHECK (char_length(title) BETWEEN 1 AND 300),
  link text CONSTRAINT watch_items_link CHECK (link ~ '^https?://' AND char_length(link) <= 2000),
  published_at timestamptz,
  -- The inbox's order: the publication time, never later than when it was
  -- fetched (a feed dating items in the future cannot keep them on top).
  sort_at timestamptz NOT NULL,
  -- Plain text, HTML removed, at most 500 characters.
  summary text CONSTRAINT watch_items_summary CHECK (char_length(summary) <= 500),
  categories text[] NOT NULL DEFAULT '{}' CONSTRAINT watch_items_categories
    CHECK (cardinality(categories) <= 10),
  fetched_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT watch_items_guid_unique UNIQUE (source_id, guid)
);
-- The inbox: a source's items newest first (keyset on sort_at, id).
CREATE INDEX watch_items_source_idx ON public.watch_items (source_id, sort_at DESC, id DESC);
-- Retention: items older than a year.
CREATE INDEX watch_items_fetched_idx ON public.watch_items (fetched_at);
--> statement-breakpoint

CREATE TABLE public.club_watch_subscriptions (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  source_id uuid NOT NULL REFERENCES public.watch_sources (id),
  -- Up to ten, each at most 40 characters (checked by the API's schema).
  keywords text[] NOT NULL DEFAULT '{}' CONSTRAINT club_watch_subscriptions_keywords
    CHECK (cardinality(keywords) <= 10 AND char_length(array_to_string(keywords, '')) <= 400),
  created_by_person_id uuid REFERENCES public.people (id),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT club_watch_subscriptions_source_unique UNIQUE (club_id, source_id)
);
-- The fetch job: the clubs following a source.
CREATE INDEX club_watch_subscriptions_source_idx ON public.club_watch_subscriptions (source_id);
CREATE INDEX club_watch_subscriptions_created_by_idx ON public.club_watch_subscriptions (created_by_person_id)
  WHERE created_by_person_id IS NOT NULL;
--> statement-breakpoint

CREATE TABLE public.club_watch_item_states (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  item_id uuid NOT NULL REFERENCES public.watch_items (id) ON DELETE CASCADE,
  read_at timestamptz,
  read_by_person_id uuid REFERENCES public.people (id),
  handled_at timestamptz,
  handled_by_person_id uuid REFERENCES public.people (id),
  -- The announcement draft it was forwarded as (ADR 0053).
  forwarded_announcement_id uuid REFERENCES public.announcements (id) ON DELETE SET NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT club_watch_item_states_item_unique UNIQUE (club_id, item_id)
);
CREATE INDEX club_watch_item_states_item_idx ON public.club_watch_item_states (item_id);
CREATE INDEX club_watch_item_states_read_by_idx ON public.club_watch_item_states (read_by_person_id)
  WHERE read_by_person_id IS NOT NULL;
CREATE INDEX club_watch_item_states_handled_by_idx ON public.club_watch_item_states (handled_by_person_id)
  WHERE handled_by_person_id IS NOT NULL;
CREATE INDEX club_watch_item_states_announcement_idx ON public.club_watch_item_states (forwarded_announcement_id)
  WHERE forwarded_announcement_id IS NOT NULL;
--> statement-breakpoint

-- Sources (ADR 0023): the catalogue for everyone signed in; a club's own
-- and followed sources for that club; everything for operators and the
-- system. Not forced: the SECURITY DEFINER helpers below (owned by the
-- migration role) keep `followers` and add a club's feed. The helpers are
-- scalar subqueries, evaluated once per statement (not per row: lists of
-- sources and items stay at the cost of their index scans).
ALTER TABLE public.watch_sources ENABLE ROW LEVEL SECURITY;
CREATE POLICY watch_sources_read ON public.watch_sources FOR SELECT
  USING ((SELECT app.is_system()) OR (SELECT app.is_platform_operator())
    OR ((SELECT app.current_person_id()) IS NOT NULL
        AND (catalogue OR added_by_club_id = (SELECT app.current_club_id())
             OR EXISTS (SELECT 1 FROM public.club_watch_subscriptions s
                        WHERE s.club_id = (SELECT app.current_club_id())
                          AND s.source_id = watch_sources.id))));
CREATE POLICY watch_sources_insert ON public.watch_sources FOR INSERT
  WITH CHECK ((SELECT app.is_system()) OR (SELECT app.is_platform_operator()));
CREATE POLICY watch_sources_update ON public.watch_sources FOR UPDATE
  USING ((SELECT app.is_system()) OR (SELECT app.is_platform_operator()))
  WITH CHECK ((SELECT app.is_system()) OR (SELECT app.is_platform_operator()));
CREATE POLICY watch_sources_delete ON public.watch_sources FOR DELETE USING (app.is_system());
SELECT app.enable_updated_at('public.watch_sources');
--> statement-breakpoint

-- Items are public news of organisations (titles, links and the sources'
-- own short summaries), the same for every club: readable by everyone
-- signed in, which keeps the inbox's query on the club's subscriptions and
-- the item index without a per-row policy lookup. Written by the system.
ALTER TABLE public.watch_items ENABLE ROW LEVEL SECURITY;
CREATE POLICY watch_items_read ON public.watch_items FOR SELECT
  USING ((SELECT app.is_system()) OR (SELECT app.is_platform_operator())
    OR (SELECT app.current_person_id()) IS NOT NULL);
CREATE POLICY watch_items_write ON public.watch_items FOR ALL
  USING (app.is_system()) WITH CHECK (app.is_system());
SELECT app.enable_updated_at('public.watch_items');
--> statement-breakpoint

SELECT app.enable_tenant_rls('public.club_watch_subscriptions'),
  app.enable_updated_at('public.club_watch_subscriptions'),
  history.enable_history('public.club_watch_subscriptions');
SELECT app.enable_tenant_rls('public.club_watch_item_states'),
  app.enable_updated_at('public.club_watch_item_states'),
  history.enable_history('public.club_watch_item_states');
-- The fetch job finds the clubs following a source (and their keywords)
-- to raise watch.item.new for each; retention looks for unfollowed sources.
CREATE POLICY system_read ON public.club_watch_subscriptions FOR SELECT USING (app.is_system());
--> statement-breakpoint

-- `followers` follows the subscriptions; a source nobody followed is due at once.
CREATE FUNCTION app.watch_followers_changed() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE public.watch_sources
    SET followers = followers + 1,
      next_fetch_at = CASE WHEN followers = 0 THEN least(next_fetch_at, now()) ELSE next_fetch_at END
    WHERE id = NEW.source_id;
  ELSIF TG_OP = 'DELETE' THEN
    UPDATE public.watch_sources SET followers = greatest(followers - 1, 0) WHERE id = OLD.source_id;
  END IF;
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION app.watch_followers_changed() FROM PUBLIC;
CREATE TRIGGER watch_followers AFTER INSERT OR DELETE ON public.club_watch_subscriptions
  FOR EACH ROW EXECUTE FUNCTION app.watch_followers_changed();
--> statement-breakpoint

-- A club adds a feed by its URL: the source already known for the URL (any
-- club's or the catalogue's), else a new one added by the club. Only in a
-- club's transaction with a person; the API checks the URL first (https,
-- port 443, at most 500 characters).
CREATE FUNCTION app.watch_feed_source(p_url text) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_club uuid := app.current_club_id();
  v_id uuid;
BEGIN
  IF v_club IS NULL OR app.current_person_id() IS NULL OR char_length(p_url) > 500 THEN
    RAISE EXCEPTION 'watch_feed_source: a club, a person and a URL' USING ERRCODE = '42501';
  END IF;
  SELECT id INTO v_id FROM public.watch_sources WHERE kind = 'feed' AND url = p_url;
  IF v_id IS NULL THEN
    INSERT INTO public.watch_sources (kind, url, added_by_club_id)
    VALUES ('feed', p_url, v_club)
    ON CONFLICT (url) WHERE kind = 'feed' DO NOTHING
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN
      SELECT id INTO v_id FROM public.watch_sources WHERE kind = 'feed' AND url = p_url;
    END IF;
  END IF;
  RETURN v_id;
END
$$;
REVOKE ALL ON FUNCTION app.watch_feed_source(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.watch_feed_source(text) TO clubadmin_app;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION app.builtin_role_template()
  RETURNS TABLE (template_key text, scope text, permission text)
  LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT * FROM (VALUES
    ('club_manager', 'club', 'club.settings.update'),
    ('club_manager', 'club', 'club.programmes.manage'),
    ('club_manager', 'club', 'club.people.pictures.remove'),
    ('club_manager', 'club', 'club.sizes.read'),
    ('club_manager', 'club', 'club.roles.manage'),
    ('club_manager', 'club', 'club.roles.read'),
    ('club_manager', 'club', 'club.people.protected'),
    ('club_manager', 'club', 'club.people.contact.edit'),
    ('club_manager', 'club', 'club.members.read'),
    ('club_manager', 'club', 'club.join_requests.manage'),
    ('club_manager', 'club', 'club.invitations.manage'),
    ('club_manager', 'club', 'club.waitlists.read'),
    ('club_manager', 'club', 'club.groups.archived.read'),
    ('club_manager', 'club', 'club.groups.create'),
    ('club_manager', 'club', 'group.update'),
    ('club_manager', 'club', 'group.owners.manage'),
    ('club_manager', 'club', 'group.members.read'),
    ('club_manager', 'club', 'group.members.manage'),
    ('club_manager', 'club', 'group.waitlist.manage'),
    ('club_manager', 'club', 'group.activities.read'),
    ('club_manager', 'club', 'group.activities.manage'),
    ('club_manager', 'club', 'club.activities.read'),
    ('club_manager', 'club', 'club.locations.manage'),
    ('club_manager', 'club', 'club.locations.create'),
    ('club_manager', 'club', 'club.events.create'),
    ('club_manager', 'club', 'event.read'),
    ('club_manager', 'club', 'event.manage'),
    ('club_manager', 'club', 'person.protection.set'),
    ('club_manager', 'club', 'person.merge'),
    ('club_manager', 'club', 'club.guardianships.end'),
    ('club_manager', 'club', 'club.history.read'),
    ('club_manager', 'club', 'club.audit.read'),
    ('club_manager', 'club', 'group.history.read'),
    ('club_manager', 'club', 'activity.history.read'),
    ('club_manager', 'club', 'event.history.read'),
    ('club_manager', 'club', 'club.profile_views.read'),
    ('club_manager', 'club', 'club.profile_views.configure'),
    ('club_manager', 'club', 'billing.subscription.read'),
    ('club_manager', 'club', 'billing.subscription.change'),
    ('club_manager', 'club', 'billing.account.manage'),
    ('club_manager', 'club', 'billing.invoices.read'),
    ('club_manager', 'club', 'club.channels.create'),
    ('club_manager', 'club', 'club.documents.manage'),
    ('club_manager', 'club', 'club.announcements.send'),
    ('club_manager', 'club', 'club.carpools.manage'),
    ('club_manager', 'club', 'club.duties.manage'),
    ('club_manager', 'club', 'club.duty_types.manage'),
    ('club_manager', 'club', 'club.plugins.manage'),
    ('club_manager', 'club', 'club.grants.read'),
    ('club_manager', 'club', 'club.background_checks.manage'),
    ('registrar', 'club', 'club.people.details'),
    ('registrar', 'club', 'club.people.contact.edit'),
    ('registrar', 'club', 'club.people.pictures.remove'),
    ('registrar', 'club', 'club.people.protected'),
    ('registrar', 'club', 'club.members.read'),
    ('registrar', 'club', 'club.members.manage'),
    ('registrar', 'club', 'club.members.export'),
    ('registrar', 'club', 'club.members.add'),
    ('registrar', 'club', 'club.members.import'),
    ('registrar', 'club', 'club.join_requests.manage'),
    ('registrar', 'club', 'club.invitations.manage'),
    ('registrar', 'club', 'club.guardians.manage'),
    ('registrar', 'club', 'club.waitlists.read'),
    ('registrar', 'club', 'club.groups.archived.read'),
    ('registrar', 'club', 'club.activities.read'),
    ('registrar', 'club', 'group.members.read'),
    ('registrar', 'club', 'group.activities.read'),
    ('registrar', 'club', 'group.attendance.read'),
    ('registrar', 'club', 'activity.attendance.manage'),
    ('registrar', 'club', 'event.read'),
    ('registrar', 'club', 'event.registrations.read'),
    ('registrar', 'club', 'person.own_login.invite'),
    ('registrar', 'club', 'person.consents.read'),
    ('registrar', 'club', 'person.consents.manage'),
    ('registrar', 'club', 'group.consents.read'),
    ('registrar', 'club', 'person.history.read'),
    ('registrar', 'club', 'group.history.read'),
    ('registrar', 'club', 'activity.history.read'),
    ('registrar', 'club', 'event.history.read'),
    ('registrar', 'club', 'club.members.routine'),
    ('registrar', 'club', 'club.roles.read'),
    ('registrar', 'club', 'club.grants.read'),
    ('registrar', 'club', 'club.grants.report'),
    ('registrar', 'club', 'club.background_checks.manage'),
    ('registrar', 'club', 'club.background_checks.verify'),
    ('chair', 'club', 'club.members.read'),
    ('chair', 'club', 'club.activities.read'),
    ('chair', 'club', 'club.events.create'),
    ('chair', 'club', 'club.managers.claim'),
    ('chair', 'club', 'club.roles.read'),
    ('chair', 'club', 'club.channels.create'),
    ('chair', 'club', 'club.announcements.send'),
    ('chair', 'club', 'club.governing_documents.manage'),
    ('chair', 'club', 'club.governing_documents.adopt'),
    ('vice_chair', 'club', 'club.members.read'),
    ('vice_chair', 'club', 'club.activities.read'),
    ('vice_chair', 'club', 'club.events.create'),
    ('treasurer', 'club', 'club.members.read'),
    ('treasurer', 'club', 'club.activities.read'),
    ('treasurer', 'club', 'club.events.create'),
    ('treasurer', 'club', 'billing.subscription.read'),
    ('treasurer', 'club', 'billing.account.manage'),
    ('treasurer', 'club', 'billing.invoices.read'),
    ('treasurer', 'club', 'club.carpools.manage'),
    ('treasurer', 'club', 'club.expenses.attest'),
    ('treasurer', 'club', 'club.grants.read'),
    ('treasurer', 'club', 'club.grants.report'),
    ('secretary', 'club', 'club.members.read'),
    ('secretary', 'club', 'club.activities.read'),
    ('secretary', 'club', 'club.events.create'),
    ('secretary', 'club', 'club.documents.manage'),
    ('secretary', 'club', 'club.announcements.send'),
    ('secretary', 'club', 'club.governing_documents.manage'),
    ('secretary', 'club', 'club.governing_documents.adopt'),
    ('board_member', 'club', 'club.members.read'),
    ('board_member', 'club', 'club.activities.read'),
    ('board_member', 'club', 'club.events.create'),
    ('deputy_board_member', 'club', 'club.members.read'),
    ('deputy_board_member', 'club', 'club.activities.read'),
    ('deputy_board_member', 'club', 'club.events.create'),
    ('nomination_committee', 'club', NULL),
    ('safeguarding_officer', 'club', 'club.safeguarding.handle'),
    ('safeguarding_officer', 'club', 'club.background_checks.verify'),
    ('communications', 'club', 'club.announcements.send'),
    ('staff', 'club', NULL),
    ('member', 'group', 'group.participate'),
    ('member', 'group', 'group.channels.create'),
    ('head_coach', 'group', 'group.lead'),
    ('head_coach', 'group', 'group.people.details'),
    ('head_coach', 'group', 'person.consents.read'),
    ('head_coach', 'group', 'group.consents.read'),
    ('head_coach', 'group', 'group.activities.manage'),
    ('head_coach', 'group', 'activity.responses.read'),
    ('head_coach', 'group', 'group.channels.create'),
    ('head_coach', 'group', 'group.channels.manage'),
    ('head_coach', 'group', 'group.documents.manage'),
    ('head_coach', 'group', 'group.announcements.send'),
    ('head_coach', 'group', 'group.expenses.attest'),
    ('head_coach', 'group', 'group.duties.manage'),
    ('head_coach', 'group', 'group.sizes.read'),
    ('head_coach', 'group', 'group.dietary.read'),
    ('head_coach', 'group', 'group.jersey_numbers.manage'),
    ('head_coach', 'group', 'group.people.pictures.remove'),
    ('assistant_coach', 'group', 'group.lead'),
    ('assistant_coach', 'group', 'group.people.details'),
    ('assistant_coach', 'group', 'person.consents.read'),
    ('assistant_coach', 'group', 'group.consents.read'),
    ('assistant_coach', 'group', 'group.activities.manage'),
    ('assistant_coach', 'group', 'activity.responses.read'),
    ('assistant_coach', 'group', 'group.channels.create'),
    ('assistant_coach', 'group', 'group.documents.manage'),
    ('assistant_coach', 'group', 'group.announcements.send'),
    ('assistant_coach', 'group', 'group.duties.manage'),
    ('assistant_coach', 'group', 'group.sizes.read'),
    ('assistant_coach', 'group', 'group.dietary.read'),
    ('assistant_coach', 'group', 'group.jersey_numbers.manage'),
    ('team_manager', 'group', 'group.lead'),
    ('team_manager', 'group', 'group.people.details'),
    ('team_manager', 'group', 'person.consents.read'),
    ('team_manager', 'group', 'group.consents.read'),
    ('team_manager', 'group', 'group.activities.manage'),
    ('team_manager', 'group', 'activity.responses.read'),
    ('team_manager', 'group', 'group.channels.create'),
    ('team_manager', 'group', 'group.documents.manage'),
    ('team_manager', 'group', 'group.announcements.send'),
    ('team_manager', 'group', 'group.expenses.attest'),
    ('team_manager', 'group', 'group.duties.manage'),
    ('team_manager', 'group', 'group.sizes.read'),
    ('team_manager', 'group', 'group.dietary.read'),
    ('team_manager', 'group', 'group.jersey_numbers.manage'),
    ('team_manager', 'group', 'group.people.pictures.remove'),
    ('physio', 'group', 'group.lead'),
    ('physio', 'group', 'group.people.details'),
    ('physio', 'group', 'person.consents.read'),
    ('physio', 'group', 'group.consents.read'),
    ('other_leader', 'group', 'group.lead'),
    ('other_leader', 'group', 'group.people.details'),
    ('other_leader', 'group', 'person.consents.read'),
    ('other_leader', 'group', 'group.consents.read'),
    ('other_leader', 'group', 'activity.responses.read'),
    ('treasurer', 'club', 'club.accounting.read'),
    ('treasurer', 'club', 'club.accounting.manage'),
    ('treasurer', 'club', 'club.accounting.close'),
    ('treasurer', 'club', 'club.accounting.sign_reopening'),
    ('chair', 'club', 'club.accounting.read'),
    ('chair', 'club', 'club.accounting.sign_reopening'),
    ('club_manager', 'club', 'club.accounting.read'),
    ('club_manager', 'club', 'club.accounting.sign_reopening'),
    ('auditor', 'club', 'club.accounting.read'),
    ('auditor', 'club', 'club.accounting.sign_reopening'),
    ('auditor', 'club', 'club.accounting.audit'),
    ('treasurer', 'club', 'club.payments.read'),
    ('treasurer', 'club', 'club.payments.manage'),
    ('club_manager', 'club', 'club.payments.read'),
    ('vice_chair', 'club', 'club.accounting.read'),
    ('board_member', 'club', 'club.accounting.read'),
    ('treasurer', 'club', 'club.fees.read'),
    ('treasurer', 'club', 'club.fees.manage'),
    ('club_manager', 'club', 'club.fees.read'),
    ('registrar', 'club', 'club.fees.read'),
    ('head_coach', 'group', 'group.fees.read'),
    ('team_manager', 'group', 'group.fees.read'),
    ('club_manager', 'club', 'club.automations.manage'),
    ('club_manager', 'club', 'club.watches.read'),
    ('chair', 'club', 'club.watches.read'),
    ('vice_chair', 'club', 'club.watches.read'),
    ('secretary', 'club', 'club.watches.read'),
    ('treasurer', 'club', 'club.watches.read'),
    ('board_member', 'club', 'club.watches.read'),
    ('deputy_board_member', 'club', 'club.watches.read'),
    ('communications', 'club', 'club.watches.read'),
    ('club_manager', 'club', 'club.watches.manage'),
    ('chair', 'club', 'club.watches.manage'),
    ('secretary', 'club', 'club.watches.manage'),
    ('communications', 'club', 'club.watches.manage')
  ) AS t (template_key, scope, permission)
$$;--> statement-breakpoint

INSERT INTO public.club_type_role_permissions (club_type_role_id, permission)
SELECT r.id, t.permission
FROM app.builtin_role_template() t
JOIN public.club_type_roles r ON r.scope = t.scope AND r.key = t.template_key
WHERE t.permission IN ('club.watches.read', 'club.watches.manage')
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
      WHERE t.permission IN ('club.watches.read', 'club.watches.manage')
      ON CONFLICT (role_id, permission) DO NOTHING
      RETURNING role_id)
    UPDATE public.roles SET version = version + 1
    WHERE club_id = v_club AND id IN (SELECT DISTINCT role_id FROM added);
  END LOOP;
  PERFORM set_config('app.club_id', '', true);
END
$$;
