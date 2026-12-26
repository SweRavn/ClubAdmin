-- The club's own look (P3.32 part A, ADR 0092): one or two colours, a logo
-- and which ready-made variant, used on the club's pages for members, in the
-- app and on its public page. No row: the variant that follows from the
-- club's activity profile.
-- - `app.club_look(club)` and `app.club_look_of(...)`: what a page needs, from
--   one place. /me/clubs asks for it with the clubs, so no page reads more
--   statements than before.
-- - `club_public_sites.primary_colour`, `.accent_colour` and
--   `.logo_picture_id` are written alongside by triggers, so that the previous
--   version can run beside this one. A later migration drops the columns and
--   the triggers.
-- - `accounts.same_colours`: a person who wants the product's colours everywhere.

CREATE TABLE public.club_looks (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  -- Which there are is in packages/shared (LOOK_VARIANTS). Null: the activity's.
  variant text CONSTRAINT club_looks_variant CHECK (variant ~ '^[a-z][a-z_]{1,29}$'),
  primary_colour text
    CONSTRAINT club_looks_primary_colour CHECK (primary_colour ~ '^#[0-9a-f]{6}$'),
  accent_colour text
    CONSTRAINT club_looks_accent_colour CHECK (accent_colour ~ '^#[0-9a-f]{6}$'),
  logo_picture_id uuid,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT club_looks_club_unique UNIQUE (club_id),
  CONSTRAINT club_looks_accent_after_primary
    CHECK (accent_colour IS NULL OR primary_colour IS NOT NULL),
  CONSTRAINT club_looks_logo_fk FOREIGN KEY (club_id, logo_picture_id)
    REFERENCES public.public_pictures (club_id, id)
);
--> statement-breakpoint
SELECT app.enable_tenant_rls('public.club_looks'),
  app.enable_updated_at('public.club_looks'), history.enable_history('public.club_looks');
--> statement-breakpoint

-- What clubs have chosen for their public page is their look. #1d4e89 was the
-- column's default, so a page that has it (and no second colour) chose none.
DO $$
DECLARE
  v_club uuid;
BEGIN
  FOR v_club IN SELECT id FROM public.clubs ORDER BY id LOOP
    PERFORM set_config('app.club_id', v_club::text, true);
    INSERT INTO public.club_looks (club_id, primary_colour, accent_colour, logo_picture_id)
    SELECT s.club_id,
      CASE WHEN s.primary_colour <> '#1d4e89' OR s.accent_colour IS NOT NULL THEN s.primary_colour END,
      s.accent_colour, s.logo_picture_id
    FROM public.club_public_sites s
    WHERE s.club_id = v_club
      AND (s.primary_colour <> '#1d4e89' OR s.accent_colour IS NOT NULL OR s.logo_picture_id IS NOT NULL);
    -- A page nobody has seen starts from the club's variant. One that is on
    -- in the old default keeps it until the club chooses something.
    UPDATE public.club_public_sites s SET primary_colour = '#7f5bb5'
    WHERE s.club_id = v_club AND s.turned_on_at IS NULL
      AND s.primary_colour = '#1d4e89' AND s.accent_colour IS NULL;
  END LOOP;
  PERFORM set_config('app.club_id', '', true);
END
$$;
--> statement-breakpoint

-- The old columns. The product's lilac there means "the club's variant".
ALTER TABLE public.club_public_sites ALTER COLUMN primary_colour SET DEFAULT '#7f5bb5';
--> statement-breakpoint
CREATE FUNCTION app.mirror_club_look() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_club uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.club_id ELSE NEW.club_id END;
  v_primary text := CASE WHEN TG_OP <> 'DELETE' THEN NEW.primary_colour END;
  v_accent text := CASE WHEN TG_OP <> 'DELETE' THEN NEW.accent_colour END;
  v_logo uuid := CASE WHEN TG_OP <> 'DELETE' THEN NEW.logo_picture_id END;
  -- A logo alone leaves the colours of a page that never chose any.
  v_colours boolean := CASE TG_OP
    WHEN 'INSERT' THEN NEW.primary_colour IS NOT NULL OR NEW.variant IS NOT NULL
    WHEN 'UPDATE' THEN (NEW.variant, NEW.primary_colour, NEW.accent_colour)
      IS DISTINCT FROM (OLD.variant, OLD.primary_colour, OLD.accent_colour)
    ELSE true END;
BEGIN
  UPDATE public.club_public_sites s SET
    primary_colour = CASE WHEN v_colours THEN coalesce(v_primary, '#7f5bb5') ELSE s.primary_colour END,
    accent_colour = CASE WHEN v_colours THEN v_accent ELSE s.accent_colour END,
    logo_picture_id = v_logo
  WHERE s.club_id = v_club;
  RETURN NULL;
END
$$;
CREATE TRIGGER mirror_club_look AFTER INSERT OR UPDATE OR DELETE ON public.club_looks
  FOR EACH ROW EXECUTE FUNCTION app.mirror_club_look();
