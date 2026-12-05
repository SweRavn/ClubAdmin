-- P3.6 (ADR 0064): payments, clubs charging their members with their own
-- agreement (Swish first), so ClubAdmin never holds the money.
-- - `events.price_minor` and `events.currency`: an event's fee per place.
-- - `payment_requests`: what someone owes (an event place today), open until
--   paid, cancelled or refunded; at most one open request per resource.
-- - `payments`: one attempt with a provider (a payment plugin), at most one
--   pending per request, unique by the provider's reference; a running
--   receipt number per club when paid (`payment_receipt_series`).
-- - `payment_refunds`: all or part of a paid payment, by a treasurer.
-- - Callbacks are hints (a random token per payment, stored hashed): the
--   system finds the payment by its token and the refresh task asks the
--   provider; pending payments are polled by their partial index.
-- - "Mina betalningar": the caller's and their wards' requests across their
--   clubs (app.my_payment_requests).
-- - Permissions club.payments.read (treasurer, club manager) and
--   club.payments.manage (treasurer).
-- - Retention (payments:retention): seven years after the calendar year.

ALTER TABLE public.events
  ADD COLUMN price_minor integer CONSTRAINT events_price_minor CHECK (price_minor >= 0 AND price_minor <= 10000000),
  ADD COLUMN currency text CONSTRAINT events_currency CHECK (currency ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT events_price_currency CHECK (price_minor IS NULL OR currency IS NOT NULL);
--> statement-breakpoint

CREATE TABLE public.payment_requests (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs(id),
  purpose text NOT NULL CONSTRAINT payment_requests_purpose CHECK (purpose IN ('event_registration')),
  -- The registration (event_registration); the event for links and lists.
  resource_id uuid NOT NULL,
  event_id uuid,
  -- Who it is for, and who should pay (null: anyone allowed to pay for the person).
  person_id uuid NOT NULL REFERENCES public.people(id),
  payer_person_id uuid REFERENCES public.people(id),
  amount_minor integer NOT NULL CONSTRAINT payment_requests_amount CHECK (amount_minor > 0),
  currency text NOT NULL CONSTRAINT payment_requests_currency CHECK (currency ~ '^[A-Z]{3}$'),
  -- A short label kept as it was (the event's title), never a person's name.
  description text NOT NULL CONSTRAINT payment_requests_description
    CHECK (char_length(btrim(description)) BETWEEN 1 AND 200),
  due_at timestamptz,
  status text NOT NULL DEFAULT 'open'
    CONSTRAINT payment_requests_status CHECK (status IN ('open', 'paid', 'cancelled', 'refunded')),
  paid_at timestamptz,
  cancelled_at timestamptz,
  -- The voucher of the request (accrual method), when the club keeps its books here.
  voucher_id uuid,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT payment_requests_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT payment_requests_event_fk FOREIGN KEY (club_id, event_id) REFERENCES public.events (club_id, id),
  CONSTRAINT payment_requests_voucher_fk FOREIGN KEY (club_id, voucher_id)
    REFERENCES public.accounting_vouchers (club_id, id),
  CONSTRAINT payment_requests_paid CHECK ((status IN ('paid', 'refunded')) = (paid_at IS NOT NULL)),
  CONSTRAINT payment_requests_cancelled CHECK ((status = 'cancelled') = (cancelled_at IS NOT NULL))
);
CREATE UNIQUE INDEX payment_requests_open_unique ON public.payment_requests (club_id, purpose, resource_id)
  WHERE status = 'open';
-- "Mina betalningar" starts from the person; the organiser's list from the event.
CREATE INDEX payment_requests_person_idx ON public.payment_requests (person_id, club_id, id);
CREATE INDEX payment_requests_payer_idx ON public.payment_requests (payer_person_id, club_id, id)
  WHERE payer_person_id IS NOT NULL;
CREATE INDEX payment_requests_resource_idx ON public.payment_requests (club_id, resource_id, id);
CREATE INDEX payment_requests_event_idx ON public.payment_requests (club_id, event_id, id)
  WHERE event_id IS NOT NULL;
CREATE INDEX payment_requests_voucher_idx ON public.payment_requests (voucher_id) WHERE voucher_id IS NOT NULL;
--> statement-breakpoint

CREATE TABLE public.payment_receipt_series (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs(id),
  -- The next receipt number, taken under this row's lock when a payment is paid.
  next_number integer NOT NULL DEFAULT 1 CONSTRAINT payment_receipt_series_next CHECK (next_number >= 1),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT payment_receipt_series_club_unique UNIQUE (club_id)
);
--> statement-breakpoint

CREATE TABLE public.payments (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs(id),
  request_id uuid NOT NULL,
  -- The payment plugin (e.g. se.swish.handel) and the method it offers.
  provider text NOT NULL CONSTRAINT payments_provider CHECK (provider ~ '^[a-z]{2,}(\.[a-z0-9-]+)+$'),
  method text NOT NULL CONSTRAINT payments_method CHECK (method IN ('swish', 'fake')),
  -- The provider's ID of the attempt (Swish's payment request ID).
  provider_reference text CONSTRAINT payments_provider_reference
    CHECK (char_length(provider_reference) BETWEEN 1 AND 200),
  -- Swish's payment reference of a paid payment (on the receipt).
  payment_reference text CONSTRAINT payments_payment_reference CHECK (char_length(payment_reference) BETWEEN 1 AND 200),
  status text NOT NULL DEFAULT 'pending'
    CONSTRAINT payments_status CHECK (status IN ('pending', 'paid', 'declined', 'error', 'cancelled')),
  amount_minor integer NOT NULL CONSTRAINT payments_amount CHECK (amount_minor > 0),
  currency text NOT NULL CONSTRAINT payments_currency CHECK (currency ~ '^[A-Z]{3}$'),
  -- SHA-256 of the callback's random token (the token itself is never stored).
  callback_token_hash text NOT NULL CONSTRAINT payments_callback_token_hash CHECK (callback_token_hash ~ '^[0-9a-f]{64}$'),
  -- The app switch (Swish's token link) while pending, for the payer's device.
  app_switch_url text CONSTRAINT payments_app_switch_url CHECK (char_length(app_switch_url) BETWEEN 1 AND 500),
  paid_at timestamptz,
  error_code text CONSTRAINT payments_error_code CHECK (error_code ~ '^[a-z][a-z0-9_.]{0,63}$'),
  receipt_number integer CONSTRAINT payments_receipt_number CHECK (receipt_number >= 1),
  started_by_person_id uuid REFERENCES public.people(id),
  paid_by_person_id uuid REFERENCES public.people(id),
  -- The voucher of the money received, when the club keeps its books here.
  voucher_id uuid,
  last_checked_at timestamptz,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT payments_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT payments_request_fk FOREIGN KEY (club_id, request_id) REFERENCES public.payment_requests (club_id, id),
  CONSTRAINT payments_voucher_fk FOREIGN KEY (club_id, voucher_id) REFERENCES public.accounting_vouchers (club_id, id),
  CONSTRAINT payments_paid CHECK ((status = 'paid') = (paid_at IS NOT NULL)
    AND (status = 'paid') = (receipt_number IS NOT NULL))
);
-- One pending attempt per request (double clicks and parallel devices).
CREATE UNIQUE INDEX payments_pending_unique ON public.payments (request_id) WHERE status = 'pending';
CREATE UNIQUE INDEX payments_provider_reference_unique ON public.payments (club_id, provider, provider_reference)
  WHERE provider_reference IS NOT NULL;
CREATE UNIQUE INDEX payments_receipt_unique ON public.payments (club_id, receipt_number)
  WHERE receipt_number IS NOT NULL;
CREATE UNIQUE INDEX payments_callback_token_unique ON public.payments (callback_token_hash);
CREATE INDEX payments_request_idx ON public.payments (request_id, id);
-- The club's list (keyset by ID, newest first) and the refresh task's pending ones.
CREATE INDEX payments_club_idx ON public.payments (club_id, id);
CREATE INDEX payments_pending_idx ON public.payments (created_at) WHERE status = 'pending';
CREATE INDEX payments_started_by_idx ON public.payments (started_by_person_id) WHERE started_by_person_id IS NOT NULL;
CREATE INDEX payments_paid_by_idx ON public.payments (paid_by_person_id) WHERE paid_by_person_id IS NOT NULL;
CREATE INDEX payments_voucher_idx ON public.payments (voucher_id) WHERE voucher_id IS NOT NULL;
--> statement-breakpoint

CREATE TABLE public.payment_refunds (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs(id),
  payment_id uuid NOT NULL,
  amount_minor integer NOT NULL CONSTRAINT payment_refunds_amount CHECK (amount_minor > 0),
  status text NOT NULL DEFAULT 'pending'
    CONSTRAINT payment_refunds_status CHECK (status IN ('pending', 'refunded', 'failed')),
  provider_reference text CONSTRAINT payment_refunds_provider_reference
    CHECK (char_length(provider_reference) BETWEEN 1 AND 200),
  reason text NOT NULL CONSTRAINT payment_refunds_reason CHECK (char_length(btrim(reason)) BETWEEN 1 AND 200),
  error_code text CONSTRAINT payment_refunds_error_code CHECK (error_code ~ '^[a-z][a-z0-9_.]{0,63}$'),
  by_person_id uuid REFERENCES public.people(id),
  refunded_at timestamptz,
  voucher_id uuid,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT payment_refunds_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT payment_refunds_payment_fk FOREIGN KEY (club_id, payment_id) REFERENCES public.payments (club_id, id),
  CONSTRAINT payment_refunds_voucher_fk FOREIGN KEY (club_id, voucher_id) REFERENCES public.accounting_vouchers (club_id, id),
  CONSTRAINT payment_refunds_done CHECK ((status = 'refunded') = (refunded_at IS NOT NULL))
);
CREATE INDEX payment_refunds_payment_idx ON public.payment_refunds (payment_id, id);
CREATE INDEX payment_refunds_by_idx ON public.payment_refunds (by_person_id) WHERE by_person_id IS NOT NULL;
CREATE INDEX payment_refunds_voucher_idx ON public.payment_refunds (voucher_id) WHERE voucher_id IS NOT NULL;
CREATE INDEX payment_refunds_pending_idx ON public.payment_refunds (created_at) WHERE status = 'pending';
--> statement-breakpoint

SELECT app.enable_tenant_rls('public.payment_requests'), app.enable_updated_at('public.payment_requests'),
  history.enable_history('public.payment_requests');
SELECT app.enable_tenant_rls('public.payment_receipt_series'),
  app.enable_updated_at('public.payment_receipt_series'), history.enable_history('public.payment_receipt_series');
SELECT app.enable_tenant_rls('public.payments'), app.enable_updated_at('public.payments'),
  history.enable_history('public.payments');
SELECT app.enable_tenant_rls('public.payment_refunds'), app.enable_updated_at('public.payment_refunds'),
  history.enable_history('public.payment_refunds');
--> statement-breakpoint

-- The callback finds its payment by the token's hash, and the refresh task
-- the pending payments and refunds, across clubs (then works club by club).
CREATE POLICY system_read ON public.payments FOR SELECT USING (app.is_system());
CREATE POLICY system_read ON public.payment_refunds FOR SELECT USING (app.is_system());
--> statement-breakpoint

-- Retention (payments:retention): the records, seven years after the calendar year.
GRANT SELECT, DELETE ON public.payment_requests, public.payments, public.payment_refunds
  TO clubadmin_retention;
--> statement-breakpoint

-- "Mina betalningar": requests for the caller or their wards (guardians
-- who act on their behalf) and those the caller should pay, across their
-- clubs, newest first (keyset by ID), each with its latest attempt. Starts
-- from the people's indexes; at most p_limit per club (the caller merges).
CREATE FUNCTION app.my_payment_requests(p_cursor uuid, p_limit integer)
  RETURNS TABLE (request_id uuid, club_id uuid, club_name text, purpose text, resource_id uuid,
    event_id uuid, description text, person_id uuid, payer_person_id uuid, amount_minor integer,
    currency text, due_at timestamptz, status text, paid_at timestamptz, created_at timestamptz,
    payment_id uuid, payment_method text, payment_status text, payment_amount_minor integer,
    payment_created_at timestamptz, payment_paid_at timestamptz, payment_error_code text,
    payment_app_switch_url text, payment_receipt_number integer, payment_refunded_minor bigint,
    payment_started_by uuid)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_me uuid := app.current_person_id();
  v_people uuid[];
  v_prev text := coalesce(current_setting('app.club_id', true), '');
  v_club uuid;
BEGIN
  IF v_me IS NULL THEN
    RETURN;
  END IF;
  SELECT array_prepend(v_me, coalesce(array_agg(g.ward_person_id), '{}')) INTO v_people
  FROM public.guardianships g
  WHERE g.guardian_person_id = v_me AND g.status = 'active' AND g.valid_to IS NULL
    AND 'act_on_behalf' = ANY (g.rights);
  FOREACH v_club IN ARRAY app.my_clubs_for(v_people) LOOP
    PERFORM set_config('app.club_id', v_club::text, true);
    RETURN QUERY
    SELECT r.id, r.club_id, cl.name, r.purpose, r.resource_id, r.event_id, r.description,
      r.person_id, r.payer_person_id, r.amount_minor, r.currency, r.due_at, r.status, r.paid_at,
      r.created_at, p.id, p.method, p.status, p.amount_minor, p.created_at, p.paid_at,
      p.error_code, p.app_switch_url, p.receipt_number,
      (SELECT coalesce(sum(f.amount_minor), 0) FROM public.payment_refunds f
        WHERE f.payment_id = p.id AND f.status <> 'failed'),
      p.started_by_person_id
    FROM (
      SELECT x.id FROM (
        SELECT q.id FROM public.payment_requests q
        WHERE q.person_id = ANY (v_people) AND q.club_id = v_club
          AND (p_cursor IS NULL OR q.id < p_cursor)
        UNION
        SELECT q.id FROM public.payment_requests q
        WHERE q.payer_person_id = v_me AND q.club_id = v_club
          AND (p_cursor IS NULL OR q.id < p_cursor)) x
      ORDER BY x.id DESC LIMIT p_limit) ids
    JOIN public.payment_requests r ON r.id = ids.id
    JOIN public.clubs cl ON cl.id = r.club_id
    LEFT JOIN LATERAL (
      SELECT * FROM public.payments pp WHERE pp.request_id = r.id ORDER BY pp.id DESC LIMIT 1
    ) p ON true
    ORDER BY r.id DESC;
  END LOOP;
  PERFORM set_config('app.club_id', v_prev, true);
END
$$;
REVOKE ALL ON FUNCTION app.my_payment_requests(uuid, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.my_payment_requests(uuid, integer) TO clubadmin_app;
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
    ('board_member', 'club', 'club.accounting.read')
  ) AS t (template_key, scope, permission)
$$;
--> statement-breakpoint

INSERT INTO public.club_type_role_permissions (club_type_role_id, permission)
SELECT r.id, t.permission
FROM app.builtin_role_template() t
JOIN public.club_type_roles r ON r.scope = t.scope AND r.key = t.template_key
WHERE t.permission IN ('club.payments.read', 'club.payments.manage')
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
      WHERE t.permission IN ('club.payments.read', 'club.payments.manage')
      ON CONFLICT (role_id, permission) DO NOTHING
      RETURNING role_id)
    UPDATE public.roles SET version = version + 1
    WHERE club_id = v_club AND id IN (SELECT role_id FROM added);
  END LOOP;
  PERFORM set_config('app.club_id', '', true);
END
$$;
