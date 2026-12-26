// SPDX-License-Identifier: AGPL-3.0-only
// What each step of the guide for new clubs shows (ADR 0087): a few
// sentences, the one or two choices that matter at the start, made with the
// forms of the pages they belong to, and links to the rest. Everything is by
// permission: whoever may not do something sees which permission it takes.
import { enumKey } from "@laganda/i18n";
import { type ClubDetail, type ClubSetupStep, type SeriesKind, UI_LOCALES } from "@laganda/shared";
import { BrandMark } from "@laganda/ui";
import { LinkButton, TextLink } from "@laganda/ui/links";
import { getLocale, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import {
  getActivityProfiles,
  getAdministrators,
  getClubGroups,
  getClubSeasons,
  getDocumentSeries,
  getEntitlements,
  getMyClubs,
} from "../server/data.ts";
import { ActionForm, buttonClass, inputClass, secondaryButtonClass } from "./action-form.tsx";
import { clubProfile, ClubProfileChoice, ProfileFacts } from "./activity-profiles.tsx";
import { AdministratorsBanner } from "./administrators-banner.tsx";
import {
  ClubAttendanceSettings,
  ClubChatSettings,
  ClubMatchSettings,
  ClubPictureSettings,
} from "./club-switches.tsx";
import { ActivitySelect } from "./group-activity.tsx";
import { permissionName } from "./roles.ts";
import { SeasonForm } from "./season-form.tsx";

interface StepProps {
  club: ClubDetail;
  /** This step's own address: where its forms come back to. */
  here: string;
  permissions: ReadonlySet<string>;
}

export async function ClubSetupStepContent({
  step,
  club,
}: {
  step: ClubSetupStep;
  club: ClubDetail;
}) {
  const mine = await getMyClubs();
  const props: StepProps = {
    club,
    here: `/clubs/${club.id}/setup/${step}`,
    permissions: new Set(mine.clubs.find((c) => c.club.id === club.id)?.permissions ?? []),
  };
  const Step = STEPS[step];
  return <Step {...props} />;
}

const Text = ({ children, muted }: { children: ReactNode; muted?: boolean }) => (
  <p className={`max-w-prose ${muted ? "text-sm text-muted" : ""}`}>{children}</p>
);

/** A link with a line about what is behind it. */
const Item = ({ href, label, hint }: { href: string; label: string; hint?: string }) => (
  <li>
    <TextLink href={href}>{label}</TextLink>
    {hint ? <span className="block text-sm text-muted">{hint}</span> : null}
  </li>
);

/** Who does what the viewer may not do, and where the role is given. */
async function NeedsPermission({
  permission,
  club,
  permissions,
}: { permission: string } & Pick<StepProps, "club" | "permissions">) {
  const t = await getTranslations();
  return (
    <p className="max-w-prose text-sm text-muted" data-testid="setup-needs-permission">
      {t("clubSetup.permission", { permission: permissionName(t, permission) })}{" "}
      {permissions.has("club.roles.read") ? (
        <LinkButton href={`/clubs/${club.id}/roles`}>{t("clubSetup.giveRole")}</LinkButton>
      ) : null}
    </p>
  );
}

async function LanguageStep({ club, here }: StepProps) {
  const [t, locale] = await Promise.all([getTranslations(), getLocale()]);
  const country =
    new Intl.DisplayNames([locale], { type: "region" }).of(club.country) ?? club.country;
  return (
    <div className="space-y-4">
      <Text>{t("clubSetup.steps.language.intro")}</Text>
      <ActionForm action="update-club-settings" back={here} className="flex flex-wrap gap-2">
        <input type="hidden" name="clubId" value={club.id} />
        {UI_LOCALES.map((l) => {
          const on = club.defaultLocale.slice(0, 2) === l;
          return (
            <button
              key={l}
              type="submit"
              name="defaultLocale"
              value={l}
              lang={l}
              aria-pressed={on}
              className={on ? buttonClass : secondaryButtonClass}
              data-testid={`setup-locale-${l}`}
            >
              {t(enumKey("locales", l))}
            </button>
          );
        })}
      </ActionForm>
      <Text muted>{t("clubSetup.steps.language.country", { country })}</Text>
      <Text muted>
        {t("clubSetup.steps.language.timeZone", { timeZone: club.timeZone })}{" "}
        <LinkButton href={`/clubs/${club.id}/settings`}>{t("clubSettings.title")}</LinkButton>
      </Text>
    </div>
  );
}

async function ActivityStep({ club, here }: StepProps) {
  const [t, list] = await Promise.all([getTranslations(), getActivityProfiles(club.id, false)]);
  const { profile } = clubProfile(list);
  return (
    <div className="space-y-4">
      <Text>{t("clubSetup.steps.activity.intro")}</Text>
      <ClubProfileChoice clubId={club.id} list={list} back={here} testId="setup-profile" />
      {profile ? <ProfileFacts content={profile.content} /> : null}
      <Text muted>{t("clubSetup.steps.activity.several")}</Text>
      <p className="flex flex-wrap items-center gap-3 text-sm">
        <BrandMark look={club.look} className="size-10" />
        <span>{t("clubLook.guide")}</span>
        <LinkButton href={`/clubs/${club.id}/look`}>{t("clubLook.title")}</LinkButton>
      </p>
      <p>
        <LinkButton href={`/clubs/${club.id}/activity-profiles`}>
          {t("clubSetup.steps.activity.more")}
        </LinkButton>
      </p>
    </div>
  );
}

async function YearStep({ club, permissions }: StepProps) {
  const [t, locale, seasons, entitlements] = await Promise.all([
    getTranslations(),
    getLocale(),
    getClubSeasons(club.id),
    getEntitlements(club.id),
  ]);
  const day = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" });
  // The year most clubs begin with: this one, from November the next.
  const now = new Date();
  const year = now.getUTCFullYear() + (now.getUTCMonth() >= 10 ? 1 : 0);
  return (
    <div className="space-y-4">
      <Text>{t("clubSetup.steps.year.intro")}</Text>
      {seasons.items.length > 0 ? (
        <section className="space-y-1">
          <h2 className="font-semibold">{t("clubSetup.steps.year.seasons")}</h2>
          <ul className="space-y-1" data-testid="setup-seasons">
            {seasons.items.map((s) => (
              <li key={s.id}>
                {s.name}{" "}
                <span className="text-sm text-muted">
                  {day.format(new Date(s.startsOn))} – {day.format(new Date(s.endsOn))}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : (
        <SeasonForm clubId={club.id} year={year} />
      )}
      {entitlements?.features.accounting === false ? null : (
        <>
          <Text>{t("clubSetup.steps.year.accounting")}</Text>
          {permissions.has("club.accounting.read") ? (
            <p>
              <LinkButton href={`/clubs/${club.id}/accounting`}>
                {t("administration.accounting")}
              </LinkButton>
            </p>
          ) : (
            <NeedsPermission
              permission="club.accounting.manage"
              club={club}
              permissions={permissions}
            />
          )}
        </>
      )}
    </div>
  );
}

/** What a new club usually begins with; the rest is on the groups page. */
const FIRST_KINDS = ["team", "training_group", "board", "committee", "section", "other"] as const;

async function GroupsStep({ club, here, permissions }: StepProps) {
  const [t, groups, profiles] = await Promise.all([
    getTranslations(),
    getClubGroups(club.id),
    permissions.has("club.groups.create") ? getActivityProfiles(club.id, false) : null,
  ]);
  const active = groups.filter((g) => !g.archived);
  return (
    <div className="space-y-4">
      <Text>{t("clubSetup.steps.groups.intro")}</Text>
      {permissions.has("club.groups.create") ? (
        <ActionForm
          action="create-group"
          back={here}
          className="flex flex-wrap items-end gap-3 rounded-lg border border-border p-3"
          testId="setup-group-form"
        >
          <input type="hidden" name="clubId" value={club.id} />
          <input type="hidden" name="stay" value="1" />
          <label className="min-w-48 flex-1 space-y-1 text-sm">
            <span>{t("clubSetup.steps.groups.name")}</span>
            <input name="name" required maxLength={100} autoComplete="off" className={inputClass} />
          </label>
          <label className="space-y-1 text-sm">
            <span>{t("clubSetup.steps.groups.kind")}</span>
            <select name="kind" className={inputClass} defaultValue="team">
              {FIRST_KINDS.map((k) => (
                <option key={k} value={k}>
                  {t(enumKey("kinds", k))}
                </option>
              ))}
            </select>
          </label>
          {profiles ? <ActivitySelect clubId={club.id} list={profiles} /> : null}
          <button type="submit" className={secondaryButtonClass} data-testid="setup-group-add">
            {t("clubSetup.steps.groups.add")}
          </button>
        </ActionForm>
      ) : (
        <NeedsPermission permission="club.groups.create" club={club} permissions={permissions} />
      )}
      {active.length === 0 ? (
        <Text muted>{t("clubSetup.steps.groups.none")}</Text>
      ) : (
        <section className="space-y-1">
          <h2 className="font-semibold">{t("clubSetup.steps.groups.existing")}</h2>
          <ul className="flex flex-wrap gap-2" data-testid="setup-group-list">
            {active.map((g) => (
              <li key={g.id} className="rounded-md border border-border px-3 py-1.5">
                <TextLink href={`/groups/${g.id}`}>{g.name}</TextLink>{" "}
                <span className="text-sm text-muted">{t(enumKey("kinds", g.kind))}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

async function OrganisationStep({ club, here, permissions }: StepProps) {
  const [t, series, groups] = await Promise.all([
    getTranslations(),
    getDocumentSeries(club.id, null),
    getClubGroups(club.id),
  ]);
  const board = groups.find((g) => g.kind === "board" && !g.archived);
  const boardSeries = board ? await getDocumentSeries(club.id, board.id) : null;
  const all = [...series.items, ...(boardSeries?.items ?? [])];
  const missing = (["statutes", "annual_meeting_minutes", "policies", "board_minutes"] as const)
    // The board's minutes only where the board alone reads them.
    .filter((kind) => kind !== "board_minutes" || board)
    .filter((kind) => !all.some((s) => s.seriesKind === kind));
  const create = (kind: SeriesKind) => (
    <ActionForm key={kind} action="governing-create-series" back={here}>
      <input type="hidden" name="clubId" value={club.id} />
      <input type="hidden" name="seriesKind" value={kind} />
      <input type="hidden" name="name" value={t(enumKey("governing.seriesKinds", kind))} />
      {kind === "board_minutes" && board ? (
        <input type="hidden" name="groupId" value={board.id} />
      ) : null}
      <button type="submit" className={secondaryButtonClass} data-testid={`setup-series-${kind}`}>
        {t(enumKey("governing.seriesKinds", kind))}
      </button>
    </ActionForm>
  );
  return (
    <div className="space-y-6">
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">{t("clubSetup.steps.organisation.documents")}</h2>
        <Text>{t("clubSetup.steps.organisation.documentsIntro")}</Text>
        {all.length > 0 ? (
          <ul className="space-y-1" data-testid="setup-series">
            {all.map((s) => (
              <li key={s.id}>{s.name}</li>
            ))}
          </ul>
        ) : null}
        {series.canManage ? (
          <>
            {missing.length > 0 ? (
              <div className="space-y-2">
                <p className="text-sm">{t("clubSetup.steps.organisation.create")}</p>
                <div className="flex flex-wrap gap-2">{missing.map(create)}</div>
              </div>
            ) : null}
            <Text muted>
              {board
                ? t("clubSetup.steps.organisation.boardMinutes", { group: board.name })
                : t("clubSetup.steps.organisation.boardFirst")}
            </Text>
          </>
        ) : (
          <NeedsPermission
            permission="club.governing_documents.manage"
            club={club}
            permissions={permissions}
          />
        )}
        <ul className="space-y-1">
          <Item
            href={`/clubs/${club.id}/governing`}
            label={t("clubSetup.steps.organisation.open")}
          />
          {permissions.has("club.documents.manage") ? (
            <Item
              href={`/clubs/${club.id}/documents`}
              label={t("clubSetup.steps.organisation.upload")}
            />
          ) : null}
        </ul>
      </section>
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">{t("clubSetup.steps.organisation.roles")}</h2>
        <Text>{t("clubSetup.steps.organisation.rolesIntro")}</Text>
        {permissions.has("club.roles.read") ? (
          <ul className="space-y-1">
            <Item
              href={`/clubs/${club.id}/roles`}
              label={t("clubSetup.steps.organisation.rolesLink")}
            />
            <Item
              href={`/clubs/${club.id}/roles/matrix`}
              label={t("clubSetup.steps.organisation.giveRoles")}
            />
          </ul>
        ) : null}
      </section>
      {/* P3.31 (ADR 0091, decision 5): suggested, never required. */}
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">{t("clubSetup.steps.organisation.contact")}</h2>
        <Text>{t("clubSetup.steps.organisation.contactIntro")}</Text>
        {permissions.has("club.roles.manage") || permissions.has("club.managers.claim") ? (
          <ul className="space-y-1">
            <Item href={`/clubs/${club.id}/data-protection`} label={t("dataProtection.title")} />
          </ul>
        ) : null}
      </section>
    </div>
  );
}

async function ToolsStep({ club, here, permissions }: StepProps) {
  const [t, entitlements] = await Promise.all([getTranslations(), getEntitlements(club.id)]);
  const base = `/clubs/${club.id}`;
  const has = (...any: string[]) => any.some((p) => permissions.has(p));
  const more = [
    {
      href: `${base}/public-site`,
      label: t("administration.publicSite"),
      hint: t("clubSetup.steps.tools.publicSite"),
      show: entitlements?.features.public_pages === true && has("club.public_pages.manage"),
    },
    {
      href: `${base}/duties`,
      label: t("administration.duties"),
      hint: t("clubSetup.steps.tools.duties"),
      show: has("club.duties.read", "club.duty_types.manage"),
    },
    {
      href: `${base}/fees`,
      label: t("administration.fees"),
      hint: t("clubSetup.steps.tools.fees"),
      show: has("club.fees.read", "club.fees.manage"),
    },
    {
      href: `${base}/facilities`,
      label: t("administration.facilities"),
      hint: t("clubSetup.steps.tools.facilities"),
      show: entitlements?.features.facility_booking === true && has("club.facilities.manage"),
    },
    {
      href: `${base}/automations`,
      label: t("administration.automations"),
      hint: t("clubSetup.steps.tools.automations"),
      show: has("club.automations.manage"),
    },
    {
      href: `${base}/plugins`,
      label: t("administration.plugins"),
      hint: t("clubSetup.steps.tools.plugins"),
      show: has("club.plugins.manage"),
    },
  ].filter((link) => link.show);
  return (
    <div className="space-y-6">
      <Text>{t("clubSetup.steps.tools.intro")}</Text>
      <ClubPictureSettings club={club} back={here} />
      <ClubChatSettings club={club} back={here} />
      <ClubAttendanceSettings club={club} back={here} />
      <ClubMatchSettings club={club} back={here} />
      {more.length > 0 ? (
        <section className="space-y-2">
          <h2 className="text-lg font-semibold">{t("clubSetup.steps.tools.more")}</h2>
          <ul className="space-y-2">
            {more.map(({ href, label, hint }) => (
              <Item key={href} href={href} label={label} hint={hint} />
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

async function InviteStep({ club, permissions }: StepProps) {
  const t = await getTranslations();
  const administrators = permissions.has("club.roles.read")
    ? await getAdministrators(club.id)
    : null;
  const base = `/clubs/${club.id}`;
  return (
    <div className="space-y-4">
      <Text>{t("clubSetup.steps.invite.intro")}</Text>
      {administrators ? <AdministratorsBanner clubId={club.id} overview={administrators} /> : null}
      <ul className="space-y-3">
        {permissions.has("club.invitations.manage") ? (
          <Item
            href={`${base}/invitations`}
            label={t("clubSetup.steps.invite.byInvitation")}
            hint={t("clubSetup.steps.invite.byInvitationHint")}
          />
        ) : null}
        {permissions.has("club.members.import") ? (
          <Item
            href={`${base}/members/import`}
            label={t("clubSetup.steps.invite.import")}
            hint={t("clubSetup.steps.invite.importHint")}
          />
        ) : null}
        {permissions.has("club.members.add") ? (
          <Item
            href={`${base}/members/new`}
            label={t("clubSetup.steps.invite.add")}
            hint={t("clubSetup.steps.invite.addHint")}
          />
        ) : null}
      </ul>
    </div>
  );
}

async function HelpStep({ club }: StepProps) {
  const t = await getTranslations();
  return (
    <div className="space-y-4">
      <Text>{t("clubSetup.steps.help.intro")}</Text>
      <ul className="list-disc space-y-2 pl-5">
        <li>{t("clubSetup.steps.help.question")}</li>
        <Item href="/help" label={t("clubSetup.steps.help.help")} />
        <Item href={`/clubs/${club.id}/settings`} label={t("clubSetup.steps.help.settings")} />
        <Item
          href={`/clubs/${club.id}/administration`}
          label={t("clubSetup.steps.help.administration")}
        />
        <li>{t("clubSetup.steps.help.own")}</li>
      </ul>
    </div>
  );
}

const STEPS: Record<ClubSetupStep, (props: StepProps) => Promise<ReactNode>> = {
  language: LanguageStep,
  activity: ActivityStep,
  year: YearStep,
  groups: GroupsStep,
  organisation: OrganisationStep,
  tools: ToolsStep,
  invite: InviteStep,
  help: HelpStep,
};
