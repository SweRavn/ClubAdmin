-- Several administrators can be named when a club is asked for: whom to
-- invite on approval (the newer form of second_administrator_email). Cleared
-- when the request is decided, and never in the history.
ALTER TABLE public.club_creation_requests
  ADD COLUMN administrator_emails text[]
    CONSTRAINT club_creation_requests_administrator_emails
    CHECK (cardinality(administrator_emails) <= 21);
SELECT history.enable_history('public.club_creation_requests',
  redact => ARRAY['second_administrator_email', 'administrator_emails']);
