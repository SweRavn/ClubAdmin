// SPDX-License-Identifier: AGPL-3.0-only
// A post for the public pages (P3.11 part B, ADR 0077): its writer changes
// it, adds pictures and sends it in; whoever publishes reads it as it will
// be, and publishes it or sends it back. What the API allows decides what is
// shown, never a role.
import { enumKey } from "@laganda/i18n";
import {
  PICTURE_CONTENT_TYPES,
  PICTURE_MAX_BYTES,
  type Post,
  type PostPicture,
  PUBLIC_MASKS_MAX,
  PUBLIC_POST_PICTURES_MAX,
} from "@laganda/shared";
import { personLabel } from "@laganda/ui";
import { getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../components/action-form.tsx";
import { Copy } from "../../../../components/copy.tsx";
import { FormError, Notice } from "../../../../components/form-error.tsx";
import { HideFaces } from "../../../../components/hide-faces.tsx";
import { Markdown } from "../../../../components/markdown.tsx";
import { PageHeading } from "../../../../components/page-heading.tsx";
import {
  PictureAnswers,
  PostEditor,
  rosterOf,
  type RosterPerson,
} from "../../../../components/post-editor.tsx";
import { RefreshWhile } from "../../../../components/refresh-while.tsx";
import { SeenPost } from "../../../../components/seen-post.tsx";
import { getGroupMembers, getPost, requireSession } from "../../../../server/data.ts";
import { siteUrl } from "../../../../server/http.ts";
import { toEditable } from "../../../../server/post-mentions.ts";

type Props = {
  params: Promise<{ postId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("publicPosts.title") };
}

const sectionClass = "space-y-4 rounded-lg border border-border bg-raised p-4";
const awaitsWorker = (post: Post) =>
  post.status === "submitted" ||
  post.pending?.status === "submitted" ||
  post.pictures.some((p) => p.status === "processing");

export default async function PostPage({ params, searchParams }: Props) {
  const [{ postId }, query] = await Promise.all([params, searchParams]);
  const [t, post] = await Promise.all([getTranslations(), getPost(postId)]);
  const text = post.pending ?? post;
  const members =
    post.group && post.can.edit ? ((await getGroupMembers(post.group.id, 200))?.items ?? []) : [];
  const roster = rosterOf(members, [...post.mentions, ...post.pictures.flatMap((p) => p.people)]);
  const list = post.group
    ? `/groups/${post.group.id}/public-posts`
    : `/clubs/${post.clubId}/public-posts`;
  const id = <input type="hidden" name="postId" value={post.id} />;
  const status = post.pending ? post.pending.status : post.status;
  const others = post.pictures.filter(
    (p) => p.status === "ready" && p.recognisable === "others" && p.visibility === "held",
  );
  return (
    <div className="max-w-3xl space-y-6">
      {awaitsWorker(post) ? <RefreshWhile /> : null}
      <div className="space-y-2">
        <p className="text-sm">
          <a href={list} className="text-accent underline">
            {[post.group?.name, t("publicPosts.title")].filter(Boolean).join(" · ")}
          </a>
        </p>
        <PageHeading helpTopic="public-site.posts">{text.title}</PageHeading>
        <p className="text-sm text-muted" data-testid="post-state" data-status={post.status}>
          {[
            t(enumKey("publicSite.kinds", post.kind)),
            t(enumKey("publicPosts.statuses", status)),
            ...(post.author ? [t("publicPosts.by", { name: personLabel(post.author) })] : []),
          ].join(" · ")}
        </p>
        {post.waitingReason ? (
          <p className="rounded-md bg-notice px-3 py-2 text-notice-fg" data-testid="post-waiting">
            {t(enumKey("publicPosts.reasons", post.waitingReason))}
          </p>
        ) : null}
        {post.returnedMessage && status === "returned" ? (
          <p className="rounded-md bg-notice px-3 py-2 text-notice-fg" data-testid="post-returned">
            {t("publicPosts.returned", { message: post.returnedMessage })}
          </p>
        ) : null}
        {post.pending ? <p className="text-sm">{t("publicPosts.pending")}</p> : null}
        {post.path ? (
          <p>
            <a href={post.path} className="text-accent underline" data-testid="post-public-link">
              {t("publicPosts.seeOnSite")}
            </a>{" "}
            <Copy text={siteUrl(post.path)} what={t("forms.link")} />
          </p>
        ) : null}
        <FormError code={query.error} />
        {query.saved ? <Notice>{t("publicPosts.saved")}</Notice> : null}
      </div>

      {post.reports.length > 0 ? (
        <section aria-labelledby="post-reports" className={sectionClass} data-testid="post-reports">
          <h2 id="post-reports" className="text-lg font-semibold">
            {t("publicPosts.reports.title")}
          </h2>
          <ul className="list-disc space-y-1 pl-6">
            {post.reports.map((r) => (
              <li key={r.id} className="break-words">
                {t(`publicSite.report.reasons.${r.reason}`)}
                {r.message ? `: ${r.message}` : ""}
                {r.hid && post.can.approve ? (
                  <span className="block text-sm">{t("publicPosts.reports.picture")}</span>
                ) : null}
              </li>
            ))}
          </ul>
          {post.can.approve ? (
            <ActionForm action="public-post-reports-handled">
              {id}
              <button type="submit" className={secondaryButtonClass} data-testid="reports-handled">
                {t("publicPosts.reports.keep")}
              </button>
            </ActionForm>
          ) : (
            <p className="text-sm text-muted">{t("publicPosts.reports.someoneElse")}</p>
          )}
        </section>
      ) : null}

      {post.can.approve && status === "waiting" ? (
        <section aria-labelledby="post-review" className={sectionClass} data-testid="post-review">
          <h2 id="post-review" className="text-lg font-semibold">
            {t("publicPosts.review.title")}
          </h2>
          <p className="text-sm">{t("publicPosts.review.text")}</p>
          <ActionForm action="public-post-approve" className="space-y-3">
            {id}
            <SeenPost post={post} />
            {others.map((p) => (
              <label key={p.id} className="flex items-start gap-2">
                <input type="checkbox" name="confirmed" value={p.id} className="mt-1" />
                <span className="min-w-0 break-words">
                  {t("publicPosts.review.confirm", { alt: p.alt })}
                </span>
              </label>
            ))}
            <button type="submit" className={buttonClass} data-testid="post-approve">
              {t("publicPosts.publish")}
            </button>
          </ActionForm>
          <ActionForm action="public-post-return" className="space-y-2">
            {id}
            <label className="block space-y-1">
              <span>{t("publicPosts.review.message")}</span>
              <textarea
                name="message"
                rows={2}
                required
                maxLength={500}
                className={inputClass}
                data-testid="post-return-message"
              />
            </label>
            <button type="submit" className={secondaryButtonClass} data-testid="post-return">
              {t("publicPosts.review.sendBack")}
            </button>
          </ActionForm>
        </section>
      ) : null}

      <article className={sectionClass} data-testid="post-preview">
        <Markdown source={toEditable(text.body, roster, t("publicPosts.removedPerson")).text} ugc />
      </article>

      <Pictures post={post} roster={roster} />

      {post.can.edit ? (
        <section className={sectionClass}>
          <PostEditor
            postId={post.id}
            scope={post.group ? { groupId: post.group.id } : { clubId: post.clubId }}
            kind={post.kind}
            activityId={post.activityId}
            title={text.title}
            body={text.body}
            roster={roster}
            // A published post is sent in again with its change.
            send={post.can.submit}
            pictures={post.pictures}
          />
        </section>
      ) : null}

      {post.can.withdraw && post.status !== "withdrawn" ? (
        <details className={sectionClass}>
          <summary className="cursor-pointer font-medium" data-testid="post-withdraw-open">
            {t("publicPosts.withdraw.title")}
          </summary>
          <p className="text-sm">{t("publicPosts.withdraw.text")}</p>
          <ActionForm action="public-post-withdraw">
            {id}
            <button type="submit" className={secondaryButtonClass} data-testid="post-withdraw">
              {t("publicPosts.withdraw.button")}
            </button>
          </ActionForm>
        </details>
      ) : null}
    </div>
  );
}

async function Pictures({ post, roster }: { post: Post; roster: readonly RosterPerson[] }) {
  const [t, session] = await Promise.all([
    getTranslations("publicPosts.pictures"),
    requireSession(),
  ]);
  const mayAdd = post.can.edit && post.pictures.length < PUBLIC_POST_PICTURES_MAX;
  if (post.pictures.length === 0 && !mayAdd) return null;
  return (
    <section id="pictures" aria-labelledby="post-pictures" className={sectionClass}>
      <h2 id="post-pictures" className="text-lg font-semibold">
        {t("title")}
      </h2>
      {post.pictures.length === 0 ? <p className="text-sm text-muted">{t("none")}</p> : null}
      <ul className="space-y-6">
        {post.pictures.map((picture) => (
          <li
            key={picture.id}
            className="space-y-3"
            data-testid="post-picture"
            data-status={picture.status}
            data-visibility={picture.visibility}
          >
            <OnePicture post={post} picture={picture} roster={roster} />
          </li>
        ))}
      </ul>
      {mayAdd ? (
        <details open={post.pictures.length === 0}>
          <summary className="cursor-pointer font-medium" data-testid="picture-add">
            {t("add")}
          </summary>
          <form
            method="post"
            action={`/public-posts/${post.id}/pictures`}
            encType="multipart/form-data"
            className="mt-3 space-y-4"
          >
            <input type="hidden" name="csrf" value={session.record.csrf} />
            <input type="hidden" name="position" value={post.pictures.length} />
            <label className="block">
              {t("choose", { mb: PICTURE_MAX_BYTES / (1024 * 1024) })}
              <input
                type="file"
                name="file"
                required
                accept={PICTURE_CONTENT_TYPES.join(",")}
                className="mt-1 block text-sm"
                data-testid="picture-file"
              />
            </label>
            <PictureAnswers roster={roster} picture={null} />
            <button type="submit" className={buttonClass} data-testid="picture-upload">
              {t("upload")}
            </button>
          </form>
        </details>
      ) : null}
    </section>
  );
}

async function OnePicture({
  post,
  picture,
  roster,
}: {
  post: Post;
  picture: PostPicture;
  roster: readonly RosterPerson[];
}) {
  const [t, tAll] = await Promise.all([getTranslations("publicPosts.pictures"), getTranslations()]);
  const held = picture.visibility === "held" ? picture.heldReason : null;
  const ready = picture.status === "ready";
  const fields = (
    <>
      <input type="hidden" name="postId" value={post.id} />
      <input type="hidden" name="pictureId" value={picture.id} />
    </>
  );
  const kept = (
    <>
      {fields}
      <input type="hidden" name="position" value={picture.position} />
      <input type="hidden" name="masks" value={JSON.stringify(picture.masks)} />
    </>
  );
  const boxes = Array.from({ length: PUBLIC_MASKS_MAX }, (_, i) => i + 1);
  return (
    <>
      {picture.url && picture.width && picture.height ? (
        <img
          src={picture.url}
          alt={picture.alt}
          width={picture.width}
          height={picture.height}
          loading="lazy"
          className="h-auto max-h-96 w-auto max-w-full"
        />
      ) : null}
      <p className="text-sm" role="status" data-testid="picture-state">
        {picture.status === "failed"
          ? t("failed")
          : !ready
            ? t("checking")
            : picture.visibility === "hidden"
              ? t("hidden")
              : held
                ? tAll(enumKey("publicPosts.pictures.held", held))
                : t("shown")}
      </p>
      <div className="flex flex-wrap gap-2">
        {post.can.approve &&
        ready &&
        (picture.visibility === "hidden" ||
          held === "others_recognisable" ||
          held === "needs_approval") ? (
          <ActionForm action="public-picture-review">
            {fields}
            <input type="hidden" name="revision" value={picture.revision ?? ""} />
            <button
              type="submit"
              name="show"
              value="true"
              className={secondaryButtonClass}
              data-testid="picture-show"
            >
              {tAll("publicPosts.review.show")}
            </button>
          </ActionForm>
        ) : null}
        {post.can.edit ? (
          <ActionForm action="public-picture-remove">
            {fields}
            <button type="submit" className={secondaryButtonClass} data-testid="picture-remove">
              {t("remove")}
            </button>
          </ActionForm>
        ) : null}
      </div>
      {post.can.edit && ready ? (
        <>
          <details>
            <summary className="cursor-pointer text-accent" data-testid="picture-change">
              {t("change")}
            </summary>
            <ActionForm action="public-picture-answers" className="mt-3 space-y-4">
              {kept}
              <PictureAnswers roster={roster} picture={picture} />
              <button type="submit" className={buttonClass} data-testid="picture-save">
                {t("save")}
              </button>
            </ActionForm>
          </details>
          {picture.url && picture.width && picture.height ? (
            <details>
              <summary className="cursor-pointer text-accent" data-testid="picture-hide">
                {t("hide")}
              </summary>
              <p className="my-2 text-sm">{t("hideHint")}</p>
              <ActionForm action="public-picture-answers">
                {kept}
                <input type="hidden" name="alt" value={picture.alt} />
                <input type="hidden" name="recognisable" value={picture.recognisable} />
                {picture.people.map((p) => (
                  <input key={p.id} type="hidden" name="personId" value={p.id} />
                ))}
                <HideFaces
                  // New boxes are kept in the picture: the next ones start from none.
                  key={picture.masks.length}
                  url={picture.url}
                  alt={picture.alt}
                  width={picture.width}
                  height={picture.height}
                  max={PUBLIC_MASKS_MAX - picture.masks.length}
                  messages={{
                    add: t("addBox"),
                    save: t("saveBoxes"),
                    boxes: boxes.map((n) => t("box", { n })),
                    remove: boxes.map((n) => t("removeBox", { n })),
                  }}
                  buttonClass={secondaryButtonClass}
                  saveClass={buttonClass}
                />
              </ActionForm>
            </details>
          ) : null}
        </>
      ) : null}
    </>
  );
}
