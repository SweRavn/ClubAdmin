// SPDX-License-Identifier: AGPL-3.0-only
// Shared by the operator console's pages (P3.26 part B): the navigation in
// groups by capability, the texts every action asks for, times and sizes.
import { enumKey } from "@laganda/i18n";
import type { OperatorCapability, OpsOverview } from "@laganda/shared";
import { GoLink, Tabs } from "@laganda/ui/links";
import { getLocale, getTimeZone, getTranslations } from "next-intl/server";

import { currentPath } from "../server/data.ts";
import { inputClass } from "./action-form.tsx";

interface OpsLink {
  key: string;
  href: string;
  /** Only with BILLING_ENABLED. */
  billing?: boolean;
}

export const OPS_NAVIGATION: readonly {
  key: string;
  capability: OperatorCapability;
  links: readonly OpsLink[];
}[] = [
  {
    key: "support",
    capability: "support",
    links: [{ key: "support", href: "/ops/support" }],
  },
  {
    key: "clubs",
    capability: "clubs",
    links: [
      { key: "clubs", href: "/ops/clubs" },
      { key: "requests", href: "/ops/creation-requests" },
      { key: "clubTypes", href: "/ops/club-types" },
      { key: "sessions", href: "/ops/sessions" },
      { key: "suspensions", href: "/ops/suspensions" },
    ],
  },
  {
    key: "messages",
    capability: "messages",
    links: [{ key: "messages", href: "/ops/messages" }],
  },
  {
    key: "billing",
    capability: "billing",
    links: [{ key: "billing", href: "/ops/billing", billing: true }],
  },
  {
    key: "maintenance",
    capability: "maintenance",
    links: [
      { key: "jobs", href: "/ops/jobs" },
      { key: "backups", href: "/ops/backups" },
      { key: "database", href: "/ops/database" },
      { key: "plugins", href: "/ops/plugins" },
      { key: "networks", href: "/ops/suspicious-networks" },
      { key: "hosting", href: "/ops/hosting" },
    ],
  },
  {
    key: "automations",
    capability: "maintenance",
    links: [
      { key: "applets", href: "/ops/applets" },
      { key: "reviews", href: "/ops/applet-reviews" },
      { key: "sources", href: "/ops/watch-sources" },
    ],
  },
  {
    key: "content",
    capability: "maintenance",
    links: [{ key: "sharedContent", href: "/ops/shared-content-reports" }],
  },
  {
    key: "operators",
    capability: "operators",
    links: [
      { key: "operators", href: "/ops/operators" },
      { key: "log", href: "/ops/operators/log" },
      { key: "testUsers", href: "/ops/test-users" },
    ],
  },
];

/** Only the groups the operator's capabilities open, with their pages. */
export const opsPages = (overview: Pick<OpsOverview, "capabilities" | "billingEnabled">) =>
  OPS_NAVIGATION.filter((g) => overview.capabilities.includes(g.capability))
    .map((g) => ({ ...g, links: g.links.filter((l) => !l.billing || overview.billingEnabled) }))
    .filter((g) => g.links.length > 0);

/** The console's parts, and below them the pages of the one that is open. */
export async function OpsNavigation({
  overview,
}: {
  overview: Pick<OpsOverview, "capabilities" | "billingEnabled">;
}) {
  const [t, path] = await Promise.all([getTranslations(), currentPath()]);
  const here = new URL(path, "https://internal.invalid").pathname;
  const groups = opsPages(overview);
  // The longest address that begins this one: /ops/operators/log is not /ops/operators.
  const open = groups
    .flatMap((g) => g.links.map((link) => ({ group: g, link })))
    .filter(({ link }) => here === link.href || here.startsWith(`${link.href}/`))
    .sort((a, b) => b.link.href.length - a.link.href.length)[0];
  return (
    <div data-testid="ops-nav">
      <Tabs
        label={t("ops.title")}
        items={[
          {
            key: "overview",
            href: "/ops",
            label: t("ops.nav.links.overview"),
            current: here === "/ops",
          },
          ...groups.map((g) => ({
            key: g.key,
            href: g.links[0]!.href,
            label: t(enumKey("ops.nav.groups", g.key)),
            current: g === open?.group,
          })),
        ]}
      />
      {open ? (
        <Tabs
          label={t(enumKey("ops.nav.groups", open.group.key))}
          items={open.group.links.map((l) => ({
            key: l.key,
            href: l.href,
            label: t(enumKey("ops.nav.links", l.key)),
            current: l === open.link,
          }))}
        />
      ) : null}
    </div>
  );
}

