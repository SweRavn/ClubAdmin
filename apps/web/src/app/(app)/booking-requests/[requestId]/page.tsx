// SPDX-License-Identifier: AGPL-3.0-only
// One booking request (P3.15), for both sides: those who decide see what is
// in the way of each time and answer; whoever asked withdraws or cancels.
// Notices lead here.
import { enumKey } from "@laganda/i18n";
import { localDate } from "@laganda/shared";
import { formatDateTime, PersonName } from "@laganda/ui";
import { getLocale, getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../components/action-form.tsx";
import { dateAndSpan, takenByKey } from "../../../../components/facilities.tsx";
import { FormError, Notice } from "../../../../components/form-error.tsx";
import { PageHeading } from "../../../../components/page-heading.tsx";
import { getBookingRequest } from "../../../../server/data.ts";

type Props = {
  params: Promise<{ requestId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("facilities.requests") };
}

const NOTICES = {
  created: "facilities.created",
  booked: "facilities.booked",
  answered: "facilities.answered",
  cancelled: "facilities.cancelledNotice",
} as const;

export default async function BookingRequestPage({ params, searchParams }: Props) {
  const [{ requestId }, query, t, locale] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    getLocale(),
  ]);
  const request = await getBookingRequest(requestId);
  const { timeZone } = request;
  const protectedLabel = t("protected.tooltip");
  const who = takenByKey(request.takenBy);
  const notice = Object.entries(NOTICES).find(([k]) => k === query.saved)?.[1];
  const waiting = request.bookings.filter((b) => b.status === "requested");
  const free = waiting.filter((b) => b.collisions.length === 0);
  const live = request.bookings.filter((b) => b.canCancel);
  const now = Date.now();
  const calendar = `/clubs/${request.clubId}/facilities?placeId=${request.place.id}&date=${localDate(new Date(request.firstStartsAt), timeZone)}`;
  const rows: { label: string; value: React.ReactNode }[] = [
    {
      label: t("facilities.who"),
      value: request.renter ? (
        <PersonName avatar="xs" person={request.renter} protectedLabel={protectedLabel} />
      ) : "name" in who ? (
        who.name
      ) : (
        t(who.key)
      ),
    },
    ...(request.requestedBy && request.requestedBy.id !== request.renter?.id
      ? [
          {
            label: t("facilities.askedBy"),
            value: (
              <PersonName
                avatar="xs"
                person={request.requestedBy}
                protectedLabel={protectedLabel}
              />
            ),
          },
        ]
      : []),
    {
      label: t("facilities.purposeLabel"),
      value: t(enumKey("facilities.purposes", request.purpose)),
    },
    ...(request.note ? [{ label: t("facilities.message"), value: request.note }] : []),
    ...(request.reason ? [{ label: t("facilities.reason"), value: request.reason }] : []),
  ];
  return (
    <div className="max-w-2xl space-y-6" data-testid="booking-request-page">
      <div className="space-y-1">
        <PageHeading helpTopic="bookings.request">
          {t("facilities.requestTitle", {
            place: `${request.place.name} · ${request.space.name}`,
          })}
        </PageHeading>
        <p className="flex flex-wrap items-center gap-3 text-sm">
          <strong data-testid="booking-status">
            {t(enumKey("facilities.statuses", request.status))}
          </strong>
          {request.times > 1 && request.status !== "requested" ? (
            <span>
              {t("facilities.timesBooked", {
                confirmed: request.confirmed,
                count: request.times,
              })}
            </span>
          ) : null}
          <a href={calendar} className="underline">
            {t("facilities.toCalendar")}
          </a>
        </p>
      </div>
      {notice ? <Notice>{t(notice)}</Notice> : null}
      <FormError code={query.error} />

      <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[10rem_1fr]">
        {rows.map((r) => (
          <div key={r.label} className="contents">
            <dt className="text-muted">{r.label}</dt>
            <dd className="whitespace-pre-line">{r.value}</dd>
          </div>
        ))}
      </dl>

      <ul
        className="divide-y divide-border rounded-lg border border-border bg-raised"
        data-testid="booking-times"
      >
        {request.bookings.map((b) => {
          const when = dateAndSpan(b, locale, timeZone);
          return (
            <li key={b.id} className="space-y-1 px-3 py-2 text-sm" data-testid="booking-time">
              <div className="flex flex-wrap items-baseline gap-x-3">
                <span className={b.status === "cancelled" ? "line-through" : "font-medium"}>
                  {when}
                </span>
                <span className="text-muted">{t(enumKey("facilities.statuses", b.status))}</span>
                {b.canCancel && request.bookings.length > 1 ? (
                  <details className="ml-auto">
                    <summary
                      className="cursor-pointer underline"
                      aria-label={t("facilities.cancelTimeAt", { when })}
                    >
                      {t("facilities.cancelTime")}
                    </summary>
                    <ActionForm action="booking-cancel" className="mt-1 space-y-2">
                      <input type="hidden" name="requestId" value={request.id} />
                      <input type="hidden" name="bookingId" value={b.id} />
                      <p>{t("facilities.cancelConfirm")}</p>
                      <button type="submit" className={secondaryButtonClass}>
                        {t("facilities.cancelTimeAt", { when })}
                      </button>
                    </ActionForm>
                  </details>
                ) : null}
              </div>
              {b.collisions.length > 0 ? (
                <p className="text-muted" data-testid="booking-collision">
                  {b.collisions
                    .map((c) => {
                      const by = takenByKey(c.takenBy);
                      return t("facilities.takenBy", {
                        who: "name" in by ? by.name : t(by.key),
                        space: c.spaceName,
                      });
                    })
                    .join(", ")}
                </p>
              ) : null}
              {b.canCancel && b.status === "confirmed" ? (
                <p className="text-xs text-muted">
                  {Date.parse(b.freeUntil) > now
                    ? t("facilities.freeUntil", {
                        when: formatDateTime(b.freeUntil, {
                          locale,
                          timeZone,
                          dateStyle: "medium",
                          timeStyle: "short",
                        }),
                      })
                    : t("facilities.freePassed")}
                </p>
              ) : null}
            </li>
          );
        })}
      </ul>

      {request.canDecide && request.status === "requested" ? (
        <section aria-labelledby="decide-title" className="space-y-3">
          <h2 id="decide-title" className="text-lg font-semibold">
            {t("facilities.decide")}
          </h2>
          <ActionForm
            action="booking-decide"
            className="space-y-3 rounded-lg border border-border bg-raised p-4"
            testId="booking-decide-form"
          >
            <input type="hidden" name="requestId" value={request.id} />
            <label className="block text-sm">
              {t("facilities.reasonLabel")}
              <textarea name="reason" rows={2} maxLength={500} className={inputClass} />
            </label>
            <div className="flex flex-wrap gap-3">
              {free.length === waiting.length ? (
                <button
                  type="submit"
                  name="decision"
                  value="approve"
                  className={buttonClass}
                  data-testid="booking-approve"
                >
                  {waiting.length > 1 ? t("facilities.approveAll") : t("facilities.approve")}
                </button>
              ) : free.length > 0 ? (
                <button
                  type="submit"
                  name="decision"
                  value="approve_free"
                  className={buttonClass}
                  data-testid="booking-approve-free"
                >
                  {t("facilities.approveFree", { count: free.length })}
                </button>
              ) : null}
              <button
                type="submit"
                name="decision"
                value="decline"
                className={secondaryButtonClass}
                data-testid="booking-decline"
              >
                {t("facilities.decline")}
              </button>
            </div>
          </ActionForm>
        </section>
      ) : null}

      {request.canCancel && live.length > 0 ? (
        <details>
          <summary className="cursor-pointer text-sm underline" data-testid="booking-cancel-all">
            {request.status === "requested"
              ? t("facilities.withdraw")
              : live.length > 1
                ? t("facilities.cancelAll")
                : t("facilities.cancelTime")}
          </summary>
          <ActionForm action="booking-cancel" className="mt-2 space-y-2">
            <input type="hidden" name="requestId" value={request.id} />
            {request.status === "requested" ? null : (
              <p className="text-sm">{t("facilities.cancelConfirm")}</p>
            )}
            <button
              type="submit"
              className={secondaryButtonClass}
              data-testid="booking-cancel-confirm"
            >
              {request.status === "requested"
                ? t("facilities.withdraw")
                : live.length > 1
                  ? t("facilities.cancelAll")
                  : t("facilities.cancelTime")}
            </button>
          </ActionForm>
        </details>
      ) : null}
    </div>
  );
}
