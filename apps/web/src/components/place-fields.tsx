// SPDX-License-Identifier: AGPL-3.0-only
// Where an activity or a series is: one of the club's places, or another one,
// whose field is shown when "Another place" is chosen (without JavaScript;
// in a browser that cannot, it is always shown). A club without places has
// only the field.
import type { Location } from "@laganda/shared";
import { getTranslations } from "next-intl/server";

import { inputClass } from "./action-form.tsx";

export async function PlaceFields({
  locations,
  locationId,
  locationText,
  testId,
}: {
  locations: readonly Location[];
  locationId?: string | null | undefined;
  locationText?: string | null | undefined;
  /** "activity" or "series". */
  testId: string;
}) {
  const t = await getTranslations("activities");
  const offered = locations.filter((l) => !l.archived || l.id === locationId);
  const chosen = offered.some((l) => l.id === locationId) ? locationId! : "";
  const other = (label: string) => (
    <>
      <span className="text-sm">{label}</span>
      <input
        name="locationText"
        maxLength={200}
        className={inputClass}
        defaultValue={locationText ?? ""}
        data-testid={`${testId}-locationText`}
      />
    </>
  );
  if (offered.length === 0)
    return <label className="block space-y-1">{other(t("location"))}</label>;
  return (
    <div className="group/place space-y-2">
      {/* Tells the action that a text without "another place" is not meant. */}
      <input type="hidden" name="placeChoice" value="1" />
      <label className="block space-y-1">
        <span className="text-sm">{t("location")}</span>
        <select
          name="locationId"
          className={inputClass}
          defaultValue={chosen || (locationText ? "other" : "")}
          data-testid={`${testId}-locationId`}
        >
          <option value="">{t("notGiven")}</option>
          {offered.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
          <option value="other">{t("anotherPlace")}</option>
        </select>
      </label>
      <label className="block space-y-1 group-has-[option:not([value=other]):checked]/place:hidden">
        {other(t("whichPlace"))}
      </label>
    </div>
  );
}
