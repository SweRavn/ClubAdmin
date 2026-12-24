-- Over-the-air updates of the mobile app (P3.17, ADR 0028): the list the
-- update server (apps/updates) answers from. The files are in object storage.
-- - Written only by the publishing tools (`laganda-tools app-updates`, as the
--   owner). The update server's role reads the updates being served and
--   nothing else in the database; the API and the worker have no access.
-- - `body` is the manifest or directive exactly as it was signed and
--   `signature` its expo-signature header: the server changes neither.
-- - No personal or club data.

CREATE SCHEMA updates;
--> statement-breakpoint
CREATE TABLE updates.releases (
  -- The update's ID in the app (Settings, About).
  id uuid PRIMARY KEY NOT NULL,
  -- What one command published: a row per channel and platform.
  group_id uuid NOT NULL,
  channel text NOT NULL CHECK (channel IN ('preview', 'production')),
  platform text NOT NULL CHECK (platform IN ('android', 'ios')),
  -- The fingerprint of the native code it runs on.
  runtime_version text NOT NULL CHECK (runtime_version ~ '^[A-Za-z0-9._+()-]{1,128}$'),
  -- update: a manifest; embedded: back to the bundle the app was built with.
  kind text NOT NULL CHECK (kind IN ('update', 'embedded')),
  -- prepared: signed, not served yet (promotion, or it waits for a server
  -- version); withdrawn: rolled back before it was served; active;
  -- rolled_back; replaced: served again as a newer copy.
  status text NOT NULL
    CHECK (status IN ('prepared', 'withdrawn', 'active', 'rolled_back', 'replaced')),
  -- Apps compare it with their own and only move forward.
  published_at timestamptz NOT NULL,
  body text NOT NULL,
  signature text NOT NULL,
  critical boolean NOT NULL DEFAULT false,
  git_commit text NOT NULL CHECK (git_commit ~ '^[0-9a-f]{40}$'),
  message text CHECK (length(message) <= 500),
  -- The server version it needs (a release tag), when newer than the last.
  needs_server text CHECK (needs_server ~ '^v[0-9]+\.[0-9]+\.[0-9]+$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- Two with the same time could not be told apart by the apps.
  CONSTRAINT releases_time_key UNIQUE (channel, platform, runtime_version, published_at)
);
-- The one lookup of an app's check: the newest served for its native code.
CREATE INDEX releases_served_idx
  ON updates.releases (channel, platform, runtime_version, published_at DESC)
  WHERE status = 'active';
CREATE INDEX releases_group_idx ON updates.releases (group_id);
SELECT app.enable_updated_at('updates.releases');
SELECT history.enable_history('updates.releases', redact => ARRAY['body', 'signature']);
--> statement-breakpoint
-- The native builds that have been given out, so that publishing can warn
-- when no installed app would get an update.
CREATE TABLE updates.builds (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  channel text NOT NULL CHECK (channel IN ('preview', 'production')),
  platform text NOT NULL CHECK (platform IN ('android', 'ios')),
  runtime_version text NOT NULL CHECK (runtime_version ~ '^[A-Za-z0-9._+()-]{1,128}$'),
  git_commit text NOT NULL CHECK (git_commit ~ '^[0-9a-f]{40}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT builds_runtime_key UNIQUE (channel, platform, runtime_version)
);
SELECT app.enable_updated_at('updates.builds');
SELECT history.enable_history('updates.builds');
--> statement-breakpoint
ALTER TABLE updates.releases ENABLE ROW LEVEL SECURITY;
ALTER TABLE updates.builds ENABLE ROW LEVEL SECURITY;
CREATE POLICY releases_served ON updates.releases FOR SELECT USING (status = 'active');
--> statement-breakpoint
-- An installation from before this version has no such role until the operator
-- turns updates on (scripts/install.sh --updates): db:bootstrap creates it
-- and gives the same rights.
DO $grants$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'laganda_updates') THEN
    GRANT USAGE ON SCHEMA updates TO laganda_updates;
    GRANT SELECT ON updates.releases TO laganda_updates;
  END IF;
END
$grants$;
