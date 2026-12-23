-- The club's roles with their permissions are read on many pages. With the
-- role in the index the table itself is not read: ordered by permission the
-- rows are spread over all of its pages, and the planner's choice between
-- the ways to read them doubled the pages of a request.
-- Small table (a few hundred rows per club): built within the migration.
CREATE INDEX role_permissions_club_permission_role_idx
  ON public.role_permissions (club_id, permission, role_id);
DROP INDEX public.role_permissions_club_permission_idx;
