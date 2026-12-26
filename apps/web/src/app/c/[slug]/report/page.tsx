// SPDX-License-Identifier: AGPL-3.0-only
// "Anmäl innehåll" (P3.11 part B, ADR 0077, decision 17): a plain form, the
// only one of a club's public pages. It asks for nothing about the visitor.
import {
  PUBLIC_REPORT_MESSAGE_MAX,
  PUBLIC_REPORT_REASONS,
  type PublicPost,
  type PublicSite,
} from "@laganda/shared";
import { getTranslations } from "next-intl/server";

import { PublicPageTitle } from "../../../../components/public-site.tsx";
import {
  findPublicPost,
  getPublicPosts,
  getPublicSite,
  publicLinks,
  publicMetadata,
} from "../../../../server/public-pages.ts";
import type { PublicLinks } from "../../../../server/public-path.ts";

type Props = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const ANSWERS = {
  hidden: "publicSite.report.sentHidden",
  sent: "publicSite.report.sent",
  gone: "publicSite.report.gone",
  many: "publicSite.report.tooMany",
  failed: "publicSite.report.failed",
} as const;
const isAnswer = (value: unknown): value is keyof typeof ANSWERS =>
  typeof value === "string" && Object.hasOwn(ANSWERS, value);

export async function generateMetadata({ params }: Props) {
  const { slug } = await params;
  const t = await getTranslations();
  return publicMetadata(slug, {
    path: "report",
    title: t("publicSite.report.title"),
    indexable: false,
  });
}

export default async function PublicReportPage({ params, searchParams }: Props) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const [site, links, t] = await Promise.all([
    getPublicSite(slug),
    publicLinks(slug),
    getTranslations(),
  ]);
  const postSlug = typeof query.post === "string" ? query.post : null;
  const post = postSlug ? await findPublicPost(slug, postSlug) : null;
  const done = query.answer === "hidden" || query.answer === "sent" || query.answer === "gone";
  return (
    <div className="max-w-2xl space-y-5">
      <PublicPageTitle site={site}>{t("publicSite.report.title")}</PublicPageTitle>
      {isAnswer(query.answer) ? (
        <p
          role="status"
          className="rounded-md bg-notice px-3 py-2 text-notice-fg"
          data-testid="report-answer"
        >
          {t(ANSWERS[query.answer])}
        </p>
      ) : null}
      {done ? null : (
        <>
          <p>{t("publicSite.report.intro")}</p>
          {post ? (
            <ReportForm action={links("report/send")} post={post} />
          ) : (
            <ChoosePost slug={slug} site={site} links={links} />
          )}
        </>
      )}
      {post ? (
        <p>
          <a href={links(`news/${post.slug}`)} className="text-accent underline">
            {t("publicSite.report.back")}
          </a>
        </p>
      ) : null}
    </div>
  );
}

async function ReportForm({ action, post }: { action: string; post: PublicPost }) {
  const t = await getTranslations("publicSite.report");
  const field =
    "mt-1 block w-full rounded-md border border-border bg-bg px-3 py-2 focus-visible:outline-2";
  return (
    <form method="post" action={action} className="space-y-5" data-testid="report-form">
      <input type="hidden" name="post" value={post.slug} />
      {post.pictures.length > 0 ? (
        <fieldset className="space-y-2">
          <legend className="font-medium">{t("about")}</legend>
          <label className="flex items-start gap-2">
            <input type="radio" name="picture" value="" defaultChecked className="mt-1" />
            {t("wholePost")}
          </label>
          {post.pictures.map((p) => (
            <label key={p.id} className="flex items-start gap-2">
              <input
                type="radio"
                name="picture"
                value={p.id}
                className="mt-1"
                data-testid="report-picture"
              />
              <span className="min-w-0 break-words">{t("picture", { alt: p.alt })}</span>
            </label>
          ))}
          <p className="text-sm text-muted">{t("pictureHidden")}</p>
        </fieldset>
      ) : null}
      <fieldset className="space-y-2">
        <legend className="font-medium">{t("reason")}</legend>
        {PUBLIC_REPORT_REASONS.map((reason) => (
          <label key={reason} className="flex items-start gap-2">
            <input type="radio" name="reason" value={reason} required className="mt-1" />
            {t(`reasons.${reason}`)}
          </label>
        ))}
      </fieldset>
      <label className="block">
        <span className="font-medium">{t("message")}</span>
        <span className="block text-sm text-muted">{t("messageHint")}</span>
        <textarea name="message" rows={3} maxLength={PUBLIC_REPORT_MESSAGE_MAX} className={field} />
      </label>
      <button
        type="submit"
        className="min-h-11 rounded-md bg-[var(--pp-line)] px-5 py-2 text-[var(--pp-on-line)]"
        data-testid="report-send"
      >
        {t("send")}
      </button>
    </form>
  );
}

async function ChoosePost({
  slug,
  site,
  links,
}: {
  slug: string;
  site: PublicSite;
  links: PublicLinks;
}) {
  const t = await getTranslations("publicSite.report");
  const posts = site.pages.includes("news") ? (await getPublicPosts(slug, null)).items : [];
  return (
    <>
      {posts.length > 0 ? (
        <>
          <h2 className="text-lg font-semibold">{t("choose")}</h2>
          <ul className="list-disc space-y-1 pl-6">
            {posts.map((p) => (
              <li key={p.id}>
                <a
                  href={links("report", { post: p.slug })}
                  rel="nofollow"
                  className="text-accent underline"
                >
                  {p.title}
                </a>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <p>{t("other")}</p>
    </>
  );
}
