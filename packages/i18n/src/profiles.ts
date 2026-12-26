// SPDX-License-Identifier: AGPL-3.0-only
// What an activity profile (P3.23, ADR 0073) is called, for the web and the
// app: the shipped profiles' texts by their keys, a club's own as written.
// A key this client does not know yet is shown with the text it came with.

import {
  isOwnProfileKey,
  type OwnProfileContent,
  type ProfileField,
  type ProfileFieldValue,
  type ProfileKind,
  type ProfileWords,
} from "@laganda/shared";

import { enumKey, type MessageKey } from "./messages.ts";

type Translate = (key: MessageKey) => string;
type ProfileNamespace = Parameters<typeof enumKey>[0];

const shipped = (
  t: Translate,
  namespace: ProfileNamespace,
  key: string | null,
  fallback: string,
) => {
  const message = key === null || isOwnProfileKey(key) ? "common.other" : enumKey(namespace, key);
  return message === "common.other" ? fallback : t(message);
};

export const profileName = (t: Translate, profile: { key: string | null; name: string }): string =>
  shipped(t, "profiles.names", profile.key, profile.name);

/** What an activity is: one of a profile's kinds, what "Other" was called, or its kind. */
export function activityKindName(
  t: Translate,
  activity: {
    kind: string;
    kindLabel?: string | null | undefined;
    profileKind?: string | null | undefined;
  },
): string {
  const plain = activity.kindLabel ?? t(enumKey("activityKinds", activity.kind));
  return shipped(t, "profiles.kinds", activity.profileKind ?? null, plain);
}

export const profileKindName = (t: Translate, kind: Pick<ProfileKind, "key" | "name">): string =>
  shipped(t, "profiles.kinds", kind.key, kind.name);

/** What a member, a leader or a part is called there; null: the common word. */
export function profileWord(
  t: Translate,
  words: ProfileWords | undefined,
  which: keyof ProfileWords,
): { one: string; many: string } | null {
  const word = words?.[which];
  if (!word) return null;
  return {
    one: shipped(t, "profiles.wordOne", word.key, word.one),
    many: shipped(t, "profiles.wordMany", word.key, word.many),
  };
}

export const profileFieldName = (t: Translate, field: Pick<ProfileField, "key" | "name">): string =>
  shipped(t, "profiles.fields", field.key, field.name);
export const profileChoiceName = (t: Translate, choice: { key: string; name: string }): string =>
  shipped(t, "profiles.choices", choice.key, choice.name);

/** A detail as text; dates as the caller writes them. */
export function fieldValueText(
  t: Translate,
  field: ProfileField,
  value: ProfileFieldValue,
  dateText: (date: string) => string,
): string {
  if (typeof value === "boolean") return t(value ? "common.yes" : "common.no");
  if (field.type === "date") return dateText(String(value));
  const choice = field.choices.find((c) => c.key === value);
  return choice ? profileChoiceName(t, choice) : String(value);
}

/**
 * A profile's texts and choices as the beginning of a club's own: written in
 * the reader's language, with keys of its own.
 */
export function copiedProfile(
  t: Translate,
  profile: { key: string | null; content: OwnProfileContent },
): OwnProfileContent {
  const { content } = profile;
  const own = (key: string) => (isOwnProfileKey(key) ? key : `own_${key}`.slice(0, 40));
  const word = (which: keyof ProfileWords) => {
    const texts = profileWord(t, content.words, which);
    return texts && { key: null, ...texts };
  };
  const name = profileName(t, { key: profile.key, name: content.name });
  return {
    ...content,
    name,
    sport: content.sport === null ? null : name,
    words: { member: word("member"), leader: word("leader"), part: word("part") },
    kinds: content.kinds.map((k) => ({ ...k, key: own(k.key), name: profileKindName(t, k) })),
    fields: content.fields.map((f) => ({
      ...f,
      key: own(f.key),
      name: profileFieldName(t, f),
      choices: f.choices.map((c) => ({ key: own(c.key), name: profileChoiceName(t, c) })),
    })),
  };
}

type NamedForm = { key: string | null; name: string; series?: string | null | undefined };

/** A form of play: a shipped one by its key, a club's own as written. */
export function matchFormName(t: Translate, form: Pick<NamedForm, "key" | "name">): string {
  const key = form.key ? enumKey("matches.formats", form.key) : "common.other";
  return key === "common.other" ? form.name : t(key);
}

/**
 * What a form is called among the sport's others: six against six has the
 * sport's own name, so it says its series ("Volleyboll 6 mot 6").
 */
export function matchFormChoiceName(
  t: Translate,
  form: NamedForm,
  profile: { key: string | null; name: string },
): string {
  const name = matchFormName(t, form);
  const series = form.series ? enumKey("matches.series", form.series) : "common.other";
  return name === profileName(t, profile) && series !== "common.other" ? t(series) : name;
}

/** What a group does, in one line: "Volleyboll, 4 mot 4 nivå 6", "Fotboll 7 mot 7". */
export function activityName(
  t: Translate,
  profile: { key: string | null; name: string },
  forms: readonly NamedForm[],
): string {
  const sport = profileName(t, profile);
  const names = forms.map((f) => matchFormChoiceName(t, f, profile));
  return [...(names[0]?.startsWith(sport) ? [] : [sport]), ...names].join(", ");
}
