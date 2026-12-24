-- Revoked sessions of the mobile app (ADR 0028): their tokens are refused,
-- also ones the identity provider still refreshes. This table is the truth;
-- Valkey holds a copy for the check on each request, restored from here
-- when Valkey was emptied.
-- - `handle`: a hash of the identity provider's session ID, as in the
--   sessions list. No person or account: the row says nothing about anyone.
-- - A row is written once, never changed (no `updated_at`), and deleted by
--   the worker when `expires_at` has passed: no refresh token lives longer.
--   Nobody can delete it before that. No record history
--   (history-exclusions.ts); the audit log has the revocation.
CREATE TABLE public.revoked_app_sessions (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  handle text NOT NULL CONSTRAINT revoked_app_sessions_handle_key UNIQUE
    CONSTRAINT revoked_app_sessions_handle CHECK (handle ~ '^m-[A-Za-z0-9_-]{22}$'),
  expires_at timestamptz NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT revoked_app_sessions_expiry CHECK (expires_at > created_at)
);
-- The clean-up, and loading the unexpired rows into Valkey.
CREATE INDEX revoked_app_sessions_expires_idx ON public.revoked_app_sessions (expires_at);
--> statement-breakpoint

ALTER TABLE public.revoked_app_sessions ENABLE ROW LEVEL SECURITY;
-- Read by the system only; written by someone logged in (their own session)
-- or the system (an erased person, a suspended administrator).
CREATE POLICY revoked_app_sessions_read ON public.revoked_app_sessions FOR SELECT
  USING ((SELECT app.is_system()));
CREATE POLICY revoked_app_sessions_insert ON public.revoked_app_sessions FOR INSERT
  WITH CHECK ((SELECT app.is_system()) OR (SELECT app.current_person_id()) IS NOT NULL);
CREATE POLICY revoked_app_sessions_expired ON public.revoked_app_sessions FOR DELETE
  USING ((SELECT app.is_system()) AND expires_at <= now());
REVOKE UPDATE ON public.revoked_app_sessions FROM laganda_app;
REVOKE INSERT, UPDATE, DELETE ON public.revoked_app_sessions FROM laganda_operator;
