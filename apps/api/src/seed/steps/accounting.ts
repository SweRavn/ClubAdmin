// SPDX-License-Identifier: AGPL-3.0-only
// Demo bookkeeping (P3.5, ADR 0063; docs/seed-data.md), through the
// accounting services as the treasurers would keep the books:
// - SVK: the Swedish template; last year closed and adopted by the annual
//   meeting (an event with its decision, discharge granted); this year open
//   in SEK (cash method, VAT off) with about 30 posted vouchers over the
//   past months (membership fees, LOK grant, hall rent, cup fees, equipment,
//   one in DKK for a Danish cup, one reversed), two drafts waiting, cost
//   centres for its groups, two projects (the autumn cup, linked to its
//   event, and the cup in Odense) and a locked month. Sara (treasurer) asked to
//   reopen last year; Anna (chair) signed, Mikael (auditor) has not. A
//   folder "Bokföring" for the receipts (treasurer, auditor and chair).
// - FIL: the Norwegian template in NOK, accrual method, Kari as treasurer,
//   a dozen vouchers, one in SEK for a cup in Sweden.
// IKN keeps no books. Rates are given by hand (no network in the seed).

import { sql, type TenantContext } from "@laganda/db";
import type { VoucherLineInput } from "@laganda/shared";

import type { DemoStep } from "../environment.ts";

const DAY = 86_400_000;

