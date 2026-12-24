-- Facility booking (P3.15 part A, ADR 0079): places made of units, requests
-- that are decided, and slots that never overlap.
-- - `booking_places`: a club's place (`locations`) with booking turned on:
--   its units, how far ahead and how late one may ask, the buffer around
--   outside renters' times, free cancellation, and who books directly.
-- - `booking_spaces`: what is booked, a name and the units it covers. Two
--   spaces collide when they share a unit. Archived, never deleted.
-- - `booking_hours`: opening hours per weekday, and dates that differ, in
--   the club's local time. A weekday without a row is closed.
-- - `booking_requests`: who wants a space, for what, decided as one.
--   `series_id` and `programme_id` are for activities that book their place
--   (part C). Outside customers and prices come with parts B and E.
-- - `bookings`: one row per time of a request. `activity_id` is part C's.
-- - `booking_occupancies`: the units of confirmed bookings, derived, with the
--   exclusion constraint that makes a double booking impossible.

-- Trusted since PostgreSQL 13: laganda_owner creates it, as pg_trgm (0007).
CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA public;
--> statement-breakpoint

CREATE TABLE public.booking_places (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  location_id uuid NOT NULL,
  unit_count smallint NOT NULL CONSTRAINT booking_places_units CHECK (unit_count BETWEEN 1 AND 24),
  slot_minutes smallint NOT NULL DEFAULT 30 CONSTRAINT booking_places_slot CHECK (slot_minutes IN (15, 30)),
  max_days_ahead integer NOT NULL DEFAULT 400
    CONSTRAINT booking_places_ahead CHECK (max_days_ahead BETWEEN 1 AND 800),
  min_hours_before integer NOT NULL DEFAULT 0
    CONSTRAINT booking_places_before CHECK (min_hours_before BETWEEN 0 AND 2160),
  buffer_minutes integer NOT NULL DEFAULT 0
    CONSTRAINT booking_places_buffer CHECK (buffer_minutes BETWEEN 0 AND 240),
  free_cancel_days integer NOT NULL DEFAULT 7
    CONSTRAINT booking_places_cancel CHECK (free_cancel_days BETWEEN 0 AND 365),
  direct_for text NOT NULL DEFAULT 'none'
    CONSTRAINT booking_places_direct CHECK (direct_for IN ('none', 'groups')),
  -- ISO weekdays (1 = Monday) where `direct_for` applies.
  direct_weekdays smallint[] NOT NULL DEFAULT '{1,2,3,4,5,6,7}'
    CONSTRAINT booking_places_direct_days CHECK (direct_weekdays <@ '{1,2,3,4,5,6,7}'::smallint[]),
  members_may_rent boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT booking_places_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT booking_places_location_unique UNIQUE (club_id, location_id),
  CONSTRAINT booking_places_location_fk FOREIGN KEY (club_id, location_id)
    REFERENCES public.locations (club_id, id)
);
--> statement-breakpoint

CREATE TABLE public.booking_spaces (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  place_id uuid NOT NULL,
  name text NOT NULL CONSTRAINT booking_spaces_name CHECK (char_length(btrim(name)) BETWEEN 1 AND 60),
  units smallint[] NOT NULL CONSTRAINT booking_spaces_units CHECK (
    cardinality(units) BETWEEN 1 AND 24 AND array_position(units, NULL) IS NULL
    AND 1 <= ALL (units) AND 24 >= ALL (units)),
  sort_order integer NOT NULL DEFAULT 0,
  archived_at timestamptz,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT booking_spaces_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT booking_spaces_place_fk FOREIGN KEY (club_id, place_id)
    REFERENCES public.booking_places (club_id, id)
);
-- Names are unique among a place's spaces in use: the setup, the only
-- writer, saves them all at once (an index would refuse two that swap names).
CREATE INDEX booking_spaces_place_idx ON public.booking_spaces (place_id, sort_order, id);
--> statement-breakpoint

CREATE TABLE public.booking_hours (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  place_id uuid NOT NULL,
  weekday smallint CONSTRAINT booking_hours_weekday CHECK (weekday BETWEEN 1 AND 7),
  on_date date,
  -- Both null: closed. 24:00 is the end of the day.
  opens time,
  closes time,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT booking_hours_place_fk FOREIGN KEY (club_id, place_id)
    REFERENCES public.booking_places (club_id, id),
  CONSTRAINT booking_hours_when CHECK ((weekday IS NULL) <> (on_date IS NULL)),
  CONSTRAINT booking_hours_times CHECK ((opens IS NULL) = (closes IS NULL) AND (opens IS NULL OR opens < closes))
);
CREATE UNIQUE INDEX booking_hours_weekday_unique ON public.booking_hours (place_id, weekday)
  WHERE weekday IS NOT NULL;
CREATE UNIQUE INDEX booking_hours_date_unique ON public.booking_hours (place_id, on_date)
  WHERE on_date IS NOT NULL;
--> statement-breakpoint

