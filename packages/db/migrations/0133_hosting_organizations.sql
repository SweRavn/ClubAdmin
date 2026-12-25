-- The organisation that hosts this installation (ADR 0084's console): its
-- name, link, logo and a short text per language, shown at the bottom of
-- every web page, also to visitors who are not signed in. Kept by the
-- platform's operators; at most one row. Nothing here is about a person.
--
-- A logo is uploaded, checked and drawn again by the worker as every other
-- content picture; the earlier logo shows until the new one is ready. The
-- `upload_*` columns describe the one upload that is under way or failed.
CREATE TABLE public.hosting_organizations (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  name text CONSTRAINT hosting_organizations_name CHECK (char_length(name) BETWEEN 1 AND 100),
  url text CONSTRAINT hosting_organizations_url CHECK (url ~ '^https://' AND char_length(url) <= 300),
  text_sv text CONSTRAINT hosting_organizations_text_sv CHECK (char_length(text_sv) BETWEEN 1 AND 300),
  text_en text CONSTRAINT hosting_organizations_text_en CHECK (char_length(text_en) BETWEEN 1 AND 300),
  text_nb text CONSTRAINT hosting_organizations_text_nb CHECK (char_length(text_nb) BETWEEN 1 AND 300),
  logo_id uuid,
  logo_width integer,
  logo_height integer,
  upload_id uuid,
  upload_status text
    CONSTRAINT hosting_organizations_upload_status CHECK (upload_status IN ('uploading', 'processing', 'failed')),
  upload_content_type text
    CONSTRAINT hosting_organizations_upload_type CHECK (upload_content_type IN ('image/jpeg', 'image/png', 'image/webp')),
  upload_size integer
    CONSTRAINT hosting_organizations_upload_size CHECK (upload_size BETWEEN 1 AND 2097152),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT hosting_organizations_logo CHECK (
    (logo_id IS NULL AND logo_width IS NULL AND logo_height IS NULL)
    OR (logo_id IS NOT NULL AND logo_width >= 1 AND logo_height >= 1)),
  CONSTRAINT hosting_organizations_upload CHECK (
    num_nulls(upload_id, upload_status, upload_content_type, upload_size) IN (0, 4))
);
--> statement-breakpoint
-- One organisation hosts an installation.
CREATE UNIQUE INDEX hosting_organizations_single ON public.hosting_organizations ((true));
--> statement-breakpoint
ALTER TABLE public.hosting_organizations ENABLE ROW LEVEL SECURITY;
CREATE POLICY hosting_organizations_all ON public.hosting_organizations
  USING ((SELECT app.is_system()) OR (SELECT app.is_platform_operator()))
  WITH CHECK ((SELECT app.is_system()) OR (SELECT app.is_platform_operator()));
SELECT app.enable_updated_at('public.hosting_organizations');
SELECT history.enable_history('public.hosting_organizations');
