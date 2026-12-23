// SPDX-License-Identifier: AGPL-3.0-only
// Repertoire (P3.23 part B, ADR 0073): a work with its sheet music, the
// fields of a work, and the order at a concert, moved with buttons or by
// dragging. The archive decides which sheet music the viewer sees.
import type { ActivityWorks, Work } from "@laganda/shared";
import { getTranslations } from "next-intl/server";

import { getActivityWorks, getGroupWorks } from "../server/data.ts";
import { ActionForm, buttonClass, inputClass, secondaryButtonClass } from "./action-form.tsx";
import { DragRows } from "./drag-rows.tsx";

type T = Awaited<ReturnType<typeof getTranslations<never>>>;

/** "Hugo Alfvén, arr. ... · 3 min" */
export function workDetails(t: T, work: Work): string {
  return [
    [work.composer, work.arranger ? t("repertoire.arrangedBy", { name: work.arranger }) : null]
      .filter(Boolean)
      .join(", "),
    work.minutes ? t("repertoire.minutesShort", { minutes: work.minutes }) : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** The sheet music that the viewer may open. */
export function SheetMusic({ clubId, work, t }: { clubId: string; work: Work; t: T }) {
  if (work.documents.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
      {work.documents.map((d) => (
        <li key={d.id} data-testid="sheet-music">
          {d.versionId ? (
            <a
              href={`/clubs/${clubId}/documents/${d.id}/download`}
              className="text-accent underline"
            >
              {d.name}
            </a>
          ) : (
            <span className="text-muted">{`${d.name} · ${t("repertoire.notReady")}`}</span>
          )}
        </li>
      ))}
    </ul>
  );
}

export async function WorkFields({ work }: { work?: Work }) {
  const t = await getTranslations();
  return (
    <>
      <label className="block text-sm">
        {t("repertoire.workTitle")}
        <input
          name="title"
          required
          maxLength={120}
          defaultValue={work?.title}
          className={inputClass}
        />
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm">
          {t("repertoire.composer")}
          <input
            name="composer"
            maxLength={120}
            defaultValue={work?.composer ?? ""}
            className={inputClass}
          />
        </label>
        <label className="block text-sm">
          {t("repertoire.arranger")}
          <input
            name="arranger"
            maxLength={120}
            defaultValue={work?.arranger ?? ""}
            className={inputClass}
          />
        </label>
      </div>
      <label className="block text-sm">
        {t("repertoire.minutes")}
        <input
          name="minutes"
          type="number"
          min={1}
          max={600}
          defaultValue={work?.minutes ?? ""}
          className={`${inputClass} max-w-32`}
        />
      </label>
      <label className="block text-sm">
        {t("repertoire.notes")}
        <textarea
          name="notes"
          maxLength={1000}
          rows={3}
          defaultValue={work?.notes ?? ""}
          className={inputClass}
        />
      </label>
    </>
  );
}

/** An activity's works in order; those who manage it change the order here. */
export async function ActivityRepertoire({
  activityId,
  clubId,
  groupIds,
  offered,
  canManage,
}: {
  activityId: string;
  clubId: string;
  groupIds: readonly string[];
  /** The tool is on for one of the groups. */
  offered: boolean;
  canManage: boolean;
}) {
  const editable = offered && canManage;
  // An order from before the tool was turned off can still be read.
  const [t, order] = await Promise.all([getTranslations(), getActivityWorks(activityId)]);
  if (!order || (order.items.length === 0 && !editable)) return null;
  const works = editable
    ? (await Promise.all(groupIds.map((id) => getGroupWorks(id)))).flatMap((w) => w?.items ?? [])
    : [];
  const choices = works.filter((w, i) => works.findIndex((x) => x.id === w.id) === i);
  const minutes = order.items.reduce((sum, i) => sum + (i.work.minutes ?? 0), 0);
  return (
    <section aria-labelledby="repertoire" className="space-y-3" data-testid="activity-works">
      <h2 id="repertoire" className="flex flex-wrap items-baseline gap-2 text-lg font-semibold">
        {t("repertoire.order")}
        {minutes > 0 ? (
          <span className="text-sm font-normal text-muted">
            {t("repertoire.minutesShort", { minutes })}
          </span>
        ) : null}
      </h2>
      {order.items.length === 0 ? (
        <p className="text-sm text-muted">{t("repertoire.noOrder")}</p>
      ) : null}
      {editable ? (
        <ActionForm action="activity-works" className="space-y-3" testId="activity-works-form">
          <input type="hidden" name="activityId" value={activityId} />
          {/* What Enter in a note does: save, never the first button below. */}
          <button type="submit" className="sr-only" tabIndex={-1} aria-hidden="true">
            {t("repertoire.save")}
          </button>
          <DragRows>
            {order.items.map((item, i) => (
              <OrderRow
                key={`${item.work.id}.${i}`}
                item={item}
                index={i}
                last={i === order.items.length - 1}
                clubId={clubId}
                t={t}
              />
            ))}
          </DragRows>
          {order.items.length > 0 ? (
            <button type="submit" className={buttonClass} data-testid="works-save-notes">
              {t("repertoire.saveNotes")}
            </button>
          ) : null}
          {choices.length > 0 ? (
            <div className="flex flex-wrap items-end gap-2">
              <label className="block text-sm">
                {t("repertoire.addToOrder")}
                <select
                  // Nothing chosen again when the work has been added.
                  key={order.items.length}
                  name="add"
                  defaultValue=""
                  className={inputClass}
                  data-testid="works-add"
                >
                  <option value="">{t("repertoire.choose")}</option>
                  {choices.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.composer ? `${w.title} (${w.composer})` : w.title}
                    </option>
                  ))}
                </select>
              </label>
              <button type="submit" className={secondaryButtonClass} data-testid="works-add-submit">
                {t("repertoire.add")}
              </button>
            </div>
          ) : null}
        </ActionForm>
      ) : (
        <ol className="divide-y divide-border rounded-lg border border-border bg-raised">
          {order.items.map((item, i) => (
            <li
              key={`${item.work.id}.${i}`}
              className="flex gap-3 px-3 py-2"
              data-testid="activity-work"
            >
              <span className="w-6 shrink-0 text-right tabular-nums text-muted">{i + 1}</span>
              <div className="space-y-1">
                <WorkHeading work={item.work} t={t} />
                {item.note ? <p className="text-sm">{item.note}</p> : null}
                <SheetMusic clubId={clubId} work={item.work} t={t} />
              </div>
            </li>
          ))}
        </ol>
      )}
      {editable
        ? groupIds.slice(0, 1).map((id) => (
            <p key={id} className="text-sm">
              <a href={`/groups/${id}/works`} className="text-accent underline">
                {t("repertoire.open")}
              </a>
            </p>
          ))
        : null}
    </section>
  );
}

