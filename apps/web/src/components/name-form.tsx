// SPDX-License-Identifier: AGPL-3.0-only
// Changing a name: one's own, or a child's one acts for (never a club's:
// the API's rules decide). Fields and the whole form; a name nobody chose
// (the installer's "Operator ...") is asked for, not shown.
import { isPlaceholderName } from "@laganda/shared";
import { getTranslations } from "next-intl/server";

import { ActionForm, buttonClass, inputClass } from "./action-form.tsx";

type Named = { id: string; givenName: string; familyName: string };

export async function NameFields({ person, own }: { person: Named; own: boolean }) {
  const t = await getTranslations();
  const known = !isPlaceholderName(person);
  return (
    <div className="flex flex-wrap gap-3">
      {(["givenName", "familyName"] as const).map((field) => (
        <label key={field} className="block min-w-40 flex-1 space-y-1">
          <span className="font-medium">{t(`family.${field}`)}</span>
          <input
            name={field}
            required
            maxLength={100}
            autoComplete={own ? (field === "givenName" ? "given-name" : "family-name") : "off"}
            defaultValue={known ? person[field] : ""}
            className={inputClass}
            data-testid={`name-${field}`}
          />
        </label>
      ))}
    </div>
  );
}

export async function NameForm({ person, own = true }: { person: Named; own?: boolean }) {
  const t = await getTranslations();
  return (
    <ActionForm action="update-name" className="space-y-3" testId="name-form">
      <input type="hidden" name="personId" value={person.id} />
      <NameFields person={person} own={own} />
      <p className="text-sm text-muted">
        {t(own ? "profileForm.nameHelp" : "profileForm.wardNameHelp")}
      </p>
      <button type="submit" className={buttonClass} data-testid="name-save">
        {t("profileForm.saveName")}
      </button>
    </ActionForm>
  );
}

/** On the start page while the account still has the installer's name. */
export async function AskName({ person }: { person: Named }) {
  if (!isPlaceholderName(person)) return null;
  const t = await getTranslations();
  return (
    <section
      aria-labelledby="ask-name"
      className="max-w-lg space-y-3 rounded-lg border border-border bg-raised p-4"
      data-testid="ask-name"
    >
      <h2 id="ask-name" className="text-lg font-semibold">
        {t("profileForm.askTitle")}
      </h2>
      <p className="text-sm">{t("profileForm.askText")}</p>
      <NameForm person={person} />
    </section>
  );
}
