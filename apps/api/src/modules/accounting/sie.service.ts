// SPDX-License-Identifier: AGPL-3.0-only
// SIE 4 export and import (P3.5 decision 11). The export writes a year for
// the auditor and other systems: the chart, the dimensions, the opening and
// closing balances, the result and every posted voucher, never a
// counterpart. The import fills an empty open year from another system: new
// accounts and objects, the opening balances and the vouchers. It is
// validated first (the dry run reports what would be imported and every
// error by line) and applied in one transaction or not at all.
import { getCountryPack, isSupportedCountry, localName } from "@clubadmin/country-packs";
import { audit, type Database, type TenantContext } from "@clubadmin/db";
import { productName } from "@clubadmin/i18n";
import {
  type AccountKind,
  SIE_IMPORT_MAX_BYTES,
  type SieImportInput,
  type SieImportReport,
  SieImportSchema,
  uuidv7,
} from "@clubadmin/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId, parseInput } from "../../platform/domain/run.ts";
import * as repo from "./accounting.repository.ts";
import * as reports from "./reports.repository.ts";
import * as sieRepo from "./sie.repository.ts";
import {
  decodePc8,
  encodePc8,
  readSie,
  type SieExport,
  type SieIssue,
  type SieKind,
  writeSie,
} from "./sie.ts";

const PROGRAM_VERSION = "1";
/** SIE's dimension numbers: 1 cost centre (kostnadsställe), 6 project. */
const DIMENSIONS = { cost_centre: 1, project: 6 } as const;
const DIMENSION_NAMES = {
  cost_centre: { sv: "Kostnadsställe", nb: "Kostnadssted", en: "Cost centre" },
  project: { sv: "Projekt", nb: "Prosjekt", en: "Project" },
};
const PAGE = 500;

const SIE_KIND: Record<AccountKind, SieKind> = {
  asset: "T",
  liability: "S",
  equity: "S",
  income: "I",
  expense: "K",
};
const SHEET = new Set<AccountKind>(["asset", "liability", "equity"]);

/** An imported account's kind: its #KTYP, or its class in the BAS numbering. */
export function kindOf(number: string, ktyp: SieKind | null): AccountKind {
  const equity = number.startsWith("20");
  switch (ktyp) {
    case "T":
      return "asset";
    case "S":
      return equity ? "equity" : "liability";
    case "I":
      return "income";
    case "K":
      return "expense";
    default:
      break;
  }
  const first = number[0];
  if (first === "1") return "asset";
  if (first === "2") return equity ? "equity" : "liability";
  if (first === "3") return "income";
  // Class 8: financial income (80–83) and the rest as costs.
  if (first === "8" && ["0", "1", "2", "3"].includes(number[1] ?? "")) return "income";
  return "expense";
}

export class SieService {
  private readonly db: Database;
  private readonly today: () => string;

  constructor(db: Database, today?: () => string) {
    this.db = db;
    this.today = today ?? (() => new Date().toISOString().slice(0, 10));
  }

