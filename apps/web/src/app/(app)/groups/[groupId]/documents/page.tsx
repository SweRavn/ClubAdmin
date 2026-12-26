// SPDX-License-Identifier: AGPL-3.0-only
// A group's documents (P2.2, ADR 0049): its top-level folders the viewer
// reads; its leaders (and owners) upload at once (the first file makes the
// first folder) and create folders, by default for the group.
// Opening the page marks the group's documents as seen.
import { EmptyState } from "@laganda/ui";
import { LinkRows, openerClass } from "@laganda/ui/links";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { ActionForm, buttonClass, inputClass } from "../../../../../components/action-form.tsx";
import { UploadForm } from "../../../../../components/documents.tsx";
import { FormError, Notice } from "../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { getGroup, getGroupFolders, markDocumentsSeen } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ groupId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("documents.groupTitle") };
}

export default async function GroupDocumentsPage({ params, searchParams }: Props) {
  const [{ groupId }, query] = await Promise.all([params, searchParams]);
  const [t, group] = await Promise.all([getTranslations(), getGroup(groupId)]);
  const folders = await getGroupFolders(group.clubId, group.id);
  if (!folders) notFound();
  await markDocumentsSeen(group.clubId, group.id);
  return (
    <div className="space-y-6">
      <div>
        <PageHeading helpTopic="documents.group">{t("documents.groupTitle")}</PageHeading>
        <p className="mt-1 max-w-prose text-sm text-muted">{t("documents.groupIntro")}</p>
      </div>
      <FormError code={query.error} />
      {query.deleted ? <Notice>{t("documents.deleted")}</Notice> : null}
      {folders.canManage ? (
        // The first file needs no folder first: it is made with the file.
        <details open={folders.items.length === 0}>
          <summary className={openerClass} data-testid="group-upload">
            {t("documents.upload.open")}
          </summary>
          <div className="mt-3">
            <UploadForm clubId={group.clubId} target="group" targetId={group.id} newFile>
              {folders.items.length === 0 ? (
                <>
                  <input type="hidden" name="folderId" value="new" />
                  <label className="block text-sm">
                    {t("documents.folderName")}
                    <input
                      name="folderName"
                      required
                      maxLength={100}
                      defaultValue={t("documents.groupTitle")}
                      className={inputClass}
                    />
                  </label>
                  <p className="text-xs text-muted">{t("documents.upload.newFolder")}</p>
                </>
              ) : (
                <label className="block text-sm">
                  {t("documents.upload.folder")}
                  <select name="folderId" className={inputClass}>
                    {folders.items.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </UploadForm>
          </div>
        </details>
      ) : null}
      {folders.items.length > 0 ? (
        <LinkRows
          testId="folders"
          items={folders.items.map((f) => ({
            key: f.id,
            href: `/clubs/${group.clubId}/folders/${f.id}`,
            label: f.name,
          }))}
        />
      ) : (
        <EmptyState title={t("documents.noFolders")} />
      )}
      {folders.canManage ? (
        <details>
          <summary className={openerClass}>{t("documents.newFolder")}</summary>
          <ActionForm
            action="documents-create-folder"
            className="mt-3 space-y-3"
            testId="new-folder"
          >
            <input type="hidden" name="clubId" value={group.clubId} />
            <input type="hidden" name="groupId" value={group.id} />
            <label className="block text-sm">
              {t("documents.folderName")}
              <input name="name" required maxLength={120} className={inputClass} />
            </label>
            <p className="text-xs text-muted">{t("documents.groupFolderAudience")}</p>
            <button type="submit" className={buttonClass}>
              {t("documents.createFolder")}
            </button>
          </ActionForm>
        </details>
      ) : null}
    </div>
  );
}
