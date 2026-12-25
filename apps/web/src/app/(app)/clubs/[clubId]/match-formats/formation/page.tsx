// SPDX-License-Identifier: AGPL-3.0-only
// The formation editor (P3.22): new for a sport (evenly placed), a copy of
// another one, or a change to one's own. The number fields are the form and
// work without JavaScript; with it the positions are dragged on the pitch or
// moved with the arrow keys (FormationPitch).
import { type MatchPosition, pitchDrawing } from "@laganda/shared";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { ActionForm, buttonClass, inputClass } from "../../../../../../components/action-form.tsx";
import { FormError } from "../../../../../../components/form-error.tsx";
import { FormationPitch } from "../../../../../../components/formation-pitch.tsx";
import {
  matchFormatAccess,
  matchFormatName,
  matchPositionTexts,
  referenceOf,
} from "../../../../../../components/matches.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { getMatchFormats } from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("matches.admin.newFormation") };
}

/** Four abreast from one's own goal, to be moved from there. */
const evenly = (count: number): MatchPosition[] =>
  Array.from({ length: count }, (_, i) => {
    const row = Math.floor(i / 4);
    const inRow = Math.min(4, count - row * 4);
    return {
      id: `p${i + 1}`,
      label: String(i + 1),
      name: "",
      x: Math.round(((i % 4) + 1) * (100 / (inRow + 1))) / 100,
      y: Math.max(0.05, 0.9 - row * 0.18),
      goalkeeper: false,
    };
  });

export default async function FormationPage({ params, searchParams }: Props) {
  const [{ clubId }, query, t] = await Promise.all([params, searchParams, getTranslations()]);
  const access = await matchFormatAccess(clubId);
  if (!access.manage && access.teams.length === 0) notFound();
  const list = await getMatchFormats(clubId, false);
  const item = list?.items.find((i) => referenceOf(i.format) === query.format);
  if (!item) notFound();
  const from = item.formations.find((f) => referenceOf(f) === query.from);
  if (query.from && !from) notFound();
  const edit = query.edit === "1" && from !== undefined;
  if (
    edit &&
    (from.key !== null ||
      !(from.groupId ? access.teams.some((g) => g.id === from.groupId) : access.manage))
  ) {
    notFound();
  }
  const positions = from
    ? from.positions.map((p) => ({ ...p, ...matchPositionTexts(t, from, p) }))
    : evenly(item.format.playersOnPitch);
  const percent = (value: number) => Math.round(value * 100);
  const drawing = pitchDrawing(item.format.pitch);
  const cell = "p-1 align-top";
  return (
    <div className="space-y-4" data-testid="formation-editor">
      <div>
        <PageHeading helpTopic="matches.formats">
          {t(edit ? "matches.admin.editFormation" : "matches.admin.newFormation")}
        </PageHeading>
        <p className="text-sm text-muted">{matchFormatName(t, item.format)}</p>
      </div>
      <FormError code={query.error} />
      <ActionForm
        action={edit ? "match-formation-update" : "match-formation-create"}
        className="space-y-4"
        guard
      >
        <input type="hidden" name="clubId" value={clubId} />
        {edit ? (
          <>
            <input type="hidden" name="formationId" value={from.id ?? ""} />
            <input type="hidden" name="groupId" value={from.groupId ?? ""} />
          </>
        ) : (
          <input type="hidden" name="format" value={referenceOf(item.format)} />
        )}
        <div className="grid max-w-2xl gap-3 sm:grid-cols-2">
          <label className="space-y-1">
            <span className="block text-sm">{t("matches.admin.name")}</span>
            <input
              name="name"
              required
              maxLength={60}
              defaultValue={edit ? from.name : ""}
              className={inputClass}
            />
          </label>
          {edit ? null : (
            <label className="space-y-1">
              <span className="block text-sm">{t("matches.admin.forWhom")}</span>
              <select name="groupId" className={inputClass}>
                {access.manage ? <option value="">{t("matches.admin.wholeClub")}</option> : null}
                {access.teams.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        <p className="max-w-prose text-sm text-muted">{t("matches.admin.help")}</p>
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
          <div className="w-full lg:w-96">
            <FormationPitch
              height={drawing.height}
              shapes={drawing.shapes}
              initial={positions.map((p) => ({
                label: p.label,
                name: p.name,
                x: percent(p.x),
                y: percent(p.y),
              }))}
              markerText={t("matches.admin.marker", { name: "{name}", x: "{x}", y: "{y}" })}
              title={t("matches.admin.positions")}
            />
          </div>
          <div className="min-w-0 overflow-x-auto">
            <table className="text-sm">
              <caption className="sr-only">{t("matches.admin.positions")}</caption>
              <thead>
                <tr className="text-left text-muted">
                  {(["label", "positionName", "across", "along", "goalkeeper"] as const).map(
                    (key) => (
                      <th key={key} scope="col" className="max-w-28 p-1 font-normal">
                        {t(`matches.admin.${key}`)}
                      </th>
                    ),
                  )}
                </tr>
              </thead>
              <tbody>
                {positions.map((p, i) => (
                  <tr key={p.id}>
                    <td className={cell}>
                      <input type="hidden" name={`p${i}-id`} value={p.id} />
                      <input
                        name={`p${i}-label`}
                        required
                        maxLength={4}
                        size={4}
                        defaultValue={p.label}
                        aria-label={`${t("matches.admin.label")} ${i + 1}`}
                        className={`${inputClass} min-w-16`}
                      />
                    </td>
                    <td className={cell}>
                      <input
                        name={`p${i}-name`}
                        required
                        maxLength={40}
                        defaultValue={p.name}
                        aria-label={`${t("matches.admin.positionName")} ${i + 1}`}
                        className={`${inputClass} min-w-44`}
                      />
                    </td>
                    {(["x", "y"] as const).map((axis) => (
                      <td key={axis} className={cell}>
                        <input
                          name={`p${i}-${axis}`}
                          type="number"
                          min={0}
                          max={100}
                          step={1}
                          required
                          defaultValue={percent(p[axis])}
                          aria-label={`${t(axis === "x" ? "matches.admin.across" : "matches.admin.along")} ${i + 1}`}
                          className={`${inputClass} min-w-20`}
                        />
                      </td>
                    ))}
                    <td className={`${cell} pt-3 text-center`}>
                      <input
                        type="radio"
                        name="goalkeeper"
                        value={String(i)}
                        defaultChecked={p.goalkeeper}
                        aria-label={`${t("matches.admin.goalkeeper")} ${i + 1}`}
                      />
                    </td>
                  </tr>
                ))}
                <tr>
                  <td colSpan={4} className="p-1 text-right text-muted">
                    {t("matches.admin.none")}
                  </td>
                  <td className="p-1 text-center">
                    <input
                      type="radio"
                      name="goalkeeper"
                      value=""
                      defaultChecked={!positions.some((p) => p.goalkeeper)}
                      aria-label={`${t("matches.admin.goalkeeper")}: ${t("matches.admin.none")}`}
                    />
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
        <button type="submit" className={buttonClass} data-testid="formation-save">
          {t("matches.admin.save")}
        </button>
      </ActionForm>
    </div>
  );
}