  /** The year as a SIE 4 file (PC8 bytes) and its file name. */
  export(context: TenantContext, yearId: string): Promise<{ bytes: Buffer; fileName: string }> {
    return this.db.withTenant(context, async (tx) => {
      if (!(await repo.settings(tx))) throw new DomainError("accounting_off");
      const year = await repo.year(tx, yearId);
      if (!year) throw new DomainError("not_found");
      const club = await repo.clubInfo(tx);
      const language = club.defaultLocale.slice(0, 2);

      const accounts: repo.AccountRow[] = [];
      for (let cursor: string | null = null; ;) {
        const page = await repo.accounts(tx, { cursor, limit: PAGE });
        accounts.push(...page);
        if (page.length < PAGE) break;
        cursor = page.at(-1)?.id ?? null;
      }
      const objects = await repo.objects(tx);
      const sums = await reports.accountSums(tx, {
        yearId: year.id,
        from: year.startsOn,
        to: year.endsOn,
      });
      const vouchers: SieExport["vouchers"] = [];
      for (let cursor: string | null = null; ;) {
        const page = await reports.journal(tx, {
          yearId: year.id,
          from: year.startsOn,
          to: year.endsOn,
          cursor,
          limit: PAGE,
        });
        const lines = new Map<string, reports.JournalLine[]>();
        for (const l of page.lines) lines.set(l.voucherId, [...(lines.get(l.voucherId) ?? []), l]);
        for (const v of page.vouchers) {
          vouchers.push({
            series: v.series,
            number: v.number,
            date: v.date,
            text: v.text,
            registeredOn: v.postedAt.toISOString().slice(0, 10),
            lines: (lines.get(v.voucherId) ?? []).map((l) => ({
              account: l.number,
              objects: [
                ...(l.costCentre
                  ? [[DIMENSIONS.cost_centre, l.costCentre] as [number, string]]
                  : []),
                ...(l.project ? [[DIMENSIONS.project, l.project] as [number, string]] : []),
              ],
              amountMinor: l.amountMinor,
              text: l.text,
            })),
          });
        }
        if (page.vouchers.length < PAGE) break;
        cursor = page.vouchers.at(-1)?.voucherId ?? null;
      }
      vouchers.sort((a, b) => a.series.localeCompare(b.series) || a.number - b.number);

      const closingOf = (s: reports.AccountSums) => s.beforeMinor + s.debitMinor - s.creditMinor;
      const file: SieExport = {
        program: { name: productName(), version: PROGRAM_VERSION },
        generatedOn: this.today(),
        companyName: await sieRepo.clubName(tx),
        year: { startsOn: year.startsOn, endsOn: year.endsOn },
        currency: year.currency,
        accounts: accounts.map((a) => ({
          number: a.number,
          name: a.name,
          kind: SIE_KIND[a.kind],
          sru: a.sruCode,
        })),
        dimensions: (["cost_centre", "project"] as const).map((d) => ({
          id: DIMENSIONS[d],
          name: localName(DIMENSION_NAMES[d], language),
        })),
        objects: objects.map((o) => ({
          dimension: DIMENSIONS[o.dimension],
          code: o.code,
          name: o.name,
        })),
        opening: sums
          .filter((s) => SHEET.has(s.kind) && s.beforeMinor !== 0)
          .map((s) => ({ account: s.number, amountMinor: s.beforeMinor })),
        closing: sums
          .filter((s) => SHEET.has(s.kind) && closingOf(s) !== 0)
          .map((s) => ({ account: s.number, amountMinor: closingOf(s) })),
        result: sums
          .filter((s) => !SHEET.has(s.kind) && closingOf(s) !== 0)
          .map((s) => ({ account: s.number, amountMinor: closingOf(s) })),
        vouchers,
      };
      await audit.record(tx, {
        action: "accounting.sie.exported",
        resourceType: "accounting_fiscal_year",
        resourceId: year.id,
        changedFields: [],
      });
      return {
        bytes: encodePc8(writeSie(file)),
        fileName: `sie4-${year.startsOn.slice(0, 4)}-${year.id}.se`,
      };
    });
  }

