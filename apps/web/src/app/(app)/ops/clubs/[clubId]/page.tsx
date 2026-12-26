// SPDX-License-Identifier: AGPL-3.0-only
// One club for operators (P3.26 part B): state, plan, numbers and what
// operators have done, and the actions: invite a manager when the last one is
// gone, send that invitation again, more time for administrators, suspend and
// reopen. Nothing about members, not even who the managers are.
import { enumKey } from "@laganda/i18n";
import { BackLink, TextLink } from "@laganda/ui/links";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../../components/form-error.tsx";
import {
  ClubNoteFields,
  one,
  OperatorActionList,
  opsFormats,
} from "../../../../../components/ops.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { getOpsClub, getOpsOverview, getOpsSubscriptions } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("ops.clubs.title") };
}

/** The states an operator chooses between, besides the one the club is in. */
const STATES = ["active", "read_only", "suspended"] as const;

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section
      aria-labelledby={id}
      className="space-y-3 rounded-lg border border-border p-4"
      data-testid={id}
    >
      <h2 id={id} className="text-lg font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

export default async function OpsClubPage({ params, searchParams }: Props) {
  const [{ clubId }, query] = await Promise.all([params, searchParams]);
  const [t, format, club, overview] = await Promise.all([
    getTranslations(),
    opsFormats(),
    getOpsClub(clubId),
    getOpsOverview(),
  ]);
  if (!club || !overview) forbidden();
  const billing =
    overview.billingEnabled && overview.capabilities.includes("billing")
      ? (await getOpsSubscriptions(`clubId=${club.id}&limit=1`))?.items[0]
      : undefined;
  const done = one(query.done);
  const facts: { label: string; value: ReactNode }[] = [
    { label: t("ops.clubs.state"), value: t(enumKey("ops.accessStates", club.accessState)) },
    { label: t("ops.clubs.since"), value: format.day(club.createdAt) },
    { label: t("ops.clubs.managers"), value: format.number(club.managers) },
    ...(club.numbers
      ? [
          { label: t("ops.clubs.members"), value: format.number(club.numbers.members) },
          { label: t("ops.clubs.storage"), value: format.size(club.numbers.storageBytes) },
        ]
      : []),
    { label: t("ops.club.failedJobs"), value: format.number(club.failedJobs) },
    {
      label: t("ops.club.unconfirmedMessages"),
      value: format.number(club.unconfirmedMessages),
    },
    { label: t("ops.club.supportCases"), value: format.number(club.supportCases) },
    ...(club.suspensionsToConfirm > 0
      ? [
          {
            label: t("ops.club.suspensionsToConfirm"),
            value: (
              <TextLink href="/ops/suspensions">
                {format.number(club.suspensionsToConfirm)}
              </TextLink>
            ),
          },
        ]
      : []),
    ...(billing
      ? [
          {
            label: t("billing.plan"),
            value: (
              <TextLink href={`/ops/billing/clubs/${club.id}`}>
                {billing.planKey} · {t(enumKey("billing.statuses", billing.status))}
              </TextLink>
            ),
          },
        ]
      : []),
  ];
  return (
    <div className="space-y-6" data-testid="ops-club-page">
      <BackLink href="/ops/clubs">{t("ops.nav.links.clubs")}</BackLink>
      <PageHeading helpTopic="ops.club">
        {club.name} <span className="text-base text-muted">{club.country}</span>
      </PageHeading>
      <FormError code={query.error} />
      {done ? <Notice>{t(enumKey("ops.club.done", done))}</Notice> : null}
      <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
        {facts.map((f) => (
          <div key={f.label}>
            <dt className="text-muted">{f.label}</dt>
            <dd>{f.value}</dd>
          </div>
        ))}
      </dl>

      {club.managers <= 1 ? (
        <Section id="ops-club-manager" title={t("ops.club.manager.title")}>
          <p className="max-w-prose text-sm text-muted">{t("ops.club.manager.intro")}</p>
          {club.managerInvitations.length > 0 ? (
            <ul className="space-y-3">
              {club.managerInvitations.map((i) => (
                <li key={i.id} className="space-y-2 text-sm">
                  <p>
                    {t(i.byOperator ? "ops.club.manager.openOurs" : "ops.club.manager.openClubs", {
                      sent: format.day(i.createdAt),
                      until: format.day(i.expiresAt),
                    })}{" "}
                    {i.acceptableFrom
                      ? t("ops.club.manager.opens", { date: format.date(i.acceptableFrom) })
                      : null}
                  </p>
                  {i.byOperator && club.managers > 0 ? (
                    <p data-testid="ops-manager-active">
                      {t(i.managerActive ? "ops.club.manager.active" : "ops.club.manager.inactive")}
                    </p>
                  ) : null}
                  <ActionForm action="ops-club-manager-resend" className="space-y-2">
                    <input type="hidden" name="clubId" value={club.id} />
                    <input type="hidden" name="invitationId" value={i.id} />
                    <ClubNoteFields />
                    <button type="submit" className={secondaryButtonClass}>
                      {t("ops.club.manager.resend")}
                    </button>
                  </ActionForm>
                </li>
              ))}
            </ul>
          ) : null}
          <ActionForm action="ops-club-manager" className="space-y-3" testId="ops-invite-manager">
            <input type="hidden" name="clubId" value={club.id} />
            <label className="block space-y-1">
              <span className="block text-sm font-medium">{t("ops.club.manager.email")}</span>
              <input name="email" type="email" required autoComplete="off" className={inputClass} />
            </label>
            <ClubNoteFields label={t("ops.club.manager.request")} />
            <button type="submit" className={buttonClass}>
              {t("ops.club.manager.invite")}
            </button>
          </ActionForm>
        </Section>
      ) : null}

      {club.grace ? (
        <Section id="ops-club-grace" title={t("ops.club.grace.title")}>
          <p className="max-w-prose text-sm">
            {t(club.grace.extended ? "ops.club.grace.extended" : "ops.club.grace.until", {
              date: format.day(club.grace.until),
            })}
          </p>
          {!club.grace.extended ? (
            <ActionForm action="ops-club-grace" className="space-y-3">
              <input type="hidden" name="clubId" value={club.id} />
              <ClubNoteFields />
              <button type="submit" className={secondaryButtonClass}>
                {t("ops.club.grace.extend")}
              </button>
            </ActionForm>
          ) : null}
        </Section>
      ) : null}

      <Section id="ops-club-access" title={t("ops.club.access.title")}>
        <p className="max-w-prose text-sm text-muted">{t("ops.club.access.intro")}</p>
        <ActionForm action="ops-club-access" className="space-y-3">
          <input type="hidden" name="clubId" value={club.id} />
          <ClubNoteFields />
          <div className="flex flex-wrap gap-2">
            {STATES.filter((s) => s !== club.accessState).map((s) => (
              <button
                key={s}
                type="submit"
                name="accessState"
                value={s}
                className={secondaryButtonClass}
              >
                {t(enumKey("ops.club.access.set", s))}
              </button>
            ))}
          </div>
        </ActionForm>
      </Section>

      {club.actions.length > 0 ? (
        <Section id="ops-club-actions" title={t("ops.club.actions")}>
          <OperatorActionList actions={club.actions} />
        </Section>
      ) : null}
    </div>
  );
}
