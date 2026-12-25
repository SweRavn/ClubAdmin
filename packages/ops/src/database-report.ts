// SPDX-License-Identifier: AGPL-3.0-only
// `pnpm ops:database-report` as text (docs/operations/production.md, "The
// database's statistics"). It proposes nothing by itself: an index is only
// ever changed by a migration (ADR 0084, decision 9).

import type { DatabaseReport, ReportOptions, StatementCost } from "@laganda/db/admin";

import { type OpsEnv, required } from "./env.ts";

function option(args: readonly string[], name: string): string | undefined {
  const index = args.indexOf(name);
  return index >= 0 ? (args[index + 1] ?? "") : undefined;
}

function count(args: readonly string[], name: string, fallback: number, max: number): number {
  const value = option(args, name);
  if (value === undefined) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${name}: a number, 1–${max}`);
  return n;
}

export function reportOptions(env: OpsEnv, args: readonly string[]): ReportOptions {
  const unusedSince = option(args, "--unused-since");
  if (
    unusedSince !== undefined &&
    !(/^\d{4}-\d{2}-\d{2}$/.test(unusedSince) && !Number.isNaN(Date.parse(unusedSince)))
  ) {
    throw new Error("--unused-since: a date (YYYY-MM-DD)");
  }
  return {
    url: required(env, "DATABASE_URL"),
    retentionUrl: env.get("DATABASE_RETENTION_URL"),
    days: count(args, "--days", 7, 90),
    unusedSince,
    top: count(args, "--top", 10, 100),
    plans: !args.includes("--no-plans"),
  };
}

const number = (n: number, digits = 0) =>
  n.toLocaleString("en-GB", { maximumFractionDigits: digits, minimumFractionDigits: digits });
const per = (total: number, calls: number) => number(total / calls, total / calls < 10 ? 2 : 0);

function duration(ms: number): string {
  if (ms < 1_000) return `${number(ms)} ms`;
  if (ms < 120_000) return `${number(ms / 1_000, 1)} s`;
  return `${number(ms / 60_000)} min`;
}

function size(bytes: number): string {
  const mb = bytes / 1024 / 1024;
  return mb >= 1 ? `${number(mb, mb < 10 ? 1 : 0)} MB` : `${number(bytes / 1024)} kB`;
}

function wrap(text: string, indent: string, width = 96): string {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    if (line && line.length + word.length + 1 > width) {
      lines.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  return [...lines, line].map((l) => indent + l).join("\n");
}

function statement(s: StatementCost, position: number): string {
  const changes = [
    s.slowerDays > 0 && `three times slower than usual on ${s.slowerDays} day(s)`,
    s.morePagesDays > 0 && `three times the usual pages on ${s.morePagesDays} day(s)`,
  ].filter(Boolean);
  return [
    `${position}. ${number(s.share * 100, 1)} % of the time: ${duration(s.totalMs)} in ${number(s.calls)} calls, ` +
      `${per(s.totalMs, s.calls)} ms and ${per(s.pages, s.calls)} pages per call (${s.role ?? "?"}, ${s.queryId})`,
    ...changes.map((c) => `   ! ${c}`),
    wrap(s.text ?? "(text not stored)", "     "),
    ...(s.plan ? ["   Plan, without values:", ...s.plan.map((l) => `     ${l}`)] : []),
    ...(s.noPlan ? [`   No plan: ${s.noPlan}.`] : []),
  ].join("\n");
}

/** The largest are the ones worth asking about; a new installation has used few. */
const UNUSED_SHOWN = 25;

export function formatDatabaseReport(report: DatabaseReport): string {
  if (!report.period) {
    return "No statistics yet: the worker stores them just after midnight (UTC), and the first night only notes where the counters stand.";
  }
  const { from, to, days } = report.period;
  const { since, indexes } = report.unused;
  const none = "   none";
  return [
    `The database, ${from} to ${to} (${days} day(s) with figures)`,
    "",
    "THE DEAREST STATEMENTS",
    ...(report.statements.length > 0
      ? report.statements.map((s, i) => `${statement(s, i + 1)}\n`)
      : ["   none stored (is pg_stat_statements loaded?)", ""]),
    `INDEXES NOBODY HAS USED since ${since ?? "?"}`,
    "   Some are used once a year, or only when something is deleted. Ask why it is there first.",
    ...(indexes.length > 0
      ? indexes
          .slice(0, UNUSED_SHOWN)
          .map((i) => `   ${size(i.sizeBytes).padStart(9)}  ${i.name} (on ${i.table})`)
      : [none]),
    ...(indexes.length > UNUSED_SHOWN
      ? [`   and ${indexes.length - UNUSED_SHOWN} smaller ones`]
      : []),
    "",
    "LARGE TABLES READ FROM END TO END",
    ...(report.tables.length > 0
      ? report.tables.map(
          (t) =>
            `   ${t.name}: ${number(t.scans)} times, ${number(t.rowsRead)} rows read ` +
            `(${number(t.liveRows)} rows, ${size(t.sizeBytes)})`,
        )
      : [none]),
  ].join("\n");
}
