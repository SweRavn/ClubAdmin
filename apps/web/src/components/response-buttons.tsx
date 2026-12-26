// SPDX-License-Identifier: AGPL-3.0-only
// "Coming" / "Not coming" for one person and activity (P1.5, P1.6b). Two
// forms, both without client JavaScript:
// - ResponseForm (the activity page): one tap on "Coming" / "Not coming"
//   saves the answer (P2.7b, ADR 0055); the note to the leaders, a textarea
//   pre-filled with the current note, is saved with "Save the message" once
//   there is an answer (emptying it clears it).
// - ResponseButtons (agenda rows, the leaders' table): two submit buttons,
//   one per answer; the note is left out, so it stays as it is.
// The answer shows as soon as it is tapped (`data-now`, enhanced-form.tsx) and
// is undone, with a message, if it could not be saved (P3.33). After the deadline only "Not coming" is
// offered, except to leaders (`leader`), whom the deadline does not bind.
import { getTranslations } from "next-intl/server";

import { ActionForm, buttonClass as saveClass, inputClass } from "./action-form.tsx";
import { choiceClass } from "./tap-choice.tsx";

type Status = "attending" | "not_attending" | null;

/** The two answers side by side, also on the narrowest phone. */
const pairClass = "flex items-center gap-2 max-sm:[&_:is(button,summary)]:px-3";

export async function ResponseForm({
  activityId,
  personId,
  status,
  note,
  deadlinePassed = false,
  label,
  testId = "response",
}: {
  activityId: string;
  personId: string;
  status: Status;
  note: string | null | undefined;
  deadlinePassed?: boolean;
  label?: string;
  testId?: string;
}) {
  const t = await getTranslations();
  // One tap saves the answer (ADR 0055); the note to the leaders is optional
  // and saved with its own button once there is an answer.
  const choice = (value: "attending" | "not_attending", text: string) => (
    <button
      type="submit"
      name="status"
      value={value}
      className={choiceClass}
      aria-pressed={status === value}
      data-now={t("forms.notSaved")}
      data-testid={`${testId}-${value === "attending" ? "attending" : "not-attending"}`}
    >
      {text}
    </button>
  );
  return (
    <ActionForm action="respond" className="space-y-2" testId={`${testId}-${personId}`}>
      <input type="hidden" name="activityId" value={activityId} />
      <input type="hidden" name="personId" value={personId} />
      <input type="hidden" name="noteField" value="1" />
      <div
        role="group"
        aria-label={label ?? t("responses.yourAnswer")}
        className="flex flex-wrap items-center gap-2"
      >
        {label ? <span className="text-sm">{label}</span> : null}
        <span className={pairClass}>
          {deadlinePassed ? null : choice("attending", t("responses.coming"))}
          {choice("not_attending", t("responses.notComing"))}
        </span>
      </div>
      <label className="block space-y-1 text-sm">
        <span>{t("responses.noteLabel")}</span>
        <textarea
          name="note"
          rows={2}
          maxLength={200}
          className={inputClass}
          defaultValue={note ?? ""}
          data-testid={`${testId}-note`}
        />
        <span className="block text-xs text-muted">{t("responses.noteHint")}</span>
      </label>
      {status ? (
        <button
          type="submit"
          name="status"
          value={status}
          className={saveClass}
          data-testid={`${testId}-save`}
        >
          {t("responses.saveNote")}
        </button>
      ) : null}
    </ActionForm>
  );
}

export async function ResponseButtons({
  activityId,
  personId,
  status,
  deadlinePassed = false,
  label,
  testId = "response",
  rides = [],
}: {
  activityId: string;
  personId: string;
  status: Status;
  deadlinePassed?: boolean;
  /** Whose answer, when the viewer answers for several people. */
  label?: string;
  testId?: string;
  /**
   * The cars there with a free seat for this person (P2.7c): "Kommer" opens
   * a menu, "Tar mig dit själv" or one of the cars (the answer and the seat
   * in one tap).
   */
  rides?: readonly { offerId: string; label: string }[];
}) {
  const t = await getTranslations();
  if (rides.length > 0 && !deadlinePassed && status !== "attending") {
    return (
      <span className="flex flex-wrap items-center gap-2" data-testid={`${testId}-${personId}`}>
        {label ? <span className="text-sm">{label}</span> : null}
        <span className={pairClass}>
          <details className="relative" data-testid={`${testId}-attending-menu`}>
            <summary
              className={`${choiceClass} flex cursor-pointer list-none items-center`}
              data-testid={`${testId}-attending`}
            >
              {t("responses.coming")} ▾
            </summary>
            <span className="absolute z-10 mt-1 flex min-w-64 flex-col gap-1 rounded-md border border-border bg-raised p-2 shadow">
              <ActionForm action="respond">
                <input type="hidden" name="activityId" value={activityId} />
                <input type="hidden" name="personId" value={personId} />
                <button
                  type="submit"
                  name="status"
                  value="attending"
                  className="min-h-11 w-full rounded px-2 py-1 text-left text-sm hover:bg-surface"
                  data-testid={`${testId}-self`}
                >
                  {t("responses.ownWay")}
                </button>
              </ActionForm>
              <span className="px-2 pt-1 text-xs text-muted">{t("responses.rideWith")}</span>
              {rides.map((ride) => (
                <ActionForm key={ride.offerId} action="respond-ride">
                  <input type="hidden" name="activityId" value={activityId} />
                  <input type="hidden" name="personId" value={personId} />
                  <input type="hidden" name="offerId" value={ride.offerId} />
                  <button
                    type="submit"
                    className="min-h-11 w-full rounded px-2 py-1 text-left text-sm hover:bg-surface"
                    data-testid={`${testId}-ride`}
                  >
                    {ride.label}
                  </button>
                </ActionForm>
              ))}
            </span>
          </details>
          <ActionForm action="respond">
            <input type="hidden" name="activityId" value={activityId} />
            <input type="hidden" name="personId" value={personId} />
            <button
              type="submit"
              name="status"
              value="not_attending"
              className={choiceClass}
              aria-pressed={status === "not_attending"}
              data-now={t("forms.notSaved")}
              data-testid={`${testId}-not-attending`}
            >
              {t("responses.notComing")}
            </button>
          </ActionForm>
        </span>
      </span>
    );
  }
  return (
    <ActionForm
      action="respond"
      className="flex flex-wrap items-center gap-2"
      testId={`${testId}-${personId}`}
    >
      <input type="hidden" name="activityId" value={activityId} />
      <input type="hidden" name="personId" value={personId} />
      {label ? <span className="text-sm">{label}</span> : null}
      <span role="group" aria-label={label ?? t("responses.yourAnswer")} className={pairClass}>
        {deadlinePassed ? null : (
          <button
            type="submit"
            name="status"
            value="attending"
            className={choiceClass}
            aria-pressed={status === "attending"}
            data-now={t("forms.notSaved")}
            data-testid={`${testId}-attending`}
          >
            {t("responses.coming")}
          </button>
        )}
        <button
          type="submit"
          name="status"
          value="not_attending"
          className={choiceClass}
          aria-pressed={status === "not_attending"}
          data-now={t("forms.notSaved")}
          data-testid={`${testId}-not-attending`}
        >
          {t("responses.notComing")}
        </button>
      </span>
    </ActionForm>
  );
}
