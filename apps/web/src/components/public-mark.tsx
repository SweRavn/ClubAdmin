// SPDX-License-Identifier: AGPL-3.0-only
// "Syns på webbplatsen" beside one event or one result (P3.11, ADR 0077,
// decision 2): shown or hidden with one tap, by those who may.
import type { PublicMarkItem } from "@laganda/shared";
import { getTranslations } from "next-intl/server";

import { getMyPermissions, getPublicMark } from "../server/data.ts";
import { ActionForm } from "./action-form.tsx";
import { TapChoice } from "./tap-choice.tsx";

export async function PublicMarkChoice({
  clubId,
  item,
  sourceId,
  canManage,
}: {
  clubId: string;
  item: PublicMarkItem;
  sourceId: string;
  /** Who manages the thing itself is asked about; the API says who may. */
  canManage: boolean;
}) {
  const may =
    canManage ||
    (await getMyPermissions(clubId)).permissions.some((p) => p === "club.public_pages.manage");
  const mark = may ? await getPublicMark(clubId, item, sourceId) : null;
  if (!mark) return null;
  const t = await getTranslations("publicSiteAdmin");
  return (
    <section aria-labelledby="public-mark" className="space-y-2" data-testid="public-mark">
      <h2 id="public-mark" className="text-lg font-semibold">
        {t("mark.title")}
      </h2>
      <p className="text-sm text-muted">{t(item === "events" ? "mark.event" : "mark.result")}</p>
      <ActionForm
        action="public-mark"
        back={item === "events" ? `/events/${sourceId}` : `/activities/${sourceId}`}
        className="flex flex-wrap gap-2"
      >
        <input type="hidden" name="clubId" value={clubId} />
        <input type="hidden" name="item" value={item} />
        <input type="hidden" name="sourceId" value={sourceId} />
        <TapChoice name="on" value="true" chosen={mark.shown} testId="public-mark-on">
          {t("shown")}
        </TapChoice>
        <TapChoice name="on" value="false" chosen={!mark.shown} testId="public-mark-off">
          {t("hidden")}
        </TapChoice>
      </ActionForm>
    </section>
  );
}
