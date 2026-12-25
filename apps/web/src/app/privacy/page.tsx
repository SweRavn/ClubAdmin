// SPDX-License-Identifier: AGPL-3.0-only
// How the installation handles personal data, for people without a login: the
// app stores ask for a public address, and for how an account is deleted
// (#deletion). Each club's own notice is at /clubs/<id>/privacy (P1.8).
import { getTranslations } from "next-intl/server";

import { signedInFrame } from "../../components/signed-in-frame.tsx";
import { webConfig } from "../../server/config.ts";

export async function generateMetadata() {
  return { title: (await getTranslations())("footer.privacy") };
}

const SECTIONS = ["who", "data", "phone", "recipients", "deletion", "children", "contact"] as const;

export default async function PrivacyPage() {
  const t = await getTranslations();
  const contact = webConfig().OPERATOR_CONTACT_EMAIL;
  // Opened from the footer by someone logged in: their menu stays.
  const frame = await signedInFrame();
  const Outer = frame ? "div" : "main";
  const page = (
    <Outer
      id={frame ? undefined : "main"}
      className="mx-auto w-full max-w-2xl flex-1 space-y-6 px-4 py-8"
    >
      <h1 className="text-2xl font-semibold">{t("publicPrivacy.title")}</h1>
      <p>{t("publicPrivacy.intro")}</p>
      {SECTIONS.map((section) => (
        <section key={section} id={section} className="space-y-2">
          <h2 className="text-lg font-semibold">{t(`publicPrivacy.sections.${section}.title`)}</h2>
          <p>{t(`publicPrivacy.sections.${section}.body`)}</p>
          {section === "deletion" ? (
            <p>
              <a href="/me/privacy/delete" className="text-accent underline">
                {t("publicPrivacy.open")}
              </a>
            </p>
          ) : null}
          {section === "contact" && contact ? (
            <p data-testid="privacy-contact">
              {t("publicPrivacy.write")}{" "}
              <a href={`mailto:${contact}`} className="text-accent underline">
                {contact}
              </a>
            </p>
          ) : null}
        </section>
      ))}
    </Outer>
  );
  return frame ? frame(page) : page;
}
