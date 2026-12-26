// SPDX-License-Identifier: AGPL-3.0-only
// Writing a match report, a post or news (P3.11 part B): the title, the text
// with people as `@Name`, and who can be recognised in a picture.
import {
  type PersonSummary,
  type PostPicture,
  PUBLIC_PICTURE_ALT_MAX,
  PUBLIC_POST_BODY_MAX,
  PUBLIC_POST_TITLE_MAX,
  PUBLIC_RECOGNISABLE,
  type PublicPostKind,
} from "@laganda/shared";
import { personLabel } from "@laganda/ui";
import { getTranslations } from "next-intl/server";

import { mentionLabels, toEditable } from "../server/post-mentions.ts";
import { ActionForm, buttonClass, inputClass, secondaryButtonClass } from "./action-form.tsx";
import { EmojiField } from "./emoji-field.tsx";
import { MentionArea } from "./mention-area.tsx";
import { SeenPictures } from "./seen-post.tsx";

export interface RosterPerson {
  id: string;
  label: string;
}
/** The team's people the writer may see, for "@" and for who is in a picture. */
export const rosterOf = (
  members: readonly { person: PersonSummary }[],
  others: readonly PersonSummary[] = [],
): RosterPerson[] =>
  mentionLabels(
    [...members.map((m) => m.person), ...others].map((p) => ({ id: p.id, label: personLabel(p) })),
  );

export async function PostEditor({
  postId,
  scope,
  kind,
  activityId,
  announcementId = null,
  title,
  body,
  roster,
  send,
  pictures = [],
}: {
  postId: string;
  scope: { groupId: string } | { clubId: string };
  kind: PublicPostKind;
  activityId: string | null;
  announcementId?: string | null;
  title: string;
  body: string;
  roster: readonly RosterPerson[];
  /** What sending it in means; null: only save (a new post gets its pictures next). */
  send: "publish" | "approval" | "new" | null;
  /** Those on the page: sending in somebody else's post says which were looked at. */
  pictures?: readonly PostPicture[];
}) {
  const t = await getTranslations("publicPosts");
  const inTeam = "groupId" in scope;
  const { text, labels } = toEditable(body, roster, t("removedPerson"));
  return (
    <ActionForm
      action="public-post-save"
      className="space-y-4"
      testId="post-form"
      guard
      {...(send === "new" ? { draft: "public-post" } : {})}
    >
      <input type="hidden" name="postId" value={postId} />
      {inTeam ? (
        <input type="hidden" name="groupId" value={scope.groupId} />
      ) : (
        <input type="hidden" name="clubId" value={scope.clubId} />
      )}
      <input type="hidden" name="kind" value={kind} />
      <SeenPictures pictures={pictures} />
      {activityId ? <input type="hidden" name="activityId" value={activityId} /> : null}
      {announcementId ? <input type="hidden" name="announcementId" value={announcementId} /> : null}
      {labels.map((l) => (
        <input key={l.id} type="hidden" name={`m.${l.id}`} value={l.label} />
      ))}
      <EmojiField field="title">
        <label className="block space-y-1">
          <span className="font-medium">{t("heading")}</span>
          <span className="block text-sm text-muted">{t("headingHint")}</span>
          <input
            name="title"
            required
            maxLength={PUBLIC_POST_TITLE_MAX}
            defaultValue={title}
            className={inputClass}
            data-testid="post-title"
          />
        </label>
      </EmojiField>
      <EmojiField field="body">
        <label className="block space-y-1">
          <span className="font-medium">{t("text")}</span>
          <span className="block text-sm text-muted">
            {t(inTeam ? "textHint" : "textHintClub")}
          </span>
          <MentionArea
            name="body"
            rows={12}
            maxLength={PUBLIC_POST_BODY_MAX}
            defaultValue={text}
            className={inputClass}
            names={inTeam ? roster.map((p) => p.label) : []}
            suggestLabel={t("mention")}
          />
        </label>
      </EmojiField>
      <div className="flex flex-wrap gap-3">
        <button
          type="submit"
          className={send === "publish" || send === "approval" ? secondaryButtonClass : buttonClass}
          data-testid="post-save"
        >
          {t(send === "new" ? "saveAndGoOn" : "save")}
        </button>
        {send === "publish" || send === "approval" ? (
          <button
            type="submit"
            name="send"
            value="true"
            className={buttonClass}
            data-testid="post-send"
          >
            {t(send === "publish" ? "publish" : "sendIn")}
          </button>
        ) : null}
      </div>
      {send === "publish" || send === "approval" ? (
        <p className="text-sm text-muted">{t(send === "publish" ? "publishHint" : "sendInHint")}</p>
      ) : null}
    </ActionForm>
  );
}

/** "Vem går att känna igen?" and the description, for a new picture and for one that is there. */
export async function PictureAnswers({
  roster,
  picture,
}: {
  roster: readonly RosterPerson[];
  picture: PostPicture | null;
}) {
  const t = await getTranslations("publicPosts.pictures");
  const picked = new Set(picture?.people.map((p) => p.id));
  const options = PUBLIC_RECOGNISABLE.filter(
    (r) => r !== "picked" || roster.length > 0 || picture?.recognisable === "picked",
  );
  return (
    <>
      <fieldset className="space-y-2">
        <legend className="font-medium">{t("who")}</legend>
        <p className="text-sm text-muted">{t("whoHint")}</p>
        {options.map((r) => (
          <div key={r} className="space-y-2">
            <label className="flex items-start gap-2">
              <input
                type="radio"
                name="recognisable"
                value={r}
                required
                defaultChecked={picture?.recognisable === r}
                className="mt-1"
                data-testid={`recognisable-${r}`}
              />
              {t(r)}
            </label>
            {r === "picked" ? (
              <ul className="ml-6 grid gap-1 sm:grid-cols-2">
                {roster.map((p) => (
                  <li key={p.id}>
                    <label className="flex items-start gap-2 py-1">
                      <input
                        type="checkbox"
                        name="personId"
                        value={p.id}
                        defaultChecked={picked.has(p.id)}
                        className="mt-1"
                      />
                      <span className="min-w-0 break-words">{p.label}</span>
                    </label>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ))}
      </fieldset>
      <label className="block space-y-1">
        <span className="font-medium">{t("alt")}</span>
        <span className="block text-sm text-muted">{t("altHint")}</span>
        <input
          name="alt"
          required
          maxLength={PUBLIC_PICTURE_ALT_MAX}
          defaultValue={picture?.alt ?? ""}
          className={inputClass}
          data-testid="picture-alt"
        />
      </label>
    </>
  );
}
