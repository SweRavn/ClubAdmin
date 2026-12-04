// SPDX-License-Identifier: AGPL-3.0-only
// Setting, changing and removing a profile picture (P3.3, ADR 0061): one's
// own or a ward's, the common picture or (with a club) the club's own. The
// image is posted to the upload route (the web server puts it to storage,
// so the form works without client JavaScript); removal is an action form.
// While the worker processes an upload the earlier picture still shows.
import { type PersonSummary, PICTURE_CONTENT_TYPES, PICTURE_MAX_BYTES } from "@clubadmin/shared";
import { PersonAvatar } from "@clubadmin/ui";
import { getTranslations } from "next-intl/server";

import { currentPath, getPictureState, requireSession } from "../server/data.ts";
import { ActionForm, buttonClass, secondaryButtonClass } from "./action-form.tsx";

export async function PictureEditor({
  person,
  clubId = null,
  testId = "picture-editor",
}: {
  person: PersonSummary;
  /** The club's own picture of the person; null: the common picture. */
  clubId?: string | null;
  testId?: string;
}) {
  const [t, state, session, path] = await Promise.all([
    getTranslations(),
    getPictureState(person.id, clubId),
    requireSession(),
    currentPath(),
  ]);
  if (!state) return null;
  const back = new URL(path, "https://internal.invalid");
  for (const key of ["error", "picture", "updated"]) back.searchParams.delete(key);
  const backPath = `${back.pathname}${back.search}`;
  const busy = state.upload?.status === "uploading" || state.upload?.status === "processing";
  return (
    <div className="flex flex-wrap items-start gap-4" data-testid={testId}>
      <PersonAvatar person={{ ...person, picture: state.picture }} size="lg" />
      <div className="min-w-0 flex-1 space-y-2">
        {state.picture ? null : (
          <p className="text-sm text-muted">
            {clubId ? t("pictures.noClubPicture") : t("pictures.noPicture")}
          </p>
        )}
        {busy ? (
          <p role="status" className="text-sm" data-testid="picture-processing">
            {t("pictures.processing")}
          </p>
        ) : null}
        {state.upload?.status === "failed" ? (
          <p className="text-sm text-protected" data-testid="picture-failed">
            {t("pictures.failed")}
          </p>
        ) : null}
        {state.hiddenInClub ? (
          <p className="text-sm" data-testid="picture-hidden">
            {t("pictures.hiddenInClub")}
          </p>
        ) : null}
        <form
          method="post"
          action="/me/picture/upload"
          encType="multipart/form-data"
          className="space-y-2"
          data-testid={`${testId}-upload`}
        >
          <input type="hidden" name="csrf" value={session.record.csrf} />
          <input type="hidden" name="back" value={backPath} />
          <input type="hidden" name="personId" value={person.id} />
          {clubId ? <input type="hidden" name="clubId" value={clubId} /> : null}
          <label className="block text-sm">
            {state.picture ? t("pictures.change") : t("pictures.choose")}
            <input
              type="file"
              name="file"
              required
              accept={PICTURE_CONTENT_TYPES.join(",")}
              className="mt-1 block text-sm"
              data-testid="picture-file"
            />
          </label>
          <p className="text-xs text-muted">
            {t("pictures.help", { mb: PICTURE_MAX_BYTES / (1024 * 1024) })}
          </p>
          <button type="submit" className={buttonClass} data-testid="picture-upload">
            {t("pictures.upload")}
          </button>
        </form>
        {state.picture || busy ? (
          <ActionForm action="remove-picture" back={backPath}>
            <input type="hidden" name="personId" value={person.id} />
            {clubId ? <input type="hidden" name="clubId" value={clubId} /> : null}
            <button type="submit" className={secondaryButtonClass} data-testid="picture-remove">
              {t("pictures.remove")}
            </button>
          </ActionForm>
        ) : null}
      </div>
    </div>
  );
}
