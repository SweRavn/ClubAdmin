// SPDX-License-Identifier: AGPL-3.0-only
// Shared parts of the automation pages (P3.18, ADR 0066): a trigger's and an
// action's name, an installed automation as a sentence ("När en ny medlem
// går med → Välkommen till föreningen"), the run log, a manifest rendered
// for reading (the catalogue, the editor's summary, the operators' review)
// and the difference between two versions. People only as the API
// presented them (ADR 0022); applet texts in the reader's language, else
// the first written one.
import { enumKey } from "@clubadmin/i18n";
import type {
  AppletManifest,
  AutomationCondition,
  AutomationInstallation,
  AutomationRun,
  AutomationStep,
} from "@clubadmin/shared";
import { AUTOMATION_LOCALES } from "@clubadmin/shared";
import { PersonName } from "@clubadmin/ui";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { getMyClubs } from "../server/data.ts";
import { secondaryButtonClass } from "./action-form.tsx";
import type { Tr } from "./history-list.tsx";

type Localized = { sv?: string | undefined; en?: string | undefined; nb?: string | undefined };
/** Any translator (typed keys in pages); the helpers below build keys at run time. */
type Translate = (key: never, ...rest: never[]) => string;
const tr = (t: Translate) => t as unknown as Tr;
/** The translator for keys built at run time. */
export const runtimeTranslations = async (locale?: string) =>
  (await (locale
    ? getTranslations({ locale: locale as "sv" })
    : getTranslations())) as unknown as Tr;

/** The club and the caller's permissions there; 404 when not a member. */
export async function automationAccess(clubId: string) {
  const mine = await getMyClubs();
  const found = mine.clubs.find((c) => c.club.id === clubId);
  if (!found) notFound();
  const permissions = found.permissions as readonly string[];
  return { club: found.club, manage: permissions.includes("club.automations.manage") };
}

/** A text in the reader's language, else the first one written (Swedish, Norwegian, English). */
export function localized(text: Localized | null | undefined, locale: string): string {
  if (!text) return "";
  return text[locale as "sv"] ?? text.sv ?? text.nb ?? text.en ?? "";
}

const part = (key: string) => key.replaceAll(".", "_");

/** "En ny medlem går med" (a list's label). */
export const triggerName = (t: Translate, key: string) =>
  tr(t)(enumKey("automations.triggers", part(key)));

/** "När en ny medlem går med → Välkommen till föreningen". */
export const automationSentence = (t: Translate, trigger: string, name: string) =>
  tr(t)("automations.sentence", {
    trigger: tr(t)(enumKey("automations.sentenceTriggers", part(trigger))),
    name,
  });

export const actionName = (t: Translate, action: string) =>
  tr(t)(enumKey("automations.actions", action));

export const reasonText = (t: Translate, reason: string) =>
  tr(t)(enumKey("automations.reasons", reason));

/** The tabs of the club's automation pages. */
export async function AutomationsNav({
  clubId,
  current,
}: {
  clubId: string;
  current: "installed" | "catalogue" | "own";
}) {
  const t = await runtimeTranslations();
  const tabs = [
    ["installed", `/clubs/${clubId}/automations`],
    ["catalogue", `/clubs/${clubId}/automations/catalogue`],
    ["own", `/clubs/${clubId}/automations/applets`],
  ] as const;
  return (
    <nav className="flex flex-wrap gap-2 border-b border-border pb-2 text-sm">
      {tabs.map(([key, href]) => (
        <a
          key={key}
          href={href}
          aria-current={key === current ? "page" : undefined}
          className={
            key === current ? "rounded bg-accent-soft px-2 py-1 font-medium" : "px-2 py-1 underline"
          }
          data-testid={`automations-tab-${key}`}
        >
          {t(`automations.tabs.${key}`)}
        </a>
      ))}
    </nav>
  );
}

/** One installation's state: on, off or paused with the reason. */
export async function AutomationState({ automation }: { automation: AutomationInstallation }) {
  const t = await runtimeTranslations();
  if (automation.pausedReason) {
    return (
      <span className="text-sm text-danger" data-testid="automation-paused">
        {t("automations.paused", { reason: reasonText(t, automation.pausedReason) })}
      </span>
    );
  }
  return (
    <span className="text-sm text-muted" data-testid="automation-state">
      {automation.enabled ? t("automations.on") : t("automations.off")}
    </span>
  );
}

