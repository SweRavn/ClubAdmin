// SPDX-License-Identifier: AGPL-3.0-only
// Who operates the installation and what each may do (P3.26 part B): appoint,
// change, end. A volunteer signs the confidentiality agreement first and
// holds support only; the last who can appoint cannot be removed.
import { enumKey } from "@laganda/i18n";
import { OPERATOR_CAPABILITIES, type OperatorCapability } from "@laganda/shared";
import { openerClass } from "@laganda/ui/links";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../components/form-error.tsx";
import { opsFormats, type OpsPageProps, ReasonField } from "../../../../components/ops.tsx";
import { PageHeading } from "../../../../components/page-heading.tsx";
import { getOpsOperators } from "../../../../server/data.ts";

export async function generateMetadata() {
  return { title: (await getTranslations())("ops.operators.title") };
}

async function Capabilities({ held }: { held: readonly OperatorCapability[] }) {
  const t = await getTranslations();
  return (
    <fieldset className="space-y-1">
      <legend className="text-sm font-medium">{t("ops.operators.may")}</legend>
      {OPERATOR_CAPABILITIES.map((c) => (
        <label key={c} className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            name="capabilities"
            value={c}
            defaultChecked={held.includes(c)}
            className="mt-1"
          />
          <span>
            {t(enumKey("ops.capabilities", c))}
            <span className="block text-xs text-muted">{t(enumKey("ops.capabilityHelp", c))}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

export default async function OpsOperatorsPage({ searchParams }: OpsPageProps) {
  const [query, t, format, list] = await Promise.all([
    searchParams,
    getTranslations(),
    opsFormats(),
    getOpsOperators(),
  ]);
  if (!list) forbidden();
  const done = ["added", "saved", "ended"].find((k) => query[k]);
  return (
    <div className="space-y-6" data-testid="ops-operators">
      <PageHeading helpTopic="ops.operators">{t("ops.operators.title")}</PageHeading>
      <FormError code={query.error} />
      {done ? <Notice>{t(enumKey("ops.operators.done", done))}</Notice> : null}
      <ul className="divide-y divide-border rounded-lg border border-border">
        {list.items.map((o) => (
          <li key={o.id} className="space-y-2 p-3" data-testid="ops-operator">
            <p className="font-medium">
              {o.label ?? t("ops.operators.unnamed")}
              {o.me ? ` (${t("ops.operators.you")})` : ""}
            </p>
            <p className="text-sm text-muted">
              {o.capabilities.map((c) => t(enumKey("ops.capabilities", c))).join(", ")} ·{" "}
              {t("ops.operators.since", { date: format.day(o.since) })}
              {o.agreementSignedOn
                ? ` · ${t("ops.operators.volunteerSigned", { date: format.day(o.agreementSignedOn) })}`
                : ""}
            </p>
            {!o.volunteer ? (
              <details>
                <summary className={openerClass}>{t("ops.operators.change")}</summary>
                <ActionForm action="ops-operator-capabilities" className="mt-2 space-y-3">
                  <input type="hidden" name="operatorId" value={o.id} />
                  <Capabilities held={o.capabilities} />
                  <ReasonField />
                  <button type="submit" className={secondaryButtonClass}>
                    {t("ops.operators.save")}
                  </button>
                </ActionForm>
              </details>
            ) : null}
            <details>
              <summary className={openerClass}>{t("ops.operators.end")}</summary>
              <ActionForm action="ops-operator-end" className="mt-2 space-y-3">
                <input type="hidden" name="operatorId" value={o.id} />
                <ReasonField />
                <button type="submit" className={secondaryButtonClass}>
                  {t("ops.operators.end")}
                </button>
              </ActionForm>
            </details>
          </li>
        ))}
      </ul>

      <section aria-labelledby="ops-appoint" className="space-y-3">
        <h2 id="ops-appoint" className="text-lg font-semibold">
          {t("ops.operators.appoint")}
        </h2>
        <p className="max-w-prose text-sm text-muted">{t("ops.operators.appointIntro")}</p>
        <ActionForm action="ops-operator-appoint" className="max-w-prose space-y-3" guard>
          <label className="block space-y-1">
            <span className="block text-sm font-medium">{t("ops.operators.email")}</span>
            <input name="email" type="email" required autoComplete="off" className={inputClass} />
          </label>
          <label className="block space-y-1">
            <span className="block text-sm font-medium">{t("ops.operators.label")}</span>
            <input name="label" required maxLength={80} className={inputClass} />
            <span className="block text-xs text-muted">{t("ops.operators.labelHelp")}</span>
          </label>
          <Capabilities held={["support"]} />
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" name="volunteer" className="mt-1" />
            {t("ops.operators.volunteer")}
          </label>
          <label className="block space-y-1">
            <span className="block text-sm font-medium">{t("ops.operators.agreement")}</span>
            <input name="agreementSignedOn" type="date" className={inputClass} />
          </label>
          <ReasonField />
          <button type="submit" className={buttonClass}>
            {t("ops.operators.appoint")}
          </button>
        </ActionForm>
      </section>
    </div>
  );
}