CREATE TABLE public.booking_requests (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  place_id uuid NOT NULL,
  space_id uuid NOT NULL,
  -- Part B adds 'customer' with its own column.
  renter_kind text NOT NULL CONSTRAINT booking_requests_renter_kind
    CHECK (renter_kind IN ('group', 'person', 'none')),
  group_id uuid,
  renter_person_id uuid REFERENCES public.people (id),
  series_id uuid,
  programme_id uuid,
  purpose text NOT NULL CONSTRAINT booking_requests_purpose CHECK (
    purpose IN ('training', 'match', 'event', 'meeting', 'party', 'cleaning', 'maintenance', 'other')),
  -- Only the renter and those who decide read these two.
  note text CONSTRAINT booking_requests_note CHECK (char_length(btrim(note)) BETWEEN 1 AND 500),
  reason text CONSTRAINT booking_requests_reason CHECK (char_length(btrim(reason)) BETWEEN 1 AND 500),
  status text NOT NULL DEFAULT 'requested' CONSTRAINT booking_requests_status CHECK (
    status IN ('requested', 'approved', 'partly_approved', 'declined', 'expired', 'cancelled')),
  -- The request's first start and last end, for lists, expiry and retention.
  first_starts_at timestamptz NOT NULL,
  last_ends_at timestamptz NOT NULL,
  requested_by_person_id uuid REFERENCES public.people (id),
  decided_by_person_id uuid REFERENCES public.people (id),
  decided_at timestamptz,
  waiting_reminded_at timestamptz,
  soon_reminded_at timestamptz,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT booking_requests_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT booking_requests_place_fk FOREIGN KEY (club_id, place_id)
    REFERENCES public.booking_places (club_id, id),
  CONSTRAINT booking_requests_space_fk FOREIGN KEY (club_id, space_id)
    REFERENCES public.booking_spaces (club_id, id),
  CONSTRAINT booking_requests_group_fk FOREIGN KEY (club_id, group_id)
    REFERENCES public.groups (club_id, id),
  CONSTRAINT booking_requests_series_fk FOREIGN KEY (club_id, series_id)
    REFERENCES public.activity_series (club_id, id) ON DELETE SET NULL (series_id),
  CONSTRAINT booking_requests_programme_fk FOREIGN KEY (club_id, programme_id)
    REFERENCES public.programmes (club_id, id) ON DELETE SET NULL (programme_id),
  CONSTRAINT booking_requests_renter CHECK (
    (renter_kind = 'group') = (group_id IS NOT NULL)
    AND (renter_kind = 'person') = (renter_person_id IS NOT NULL)),
  CONSTRAINT booking_requests_times CHECK (last_ends_at > first_starts_at)
);
-- The deciders' list and the badge with how many wait (keyset by ID).
CREATE INDEX booking_requests_status_idx ON public.booking_requests (club_id, status, id DESC);
CREATE INDEX booking_requests_club_idx ON public.booking_requests (club_id, id DESC);
CREATE INDEX booking_requests_group_idx ON public.booking_requests (group_id, id DESC) WHERE group_id IS NOT NULL;
CREATE INDEX booking_requests_person_idx ON public.booking_requests (renter_person_id, id DESC)
  WHERE renter_person_id IS NOT NULL;
-- The job that expires requests and reminds of them.
CREATE INDEX booking_requests_waiting_idx ON public.booking_requests (first_starts_at)
  WHERE status = 'requested';
-- Retention, club by club.
CREATE INDEX booking_requests_ended_idx ON public.booking_requests (club_id, last_ends_at);
CREATE INDEX booking_requests_place_idx ON public.booking_requests (place_id);
CREATE INDEX booking_requests_space_idx ON public.booking_requests (space_id);
CREATE INDEX booking_requests_series_idx ON public.booking_requests (series_id) WHERE series_id IS NOT NULL;
CREATE INDEX booking_requests_programme_idx ON public.booking_requests (programme_id)
  WHERE programme_id IS NOT NULL;
CREATE INDEX booking_requests_requested_by_idx ON public.booking_requests (requested_by_person_id)
  WHERE requested_by_person_id IS NOT NULL;
CREATE INDEX booking_requests_decided_by_idx ON public.booking_requests (decided_by_person_id)
  WHERE decided_by_person_id IS NOT NULL;
--> statement-breakpoint