/** The run log: when, about whom (if visible), what happened. */
export async function RunLog({
  runs,
  confirm,
}: {
  runs: readonly AutomationRun[];
  /** The form for a run waiting for a manager ("Skicka ändå"). */
  confirm?: (runId: string) => React.ReactNode;
}) {
  const [t, locale] = await Promise.all([runtimeTranslations(), getLocale()]);
  if (runs.length === 0) {
    return <p className="text-sm text-muted">{t("automations.noRuns")}</p>;
  }
  const when = (iso: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(
      new Date(iso),
    );
  const protectedLabel = t("protected.tooltip");
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm" data-testid="automation-runs">
        <thead>
          <tr className="text-left">
            <th className="p-2">{t("automations.run.when")}</th>
            <th className="p-2">{t("automations.run.subject")}</th>
            <th className="p-2">{t("automations.run.result")}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {runs.map((r) => (
            <tr key={r.id} data-testid="automation-run" data-status={r.status}>
              <td className="p-2 whitespace-nowrap">{when(r.createdAt)}</td>
              <td className="p-2">
                {r.subject ? (
                  <PersonName person={r.subject} protectedLabel={protectedLabel} />
                ) : (
                  <span className="text-muted">{t("automations.run.noSubject")}</span>
                )}
              </td>
              <td className="p-2">
                {t(enumKey("automations.runStatus", r.status))}
                {r.reason ? (
                  <span className="block text-muted">{reasonText(t, r.reason)}</span>
                ) : null}
                {r.recipients !== null ? (
                  <span className="block text-muted">
                    {t("automations.run.recipients", { count: r.recipients })}
                  </span>
                ) : null}
                {r.status === "waiting_confirmation" && confirm ? confirm(r.id) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A value in a manifest: written, or "chosen when installing" (a parameter). */
function valueText(t: Tr, value: unknown, names: ReadonlyMap<string, string>): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "object" && "param" in value) return t("automations.view.chosenOnInstall");
  if (value === "trigger") return t("automations.view.triggerGroup");
  if (typeof value === "string") return names.get(value) ?? value;
  if (Array.isArray(value)) return value.map((v) => valueText(t, v, names)).join(", ");
  return typeof value === "number" || typeof value === "boolean" ? String(value) : "";
}

function conditionText(t: Tr, c: AutomationCondition, names: ReadonlyMap<string, string>): string {
  const label = t(enumKey("automations.conditions", c.kind));
  switch (c.kind) {
    case "in_group":
    case "not_in_group":
      return `${label}: ${valueText(t, c.group, names)}`;
    case "has_role":
      return `${label}: ${valueText(t, c.role, names)}`;
    case "age":
      return `${label}: ${c.min ?? 0}–${c.max ?? ""}`;
  }
}

function stepTarget(t: Tr, s: AutomationStep, names: ReadonlyMap<string, string>): string {
  switch (s.action) {
    case "message":
      return t("automations.view.toSubject");
    case "notify":
      return "role" in s.to
        ? t("automations.view.toRole", { role: valueText(t, s.to.role, names) })
        : t("automations.view.toGroupOwners", { group: valueText(t, s.to.groupOwners, names) });
    case "task":
      return t("automations.view.toRole", { role: valueText(t, s.to.role, names) });
    case "announcement":
      return s.audience === "club"
        ? t("automations.view.toClub")
        : t("automations.view.toGroup", { group: valueText(t, s.audience.group, names) });
    case "chat_post":
      return t("automations.view.toGroup", { group: valueText(t, s.group, names) });
    case "wait":
      return t("automations.view.wait", {
        days: s.days ?? 0,
        hours: s.hours ?? 0,
        at: s.at ?? "",
      });
  }
}

/** A template: its text per language, or "set when installing". */
function TemplateTexts({ t, value }: { t: Tr; value: unknown }) {
  if (!value || typeof value !== "object") return null;
  if ("param" in value) {
    return <p className="text-muted">{t("automations.view.textOnInstall")}</p>;
  }
  const text = value as Localized;
  return (
    <dl className="grid grid-cols-[max-content_1fr] gap-x-3 gap-y-1">
      {AUTOMATION_LOCALES.filter((l) => text[l]).map((l) => (
        <div key={l} className="contents">
          <dt className="text-muted uppercase">{l}</dt>
          <dd className="whitespace-pre-wrap">{text[l]}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * A manifest for reading: the trigger with its filters (När), the
 * conditions (Om) and each step with its texts in every language (Gör).
 * `names` maps the club's group and role IDs to their names, when known.
 */
export async function ManifestView({
  manifest,
  names = new Map(),
}: {
  manifest: AppletManifest;
  names?: ReadonlyMap<string, string>;
}) {
  const [t, locale] = await Promise.all([runtimeTranslations(), getLocale()]);
  const trigger = manifest.trigger;
  const filters: string[] = [];
  if (trigger.group)
    filters.push(t("automations.view.group", { group: valueText(t, trigger.group, names) }));
  if (trigger.role)
    filters.push(t("automations.view.role", { role: valueText(t, trigger.role, names) }));
  if (trigger.ageMin !== undefined || trigger.ageMax !== undefined) {
    filters.push(
      t("automations.view.age", { min: trigger.ageMin ?? 0, max: trigger.ageMax ?? "" }),
    );
  }
  if (trigger.offsetDays !== undefined) {
    filters.push(t("automations.view.offset", { days: valueText(t, trigger.offsetDays, names) }));
  }
  if (trigger.weekday !== undefined) {
    filters.push(t("automations.view.weekday", { day: valueText(t, trigger.weekday, names) }));
  }
  if (trigger.dayOfMonth !== undefined) {
    filters.push(
      t("automations.view.dayOfMonth", { day: valueText(t, trigger.dayOfMonth, names) }),
    );
  }
  if (trigger.time !== undefined) {
    filters.push(t("automations.view.time", { time: valueText(t, trigger.time, names) }));
  }
  // P3.19: a watched source (its ID, unless the names know it) and a keyword.
  if (trigger.source !== undefined) {
    filters.push(t("automations.view.source", { source: valueText(t, trigger.source, names) }));
  }
  if (trigger.keyword !== undefined) {
    filters.push(t("automations.view.keyword", { keyword: valueText(t, trigger.keyword, names) }));
  }
  if (trigger.includeBulk) filters.push(t("automations.view.includeBulk"));
  return (
    <div className="space-y-4 text-sm" data-testid="manifest-view">
      <section>
        <h3 className="font-semibold">{t("automations.editor.when")}</h3>
        <p data-testid="manifest-trigger">{triggerName(t, trigger.key)}</p>
        {filters.length > 0 ? <p className="text-muted">{filters.join(" · ")}</p> : null}
      </section>
      <section>
        <h3 className="font-semibold">{t("automations.editor.if")}</h3>
        {manifest.conditions.length === 0 ? (
          <p className="text-muted">{t("automations.view.always")}</p>
        ) : (
          <ul className="list-disc pl-5">
            {manifest.conditions.map((c, i) => (
              <li key={i}>{conditionText(t, c, names)}</li>
            ))}
          </ul>
        )}
      </section>
      <section>
        <h3 className="font-semibold">{t("automations.editor.do")}</h3>
        <ol className="space-y-3">
          {manifest.steps.map((s, i) => (
            <li
              key={i}
              className="rounded border border-border p-3"
              data-testid="manifest-step"
              data-action={s.action}
            >
              <p className="font-medium">
                {i + 1}. {actionName(t, s.action)}{" "}
                <span className="font-normal text-muted">{stepTarget(t, s, names)}</span>
              </p>
              {s.when ? (
                <p className="text-muted">
                  {t("automations.view.when", {
                    setting: localized(
                      manifest.parameters.find((p) => p.key === s.when)?.label,
                      locale,
                    ),
                  })}
                </p>
              ) : null}
              {"title" in s ? <TemplateTexts t={t} value={s.title} /> : null}
              {"body" in s ? <TemplateTexts t={t} value={s.body} /> : null}
              {"description" in s ? <TemplateTexts t={t} value={s.description} /> : null}
            </li>
          ))}
        </ol>
      </section>
      {manifest.parameters.length > 0 ? (
        <section>
          <h3 className="font-semibold">{t("automations.view.parameters")}</h3>
          <ul className="list-disc pl-5">
            {manifest.parameters.map((p) => (
              <li key={p.key}>
                {localized(p.label, locale)}{" "}
                <span className="text-muted">
                  ({t(enumKey("automations.parameterKinds", p.kind))})
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

/** Every leaf of a manifest as "path: value" (the diff's lines). */
function leaves(value: unknown, path = ""): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (v: unknown, p: string) => {
    if (v !== null && typeof v === "object") {
      const entries = Array.isArray(v)
        ? v.map((x, i) => [String(i + 1), x] as const)
        : Object.entries(v);
      if (entries.length === 0) out.set(p, Array.isArray(v) ? "[]" : "{}");
      for (const [k, x] of entries) walk(x, p ? `${p}.${k}` : k);
    } else {
      out.set(p, JSON.stringify(v));
    }
  };
  walk(value, path);
  return out;
}

export type DiffLine = { path: string; before: string | null; after: string | null };

/** What changed between two versions (added, removed and changed values). */
export function manifestDiff(before: AppletManifest, after: AppletManifest): DiffLine[] {
  const a = leaves(before);
  const b = leaves(after);
  const lines: DiffLine[] = [];
  for (const path of new Set([...a.keys(), ...b.keys()])) {
    const x = a.get(path) ?? null;
    const y = b.get(path) ?? null;
    if (x !== y) lines.push({ path, before: x, after: y });
  }
  return lines;
}

export async function ManifestDiff({ lines }: { lines: readonly DiffLine[] }) {
  const t = await runtimeTranslations();
  if (lines.length === 0)
    return <p className="text-sm text-muted">{t("automations.review.noChanges")}</p>;
  return (
    <table className="w-full text-sm" data-testid="manifest-diff">
      <thead>
        <tr className="text-left">
          <th className="p-2">{t("automations.review.field")}</th>
          <th className="p-2">{t("automations.review.before")}</th>
          <th className="p-2">{t("automations.review.after")}</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-border">
        {lines.map((l) => (
          <tr key={l.path} data-testid="manifest-diff-line">
            <td className="p-2 font-mono text-xs">{l.path}</td>
            <td className="p-2 break-all text-danger">{l.before ?? "—"}</td>
            <td className="p-2 break-all">{l.after ?? "—"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** A link styled as the secondary button. */
export function LinkButton({
  href,
  children,
  testId,
}: {
  href: string;
  children: React.ReactNode;
  testId?: string;
}) {
  return (
    <a href={href} className={secondaryButtonClass} data-testid={testId}>
      {children}
    </a>
  );
}
