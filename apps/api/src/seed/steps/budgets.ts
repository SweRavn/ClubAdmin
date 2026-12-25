// SPDX-License-Identifier: AGPL-3.0-only
// Demo budgets (P3.10, ADR 0076; docs/seed-data.md), through the budgets
// service as the personas would use it:
// - SVK keeps its books here: this year's budget on accounts, with lines
//   for the club, Volleybollsektionen, Volleyboll ungdom and three teams;
//   version 1 adopted by the annual meeting (its decision linked), version
//   2 by the board in the autumn, so the follow-up shows the vouchers of
//   the accounting step beside both. Next year's is a draft: Sara filled in
//   F2017's lines as the team's cash keeper; the other teams' are empty.
// - IKN has no books: next year's budget by categories, proposed after the
//   board meeting of last week, on the agenda of the annual meeting of 12
//   March (called by the announcements step) with the proposal as a paper.
// - FIL and the others have no budget.
// After the accounting, cash desks and sections steps.

import { sql, type TenantContext } from "@laganda/db";
import { DOCUMENT_DEFAULT_CLUB_LIMIT_BYTES } from "@laganda/shared";

import { AccountingReportsService } from "../../modules/accounting/index.ts";
import { BudgetOutcomes } from "../../modules/budget-outcomes/index.ts";
import { BudgetsService } from "../../modules/budgets/index.ts";
import { DocumentsService } from "../../modules/documents/index.ts";
import type { DemoStep } from "../environment.ts";

const DAY = 86_400_000;

