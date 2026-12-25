// SPDX-License-Identifier: AGPL-3.0-only
// No index that another covers, and no foreign key that reads a whole table
// without a stated reason (P3.26, docs/performance.md).
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { findIndexProblems } from "./index-checks.ts";
import { createTestDatabase, type TestDatabase, type TestSession } from "./testing/index.ts";

let t: TestDatabase;
let session: TestSession;

beforeAll(async () => {
  t = await createTestDatabase();
  session = await t.connect("admin");
});
afterAll(async () => {
  await session?.end();
  await t?.drop();
});
beforeEach(() => session.query("BEGIN"));
afterEach(() => session.query("ROLLBACK"));

const problems = async () =>
  (await findIndexProblems(session)).map(({ rule, object }) => `${rule} ${object}`);

describe("indexes of the migrated database", () => {
  it("has no covered index and no foreign key without an index, but for the exceptions", async () => {
    expect(await findIndexProblems(session)).toEqual([]);
  });

  it("reports an index that another covers", async () => {
    await session.query("CREATE INDEX probe_same ON public.payments (club_id, id)");
    await session.query("CREATE INDEX probe_prefix ON public.people_merges (kept_person_id, id)");
    await session.query(
      "CREATE INDEX probe_partial ON public.group_owners (group_id) WHERE valid_to IS NULL",
    );
    expect(await problems()).toEqual([
      "covered-index public.people_merges_kept_idx",
      "covered-index public.probe_partial",
      "covered-index public.probe_same",
    ]);
  });

  it("leaves indexes that do something another does not", async () => {
    await session.query("CREATE INDEX probe_order ON public.payments (club_id, id DESC)");
    await session.query(
      "CREATE INDEX probe_condition ON public.payments (club_id, id) WHERE status = 'paid'",
    );
    await session.query("CREATE INDEX probe_opclass ON public.clubs (slug text_pattern_ops)");
    await session.query("CREATE UNIQUE INDEX probe_unique ON public.chat_members (person_id)");
    // The unique one makes the plain one beside it unnecessary, not the reverse.
    expect(await problems()).toEqual(["covered-index public.chat_members_person_all_idx"]);
  });

  it("reports a foreign key without an index, also when the index leaves rows out", async () => {
    await session.query(`CREATE TABLE public.probe (
      id uuid PRIMARY KEY, club_id uuid NOT NULL REFERENCES public.clubs (id), group_id uuid,
      person_id uuid REFERENCES public.people (id), ended_at timestamptz,
      FOREIGN KEY (club_id, group_id) REFERENCES public.groups (club_id, id))`);
    const both = [
      "foreign-key public.probe(club_id, group_id)",
      "foreign-key public.probe(person_id)",
    ];
    expect(await problems()).toEqual(both);
    await session.query("CREATE INDEX probe_1 ON public.probe (person_id) WHERE ended_at IS NULL");
    await session.query("CREATE INDEX probe_2 ON public.probe (club_id, person_id)");
    expect(await problems()).toEqual(both);
    await session.query(
      "CREATE INDEX probe_3 ON public.probe (person_id) WHERE person_id IS NOT NULL",
    );
    await session.query("CREATE INDEX probe_4 ON public.probe (club_id, group_id)");
    expect(await problems()).toEqual([]);
  });

  it("reports an exception that is no longer needed", async () => {
    await session.query("CREATE INDEX probe ON public.invitations (club_role_id)");
    expect(await problems()).toEqual(["exception public.invitations(club_role_id)"]);
  });
});
