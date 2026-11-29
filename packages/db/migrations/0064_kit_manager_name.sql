-- P2.11 (ADR 0058): the template club role `kit_manager` is called
-- "Klädansvarig" (clubs often have their own "Materialansvarig" for balls
-- and nets). Only rows still carrying 0063's name are renamed.
UPDATE public.club_type_roles
SET names = '{"sv": "Klädansvarig", "en": "Kit manager", "nb": "Klesansvarlig"}'::jsonb
WHERE key = 'kit_manager' AND scope = 'club' AND names->>'sv' = 'Materialansvarig';
--> statement-breakpoint

DO $$
DECLARE
  v_club uuid;
BEGIN
  FOR v_club IN SELECT id FROM public.clubs ORDER BY id LOOP
    PERFORM set_config('app.club_id', v_club::text, true);
    UPDATE public.roles
    SET names = '{"sv": "Klädansvarig", "en": "Kit manager", "nb": "Klesansvarlig"}'::jsonb,
      version = version + 1
    WHERE club_id = v_club AND scope = 'club' AND template_key = 'kit_manager'
      AND names->>'sv' = 'Materialansvarig';
  END LOOP;
  PERFORM set_config('app.club_id', '', true);
END
$$;
