// SPDX-License-Identifier: AGPL-3.0-only
// The editor of a training plan (P3.13 part B, ADR 0078), shared by activities
// and series. Only leaders get here. Every button saves the whole plan in
// place (ADR 0055). Apart from training-plans.tsx, so that the activity's own
// page does not load the editor's code.
import { enumKey, profileName } from "@laganda/i18n";
import {
  type GroupDetail,
  shippedKeyOf,
  TRAINING_PLANS_MAX,
  type TrainingItemKind,
} from "@laganda/shared";
import { LinkButton, quietButtonClass, TextLink } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import { getTrainingItems } from "../server/data.ts";
import { ActionForm, buttonClass, inputClass, secondaryButtonClass } from "./action-form.tsx";
import { DragRows } from "./drag-rows.tsx";
import { LiveFilters } from "./live-filters.tsx";
import { LiveSearch, SubmitWithoutScript } from "./live-search.tsx";
import { RowButtons, trainingFacts } from "./training.tsx";

type T = Awaited<ReturnType<typeof getTranslations<never>>>;

export interface PlanEditorItem {
  versionId: string;
  title: string;
  kind: TrainingItemKind;
  minutes: number | null;
  note: string | null;
  newerVersionId: string | null;
}

/** The editor of a plan; `fields` say whose it is, `keep` what the search leaves in the URL. */
export async function PlanEditor({
  clubId,
  items,
  fields,
  keep,
  q,
  group = null,
  all = false,
}: {
  clubId: string;
  items: readonly PlanEditorItem[];
  fields: Record<string, string>;
  keep: Record<string, string>;
  q: string;
  /** Whose activity it is: the choices are those of what it does, unless `all`. */
  group?: GroupDetail | null | undefined;
  all?: boolean;
}) {
  const full = items.length >= TRAINING_PLANS_MAX;
  const sport = group?.profile ? shippedKeyOf(group.profile, group.sport) : null;
  const search = (profileKey: string | null) =>
    getTrainingItems(
      clubId,
      new URLSearchParams({
        limit: "10",
        ...(q.length >= 2 ? { q } : {}),
        ...(profileKey ? { profileKey } : {}),
      }).toString(),
    );
  const [t, own] = await Promise.all([getTranslations(), full ? null : search(all ? null : sport)]);
  // Nothing written for the sport yet: everything rather than an empty list.
  const narrowed = Boolean(sport && !all && own && own.items.length > 0);
  const found = own && !narrowed && sport && !all ? await search(null) : own;
  const everything = `?${new URLSearchParams({ ...keep, ...(q ? { q } : {}), all: "1" })}`;
  const form = "training-plan-form";
  const hidden = Object.entries(fields).map(([name, value]) => (
    <input key={name} type="hidden" name={name} value={value} />
  ));
  return (
    <div className="space-y-6" data-testid="training-plan-editor">
      <ActionForm action="training-plan-save" id={form} testId={form} className="space-y-3">
        {hidden}
        {/* What Enter in a note does: save, never the first button below. */}
        <button type="submit" className="sr-only" tabIndex={-1} aria-hidden="true">
          {t("training.plan.saveNotes")}
        </button>
        {items.length === 0 ? (
          <p className="text-sm text-muted">{t("training.plan.none")}</p>
        ) : null}
        <DragRows>
          {items.map((item, i) => (
            <PlanRow
              // A moved row takes its note along.
              key={`${item.versionId}.${i}`}
              item={item}
              index={i}
              last={i === items.length - 1}
              t={t}
            />
          ))}
        </DragRows>
        {items.length > 0 ? (
          <button type="submit" className={buttonClass} data-testid="training-plan-save">
            {t("training.plan.saveNotes")}
          </button>
        ) : null}
      </ActionForm>
      {found ? (
        <section className="space-y-3">
          <h3 className="font-semibold">{t("training.plan.add")}</h3>
          <LiveFilters>
            {Object.entries({ ...keep, ...(all ? { all: "1" } : {}) }).map(([name, value]) => (
              <input key={name} type="hidden" name={name} value={value} />
            ))}
            <LiveSearch
              name="q"
              defaultValue={q}
              label={t("training.plan.search")}
              resultsId="training-plan-choices"
              testId="training-plan-search"
              className={inputClass}
            />
            <SubmitWithoutScript>
              <button type="submit" className={secondaryButtonClass}>
                {t("training.filter")}
              </button>
            </SubmitWithoutScript>
          </LiveFilters>
          {narrowed && sport ? (
            <p className="text-sm text-muted" data-testid="training-plan-sport">
              {t("training.plan.onlySport", { name: profileName(t, { key: sport, name: sport }) })}{" "}
              <TextLink href={everything}>{t("training.plan.allSports")}</TextLink>
            </p>
          ) : null}
          <ul
            id="training-plan-choices"
            className="divide-y divide-border rounded-lg border border-border bg-raised"
          >
            {found.items.map((choice) => (
              <li
                key={choice.id}
                className="flex flex-wrap items-center gap-3 px-3 py-2"
                data-testid="training-plan-choice"
              >
                <span className="min-w-48 flex-1">
                  {choice.title}
                  <span className="block text-sm text-muted">
                    {[
                      t(enumKey("training.kinds", choice.kind)),
                      choice.status === "draft" ? t("training.statuses.draft") : null,
                      trainingFacts(t, choice),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
                <button
                  type="submit"
                  form={form}
                  name="add"
                  value={choice.versionId}
                  className={secondaryButtonClass}
                  aria-label={t("training.addNamed", { title: choice.title })}
                >
                  {t("training.add")}
                </button>
              </li>
            ))}
            {found.items.length === 0 ? (
              <li className="px-3 py-2 text-sm text-muted">{t("training.plan.nothingFound")}</li>
            ) : null}
          </ul>
          <p className="text-sm text-muted">{t("training.plan.addHint")}</p>
          <p className="text-sm">
            <LinkButton href={`/clubs/${clubId}/training${sport ? `?profile=${sport}` : ""}`}>
              {t("training.plan.library")}
            </LinkButton>
          </p>
        </section>
      ) : (
        <p className="text-sm text-muted">{t("training.plan.full", { max: TRAINING_PLANS_MAX })}</p>
      )}
    </div>
  );
}

function PlanRow({
  item,
  index,
  last,
  t,
}: {
  item: PlanEditorItem;
  index: number;
  last: boolean;
  t: T;
}) {
  const { title } = item;
  return (
    <li
      draggable
      className="flex flex-wrap items-start gap-3 bg-raised px-3 py-2"
      data-testid="training-plan-row"
    >
      <input type="hidden" name={`version.${index}`} value={item.versionId} />
      <span className="w-6 shrink-0 text-right tabular-nums text-muted">{index + 1}</span>
      <div className="min-w-48 flex-1 space-y-1">
        <p>
          <span className="font-medium">{title}</span>
          <span className="block text-sm text-muted">
            {[
              t(enumKey("training.kinds", item.kind)),
              item.minutes ? t("training.minutesShort", { minutes: item.minutes }) : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </p>
        <input
          name={`note.${index}`}
          maxLength={500}
          defaultValue={item.note ?? ""}
          aria-label={t("training.plan.noteFor", { title })}
          placeholder={t("training.note")}
          className={inputClass}
        />
        {item.newerVersionId ? (
          <p className="flex flex-wrap items-center gap-2 text-sm" data-testid="plan-newer">
            {t("training.plan.newer", { title })}
            <input type="hidden" name={`newer.${index}`} value={item.newerVersionId} />
            <button
              type="submit"
              name="useNewer"
              value={index}
              className={quietButtonClass}
              data-testid="plan-use-newer"
            >
              {t("training.useNewer")}
            </button>
          </p>
        ) : null}
      </div>
      <RowButtons
        index={index}
        last={last}
        labels={{
          up: t("training.up", { title }),
          down: t("training.down", { title }),
          remove: t("training.plan.remove", { title }),
        }}
        testId="plan"
      />
    </li>
  );
}