export const accountingDemoStep: DemoStep = {
  name: "accounting",
  async run(env, _data, core) {
    const s = env.services;
    const id = (key: string) => {
      const value = core.ids.get(key);
      if (!value) throw new Error(`no id for ${key}`);
      return value;
    };
    const as = (persona: string, club: string): TenantContext => ({
      actorKind: "person",
      personId: id(persona),
      clubId: id(club),
      requestId: "seed:accounting",
    });
    const now = env.clock.now.getTime();
    const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
    const today = iso(now);
    const year = new Date(now).getUTCFullYear();
    const jan1 = Date.UTC(year, 0, 1);
    /** n dates spread evenly from 1 January to yesterday (all on 1 January early in the year). */
    const spread = (n: number, from = jan1, to = now - DAY) =>
      Array.from({ length: n }, (_, i) =>
        iso(from + Math.floor(((Math.max(to, from) - from) * i) / Math.max(n - 1, 1))),
      );

    const post = async (
      ctx: TenantContext,
      seriesId: string,
      date: string,
      text: string,
      lines: VoucherLineInput[],
    ) => {
      const draft = await s.accounting.createDraft(ctx, { seriesId, date, text, lines });
      return s.accounting.post(ctx, draft.voucher.id);
    };
    const pair = (
      debit: string,
      credit: string,
      amount: number,
      extra: Partial<VoucherLineInput> = {},
    ): VoucherLineInput[] => [
      { accountId: debit, debitMinor: amount, ...extra },
      { accountId: credit, creditMinor: amount },
    ];

    /** Strandvikens VK (Sara). */
    const svkBooks = async () => {
      const sara = as("sara", "svk");
      await s.accounting.enable(sara, {
        template: "se.sports_club",
        fiscalYear: {
          startsOn: `${year - 1}-01-01`,
          endsOn: `${year - 1}-12-31`,
          currency: "SEK",
          method: "cash",
        },
      });
      // A folder for the receipts, only for those who keep or audit the books (and the chair).
      const bookRoles = await env.db.withTenant(sara, (tx) =>
        tx.execute<{ id: string }>(sql`
        SELECT id FROM public.roles
        WHERE club_id = app.current_club_id() AND scope = 'club'
          AND template_key IN ('treasurer', 'auditor', 'chair')
        ORDER BY template_key`),
      );
      await s.documents.createFolder(
        sara,
        { groupId: null },
        {
          name: "Bokföring",
          audience: bookRoles.rows.map((r) => ({ kind: "club_role" as const, roleId: r.id })),
        },
      );
      const svk = await chart(sara);
      const lastYear = (await s.accounting.years(sara))[0]!;
      const lastSeries = (await s.accounting.seriesOfYear(sara, lastYear.id))[0]!;
      // Last year in brief: fees and grants in, rent and cups out.
      const last = [
        ["Medlemsavgifter vår", "1930", "3010", 4_250_000],
        ["Träningsavgifter vår", "1930", "3020", 3_120_000],
        ["LOK-stöd vår", "1930", "3981", 1_840_000],
        ["Hallhyra vår", "5010", "1930", 2_400_000],
        ["Höstcupen, anmälningar", "1930", "3030", 960_000],
        ["Bollar och nät", "5420", "1930", 418_000],
        ["Träningsavgifter höst", "1930", "3020", 3_040_000],
        ["Hallhyra höst", "5010", "1930", 2_450_000],
      ] as const;
      const lastDates = spread(last.length, Date.UTC(year - 1, 0, 20), Date.UTC(year - 1, 10, 30));
      for (const [i, [text, debit, credit, amount]] of last.entries()) {
        await post(sara, lastSeries.id, lastDates[i]!, text, pair(svk(debit), svk(credit), amount));
      }
      const thisYear = await s.accounting.createYear(sara, {
        startsOn: `${year}-01-01`,
        endsOn: `${year}-12-31`,
        currency: "SEK",
        method: "cash",
      });
      await s.accounting.closeYear(sara, lastYear.id);

      // The annual meeting adopted last year's accounts (an event with its decision).
      const meetingDay = Math.min(Date.UTC(year, 2, 15), now - 2 * DAY);
      if (iso(meetingDay) > `${year - 1}-12-31`) {
        const anna = as("anna", "svk");
        const meeting = await s.events.createEvent(anna, {
          title: "Årsmöte",
          description: "Årsmöte för Strandvikens VK.",
          audience: "club",
          startsAt: new Date(meetingDay + 18 * 3_600_000).toISOString(),
          endsAt: new Date(meetingDay + 20 * 3_600_000).toISOString(),
          locationText: "Klubbrummet, Strandvikshallen",
          publish: true,
        });
        const key = { kind: "event" as const, id: meeting.event.id };
        await s.meetings.putAgenda(anna, key, {
          items: [
            { title: "Mötets öppnande", minutes: "Anna öppnade mötet." },
            {
              title: "Resultat- och balansräkning",
              minutes: "Sara redogjorde för räkenskaperna. Revisorn tillstyrkte fastställelse.",
              decisions: [`Årsmötet fastställer resultat- och balansräkningen för ${year - 1}.`],
            },
            {
              title: "Ansvarsfrihet",
              decisions: ["Årsmötet beviljar styrelsen ansvarsfrihet."],
            },
            {
              title: "Verksamhetsplan och budget",
              key: "budget",
              minutes: "Sara gick igenom styrelsens förslag till budget.",
              decisions: [`Årsmötet fastställer budgeten för ${year}.`],
            },
          ],
        });
        core.ids.set("svk-annual-meeting", meeting.event.id);
        const agenda = await s.meetings.agenda(anna, key);
        const item = agenda.items.find((x) => x.title === "Resultat- och balansräkning");
        const decision = item ? agenda.decisions.get(item.id)?.[0] : undefined;
        await s.yearAdoption.adopt(sara, lastYear.id, {
          body: "annual_meeting",
          adoptedOn: iso(meetingDay),
          eventId: meeting.event.id,
          decisionId: decision?.id ?? null,
          discharge: "granted",
        });
      }

      // This year: cost centres for the groups, then the vouchers.
      const centres = new Map<string, string>();
      for (const [key, code, name] of [
        ["svk-f2017", "F2017", "F2017"],
        ["svk-minivolley", "MINI", "Minivolley"],
        ["svk-herr", "HERR", "Herrlaget"],
      ] as const) {
        const object = await s.accounting.createObject(sara, {
          dimension: "cost_centre",
          code,
          name,
          groupId: id(key),
        });
        centres.set(key, object.id);
      }
      // Two projects: what each cup brought in and cost, whichever group it was for.
      const { rows: cups } = await env.db.withTenant(sara, (tx) =>
        tx.execute<{ id: string }>(sql`
          SELECT id FROM public.events
          WHERE club_id = app.current_club_id() AND title = 'Höstcupen i Strandviken'
          ORDER BY id LIMIT 1`),
      );
      const projects = new Map<string, string>();
      for (const [code, name, eventId] of [
        ["HOSTCUP", "Höstcupen", cups[0]?.id ?? null],
        ["ODENSE", "Cup i Odense", null],
      ] as const) {
        const object = await s.accounting.createObject(sara, {
          dimension: "project",
          code,
          name,
          eventId,
        });
        projects.set(code, object.id);
      }
      const series = (await s.accounting.seriesOfYear(sara, thisYear.id))[0]!;
      const plan: [string, string, string, number, string?, string?][] = [];
      const months = ["januari", "februari", "mars", "april", "maj", "juni"];
      for (let i = 0; i < 6; i += 1) {
        plan.push([`Medlemsavgifter ${months[i]}`, "1930", "3010", 680_000 + i * 15_000]);
        plan.push([
          `Träningsavgifter ${months[i]}`,
          "1930",
          "3020",
          520_000 + i * 10_000,
          "svk-f2017",
        ]);
        plan.push([`Hallhyra ${months[i]}`, "5010", "1930", 410_000, "svk-herr"]);
      }
      plan.push(["LOK-stöd vår", "1930", "3981", 1_920_000]);
      plan.push(["Minivolleyns träningsavgifter", "1930", "3020", 360_000, "svk-minivolley"]);
      plan.push([
        "Höstcupen, anmälningsavgifter",
        "1930",
        "3030",
        1_050_000,
        "svk-f2017",
        "HOSTCUP",
      ]);
      plan.push(["Cupavgift Strandvikscupen", "4140", "1930", 300_000, "svk-f2017"]);
      plan.push(["Nya matchbollar", "5420", "1930", 289_000, "svk-herr", "HOSTCUP"]);
      plan.push(["Nät och antenner", "5420", "1930", 154_000, "svk-minivolley"]);
      plan.push(["Försäkring", "6310", "1930", 640_000]);
      plan.push(["Domare seriespel", "4120", "1930", 180_000, "svk-herr"]);
      plan.push(["Licenser", "4130", "1930", 220_000, "svk-herr"]);
      plan.push(["Matchställ", "5430", "1930", 892_000, "svk-f2017"]);
      const dates = spread(plan.length + 2);
      for (const [i, [text, debit, credit, amount, group, cup]] of plan.entries()) {
        // The cost centre is on the income or the cost, not on the bank (as the budgets read it).
        const costCentreId = group ? (centres.get(group) ?? null) : null;
        const projectId = cup ? (projects.get(cup) ?? null) : null;
        const lines = pair(svk(debit), svk(credit), amount);
        const own = svk(debit === "1930" ? credit : debit);
        await post(
          sara,
          series.id,
          dates[i]!,
          text,
          lines.map((l) =>
            costCentreId && l.accountId === own ? { ...l, costCentreId, projectId } : l,
          ),
        );
      }
      // A cup in Denmark, paid in DKK (rate by hand, 1.55 SEK per DKK).
      await post(sara, series.id, dates[plan.length]!, "Cup i Odense, anmälan", [
        {
          accountId: svk("4140"),
          debitMinor: 232_500,
          foreign: {
            amountMinor: 150_000,
            currency: "DKK",
            rate: "1.55",
            rateDate: dates[plan.length],
          },
          costCentreId: centres.get("svk-f2017") ?? null,
          projectId: projects.get("ODENSE") ?? null,
        },
        { accountId: svk("1930"), creditMinor: 232_500 },
      ]);
      // A voucher booked on the wrong account, reversed.
      const wrong = await post(
        sara,
        series.id,
        dates[plan.length + 1]!,
        "Bollar (fel konto)",
        pair(svk("6310"), svk("1930"), 99_000),
      );
      const reversal = await s.accounting.reverse(sara, wrong.voucher.id, {
        date: dates[plan.length + 1]!,
      });
      await s.accounting.post(sara, reversal.voucher.id);
      // A month locked (the one before last), when it is this year's.
      const locked = new Date(
        Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth() - 1, 0),
      );
      if (locked.getUTCFullYear() === year) {
        await s.accounting.lockPeriod(sara, thisYear.id, { through: iso(locked.getTime()) });
      }
      // Two drafts waiting.
      for (const [text, debit, credit, amount] of [
        ["Kioskinköp (kvitto saknas)", "4020", "1930", 74_500],
        ["Hallhyra (faktura)", "5010", "1930", 410_000],
      ] as const) {
        await s.accounting.createDraft(sara, {
          seriesId: series.id,
          date: today,
          text,
          lines: pair(svk(debit), svk(credit), amount),
        });
      }

      // Sara asked to reopen last year (a grant booked twice); Anna signed, Mikael has not.
      const adopted = (await s.accounting.years(sara)).find((y) => y.id === lastYear.id);
      if (adopted?.status === "adopted") {
        const request = await s.yearAdoption.request(sara, lastYear.id, {
          reason: "LOK-stödet för hösten bokfördes två gånger; resultatet är 18 400 kr för högt.",
          signers: [id("anna"), id("mikael")],
        });
        await s.yearAdoption.sign(as("anna", "svk"), request.reopening.id, { decision: "approve" });
      }
    };

    /** Fjordvik IL (Kari). */
    const filBooks = async () => {
      const kari = as("kari", "fil");
      await s.accounting.enable(kari, {
        template: "no.sports_club",
        fiscalYear: {
          startsOn: `${year}-01-01`,
          endsOn: `${year}-12-31`,
          currency: "NOK",
          method: "accrual",
        },
      });
      const fil = await chart(kari);
      const filYear = (await s.accounting.years(kari))[0]!;
      const filSeries = (await s.accounting.seriesOfYear(kari, filYear.id))[0]!;
      const filPlan = [
        ["Medlemskontingent", "1920", "3100", 1_850_000],
        ["Treningsavgift J2014", "1920", "3110", 960_000],
        ["Treningsavgift veteraner", "1920", "3110", 420_000],
        ["Leie av hall, januar–mars", "6300", "1920", 780_000],
        ["Lokale aktivitetsmidler", "1920", "3420", 1_200_000],
        ["Grasrotandelen", "1920", "3460", 214_000],
        ["Idrettsutstyr", "6550", "1920", 356_000],
        ["Dommere", "7430", "1920", 120_000],
        ["Forsikring", "7500", "1920", 410_000],
        ["Leie av hall, april–juni", "6300", "1920", 780_000],
        ["Bankgebyrer", "7770", "1920", 12_500],
      ] as const;
      const filDates = spread(filPlan.length + 1);
      for (const [i, [text, debit, credit, amount]] of filPlan.entries()) {
        await post(kari, filSeries.id, filDates[i]!, text, pair(fil(debit), fil(credit), amount));
      }
      // A cup in Sweden, paid in SEK (rate by hand, 0.98 NOK per SEK).
      await post(kari, filSeries.id, filDates[filPlan.length]!, "Cup i Strandviken, påmelding", [
        {
          accountId: fil("7440"),
          debitMinor: 294_000,
          foreign: {
            amountMinor: 300_000,
            currency: "SEK",
            rate: "0.98",
            rateDate: filDates[filPlan.length],
          },
        },
        { accountId: fil("1920"), creditMinor: 294_000 },
      ]);
    };

    // Two clubs' books do not touch each other.
    await Promise.all([svkBooks(), filBooks()]);

    // The events are history, not news (as the governing step's).
    await env.db.withSystem("seed:accounting", {}, (tx) =>
      tx.execute(sql`
        INSERT INTO outbox.deliveries (event_id, handler)
        SELECT e.id, 'notifications' FROM outbox.events e
        WHERE e.status <> 'done' AND e.type <> 'accounting.reopening.requested'
        ON CONFLICT DO NOTHING`),
    );

    /** The club's accounts by number. */
    async function chart(ctx: TenantContext): Promise<(number: string) => string> {
      const byNumber = new Map<string, string>();
      let cursor: string | undefined;
      do {
        const page = await s.accounting.accounts(ctx, {
          limit: 500,
          ...(cursor ? { cursor } : {}),
        });
        for (const a of page.items) byNumber.set(a.number, a.id);
        cursor = page.nextCursor ?? undefined;
      } while (cursor);
      return (number) => {
        const accountId = byNumber.get(number);
        if (!accountId) throw new Error(`no account ${number}`);
        return accountId;
      };
    }
  },
};
