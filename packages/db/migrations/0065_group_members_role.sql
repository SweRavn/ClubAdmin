-- P3.2 (administration in the app): a group's roster names each membership's
-- group role, so the app shows and changes club-defined group roles. The
-- view gets `role_id` as its last column (CREATE OR REPLACE VIEW may only
-- append columns); everything else as in 0061.

CREATE OR REPLACE VIEW app.visible_group_members WITH (security_invoker = true, security_barrier = true) AS
SELECT gm.id, gm.club_id, gm.group_id, gm.person_id, gm.function, gm.valid_from,
       lower(p.family_name) || ' ' || lower(p.given_name) AS sort_name,
       lower(p.given_name) || ' ' || lower(p.family_name) AS sort_given_name,
       gm.guest,
       gm.role_id
FROM public.group_memberships gm
JOIN public.people p ON p.id = gm.person_id
LEFT JOIN public.club_profiles cp ON cp.club_id = gm.club_id AND cp.person_id = gm.person_id
WHERE gm.valid_to IS NULL AND (
  app.viewer_privileged()
  OR NOT (p.protected_identity OR coalesce(cp.protected_identity_club, false))
  OR gm.person_id = ANY ((SELECT app.self_and_wards())::uuid[])
);
