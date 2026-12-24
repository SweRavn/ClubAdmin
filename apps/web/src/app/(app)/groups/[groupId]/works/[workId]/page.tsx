// SPDX-License-Identifier: AGPL-3.0-only
// One work of a group's repertoire (P3.23 part B): its details, its sheet
// music from the group's folders or uploaded here, and taking it out.
import { WORK_DOCUMENTS_MAX } from "@laganda/shared";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../../../components/action-form.tsx";
import { UploadForm } from "../../../../../../components/documents.tsx";
import { FormError, Notice } from "../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { WorkFields } from "../../../../../../components/repertoire.tsx";
import {
  getFolder,
  getGroup,
  getGroupFolders,
  getGroupWorks,
} from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ groupId: string; workId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/** So many of the group's folders are offered to choose from. */
const FOLDERS = 5;

export async function generateMetadata({ params }: Props) {
  const { groupId, workId } = await params;
  const work = (await getGroupWorks(groupId))?.items.find((w) => w.id === workId);
  return { title: work?.title ?? (await getTranslations())("profiles.toolNames.repertoire") };
}

export default async function WorkPage({ params, searchParams }: Props) {
  const [{ groupId, workId }, query, t] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
  ]);
  const [group, works] = await Promise.all([getGroup(groupId), getGroupWorks(groupId)]);
  const work = works?.items.find((w) => w.id === workId && w.groupId === groupId);
  if (!work || !works?.canManage || group.archived) notFound();
  const folders = await getGroupFolders(group.clubId, group.id);
  const contents = await Promise.all(
    (folders?.items ?? []).slice(0, FOLDERS).map((f) => getFolder(group.clubId, f.id, null)),
  );
  const chosen = new Set(work.documents.map((d) => d.id));
  const files = [
    ...work.documents.map((d) => ({ id: d.id, name: d.name })),
    ...contents
      .flatMap((c) => c.documents)
      .filter((d) => !chosen.has(d.id))
      .map((d) => ({ id: d.id, name: d.name })),
  ];
  return (
    <div className="max-w-xl space-y-6" data-testid="work-page">
      <p className="text-sm">
        <a href={`/groups/${group.id}/works`} className="underline">
          {t("profiles.toolNames.repertoire")}
        </a>
      </p>
      <PageHeading helpTopic="repertoire.works">{work.title}</PageHeading>
      <FormError code={query.error} />
      {query.saved ? <Notice>{t("repertoire.saved")}</Notice> : null}
      {query.uploaded ? <Notice>{t("repertoire.uploaded")}</Notice> : null}
      <ActionForm action="work" className="space-y-3" testId="work-form" guard>
        <input type="hidden" name="groupId" value={group.id} />
        <input type="hidden" name="workId" value={work.id} />
        <WorkFields work={work} />
        {files.length > 0 ? (
          <fieldset className="space-y-1">
            <legend className="text-sm font-medium">{t("repertoire.sheetMusic")}</legend>
            <input type="hidden" name="documents" value="1" />
            {files.map((d) => (
              // Keyed by what is saved, so that an upload shows as chosen.
              <label
                key={`${d.id}.${chosen.has(d.id)}`}
                className="flex items-center gap-2 text-sm"
              >
                <input
                  type="checkbox"
                  name="documentId"
                  value={d.id}
                  defaultChecked={chosen.has(d.id)}
                />
                {d.name}
              </label>
            ))}
          </fieldset>
        ) : null}
        <button type="submit" className={buttonClass} data-testid="work-save">
          {t("repertoire.save")}
        </button>
      </ActionForm>
      {folders?.canManage && work.documents.length < WORK_DOCUMENTS_MAX ? (
        <section aria-labelledby="upload-sheet" className="space-y-2">
          <h2 id="upload-sheet" className="text-lg font-semibold">
            {t("repertoire.upload")}
          </h2>
          <p className="text-sm" data-testid="copyright">
            {t("repertoire.copyright")}
          </p>
          <UploadForm clubId={group.clubId} target="work" targetId={work.id} newFile>
            <input type="hidden" name="groupId" value={group.id} />
            <input type="hidden" name="folderName" value={t("repertoire.sheetMusic")} />
            {work.documents.map((d) => (
              <input key={d.id} type="hidden" name="documentId" value={d.id} />
            ))}
            {folders.items.length > 0 ? (
              <label className="block text-sm">
                {t("repertoire.folder")}
                <select name="folderId" className={inputClass}>
                  {folders.items.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <input type="hidden" name="folderId" value="new" />
            )}
          </UploadForm>
        </section>
      ) : null}
      <ActionForm action="work-archive" className="space-y-1">
        <input type="hidden" name="groupId" value={group.id} />
        <input type="hidden" name="workId" value={work.id} />
        <button type="submit" className={secondaryButtonClass} data-testid="work-archive">
          {t("repertoire.archive")}
        </button>
        <p className="text-sm text-muted">{t("repertoire.archiveHint")}</p>
      </ActionForm>
    </div>
  );
}
