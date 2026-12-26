// SPDX-License-Identifier: AGPL-3.0-only
import { LinkButton } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

export async function ErrorPage({
  title,
  text,
  testId,
  framed = false,
}: {
  title: string;
  text: string;
  testId: string;
  /** Inside the app's frame, which has the page's <main> and the menu. */
  framed?: boolean;
}) {
  const t = await getTranslations();
  const Outer = framed ? "div" : "main";
  return (
    <Outer
      id={framed ? undefined : "main"}
      className="mx-auto w-full max-w-xl flex-1 space-y-4 px-4 py-16 text-center"
      data-testid={testId}
    >
      <h1 className="text-2xl font-semibold">{title}</h1>
      <p className="text-muted">{text}</p>
      <p>
        <LinkButton href="/">{t("common.backHome")}</LinkButton>
      </p>
    </Outer>
  );
}
