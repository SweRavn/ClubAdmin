// SPDX-License-Identifier: AGPL-3.0-only
// The club's support forms (P3.26 part D): access is given only when a time
// was chosen, after the case is sent, and nothing that was written ends up in
// an address.
import { describe, expect, it } from "vitest";

import type { ApiCall } from "./form-action.ts";
import { SUPPORT_ACTIONS } from "./support-actions.ts";

const CLUB = "0199a000-0000-7000-8001-000000000001";
const ID = "0199a000-0000-7000-8002-000000000001";
const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries({ clubId: CLUB, ...values })) data.append(name, value);
  return data;
};
const create = SUPPORT_ACTIONS["support-create"]!;
const CASE = { subject: "Hemligt", body: "Text" };

describe("writing to the support", () => {
  it("sends the case, and gives no access unless a time was chosen", () => {
    for (const hours of ["", "0", "2", "9999", "1; 24"]) {
      const calls = create.call(form({ ...CASE, hours })) as ApiCall[];
      expect(calls, hours).toHaveLength(1);
      expect(calls[0]).toEqual({
        path: `/api/v1/clubs/${CLUB}/support-cases`,
        method: "POST",
        body: CASE,
      });
    }
  });

  it("gives access to the case it made, and shows it when only that fails", () => {
    const calls = create.call(form({ ...CASE, hours: "24" })) as ApiCall[];
    expect(calls).toHaveLength(2);
    expect(calls[1]).toMatchObject({ method: "PUT", body: { hours: 24 } });
    expect(calls[1]!.pathFrom?.({ id: ID })).toBe(
      `/api/v1/clubs/${CLUB}/support-cases/${ID}/access`,
    );
    expect(calls[1]!.pathFrom?.({ id: "../x" })).toBeNull();
    expect(calls[1]!.failedAt?.({ id: ID })).toBe(`/clubs/${CLUB}/support/${ID}`);
    const next = create.done(form(CASE), null, [{ id: ID }, { ok: true }]);
    expect(next).toBe(`/clubs/${CLUB}/support/${ID}?done=created`);
  });

  it("sends nothing without real IDs or a time", () => {
    const access = SUPPORT_ACTIONS["support-access"]!;
    expect(access.call(form({ caseId: ID }))).toBeNull();
    expect(access.call(form({ caseId: "x", hours: "1" }))).toBeNull();
    expect(SUPPORT_ACTIONS["support-access-end"]!.call(form({ caseId: ID }))).toMatchObject({
      method: "DELETE",
    });
  });
});
