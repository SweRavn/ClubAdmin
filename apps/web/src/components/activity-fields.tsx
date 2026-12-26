// SPDX-License-Identifier: AGPL-3.0-only
// The fields of the activity forms (new and edit, P3.33 part D): what, when
// (local date and times in the club's time zone) and where are seen at once,
// for a match also the opponent; the rest is under "More choices", which is
// open when something in it is wrong or is not as it is by itself. Works
// without client JavaScript: what does not concern the kind is hidden by the
// styles (and shown by a browser that cannot).
import { enumKey } from "@laganda/i18n";
import {
  defaultResponseMode,
  HOME_AWAY,
  type Location,
  type ProfileField,
  type ProfileFieldValues,
  type ProfileKind,
  type RequestLead,
  TRANSPORT_MODES,
} from "@laganda/shared";
import { openerClass, TextLink } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import { currentPath } from "../server/data.ts";
import { inputClass } from "./action-form.tsx";
import { DetailFields, kindOptions } from "./activity-profiles.tsx";
import { fieldCodesOf } from "./field-errors.ts";
import { PlaceFields } from "./place-fields.tsx";
import { RequestLeadFields, ResponseModeFields } from "./response-mode-fields.tsx";
import { TitleFromKind } from "./title-from-kind.tsx";

export interface ActivityFieldValues {
  kind?: string;
  kindLabel?: string | null;
  /** One of the group's profile's own kinds (P3.23). */
  profileKind?: string | null;
  /** The profile's details about the activity. */
  details?: ProfileFieldValues;
  title?: string;
  date?: string;
  startTime?: string;
  endTime?: string;
  meetTime?: string;
  meetPlace?: string | null;
  locationId?: string | null;
  locationText?: string | null;
  opponent?: string | null;
  homeAway?: string | null;
  competition?: string | null;
  notes?: string | null;
  leaderNotes?: string | null;
  responseMode?: string | null;
  /** The answer deadline's local date and time (P2.7b), empty strings for "until the start". */
  respondByDate?: string;
  respondByTime?: string;
  requestLead?: RequestLead | null;
  transportMode?: string | null;
  carpoolReturnMinutes?: number | null;
}

/** How participants get there (P2.5): not said, on their own (a car pool) or shared. */
export async function TransportModeField({ value }: { value?: string | null | undefined }) {
  const t = await getTranslations();
  return (
    <label className="block space-y-1">
      <span className="text-sm">{t("carpool.transportMode")}</span>
      <select
        name="transportMode"
        className={inputClass}
        defaultValue={value ?? ""}
        data-testid="activity-transportMode"
      >
        <option value="">{t("activities.notGiven")}</option>
        {TRANSPORT_MODES.map((m) => (
          <option key={m} value={m}>
            {t(enumKey("carpool.transportModes", m))}
          </option>
        ))}
      </select>
      <span className="text-xs text-muted">{t("carpool.transportModeHint")}</span>
    </label>
  );
}

/** The fields seen at once; an error in any other opens "More choices". */
const FIRST_FIELDS: ReadonlySet<string> = new Set([
  "kind",
  "kindLabel",
  "date",
  "startTime",
  "endTime",
  "locationId",
  "locationText",
  "opponent",
  "homeAway",
  "competition",
]);

/** Whether anything under "More choices" is not as it is by itself. */
function hasMore(values: ActivityFieldValues, kindName: string | undefined): boolean {
  const { responseMode, details = {} } = values;
  return (
    Boolean(values.title && values.title !== kindName) ||
    Boolean(responseMode && responseMode !== defaultResponseMode(values.kind ?? "")) ||
    [
      values.meetTime,
      values.meetPlace,
      values.notes,
      values.leaderNotes,
      values.respondByDate,
      values.requestLead,
      values.transportMode,
    ].some(Boolean) ||
    (values.carpoolReturnMinutes ?? null) !== null ||
    Object.values(details).some((v) => v !== null && v !== undefined && v !== "")
  );
}

