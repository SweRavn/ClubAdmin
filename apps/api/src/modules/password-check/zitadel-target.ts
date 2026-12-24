// SPDX-License-Identifier: AGPL-3.0-only
// The new passwords in the payload Zitadel's Actions v2 sends a target
// before it runs a request.

/** Fields that hold a new password in Zitadel's requests; never `currentPassword` or a hash. */
const NEW_PASSWORD_FIELDS = new Set(["password", "newPassword", "initialPassword"]);
const MAX_DEPTH = 8;

/**
 * The new passwords in a request (usually one). Zitadel's APIs nest them
 * differently (`newPassword.password`, `human.password.password.password`,
 * `initialPassword`, `admins[].human.password.password`), so they are found
 * by field name at any depth. Which methods are sent here is decided in
 * infra/zitadel/laganda.json (`passwordCheck.methods`).
 */
export function newPasswords(request: unknown): string[] {
  const found = new Set<string>();
  const walk = (value: unknown, depth: number) => {
    if (value === null || typeof value !== "object" || depth > MAX_DEPTH) return;
    for (const [key, child] of Object.entries(value)) {
      if (typeof child !== "string") walk(child, depth + 1);
      else if (NEW_PASSWORD_FIELDS.has(key) && child !== "") found.add(child);
    }
  };
  walk(request, 0);
  return [...found];
}
