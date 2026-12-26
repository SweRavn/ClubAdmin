// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { FORM_ACTIONS } from "./actions.ts";
import { SECOND_FACTOR_ACTIONS } from "./second-factor-actions.ts";

const METHODS = ["POST", "PUT", "PATCH", "DELETE"];
/** `/api/v1/clubs/${clubId}/roles?x=1` and `/api/v1/clubs/{clubId}/roles` alike. */
const plain = (path: string) =>
  path.replace(/\$?\{(?:[^{}]|\{[^}]*\})*\}/g, "{}").split("?")[0] ?? path;

const document = JSON.parse(
  readFileSync(new URL("../../../../packages/api-client/openapi.json", import.meta.url), "utf8"),
) as { paths: Record<string, Record<string, { "x-second-factor"?: boolean }>> };
const endpoints = new Map<string, boolean>(
  Object.entries(document.paths).flatMap(([path, methods]) =>
    Object.entries(methods).map(
      ([method, endpoint]) =>
        [`${method.toUpperCase()} ${plain(path)}`, endpoint["x-second-factor"] === true] as const,
    ),
  ),
);

/** The endpoints an action calls, as far as its code says them out. */
function calledBy(name: string): string[] {
  const code = String(Reflect.get(FORM_ACTIONS[name] ?? {}, "call"));
  const paths = [...code.matchAll(/["`](\/api\/v1\/[^"`]*)["`]/g)].map((m) => plain(m[1] ?? ""));
  return paths
    .flatMap((path) =>
      METHODS.filter((m) => code.includes(`"${m}"`)).map((method) => `${method} ${path}`),
    )
    .filter((endpoint) => endpoints.has(endpoint));
}

describe("actions that need a second factor", () => {
  it("exist", () => {
    expect([...SECOND_FACTOR_ACTIONS].filter((name) => !(name in FORM_ACTIONS))).toEqual([]);
  });

  it("include every action whose endpoint always asks for one", () => {
    const missing = Object.keys(FORM_ACTIONS).filter((name) => {
      const called = calledBy(name);
      return (
        called.length > 0 &&
        called.every((endpoint) => endpoints.get(endpoint)) &&
        !SECOND_FACTOR_ACTIONS.has(name)
      );
    });
    expect(missing).toEqual([]);
  });

  it("do not include an action whose endpoint does not", () => {
    const wrong = [...SECOND_FACTOR_ACTIONS].filter((name) => {
      const called = calledBy(name);
      return called.length > 0 && !called.some((endpoint) => endpoints.get(endpoint));
    });
    expect(wrong).toEqual([]);
  });
});