export async function ActivityFields({
  action,
  timeZone,
  locations,
  values = {},
  addPlaceHref,
  profile,
  children,
}: {
  /** The form's action: what was wrong in it opens "More choices". */
  action: string;
  timeZone: string;
  locations: readonly Location[];
  values?: ActivityFieldValues;
  /** The places page, for those who may add a place (P1.6b). */
  addPlaceHref?: string | null;
  /** The kinds and details of the group's activity profile (P3.23). */
  profile?: { kinds: readonly ProfileKind[]; fields: readonly ProfileField[] } | undefined;
  /** More of the form's own, last under "More choices". */
  children?: ReactNode;
}) {
  const [t, path] = await Promise.all([getTranslations(), currentPath()]);
  const kind = values.kind ?? "training";
  const kinds = kindOptions(t, profile?.kinds ?? [], { ...values, kind });
  const chosenKind = values.profileKind ? `profile.${values.profileKind}` : kind;
  const kindTitles = Object.fromEntries(kinds.map((k) => [k.value, k.label])) as Record<
    string,
    string
  >;
  const wrong = fieldCodesOf(new URL(path, "https://internal.invalid").searchParams, action);
  const open =
    hasMore(values, kindTitles[chosenKind]) || wrong.some(({ name }) => !FIRST_FIELDS.has(name));
  // Kept and shown whatever the kind, once something is written in them.
  const matchWritten = Boolean(values.opponent || values.homeAway || values.competition);
  const input = (
    name: Exclude<keyof ActivityFieldValues, "requestLead" | "details">,
    label: string,
    props: Record<string, unknown> = {},
  ) => (
    <label className="block space-y-1">
      <span className="text-sm">{label}</span>
      <input
        name={name}
        className={inputClass}
        defaultValue={values[name] ?? ""}
        data-testid={`activity-${name}`}
        {...props}
      />
    </label>
  );
  return (
    <div className="group/fields space-y-3">
      <input type="hidden" name="timeZone" value={timeZone} />
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-2">
          <label className="block space-y-1">
            <span className="text-sm">{t("activities.kind")}</span>
            <select
              name="kind"
              className={inputClass}
              defaultValue={chosenKind}
              data-kind=""
              data-testid="activity-kind"
            >
              {kinds.map((k) => (
                <option
                  key={k.value}
                  value={k.value}
                  {...(k.base === "match" ? { "data-match": "" } : {})}
                >
                  {k.label}
                </option>
              ))}
            </select>
          </label>
          {/* "Other": what it is (P1.6b); shown when "Other" is chosen. */}
          <label className="block space-y-1 group-has-[[data-kind]_option:not([value=other]):checked]/fields:hidden">
            <span className="text-sm">{t("activities.kindLabel")}</span>
            <input
              name="kindLabel"
              className={inputClass}
              defaultValue={values.profileKind ? "" : (values.kindLabel ?? "")}
              maxLength={60}
              data-testid="activity-kindLabel"
            />
          </label>
        </div>
        {input("date", t("activities.date"), { type: "date", required: true })}
        <div className="space-y-1">
          <div className="grid grid-cols-2 gap-3">
            {input("startTime", t("activities.startTime"), { type: "time", required: true })}
            {input("endTime", t("activities.endTime"), { type: "time", required: true })}
          </div>
          <p className="text-xs text-muted">{t("activities.timeZoneHint", { zone: timeZone })}</p>
        </div>
        <PlaceFields
          locations={locations}
          locationId={values.locationId}
          locationText={values.locationText}
          testId="activity"
        />
      </div>
      <div
        className={`grid gap-3 sm:grid-cols-3 ${matchWritten ? "" : "group-has-[[data-kind]_option:not([data-match]):checked]/fields:hidden"}`}
        data-testid="activity-match-fields"
      >
        {matchWritten ? <input type="hidden" name="matchFields" value="1" /> : null}
        {input("opponent", t("activities.opponent"), { maxLength: 120 })}
        <label className="block space-y-1">
          <span className="text-sm">{t("activities.homeAway")}</span>
          <select name="homeAway" className={inputClass} defaultValue={values.homeAway ?? ""}>
            <option value="">{t("activities.notGiven")}</option>
            {HOME_AWAY.map((h) => (
              <option key={h} value={h}>
                {t(enumKey("homeAway", h))}
              </option>
            ))}
          </select>
        </label>
        {input("competition", t("activities.competition"), { maxLength: 120 })}
      </div>
      <details
        open={open}
        className="rounded-lg border border-border p-3"
        data-testid="activity-more"
      >
        <summary className={openerClass}>{t("activities.more")}</summary>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {/* The kind's name until a title is written (P2.7e); empty: the kind's name. */}
          {input("title", t("activities.titleField"), {
            maxLength: 120,
            ...(values.title ? {} : { defaultValue: kindTitles[chosenKind] ?? "" }),
          })}
          <TitleFromKind titles={kindTitles} />
          {kinds.map((k) => (
            <input key={k.value} type="hidden" name={`kindTitle.${k.value}`} value={k.label} />
          ))}
          {addPlaceHref ? (
            <p className="self-end text-sm">
              <TextLink href={addPlaceHref} data-testid="add-place-link">
                {t("locations.addLink")}
              </TextLink>
            </p>
          ) : null}
          {input("meetTime", t("activities.meetTime"), { type: "time" })}
          {input("meetPlace", t("activities.meetPlace"), { maxLength: 200 })}
          <div className="empty:hidden sm:col-span-2">
            <DetailFields
              fields={profile?.fields ?? []}
              on="activity"
              values={values.details ?? {}}
            />
          </div>
          <TransportModeField value={values.transportMode} />
          {/* When the way home leaves (P2.7f): minutes after the end; empty: the driver's or club's. */}
          <label className="block space-y-1">
            <span className="text-sm">{t("carpool.returnMinutes")}</span>
            <input
              type="number"
              name="carpoolReturnMinutes"
              min={0}
              max={240}
              step={5}
              defaultValue={values.carpoolReturnMinutes ?? ""}
              className={inputClass}
              data-testid="activity-carpoolReturnMinutes"
            />
            <span className="text-xs text-muted">{t("carpool.returnMinutesHint")}</span>
          </label>
          <ResponseModeFields
            mode={values.responseMode}
            deadline={{ date: values.respondByDate ?? "", time: values.respondByTime ?? "" }}
          />
          <div className="sm:col-span-2">
            <RequestLeadFields lead={values.requestLead} />
          </div>
          <label className="block space-y-1 sm:col-span-2">
            <span className="text-sm">{t("activities.notes")}</span>
            <textarea
              name="notes"
              rows={3}
              maxLength={2000}
              className={inputClass}
              defaultValue={values.notes ?? ""}
              data-testid="activity-notes"
            />
          </label>
          <label className="block space-y-1 sm:col-span-2">
            <span className="text-sm">{t("activities.leaderNotes")}</span>
            <textarea
              name="leaderNotes"
              rows={2}
              maxLength={2000}
              className={inputClass}
              defaultValue={values.leaderNotes ?? ""}
              data-testid="activity-leaderNotes"
            />
            <span className="text-xs text-muted">{t("activities.leaderNotesHint")}</span>
          </label>
          {children ? <div className="space-y-4 sm:col-span-2">{children}</div> : null}
        </div>
      </details>
    </div>
  );
}