CREATE TABLE public.bookings (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  request_id uuid NOT NULL,
  place_id uuid NOT NULL,
  space_id uuid NOT NULL,
  activity_id uuid,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  -- Part D adds 'displaced' and 'external' (a place in someone else's system).
  status text NOT NULL DEFAULT 'requested' CONSTRAINT bookings_status CHECK (
    status IN ('requested', 'confirmed', 'declined', 'cancelled')),
  cancelled_at timestamptz,
  cancelled_by_person_id uuid REFERENCES public.people (id),
  -- Cancelled by the renter after the free time: the price stays (part E).
  cancelled_late boolean NOT NULL DEFAULT false,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT bookings_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT bookings_request_fk FOREIGN KEY (club_id, request_id)
    REFERENCES public.booking_requests (club_id, id) ON DELETE CASCADE,
  CONSTRAINT bookings_place_fk FOREIGN KEY (club_id, place_id)
    REFERENCES public.booking_places (club_id, id),
  CONSTRAINT bookings_space_fk FOREIGN KEY (club_id, space_id)
    REFERENCES public.booking_spaces (club_id, id),
  CONSTRAINT bookings_activity_fk FOREIGN KEY (club_id, activity_id)
    REFERENCES public.activities (club_id, id) ON DELETE SET NULL (activity_id),
  -- The calendar reads a week further back than it shows, and no more.
  CONSTRAINT bookings_times CHECK (ends_at > starts_at AND ends_at <= starts_at + interval '7 days')
);
CREATE INDEX bookings_place_idx ON public.bookings (place_id, starts_at)
  WHERE status IN ('requested', 'confirmed');
CREATE INDEX bookings_space_idx ON public.bookings (space_id, starts_at);
CREATE INDEX bookings_request_idx ON public.bookings (request_id, starts_at);
-- An activity that moves keeps its confirmed time while the new one waits:
-- at most one of each.
CREATE UNIQUE INDEX bookings_activity_unique ON public.bookings (activity_id, status)
  WHERE activity_id IS NOT NULL AND status IN ('requested', 'confirmed');
CREATE INDEX bookings_activity_idx ON public.bookings (activity_id) WHERE activity_id IS NOT NULL;
CREATE INDEX bookings_cancelled_by_idx ON public.bookings (cancelled_by_person_id)
  WHERE cancelled_by_person_id IS NOT NULL;
--> statement-breakpoint

CREATE TABLE public.booking_occupancies (
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  booking_id uuid NOT NULL,
  place_id uuid NOT NULL,
  unit smallint NOT NULL,
  -- With the buffer around an outside renter's time.
  during tstzrange NOT NULL CONSTRAINT booking_occupancies_during CHECK (NOT isempty(during)),
  -- The same, for the queries: `&&` is not leakproof, so under row-level
  -- security it cannot use the constraint's index; comparing times can.
  starts_at timestamptz GENERATED ALWAYS AS (lower(during)) STORED,
  ends_at timestamptz GENERATED ALWAYS AS (upper(during)) STORED,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  PRIMARY KEY (booking_id, unit),
  CONSTRAINT booking_occupancies_booking_fk FOREIGN KEY (club_id, booking_id)
    REFERENCES public.bookings (club_id, id) ON DELETE CASCADE,
  CONSTRAINT booking_occupancies_place_fk FOREIGN KEY (club_id, place_id)
    REFERENCES public.booking_places (club_id, id),
  -- Two confirmed bookings never share a unit at the same time.
  CONSTRAINT booking_occupancies_free EXCLUDE USING gist (place_id WITH =, unit WITH =, during WITH &&)
);
-- What is in the way of a time.
CREATE INDEX booking_occupancies_ends_idx ON public.booking_occupancies (place_id, unit, ends_at, starts_at);
--> statement-breakpoint

SELECT app.enable_tenant_rls('public.booking_places'), app.enable_updated_at('public.booking_places'),
  history.enable_history('public.booking_places');
SELECT app.enable_tenant_rls('public.booking_spaces'), app.enable_updated_at('public.booking_spaces'),
  history.enable_history('public.booking_spaces');
SELECT app.enable_tenant_rls('public.booking_hours'), app.enable_updated_at('public.booking_hours'),
  history.enable_history('public.booking_hours');
SELECT app.enable_tenant_rls('public.booking_requests'), app.enable_updated_at('public.booking_requests'),
  history.enable_history('public.booking_requests');
SELECT app.enable_tenant_rls('public.bookings'), app.enable_updated_at('public.bookings'),
  history.enable_history('public.bookings');
SELECT app.enable_tenant_rls('public.booking_occupancies'), app.enable_updated_at('public.booking_occupancies');
-- Written and removed with the booking, never changed.
REVOKE UPDATE ON public.booking_occupancies FROM laganda_app, laganda_operator;
REVOKE DELETE ON public.booking_places, public.booking_spaces FROM laganda_app, laganda_operator;
GRANT SELECT, UPDATE ON public.booking_requests TO laganda_retention;
--> statement-breakpoint

-- The authorization module finds a request's or a booking's club by its ID,
-- and "my requests" covers every club (IDs and one's own rows; the API's
-- policies decide what is shown). The job reads the requests that wait.
CREATE POLICY insider_read ON public.booking_requests FOR SELECT
  USING (app.current_club_id() IS NULL AND app.has_club_relationship(club_id));
CREATE POLICY insider_read ON public.bookings FOR SELECT
  USING (app.current_club_id() IS NULL AND app.has_club_relationship(club_id));
CREATE POLICY insider_read ON public.booking_places FOR SELECT
  USING (app.current_club_id() IS NULL AND app.has_club_relationship(club_id));
CREATE POLICY insider_read ON public.booking_spaces FOR SELECT
  USING (app.current_club_id() IS NULL AND app.has_club_relationship(club_id));
-- The place's name in "my requests".
CREATE POLICY insider_read ON public.locations FOR SELECT
  USING (app.current_club_id() IS NULL AND app.has_club_relationship(club_id));
CREATE POLICY system_read ON public.booking_requests FOR SELECT USING (app.is_system());