function WorkHeading({ work, t }: { work: Work; t: T }) {
  const details = workDetails(t, work);
  return (
    <p>
      <span className="font-medium">{work.title}</span>
      {details ? <span className="block text-sm text-muted">{details}</span> : null}
    </p>
  );
}

function OrderRow({
  item,
  index,
  last,
  clubId,
  t,
}: {
  item: ActivityWorks["items"][number];
  index: number;
  last: boolean;
  clubId: string;
  t: T;
}) {
  const { work } = item;
  const button = (name: "up" | "down" | "remove", sign: string) => (
    <button
      type="submit"
      name={name}
      value={index}
      className={secondaryButtonClass}
      aria-label={t(`repertoire.${name}`, { title: work.title })}
      data-testid={`work-${name}`}
    >
      <span aria-hidden="true">{sign}</span>
    </button>
  );
  return (
    <li
      draggable
      className="flex flex-wrap items-start gap-3 bg-raised px-3 py-2"
      data-testid="activity-work"
    >
      <input type="hidden" name="work" value={work.id} />
      <span className="w-6 shrink-0 text-right tabular-nums text-muted">{index + 1}</span>
      <div className="min-w-48 flex-1 space-y-1">
        <WorkHeading work={work} t={t} />
        <SheetMusic clubId={clubId} work={work} t={t} />
        <input
          name={`note.${index}`}
          maxLength={200}
          defaultValue={item.note ?? ""}
          aria-label={t("repertoire.noteFor", { title: work.title })}
          placeholder={t("repertoire.note")}
          className={inputClass}
        />
      </div>
      <span className="flex gap-1">
        {index > 0 ? button("up", "↑") : null}
        {last ? null : button("down", "↓")}
        {button("remove", "×")}
      </span>
    </li>
  );
}
