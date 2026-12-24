// SPDX-License-Identifier: AGPL-3.0-only
// "Be om lagbidrag" (P3.8 decision 8): a keeper gives the title, the
// amount per person and the due date, sees the preview (nothing written:
// who gets a request and who pays, who has nobody to pay, how many the
// keeper may not see), takes people out and confirms; one payment request
// per person is opened and the families pay on "Avgifter och betalningar".
// The confirmation carries an idempotency key, so posting twice asks once.
import { randomUUID } from "node:crypto";

import { formatDateTime, PersonName } from "@laganda/ui";
import { notFound } from "next/navigation";
import { getLocale, getTimeZone, getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../../../../components/action-form.tsx";
import { amount } from "../../../../../../../components/cash-desks.tsx";
import { FormError } from "../../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../../components/page-heading.tsx";
import { parseAmount } from "../../../../../../../server/accounting-actions.ts";
import {
  getGroup,
  getGroupCashDesk,
  previewCashDeskContribution,
} from "../../../../../../../server/data.ts";

type Props = {
  params: Promise<{ groupId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("cashDesks.contributions.ask") };
}

const one = (value: string | string[] | undefined) => (typeof value === "string" ? value : "");

export default async function NewContributionPage({ params, searchParams }: Props) {
  const [{ groupId }, query, t, locale, timeZone] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    getLocale(),
    getTimeZone(),
  ]);
  const group = await getGroup(groupId);
  const view = await getGroupCashDesk(group.clubId, group.id, null, null);
  if (!view || !view.canManage || view.desk.status !== "active") notFound();
  const desk = view.desk;
  const title = one(query.title).slice(0, 100);
  const description = one(query.description).slice(0, 1000);
  const amountText = one(query.amount);
  const amountMinor = parseAmount(amountText);
  const dueDate = /^\d{4}-\d{2}-\d{2}$/.test(one(query.dueDate)) ? one(query.dueDate) : "";
  const inTwoWeeks = formatDateTime(new Date(Date.now() + 14 * 86_400_000), {
    locale: "sv-SE",
    timeZone,
    dateStyle: "short",
  });
  const ready = title !== "" && amountMinor !== null && amountMinor > 0 && dueDate !== "";
  const preview = ready
    ? await previewCashDeskContribution(group.clubId, desk.id, {
        title,
        amountMinor,
        dueDate,
        ...(description ? { description } : {}),
      })
    : null;
  const protectedLabel = t("protected.tooltip");
  const base = `/groups/${group.id}/cash-desk`;

  return (
    <div className="space-y-6" data-testid="cash-contribution-new-page">
      <p className="text-sm text-muted">
        <a href={base} className="underline">
          {t("cashDesks.groupTitle")} · {group.name}
        </a>
      </p>
      <div>
        <PageHeading helpTopic="cash-desks.contributions">
          {t("cashDesks.contributions.ask")}
        </PageHeading>
        <p className="mt-1 max-w-prose text-sm text-muted">{t("cashDesks.contributions.intro")}</p>
      </div>
      <FormError code={query.error} />
      <form
        method="get"
        className="grid max-w-xl gap-3 sm:grid-cols-2"
        data-testid="contribution-form"
      >
        <label className="space-y-1 sm:col-span-2">
          <span className="block text-sm">{t("cashDesks.contributions.titleField")}</span>
          <input
            name="title"
            required
            maxLength={100}
            defaultValue={title}
            className={inputClass}
            data-testid="contribution-title"
          />
        </label>
        <label className="space-y-1">
          <span className="block text-sm">{t("cashDesks.contributions.amount")}</span>
          <input
            name="amount"
            inputMode="decimal"
            required
            defaultValue={amountText}
            className={inputClass}
            data-testid="contribution-amount"
          />
        </label>
        <label className="space-y-1">
          <span className="block text-sm">{t("cashDesks.contributions.dueDate")}</span>
          <input
            type="date"
            name="dueDate"
            required
            defaultValue={dueDate || inTwoWeeks}
            className={inputClass}
            data-testid="contribution-due"
          />
        </label>
        <label className="space-y-1 sm:col-span-2">
          <span className="block text-sm">{t("cashDesks.contributions.description")}</span>
          <textarea
            name="description"
            rows={2}
            maxLength={1000}
            defaultValue={description}
            className={inputClass}
          />
        </label>
        <div className="sm:col-span-2">
          <button type="submit" className={secondaryButtonClass} data-testid="contribution-preview">
            {t("cashDesks.contributions.preview")}
          </button>
        </div>
      </form>

      {preview && !preview.ok ? <FormError code={preview.code} /> : null}
      {preview?.ok ? (
        <section
          className="space-y-3"
          aria-labelledby="contribution-preview"
          data-testid="contribution-preview-result"
        >
          <h2 id="contribution-preview" className="text-lg font-semibold">
            {t("cashDesks.contributions.previewTitle", {
              count: preview.value.recipients.length + preview.value.hidden,
              total: amount(locale, preview.value.totalMinor, preview.value.currency),
            })}
          </h2>
          <ActionForm
            action="cash-desk-contribute"
            className="space-y-3"
            testId="contribution-confirm-form"
          >
            <input type="hidden" name="clubId" value={group.clubId} />
            <input type="hidden" name="groupId" value={group.id} />
            <input type="hidden" name="deskId" value={desk.id} />
            <input type="hidden" name="title" value={title} />
            <input type="hidden" name="description" value={description} />
            <input type="hidden" name="amount" value={amountText} />
            <input type="hidden" name="dueDate" value={dueDate} />
            <input type="hidden" name="idempotencyKey" value={randomUUID()} />
            <ul className="divide-y divide-border rounded-lg border border-border text-sm">
              {preview.value.recipients.map((r) => (
                <li
                  key={r.person.id}
                  className="flex flex-wrap items-center gap-3 p-3"
                  data-testid="contribution-recipient"
                >
                  <input type="hidden" name="candidate" value={r.person.id} />
                  <label className="flex items-center gap-2">
                    <input type="checkbox" name="include" value={r.person.id} defaultChecked />
                    <PersonName person={r.person} protectedLabel={protectedLabel} />
                  </label>
                  {r.payer ? (
                    <span className="text-muted">
                      {t("cashDesks.contributions.paidBy")}{" "}
                      <PersonName person={r.payer} protectedLabel={protectedLabel} />
                    </span>
                  ) : (
                    <span className="text-muted">{t("cashDesks.contributions.anyGuardian")}</span>
                  )}
                </li>
              ))}
            </ul>
            {preview.value.hidden > 0 ? (
              <p className="text-sm text-muted">
                {t("cashDesks.contributions.hidden", { count: preview.value.hidden })}
              </p>
            ) : null}
            {preview.value.withoutPayer.length > 0 ? (
              <div className="text-sm" data-testid="contribution-without-payer">
                <p className="text-muted">{t("cashDesks.contributions.withoutPayer")}</p>
                <ul className="list-disc pl-5">
                  {preview.value.withoutPayer.map((p) => (
                    <li key={p.id}>
                      <PersonName person={p} protectedLabel={protectedLabel} />
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            <button type="submit" className={buttonClass} data-testid="contribution-confirm">
              {t("cashDesks.contributions.send")}
            </button>
          </ActionForm>
        </section>
      ) : null}
    </div>
  );
}
