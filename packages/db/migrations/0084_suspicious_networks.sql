-- Suspicious address ranges (S.1 part B, ADR 0018): sign-up and joining
-- requests from them always meet a proof-of-work challenge. Kept by the
-- platform's operators, for the whole installation; every entry ends by
-- itself (addresses change hands) and is then deleted. Readable by the
-- system (the API's copy in memory) and operators only.
CREATE TABLE public.suspicious_networks (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  network cidr NOT NULL CONSTRAINT suspicious_networks_network_key UNIQUE,
  note text NOT NULL DEFAULT '' CONSTRAINT suspicious_networks_note CHECK (char_length(note) <= 200),
  expires_at timestamptz NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE public.suspicious_networks ENABLE ROW LEVEL SECURITY;
CREATE POLICY suspicious_networks_all ON public.suspicious_networks
  USING ((SELECT app.is_system()) OR (SELECT app.is_platform_operator()))
  WITH CHECK ((SELECT app.is_system()) OR (SELECT app.is_platform_operator()));
SELECT app.enable_updated_at('public.suspicious_networks');
-- An address can point at a person: the history keeps that an entry was
-- made and removed, not which addresses.
SELECT history.enable_history('public.suspicious_networks', ARRAY['network', 'note']);
