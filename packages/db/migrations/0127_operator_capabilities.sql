-- P3.26 part B (ADR 0084 decision 4): what each platform operator may do.
-- A person in platform_operators may open the console; each capability opens
-- a part of it. Managed in the console by those with `operators`, and on the
-- server (packages/devtools/src/operator.ts).
SET LOCAL lock_timeout = '3s';
--> statement-breakpoint
ALTER TABLE public.platform_operators
  -- What the other operators call them; typed at the appointment, so that the
  -- console never reads a person's record.
  ADD COLUMN label text CHECK (char_length(label) BETWEEN 1 AND 80),
  -- A volunteer in the community's support: `support` only, and only after
  -- signing the confidentiality agreement.
  ADD COLUMN volunteer boolean NOT NULL DEFAULT false,
  ADD COLUMN agreement_signed_on date,
  ADD CONSTRAINT platform_operators_volunteer CHECK (NOT volunteer OR agreement_signed_on IS NOT NULL);
--> statement-breakpoint
CREATE TABLE public.platform_operator_capabilities (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  person_id uuid NOT NULL REFERENCES public.people(id),
  capability text NOT NULL,
  valid_from timestamptz NOT NULL DEFAULT now(),
  valid_to timestamptz,
  -- Null when given on the server.
  granted_by_person_id uuid REFERENCES public.people(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT platform_operator_capabilities_capability CHECK (
    capability IN ('support', 'clubs', 'billing', 'messages', 'maintenance', 'operators')),
  CONSTRAINT platform_operator_capabilities_valid_period CHECK (valid_to IS NULL OR valid_to >= valid_from)
);
CREATE UNIQUE INDEX platform_operator_capabilities_open_unique
  ON public.platform_operator_capabilities (person_id, capability) WHERE valid_to IS NULL;
--> statement-breakpoint
-- Everyone who was an operator before could do everything.
INSERT INTO public.platform_operator_capabilities (person_id, capability)
SELECT o.person_id, c.capability
FROM public.platform_operators o
CROSS JOIN unnest(ARRAY['support', 'clubs', 'billing', 'messages', 'maintenance', 'operators']) AS c(capability)
WHERE o.valid_to IS NULL;
--> statement-breakpoint
-- The acting person is an operator acting as one, and holds the capability.
CREATE FUNCTION app.has_operator_capability(p_capability text) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT app.is_platform_operator() AND EXISTS (
    SELECT 1 FROM public.platform_operator_capabilities c
    WHERE c.person_id = app.current_person_id() AND c.capability = p_capability AND c.valid_to IS NULL
  )
$$;
GRANT EXECUTE ON FUNCTION app.has_operator_capability(text) TO laganda_app, laganda_operator;
--> statement-breakpoint
-- Volunteers hold `support` only, whoever writes the row.
CREATE FUNCTION app.guard_operator_capability() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  IF NEW.capability <> 'support' AND NEW.valid_to IS NULL AND EXISTS (
    SELECT 1 FROM public.platform_operators o
    WHERE o.person_id = NEW.person_id AND o.valid_to IS NULL AND o.volunteer
  ) THEN
    RAISE EXCEPTION 'a volunteer holds support only' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER guard_volunteer BEFORE INSERT OR UPDATE ON public.platform_operator_capabilities
  FOR EACH ROW EXECUTE FUNCTION app.guard_operator_capability();
CREATE FUNCTION app.guard_volunteer_operator() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  IF NEW.volunteer AND NEW.valid_to IS NULL AND EXISTS (
    SELECT 1 FROM public.platform_operator_capabilities c
    WHERE c.person_id = NEW.person_id AND c.valid_to IS NULL AND c.capability <> 'support'
  ) THEN
    RAISE EXCEPTION 'a volunteer holds support only' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER guard_volunteer BEFORE INSERT OR UPDATE ON public.platform_operators
  FOR EACH ROW EXECUTE FUNCTION app.guard_volunteer_operator();
--> statement-breakpoint
-- The last holder of `operators` cannot be removed: nobody could then appoint
-- another without the server. The lock makes two removals at the same time
-- take turns.
CREATE FUNCTION app.guard_last_operator() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('laganda:last-operator', 0));
  IF NOT EXISTS (
    SELECT 1 FROM public.platform_operator_capabilities c
    JOIN public.platform_operators o ON o.person_id = c.person_id AND o.valid_to IS NULL
    WHERE c.capability = 'operators' AND c.valid_to IS NULL
  ) THEN
    RAISE EXCEPTION 'last_operator' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NULL;
END
$$;
CREATE TRIGGER guard_last_operator AFTER UPDATE ON public.platform_operator_capabilities
  FOR EACH ROW WHEN (OLD.capability = 'operators' AND OLD.valid_to IS NULL
    AND (NEW.valid_to IS NOT NULL OR NEW.capability <> 'operators'))
  EXECUTE FUNCTION app.guard_last_operator();
CREATE TRIGGER guard_last_operator AFTER UPDATE ON public.platform_operators
  FOR EACH ROW WHEN (OLD.valid_to IS NULL AND NEW.valid_to IS NOT NULL)
  EXECUTE FUNCTION app.guard_last_operator();
--> statement-breakpoint
ALTER TABLE public.platform_operator_capabilities ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_read ON public.platform_operator_capabilities FOR SELECT
  USING (app.is_system() OR person_id = app.current_person_id());
CREATE POLICY operators_manage ON public.platform_operator_capabilities TO laganda_app
  USING ((SELECT app.has_operator_capability('operators')))
  WITH CHECK ((SELECT app.has_operator_capability('operators')));
CREATE POLICY operator_tooling ON public.platform_operator_capabilities TO laganda_operator
  USING (true) WITH CHECK (true);
CREATE POLICY retention_access ON public.platform_operator_capabilities TO laganda_retention
  USING (true) WITH CHECK (true);
REVOKE INSERT, UPDATE, DELETE ON public.platform_operator_capabilities FROM laganda_app;
REVOKE DELETE ON public.platform_operator_capabilities FROM laganda_operator;
GRANT INSERT, UPDATE (valid_to, updated_at) ON public.platform_operator_capabilities TO laganda_app;
SELECT app.enable_updated_at('public.platform_operator_capabilities'),
  history.enable_history('public.platform_operator_capabilities');
--> statement-breakpoint
CREATE POLICY operators_manage ON public.platform_operators TO laganda_app
  USING ((SELECT app.has_operator_capability('operators')))
  WITH CHECK ((SELECT app.has_operator_capability('operators')));
GRANT INSERT, UPDATE (valid_to, updated_at) ON public.platform_operators TO laganda_app;
-- Operators see each other's labels: the console says who did what.
CREATE POLICY operators_read ON public.platform_operators FOR SELECT TO laganda_app
  USING ((SELECT app.is_platform_operator()));
--> statement-breakpoint
-- An invitation an operator sent for a club without a manager: the club and
-- the recipient see that it came from the platform, never which operator.
ALTER TABLE public.invitations ADD COLUMN by_operator boolean NOT NULL DEFAULT false;
