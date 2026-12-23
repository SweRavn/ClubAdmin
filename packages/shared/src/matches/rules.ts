// SPDX-License-Identifier: AGPL-3.0-only
// Rule cards (P3.24, ADR 0073 decision 7): short rules for a form of a
// sport, in our own words, under fixed headings. The files hold keys; the
// texts are in the message catalogues (matchRules.texts.*). The official
// rules decide, so each card says where it comes from and when it was
// checked. Part of the app, so they are there without a network.

import { z } from "../zod.ts";
import beachVolleyball from "./rules/beach_volleyball.json" with { type: "json" };
import juniorBeach4 from "./rules/junior_beach_4.json" with { type: "json" };
import juniorBeach5 from "./rules/junior_beach_5.json" with { type: "json" };
import kidsvolley1 from "./rules/kidsvolley_1.json" with { type: "json" };
import kidsvolley2 from "./rules/kidsvolley_2.json" with { type: "json" };
import kidsvolley3 from "./rules/kidsvolley_3.json" with { type: "json" };
import volleyball from "./rules/volleyball.json" with { type: "json" };
import volleyball4v4Level4 from "./rules/volleyball_4v4_4.json" with { type: "json" };
import volleyball4v4Level5 from "./rules/volleyball_4v4_5.json" with { type: "json" };
import volleyball4v4Level6 from "./rules/volleyball_4v4_6.json" with { type: "json" };
import volleyball4v4Level7 from "./rules/volleyball_4v4_7.json" with { type: "json" };

/** In the order a card shows them. */
export const RULE_HEADINGS = ["serve", "touches", "bounce", "rotation", "net", "winning"] as const;

const textKey = z.string().regex(/^[a-z][a-z0-9_]{1,59}$/);
const RuleCardSchema = z
  .object({
    /** The form it explains. */
    format: z.string(),
    source: z.string().min(1),
    version: z.string().min(1),
    checkedOn: z.iso.date(),
    url: z.url({ protocol: /^https$/ }),
    /** For us: where sources differ, or what we left out. Not shown. */
    remarks: z.string().optional(),
    sections: z
      .array(z.object({ heading: z.enum(RULE_HEADINGS), rules: z.array(textKey).min(1) }).strict())
      .min(1),
    /** What is new from the level below. */
    news: z.array(textKey),
  })
  .strict();
export type RuleCard = z.infer<typeof RuleCardSchema>;

export const RULE_CARDS: readonly RuleCard[] = [
  kidsvolley1,
  kidsvolley2,
  kidsvolley3,
  volleyball4v4Level4,
  volleyball4v4Level5,
  volleyball4v4Level6,
  volleyball4v4Level7,
  volleyball,
  beachVolleyball,
  juniorBeach4,
  juniorBeach5,
].map((file) => RuleCardSchema.parse(file));

export const ruleCard = (formatKey: string | null): RuleCard | undefined =>
  RULE_CARDS.find((c) => c.format === formatKey);

/** The cards nobody has compared with their source for a year. */
export function staleRuleCards(today: string, cards: readonly RuleCard[] = RULE_CARDS): RuleCard[] {
  const yearAgo = `${Number(today.slice(0, 4)) - 1}${today.slice(4)}`;
  return cards.filter((c) => c.checkedOn < yearAgo);
}