CREATE FUNCTION app.site_from_club_look() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_look public.club_looks;
BEGIN
  SELECT * INTO v_look FROM public.club_looks l WHERE l.club_id = NEW.club_id;
  IF FOUND THEN
    NEW.primary_colour := coalesce(v_look.primary_colour, NEW.primary_colour);
    NEW.accent_colour := v_look.accent_colour;
    NEW.logo_picture_id := v_look.logo_picture_id;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER site_from_club_look BEFORE INSERT ON public.club_public_sites
  FOR EACH ROW EXECUTE FUNCTION app.site_from_club_look();
--> statement-breakpoint

-- What a club has chosen and what its variant follows from (a shipped
-- profile's key, or the family of a profile of its own), for a row of `clubs`
-- that the caller has just read: /me/clubs asks with the clubs, so it reads
-- neither the club again nor the logo's picture (which is ready when the
-- worker makes it the logo). In the club's scope for as long as it reads.
CREATE FUNCTION app.club_look_of(p_club uuid, p_profile_key text, p_profile uuid) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_prev text := coalesce(current_setting('app.club_id', true), '');
  v_look public.club_looks;
  v_family text;
BEGIN
  PERFORM set_config('app.club_id', p_club::text, true);
  SELECT * INTO v_look FROM public.club_looks l WHERE l.club_id = p_club;
  IF p_profile IS NOT NULL THEN
    SELECT p.content->>'family' INTO v_family FROM public.activity_profiles p
    WHERE p.id = p_profile;
  END IF;
  PERFORM set_config('app.club_id', v_prev, true);
  RETURN jsonb_build_object('variant', v_look.variant, 'primaryColour', v_look.primary_colour,
    'accentColour', v_look.accent_colour,
    'logo', CASE WHEN v_look.logo_picture_id IS NOT NULL
      THEN jsonb_build_object('id', v_look.logo_picture_id) END,
    'profileKey', p_profile_key, 'family', v_family);
END
$$;
--> statement-breakpoint

-- The same by the club's ID, with the caller's own access to the club, and
-- with the logo's size.
CREATE FUNCTION app.club_look(p_club uuid) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_prev text := coalesce(current_setting('app.club_id', true), '');
  v_look jsonb;
  v_logo jsonb;
BEGIN
  SELECT app.club_look_of(c.id, c.profile_key, c.profile_id) INTO v_look
  FROM public.clubs c WHERE c.id = p_club;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  IF v_look->'logo'->>'id' IS NOT NULL THEN
    PERFORM set_config('app.club_id', p_club::text, true);
    SELECT jsonb_build_object('id', p.id, 'width', p.width, 'height', p.height) INTO v_logo
    FROM public.public_pictures p
    WHERE p.club_id = p_club AND p.id = (v_look->'logo'->>'id')::uuid AND p.status = 'ready';
    PERFORM set_config('app.club_id', v_prev, true);
    v_look := v_look || jsonb_build_object('logo', v_logo);
  END IF;
  RETURN v_look;
END
$$;
--> statement-breakpoint

-- The public page with the club's look; app.public_site stays for servers
-- still running the version before.
CREATE FUNCTION app.public_site_v2(p_club uuid) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_site jsonb := app.public_site(p_club);
  v_prev text;
BEGIN
  IF v_site IS NULL THEN
    RETURN NULL;
  END IF;
  v_prev := app.public_scope(p_club);
  v_site := v_site || jsonb_build_object('look', app.club_look(p_club));
  PERFORM set_config('app.club_id', v_prev, true);
  RETURN v_site;
END
$$;
--> statement-breakpoint

-- As before (0118), with the logo from the look.
CREATE OR REPLACE FUNCTION app.public_picture_version(p_club uuid, p_picture uuid) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_prev text := app.public_scope(p_club);
  v_post record;
  v_version integer;
BEGIN
  IF v_prev IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT pp.version INTO v_version FROM public.public_pictures pp
  JOIN public.club_looks l ON l.club_id = pp.club_id AND l.logo_picture_id = pp.id
  WHERE pp.club_id = p_club AND pp.id = p_picture AND pp.status = 'ready';
  IF v_version IS NULL THEN
    SELECT p.id, p.kind, p.group_id INTO v_post FROM public.public_pictures pp
    JOIN public.public_posts p ON p.id = pp.post_id
    WHERE pp.club_id = p_club AND pp.id = p_picture AND p.status = 'published';
    IF FOUND AND (CASE WHEN v_post.group_id IS NULL THEN app.public_block_shown(p_club, 'news')
      ELSE EXISTS (SELECT 1 FROM app.public_group_states(p_club, v_post.group_id) st
        WHERE CASE v_post.kind WHEN 'match_report' THEN 'match_reports' ELSE 'blog' END
          = ANY (st.items)) END) THEN
      SELECT x.version INTO v_version FROM app.public_post_pictures(p_club, ARRAY[v_post.id]) x
      WHERE x.picture_id = p_picture;
    END IF;
  END IF;
  PERFORM set_config('app.club_id', v_prev, true);
  RETURN v_version;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.mirror_club_look(), app.site_from_club_look(), app.club_look(uuid),
  app.club_look_of(uuid, text, uuid), app.public_site_v2(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.club_look(uuid), app.club_look_of(uuid, text, uuid),
  app.public_site_v2(uuid) TO laganda_app;
--> statement-breakpoint

-- "The same colours in all clubs": the person's own.
ALTER TABLE public.accounts ADD COLUMN same_colours boolean DEFAULT false NOT NULL;