  /** Validates a SIE file against an open, empty year and, unless a dry run, imports it. */
  import(context: TenantContext, input: SieImportInput): Promise<SieImportReport> {
    const data = parseInput(SieImportSchema, input);
    const bytes = Buffer.from(data.content, "base64");
    if (bytes.length > SIE_IMPORT_MAX_BYTES) throw new DomainError("sie_too_large");
    const file = readSie(decodePc8(bytes));
    return this.db.withTenant(context, async (tx) => {
      const me = actorPersonId(context);
      if (!(await repo.settings(tx))) throw new DomainError("accounting_off");
      const year = await repo.year(tx, data.fiscalYearId, true);
      if (!year) throw new DomainError("not_found");
      if (year.status !== "open") throw new DomainError("fiscal_year_not_open");
      const club = await repo.clubInfo(tx);
      const errors: SieIssue[] = [...file.issues];
      const warnings: SieIssue[] = [];
      const error = (line: number, code: string) => {
        if (errors.length < 100) errors.push({ line, code });
      };

      const wantsOpening = data.openingBalances && file.opening.length > 0;
      const wantsVouchers = data.vouchers && file.vouchers.length > 0;
      if (wantsOpening || wantsVouchers) {
        if (file.year?.startsOn !== year.startsOn || file.year.endsOn !== year.endsOn) {
          error(0, "sie_year_mismatch");
        }
        if ((file.currency ?? "SEK") !== year.currency) error(0, "sie_currency_mismatch");
      }

      // The chart: the file's accounts and those its balances and vouchers use.
      const used = new Map<string, number>();
      if (wantsOpening) for (const b of file.opening) used.set(b.account, b.line);
      if (wantsVouchers) {
        for (const v of file.vouchers) for (const l of v.lines) used.set(l.account, v.line);
      }
      const numbers = [...new Set([...file.accounts.keys(), ...used.keys()])];
      const existing = await sieRepo.accountsByNumbers(tx, numbers);
      const added: repo.AccountRow[] = [];
      const ids = new Map([...existing].map(([n, a]) => [n, a.id]));
      const kinds = new Map<string, AccountKind>([...existing].map(([n, a]) => [n, a.kind]));
      for (const n of numbers) {
        if (existing.has(n)) continue;
        const declared = file.accounts.get(n);
        if (!declared) {
          error(used.get(n) ?? 0, "sie_unknown_account");
          continue;
        }
        const id = uuidv7();
        const kind = kindOf(n, declared.kind);
        ids.set(n, id);
        kinds.set(n, kind);
        added.push({
          id,
          number: n,
          name: declared.name,
          kind,
          vatCode: null,
          sruCode: declared.sru,
          currency: null,
          active: true,
          used: false,
        });
      }

      // Objects: dimensions 1 and 6; others are left out with a warning.
      const dimensionOf = (id: number) =>
        id === DIMENSIONS.cost_centre
          ? "cost_centre"
          : id === DIMENSIONS.project
            ? "project"
            : null;
      const currentObjects = await repo.objects(tx);
      const objectIds = new Map(currentObjects.map((o) => [`${o.dimension}|${o.code}`, o.id]));
      const newObjects: {
        id: string;
        dimension: "cost_centre" | "project";
        code: string;
        name: string;
      }[] = [];
      const ignoredDimensions = new Set<number>();
      const objectId = (dim: number, code: string, line: number): string | null => {
        const dimension = dimensionOf(dim);
        if (!dimension) {
          if (!ignoredDimensions.has(dim)) warnings.push({ line, code: "sie_dimension_ignored" });
          ignoredDimensions.add(dim);
          return null;
        }
        if (!/^[A-Za-z0-9_-]{1,20}$/.test(code)) {
          error(line, "sie_invalid_object");
          return null;
        }
        const key = `${dimension}|${code}`;
        let id = objectIds.get(key);
        if (!id) {
          id = uuidv7();
          objectIds.set(key, id);
          const declared = file.objects.find((o) => o.dimension === dim && o.code === code);
          newObjects.push({ id, dimension, code, name: (declared?.name ?? code).slice(0, 100) });
        }
        return id;
      };
      for (const o of file.objects) objectId(o.dimension, o.code, 0);

      // Opening balances: balance sheet accounts, in balance, into a year without any.
      let opening: { accountId: string; amountMinor: number }[] = [];
      if (wantsOpening) {
        if (await sieRepo.hasOpeningBalances(tx, year.id)) {
          warnings.push({ line: file.opening[0]?.line ?? 0, code: "sie_opening_kept" });
        } else {
          const sums = new Map<string, number>();
          for (const b of file.opening) {
            const kind = kinds.get(b.account);
            if (kind && !SHEET.has(kind)) {
              warnings.push({ line: b.line, code: "sie_opening_not_balance_sheet" });
              continue;
            }
            sums.set(b.account, (sums.get(b.account) ?? 0) + b.amountMinor);
          }
          if ([...sums.values()].reduce((s, a) => s + a, 0) !== 0) {
            error(file.opening[0]?.line ?? 0, "sie_opening_unbalanced");
          }
          opening = [...sums]
            .filter(([, amount]) => amount !== 0)
            .flatMap(([n, amountMinor]) => {
              const accountId = ids.get(n);
              return accountId ? [{ accountId, amountMinor }] : [];
            });
        }
      }

      // Vouchers: into an empty year, each balanced and dated in the year.
      const vouchers: sieRepo.ImportedVoucher[] = [];
      const lines: sieRepo.ImportedLine[] = [];
      const seriesCodes = new Set<string>();
      let renumbered = 0;
      if (wantsVouchers) {
        if (await sieRepo.yearHasVouchers(tx, year.id)) error(0, "sie_year_not_empty");
        const bySeries = new Map<string, typeof file.vouchers>();
        for (const v of file.vouchers) {
          if (v.date < year.startsOn || v.date > year.endsOn)
            error(v.line, "sie_date_outside_year");
          else if (year.lockedThrough && v.date <= year.lockedThrough)
            error(v.line, "sie_date_locked");
          const nonZero = v.lines.filter((l) => l.amountMinor !== 0);
          if (nonZero.length < 2 || nonZero.reduce((s, l) => s + l.amountMinor, 0) !== 0) {
            error(v.line, "sie_voucher_unbalanced");
          }
          bySeries.set(v.series, [...(bySeries.get(v.series) ?? []), v]);
          seriesCodes.add(v.series);
        }
        for (const [, list] of bySeries) {
          const ordered = list
            .map((v, i) => ({ v, i }))
            .sort((a, b) => (a.v.number ?? Infinity) - (b.v.number ?? Infinity) || a.i - b.i);
          ordered.forEach(({ v }, index) => {
            const number = index + 1;
            if (v.number !== number) renumbered += 1;
            const id = uuidv7();
            vouchers.push({
              id,
              seriesId: v.series, // replaced by the series' ID below
              number,
              date: v.date,
              text: (v.text || `${v.series} ${v.number ?? number}`).slice(0, 200),
              sourceId: uuidv7(),
            });
            let position = 0;
            for (const l of v.lines) {
              if (l.amountMinor === 0) continue;
              position += 1;
              let costCentreId: string | null = null;
              let projectId: string | null = null;
              for (const [dim, code] of l.objects) {
                const oid = objectId(dim, code, v.line);
                if (dim === DIMENSIONS.cost_centre) costCentreId = oid;
                if (dim === DIMENSIONS.project) projectId = oid;
              }
              lines.push({
                voucherId: id,
                position,
                accountId: ids.get(l.account) ?? "",
                amountMinor: l.amountMinor,
                costCentreId,
                projectId,
                text: l.text,
              });
            }
          });
        }
      }

      const report: SieImportReport = {
        dryRun: data.dryRun,
        applied: false,
        program: file.program,
        year: file.year,
        accounts: { added: added.length, existing: existing.size },
        objects: { added: newObjects.length, existing: file.objects.length - newObjects.length },
        openingBalances: opening.length,
        vouchers: vouchers.length,
        lines: lines.length,
        renumbered,
        errors,
        warnings,
      };
      report.objects.existing = Math.max(report.objects.existing, 0);
      if (data.dryRun || errors.length > 0) return report;

      await repo.insertAccounts(tx, added);
      for (const o of newObjects) {
        await repo.insertObject(tx, { ...o, groupId: null, eventId: null });
      }
      if (opening.length > 0) await repo.replaceOpeningBalances(tx, year.id, opening);
      const seriesIds = new Map<string, string>();
      for (const code of seriesCodes) {
        const found = await repo.seriesByCode(tx, year.id, code);
        if (found) {
          seriesIds.set(code, found.id);
          continue;
        }
        const id = uuidv7();
        const template = isSupportedCountry(club.country)
          ? getCountryPack(club.country).accounting.series.find((s) => s.code === code)
          : undefined;
        await repo.insertSeries(tx, [
          {
            id,
            fiscalYearId: year.id,
            code,
            name: template ? localName(template.names, club.defaultLocale.slice(0, 2)) : code,
          },
        ]);
        seriesIds.set(code, id);
      }
      await sieRepo.insertImported(
        tx,
        year.id,
        me,
        vouchers.map((v) => ({ ...v, seriesId: seriesIds.get(v.seriesId) ?? "" })),
        lines,
      );
      await audit.record(tx, {
        action: "accounting.sie.imported",
        resourceType: "accounting_fiscal_year",
        resourceId: year.id,
        changedFields: [
          ...(added.length > 0 ? ["accounts"] : []),
          ...(opening.length > 0 ? ["opening_balances"] : []),
          ...(vouchers.length > 0 ? ["vouchers"] : []),
        ],
      });
      return { ...report, applied: true };
    });
  }
}