/** Why: every action asks, and says who reads the answer. */
export async function ReasonField({
  label,
  help,
  name = "reason",
  value,
}: {
  label?: string | undefined;
  help?: string | undefined;
  /** Filled in from the start; the operator can change it. */
  value?: string | undefined;
  name?: "reason" | "internalReason" | undefined;
}) {
  const t = await getTranslations("ops.reason");
  return (
    <label className="block space-y-1">
      <span className="block text-sm font-medium">{label ?? t("label")}</span>
      <input
        name={name}
        required
        minLength={5}
        maxLength={1000}
        defaultValue={value}
        className={inputClass}
      />
      <span className="block text-xs text-muted">{help ?? t("help")}</span>
    </label>
  );
}

/**
 * Every action that touches a club (ADR 0084, decision 2): the internal
 * reason, and what the club's managers read. Two fields, never one text in
 * the other's place.
 */
export async function ClubNoteFields({
  defaults,
  ...props
}: Parameters<typeof ReasonField>[0] & {
  /** Everyday actions (an answer to a support case) have both filled in. */
  defaults?: { reason: string; explanation: string };
}) {
  const t = await getTranslations("ops.explanation");
  return (
    <>
      <ReasonField {...props} value={defaults?.reason} />
      <label className="block space-y-1">
        <span className="block text-sm font-medium">{t("label")}</span>
        <input
          name="explanation"
          required
          minLength={5}
          maxLength={500}
          defaultValue={defaults?.explanation}
          className={inputClass}
        />
        <span className="block text-xs text-muted">{t("help")}</span>
      </label>
    </>
  );
}

/** Dates, times and sizes in the reader's language. */
export async function opsFormats() {
  const [locale, timeZone] = await Promise.all([getLocale(), getTimeZone()]);
  const time = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone,
  });
  const day = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone });
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 });
  const percent = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 });
  const size = (bytes: number) => {
    const units = ["kilobyte", "megabyte", "gigabyte", "terabyte"] as const;
    let value = bytes / 1024;
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) {
      value /= 1024;
      unit += 1;
    }
    return new Intl.NumberFormat(locale, {
      style: "unit",
      unit: units[unit]!,
      maximumFractionDigits: value < 10 ? 1 : 0,
    }).format(value);
  };
  return {
    time: (iso: string) => time.format(new Date(iso)),
    day: (iso: string) => day.format(new Date(iso)),
    /** A date without a time, such as a club's day. */
    date: (day: string) =>
      new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(
        new Date(day),
      ),
    number: (n: number) => number.format(n),
    percent: (share: number) => percent.format(share),
    size,
  };
}

export const one = (value: string | string[] | undefined): string =>
  typeof value === "string" ? value : "";

export type OpsPageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/** What operators did, newest first: on a club's page and in the log. */
export async function OperatorActionList({
  actions,
}: {
  actions: readonly {
    id: string;
    action: string;
    at: string;
    operator: string | null;
    reason: string | null;
    explanation: string | null;
    clubId?: string | null;
  }[];
}) {
  const [t, format] = await Promise.all([getTranslations(), opsFormats()]);
  return (
    <ul className="divide-y divide-border text-sm" data-testid="operator-actions">
      {actions.map((a) => (
        <li key={a.id} className="space-y-0.5 py-2">
          <p>
            {t(enumKey("audit.actions", a.action.replaceAll(".", "_")), {
              actor: a.operator ?? t("ops.log.someone"),
            })}
            {a.clubId ? (
              <>
                {" · "}
                <GoLink href={`/ops/clubs/${a.clubId}`}>{t("ops.log.club")}</GoLink>
              </>
            ) : null}
          </p>
          <p className="text-muted">{format.time(a.at)}</p>
          {a.reason ? <p>{t("ops.log.internal", { text: a.reason })}</p> : null}
          {a.explanation ? <p>{t("ops.log.told", { text: a.explanation })}</p> : null}
        </li>
      ))}
    </ul>
  );
}
