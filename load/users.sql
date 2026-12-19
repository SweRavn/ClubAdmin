-- SPDX-License-Identifier: AGPL-3.0-only
-- The people the load tests act as (load/README.md): IDs only, from the
-- `load` seed scenario. One JSON document on one line:
--   psql -At -v clubs=10 -f load/users.sql > load/.data/users.json
-- Per load club: its manager, its cup, and per team the leaders, the
-- children with a parent each, the team's default chat, the next training
-- and the latest past one. Plus Storklubben (10,000 members), its manager,
-- its treasurer and its first team's chat with its members (the busy channel).
\set ON_ERROR_STOP on
SELECT json_build_object(
  'clubs', (
    SELECT coalesce(json_agg(c ORDER BY c.slug), '[]'::json) FROM (
      SELECT cl.id, cl.slug,
        (SELECT person_id FROM club_role_assignments
          WHERE club_id = cl.id AND role = 'club_manager' LIMIT 1) AS manager,
        (SELECT id FROM events WHERE club_id = cl.id AND title = 'Cup' LIMIT 1) AS cup,
        (SELECT json_agg(t ORDER BY t.name) FROM (
          SELECT g.id, g.name,
            (SELECT id FROM chats WHERE default_for_group_id = g.id AND archived_at IS NULL LIMIT 1) AS chat,
            (SELECT json_agg(person_id) FROM group_memberships
              WHERE group_id = g.id AND function IN ('head_coach', 'assistant_coach')) AS leaders,
            (SELECT json_agg(json_build_object('child', gm.person_id, 'parent', gu.guardian_person_id))
               FROM group_memberships AS gm
               JOIN guardianships AS gu ON gu.ward_person_id = gm.person_id
              WHERE gm.group_id = g.id AND gm.function = 'member') AS families,
            (SELECT a.id FROM activity_groups AS ag JOIN activities AS a ON a.id = ag.activity_id
              WHERE ag.group_id = g.id AND a.starts_at > now() + interval '1 hour'
              ORDER BY a.starts_at LIMIT 1) AS next,
            (SELECT a.id FROM activity_groups AS ag JOIN activities AS a ON a.id = ag.activity_id
              WHERE ag.group_id = g.id AND a.starts_at < now() - interval '2 hours'
              ORDER BY a.starts_at DESC LIMIT 1) AS last
          FROM groups AS g WHERE g.club_id = cl.id AND g.kind = 'team'
        ) AS t) AS teams
      FROM clubs AS cl
      WHERE cl.slug LIKE 'load-%' AND cl.slug <> 'load-large'
      ORDER BY substring(cl.slug FROM 6)::int
      LIMIT :clubs
    ) AS c
  ),
  'large', (
    SELECT json_build_object('id', cl.id,
      'manager', (SELECT person_id FROM club_role_assignments
                   WHERE club_id = cl.id AND role = 'club_manager' LIMIT 1),
      'treasurer', (SELECT person_id FROM club_role_assignments
                     WHERE club_id = cl.id AND role = 'treasurer' LIMIT 1),
      'chat', ch.id,
      'chatMembers', (SELECT json_agg(person_id) FROM chat_members WHERE chat_id = ch.id AND status = 'active'))
    FROM clubs AS cl
    LEFT JOIN LATERAL (
      SELECT c.id FROM groups AS g JOIN chats AS c ON c.default_for_group_id = g.id
       WHERE g.club_id = cl.id AND g.kind = 'team' AND c.archived_at IS NULL
       ORDER BY g.name LIMIT 1
    ) AS ch ON true
    WHERE cl.slug = 'load-large'
  )
);