export const budgetsDemoStep: DemoStep = {
  name: "budgets",
  async run(env, _data, core) {
    const s = env.services;
    const id = (key: string) => {
      const value = core.ids.get(key);
      if (!value) throw new Error(`budgets seed: no id for ${key}`);
      return value;
    };
    const as = (persona: string, club: string): TenantContext => ({
      actorKind: "person",
      personId: id(persona),
      clubId: id(club),
      requestId: "seed:budgets",
    });
    const budgets = new BudgetsService(env.db, {
      accounting: s.accounting,
      reports: new AccountingReportsService(env.db),
      outcomes: new BudgetOutcomes(),
      // With the seed's file storage, for the paper.
      documents: new DocumentsService(env.db, {
        storage: env.storage ?? null,
        clubLimitBytes: () => Promise.resolve(DOCUMENT_DEFAULT_CLUB_LIMIT_BYTES),
      }),
      meetings: s.meetings,
      entitlements: { has: () => Promise.resolve(true) },
    });
    const now = env.clock.now.getTime();
    const year = env.clock.now.getUTCFullYear();
    const iso = (t: number) => new Date(t).toISOString().slice(0, 10);

    // --- SVK ---------------------------------------------------------------------------
    const sara = as("sara", "svk");
    const accounts = new Map(
      (
        await env.db.withTenant(sara, (tx) =>
          tx.execute<{ id: string; number: string }>(sql`
            SELECT id, number FROM public.accounting_accounts
            WHERE club_id = app.current_club_id()`),
        )
      ).rows.map((a) => [a.number, a.id]),
    );
    const line = (number: string, amountMinor: number, months: number[] | null = null) => {
      const accountId = accounts.get(number);
      if (!accountId) throw new Error(`budgets seed: no account ${number}`);
      return { accountId, amountMinor, months };
    };
    const current = await budgets.createBudget(sara, {
      startsOn: `${year}-01-01`,
      endsOn: `${year}-12-31`,
    });
    const first = current.versions[0]!.id;
    const inMonth = (month: number, amount: number) =>
      Array.from({ length: 12 }, (_, i) => (i === month - 1 ? amount : 0));
    const plan: [string | null, ReturnType<typeof line>[]][] = [
      [null, [line("3010", 8_400_000), line("3981", 3_800_000), line("6310", 640_000)]],
      ["svk-section", [line("3510", 1_500_000), line("7610", 600_000)]],
      ["svk-section-youth", [line("5410", 250_000), line("7610", 350_000)]],
      [
        "svk-f2017",
        [
          line("3020", 6_400_000),
          line("3030", 1_000_000, inMonth(9, 1_000_000)),
          line("4140", 600_000),
          line("5430", 800_000, inMonth(3, 800_000)),
        ],
      ],
      ["svk-minivolley", [line("3020", 400_000), line("5420", 150_000)]],
      [
        "svk-herr",
        [
          line("5010", 4_920_000),
          line("4120", 360_000),
          line("4130", 220_000),
          line("5420", 300_000),
        ],
      ],
    ];
    await budgets.putLines(sara, first, {
      lines: plan.flatMap(([key, lines]) =>
        lines.map((l) => ({ groupId: key ? id(key) : null, ...l })),
      ),
    });
    await budgets.propose(sara, first, { note: "Oförändrade avgifter och en ny cup i september." });
    const meeting = core.ids.get("svk-annual-meeting");
    const adoptedAt = Math.min(Date.UTC(year, 2, 15), now - 2 * DAY);
    if (meeting) {
      const key = { kind: "event" as const, id: meeting };
      const agenda = await s.meetings.agenda(as("anna", "svk"), key);
      const item = agenda.items.find((i) => i.key === "budget");
      await budgets.adopt(sara, first, {
        body: "annual_meeting",
        adoptedOn: iso(adoptedAt),
        meeting: key,
        decisionId: item ? (agenda.decisions.get(item.id)?.[0]?.id ?? null) : null,
      });
    } else {
      await budgets.adopt(sara, first, { body: "annual_meeting", adoptedOn: iso(adoptedAt) });
    }
    // The autumn's revision, by the board: dearer hall hours, more from the cup.
    const revision = await budgets.createVersion(sara, current.id, {
      note: "Hyran för hallen höjs från hösten; fler lag är anmälda till cupen.",
    });
    await budgets.putLines(sara, revision.id, {
      lines: [
        { groupId: id("svk-herr"), ...line("5010", 5_160_000) },
        { groupId: id("svk-f2017"), ...line("3030", 1_200_000, inMonth(9, 1_200_000)) },
      ],
    });
    await budgets.propose(sara, revision.id, {});
    await budgets.adopt(sara, revision.id, {
      body: "board",
      adoptedOn: iso(Math.min(Date.UTC(year, 8, 10), now - DAY)),
    });

    // Next year: a draft where only F2017 has filled in its lines.
    const next = await budgets.createBudget(sara, {
      startsOn: `${year + 1}-01-01`,
      endsOn: `${year + 1}-12-31`,
    });
    await budgets.putGroupLines(sara, id("svk-f2017"), next.versions[0]!.id, {
      lines: [
        line("3020", 6_600_000),
        line("3030", 1_200_000, inMonth(9, 1_200_000)),
        line("4140", 700_000),
        line("5430", 300_000),
      ],
    });

    // --- IKN ---------------------------------------------------------------------------
    const peter = as("peter", "ikn");
    const nextYear = await budgets.createBudget(peter, {
      startsOn: `${year + 1}-01-01`,
      endsOn: `${year + 1}-12-31`,
    });
    const version = nextYear.versions[0]!.id;
    const categories = new Map(
      (await budgets.categories(peter)).map((c) => [c.names.sv, c.id] as const),
    );
    const about = (name: string, amountMinor: number, group: string | null = null) => {
      const categoryId = categories.get(name);
      if (!categoryId) throw new Error(`budgets seed: no category ${name}`);
      return { groupId: group ? id(group) : null, categoryId, amountMinor };
    };
    await budgets.putLines(peter, version, {
      lines: [
        about("Medlemsavgifter", 9_600_000),
        about("Bidrag", 4_200_000),
        about("Sponsring", 2_500_000),
        about("Hallhyror", 7_800_000),
        about("Träningsavgifter", 3_600_000, "ikn-p2012"),
        about("Material", 900_000, "ikn-p2012"),
        about("Träningsavgifter", 2_800_000, "ikn-f2015"),
        about("Material", 600_000, "ikn-f2015"),
      ],
    });
    await budgets.propose(peter, version, {
      note: "Styrelsens förslag efter styrelsemötet. Kostnaden för domare har ökat.",
    });
    // The annual meeting of 12 March, 18.30 in Sweden (always winter time).
    const march = Date.UTC(year, 2, 12, 17, 30);
    const starts = march > now ? march : Date.UTC(year + 1, 2, 12, 17, 30);
    const karin = as("karin", "ikn");
    const annual = await s.events.createEvent(karin, {
      title: "Årsmöte",
      description: "IK Norrbackas årsmöte. Handlingarna finns på dagordningen.",
      audience: "club",
      startsAt: new Date(starts).toISOString(),
      endsAt: new Date(starts + 2 * 3_600_000).toISOString(),
      locationText: "Klubbstugan",
      publish: true,
    });
    const key = { kind: "event" as const, id: annual.event.id };
    const template = (await s.meetings.templates(karin)).find((x) =>
      x.items.some((i) => i.key === "budget"),
    )!;
    await s.meetings.putAgenda(karin, key, {
      items: template.items.map((i) => ({ title: i.title, ...(i.key ? { key: i.key } : {}) })),
    });
    // The worker makes its PDF; without file storage there is no paper.
    if (env.storage) {
      await budgets.requestPapers(peter, version, {
        meeting: key,
        kinds: ["proposal"],
        includeTeams: true,
      });
    }
    // History, not news (as the announcements' and governing documents' steps).
    await env.db.withSystem("seed:budgets", {}, (tx) =>
      tx.execute(sql`
        INSERT INTO outbox.deliveries (event_id, handler)
        SELECT e.id, 'notifications' FROM outbox.events e WHERE e.status <> 'done'
        ON CONFLICT DO NOTHING`),
    );
  },
};
