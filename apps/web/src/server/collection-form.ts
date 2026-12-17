// SPDX-License-Identifier: AGPL-3.0-only
// A collection's form (P3.20, ADR 0069 decision 3): picked groups or a rule
// over the groups' own fields. The same fields come from the posted form
// (saving) and from the page's query string (the preview, a GET form), so
// both read them through `values(name)`.
import {
  type CollectionRule,
  CollectionRuleSchema,
  GENDER_CATEGORIES,
  GROUP_KINDS,
  isUuid,
} from "@clubadmin/shared";

export type CollectionInput = { groupIds: string[] } | { rule: CollectionRule };

/** The kinds a rule may name (never a collection). */
export const RULE_KINDS = GROUP_KINDS.filter((k) => k !== "collection");

/** The picks or the rule the fields describe, or null when they describe neither. */
export function collectionInputOf(values: (name: string) => string[]): CollectionInput | null {
  const one = (name: string) => (values(name)[0] ?? "").trim();
  if (one("mode") === "picks") {
    const groupIds = [...new Set(values("pick").filter((v) => isUuid(v)))];
    return groupIds.length > 0 ? { groupIds } : null;
  }
  const year = (name: string) => {
    const raw = one(name);
    const n = Number(raw);
    return raw !== "" && Number.isInteger(n) ? n : undefined;
  };
  const kinds = values("kinds").filter((k) => (RULE_KINDS as readonly string[]).includes(k));
  const gender = one("genderCategory");
  const raw = {
    ...(kinds.length > 0 ? { kinds } : {}),
    ...(one("sport") ? { sport: one("sport") } : {}),
    ...((GENDER_CATEGORIES as readonly string[]).includes(gender)
      ? { genderCategory: gender }
      : {}),
    ...(year("birthYearFrom") !== undefined ? { birthYearFrom: year("birthYearFrom") } : {}),
    ...(year("birthYearTo") !== undefined ? { birthYearTo: year("birthYearTo") } : {}),
    ...(one("level") ? { level: one("level") } : {}),
  };
  const parsed = CollectionRuleSchema.safeParse(raw);
  return parsed.success ? { rule: parsed.data } : null;
}
