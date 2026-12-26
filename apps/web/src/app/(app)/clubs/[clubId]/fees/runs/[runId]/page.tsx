// SPDX-License-Identifier: AGPL-3.0-only
// One fee run (P3.10, ADR 0065): being worked out, then its invoices (who
// gets what, the discounts, the credit used) and those nobody can pay for,
// before it is sent; while it is sent, how far it has come; and where it
// stopped, with a way to go on. The page follows a run the server works on
// by itself. For club.fees.manage. People only as the API presented them.
import { enumKey } from "@laganda/i18n";
import { isUuid } from "@laganda/shared";
import { PersonName } from "@laganda/ui";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  secondaryButtonClass,
} from "../../../../../../../components/action-form.tsx";
import { money } from "../../../../../../../components/billing.tsx";
import { date, feeAccess, FeesNav } from "../../../../../../../components/fees.tsx";
import { FormError, Notice } from "../../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../../components/page-heading.tsx";
import { RefreshWhile } from "../../../../../../../components/refresh-while.tsx";
import { getFeeRun, getFeeRunDrafts } from "../../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string; runId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("fees.runsTitle") };
}

const cursorOf = (v: string | string[] | undefined) =>
  typeof v === "string" && isUuid(v) ? v : null;

export default async function FeeRunPage({ params, searchParams }: Props) {
  const [{ clubId, runId }, query, t, locale] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    getLocale(),
  ]);
  const { club, permissions } = await feeAccess(clubId);
  if (!permissions.includes("club.fees.manage")) notFound();
  const run = await getFeeRun(club.id, runId);
  const shown = run.status === "previewed";
  const [drafts, without] = shown
    ? await Promise.all([
        getFeeRunDrafts(club.id, run.id, "invoices", cursorOf(query.cursor)),
        getFeeRunDrafts(club.id, run.id, "without_payer", cursorOf(query.without)),
      ])
    : [null, null];
  const working = run.status === "previewing" || run.status === "confirming";
  const protectedLabel = t("protected.tooltip");
  const amount = (minor: number) => money(locale, minor, run.currency);
  const here = `/clubs/${club.id}/fees/runs/${run.id}`;
  const hidden = (
    <>
      <input type="hidden" name="clubId" value={club.id} />
      <input type="hidden" name="runId" value={run.id} />
    </>
  );
  const person = (p: Parameters<typeof PersonName>[0]["person"] | null) =>
    p ? (
      <PersonName person={p} protectedLabel={protectedLabel} />
    ) : (
      <span className="text-muted">{t("fees.runHiddenPerson")}</span>
    );
  return (
    <div className="space-y-6" data-testid="fee-run-page" data-status={run.status}>
      <p className="text-sm">
        <a href={`/clubs/${club.id}/fees/runs`} className="text-accent underline">
          {t("fees.runBack")}
        </a>
      </p>
      <div>
        <PageHeading helpTopic="fees.runs">{run.name}</PageHeading>
        <p className="text-sm text-muted">
          {date(locale, run.onDate)} · {t(enumKey("fees.runStatus", run.status))}
        </p>
      </div>
      <FeesNav clubId={club.id} current="runs" manage />
      <FormError code={query.error ?? run.errorCode ?? undefined} />
      {working ? <RefreshWhile everyMs={2_000} /> : null}

      {run.status === "previewing" ? <p role="status">{t("fees.runWorking")}</p> : null}
      {run.status === "confirming" ? (
        <div className="max-w-md space-y-1">
          <progress
            className="w-full"
            value={run.progress}
            max={Math.max(run.invoiceCount, 1)}
            aria-label={t("fees.runProgressLabel")}
            data-testid="fee-run-progress"
          />
          <p role="status">
            {t("fees.runProgress", { done: run.progress, total: run.invoiceCount })}
          </p>
        </div>
      ) : null}
      {run.status === "confirmed" ? (
        <>
          <Notice>{t("fees.runDone")}</Notice>
          <p>
            <a
              href={`/clubs/${club.id}/fees/invoices?runId=${run.id}`}
              className="text-accent underline"
              data-testid="fee-run-to-invoices"
            >
              {t("fees.runSummary", {
                invoices: run.invoiceCount,
                total: amount(run.totalMinor),
              })}
            </a>
          </p>
        </>
      ) : null}
      {run.status === "failed" ? (
        <div className="space-y-2">
          {run.resumable ? (
            <>
              <p className="text-sm">
                {t("fees.runResumeHint", { done: run.progress, total: run.invoiceCount })}
              </p>
              <ActionForm action="confirm-fee-run">
                {hidden}
                <button type="submit" className={buttonClass} data-testid="fee-run-resume">
                  {t("fees.runResume")}
                </button>
              </ActionForm>
            </>
          ) : null}
        </div>
      ) : null}

      {drafts && without ? (
        <>
          <p data-testid="fee-run-counts">
            {t("fees.runSummary", {
              invoices: run.invoiceCount,
              total: amount(run.totalMinor),
            })}
            .
            {run.alreadyInvoiced > 0
              ? ` ${t("fees.runAlready", { count: run.alreadyInvoiced })}`
              : ""}
            {run.exempted > 0 ? ` ${t("fees.runExempted", { count: run.exempted })}` : ""}
          </p>
          {run.invoiceCount > 0 ? (
            <ActionForm action="confirm-fee-run" testId="fee-run-confirm">
              {hidden}
              <button type="submit" className={buttonClass} data-testid="fee-run-send">
                {t("fees.runSend", { count: run.invoiceCount })}
              </button>
            </ActionForm>
          ) : (
            <p className="text-muted" data-testid="fee-run-nothing">
              {t("fees.runNothing")}
            </p>
          )}
          {without.items.length > 0 ? (
            <section
              className="space-y-1 rounded-md bg-protected-soft px-3 py-2"
              aria-labelledby="fee-run-without"
              data-testid="fee-run-without-payer"
            >
              <h2 id="fee-run-without" className="font-medium">
                {t("fees.runWithoutPayerTitle")}
              </h2>
              <p className="text-sm">{t("fees.runWithoutPayerHint")}</p>
              <ul className="text-sm">
                {without.items.map((w) =>
                  w.lines.map((l, n) => (
                    <li key={`${w.id}:${n}`}>
                      {person(l.person)} · {l.description}
                    </li>
                  )),
                )}
              </ul>
              {without.nextCursor ? (
                <a href={`${here}?without=${without.nextCursor}`} className="text-sm underline">
                  {t("fees.runMore")}
                </a>
              ) : null}
            </section>
          ) : null}
          {drafts.items.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm" data-testid="fee-run-invoices">
                <thead>
                  <tr className="text-left">
                    <th className="p-2">{t("fees.payer")}</th>
                    <th className="p-2">{t("fees.line.description")}</th>
                    <th className="p-2">{t("fees.dueDate")}</th>
                    <th className="p-2 text-right">{t("fees.total")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {drafts.items.map((i) => (
                    <tr key={i.id} data-testid="fee-run-invoice">
                      <td className="p-2">{person(i.payer)}</td>
                      <td className="p-2">
                        {i.lines.map((l, k) => (
                          <span key={k} className="block">
                            {person(l.person)}: {l.description} · {amount(l.amountMinor)}
                            {l.discountMinor > 0
                              ? ` (${l.discounts.map((d) => t(enumKey("fees.discounts", d))).join(", ")} −${amount(l.discountMinor)})`
                              : ""}
                          </span>
                        ))}
                      </td>
                      <td className="p-2">{i.dueDate ? date(locale, i.dueDate) : ""}</td>
                      <td className="p-2 text-right">
                        {amount(i.totalMinor)}
                        {i.creditMinor > 0 ? (
                          <span className="block text-muted" data-testid="fee-run-credit">
                            {t("fees.credits.used", { amount: amount(i.creditMinor) })}
                          </span>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          {drafts.nextCursor ? (
            <a href={`${here}?cursor=${drafts.nextCursor}`} className={secondaryButtonClass}>
              {t("fees.runMore")}
            </a>
          ) : null}
        </>
      ) : null}

      {shown || (run.status === "failed" && !run.resumable) ? (
        <ActionForm action="cancel-fee-run">
          {hidden}
          <button type="submit" className={secondaryButtonClass} data-testid="fee-run-cancel">
            {t("fees.runCancel")}
          </button>
        </ActionForm>
      ) : null}
    </div>
  );
}
