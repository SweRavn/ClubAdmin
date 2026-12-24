// SPDX-License-Identifier: AGPL-3.0-only
export const ROLES = {
  owner: "laganda_owner",
  app: "laganda_app",
  operator: "laganda_operator",
  retention: "laganda_retention",
  updates: "laganda_updates",
} as const;

export type RoleKey = keyof typeof ROLES;

/** Environment variables holding each role's password (see .env.example). */
export const ROLE_PASSWORD_ENV: Record<RoleKey, string> = {
  owner: "DB_OWNER_PASSWORD",
  app: "DB_APP_PASSWORD",
  operator: "DB_OPERATOR_PASSWORD",
  retention: "DB_RETENTION_PASSWORD",
  updates: "DB_UPDATES_PASSWORD",
};
