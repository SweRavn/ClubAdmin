// SPDX-License-Identifier: AGPL-3.0-only
// The catalogue check run in CI: every key exists in Swedish and English,
// Norwegian may fall back to English (reported as a warning), and every
// message is valid ICU with the same placeholders in every language.

import { RULE_CARDS, SHIPPED_MATCH_FORMATS } from "@laganda/shared";
import { IntlMessageFormat } from "intl-messageformat";
import { describe, expect, it } from "vitest";

import {
  type Catalogue,
  catalogues,
  COMPLETE_LOCALES,
  enumKey,
  format,
  keysOf,
  localeOf,
  negotiateLocale,
  productName,
  setProductName,
  SUPPORTED_LOCALES,
  templates,
  translate,
  withFallback,
} from "./index.ts";

const flat = (catalogue: Catalogue): Map<string, string> => {
  const out = new Map<string, string>();
  const walk = (node: Catalogue, prefix: string) => {
    for (const [key, value] of Object.entries(node)) {
      if (typeof value === "string") out.set(`${prefix}${key}`, value);
      else walk(value, `${prefix}${key}.`);
    }
  };
  walk(catalogue, "");
  return out;
};

/** Argument names used by a parsed ICU message (placeholders, plural and select arguments). */
function argumentsOf(parsed: IntlMessageFormat): string[] {
  const names = new Set<string>();
  const walk = (elements: unknown[]) => {
    for (const element of elements as {
      type: number;
      value?: unknown;
      options?: Record<string, { value: unknown[] }>;
    }[]) {
      if (typeof element.value === "string" && element.type !== 0 && element.type !== 7)
        names.add(element.value);
      for (const option of Object.values(element.options ?? {})) walk(option.value);
    }
  };
  walk(parsed.getAst());
  return [...names].sort();
}

describe("catalogues", () => {
  const english = flat(templates.en);

  it.each(COMPLETE_LOCALES)("%s has exactly the keys of en", (locale) => {
    expect([...flat(catalogues[locale]).keys()].sort()).toEqual([...english.keys()].sort());
  });

  it("nb has no keys that en lacks; missing ones fall back to en (warning)", () => {
    const norwegian = flat(catalogues.nb);
    expect([...norwegian.keys()].filter((key) => !english.has(key))).toEqual([]);
    const missing = [...english.keys()].filter((key) => !norwegian.has(key));
    if (missing.length > 0) {
      console.warn(`nb: ${missing.length} message(s) fall back to English: ${missing.join(", ")}`);
    }
    expect(keysOf(withFallback("nb")).sort()).toEqual([...english.keys()].sort());
  });

  // Each message is parsed once and the English arguments once per key: the
  // catalogues hold thousands of messages, and the check stays well inside
  // the test timeout as they grow.
  const englishArguments = new Map(
    [...english].map(([key, message]) => [
      key,
      argumentsOf(new IntlMessageFormat(message, "en")).join(","),
    ]),
  );

  it.each(SUPPORTED_LOCALES)("%s: valid ICU with the placeholders of en", (locale) => {
    const problems: string[] = [];
    for (const [key, message] of flat(templates[locale])) {
      let parsed: IntlMessageFormat;
      try {
        parsed = new IntlMessageFormat(message, locale);
      } catch (error) {
        problems.push(`${key}: ${String(error)}`);
        continue;
      }
      const names = argumentsOf(parsed).join(",");
      if (names !== englishArguments.get(key)) {
        problems.push(`${key}: {${names}} instead of {${englishArguments.get(key)}}`);
      }
    }
    expect(problems).toEqual([]);
  });
});

describe("the product's name", () => {
  it.each(SUPPORTED_LOCALES)("%s: written as {product}, never as text", (locale) => {
    const named = [...flat(templates[locale])].filter(([, m]) => /laganda|laganda/i.test(m));
    expect(named.map(([key]) => key)).toEqual([]);
  });

  // "{product}s" would decline the name (ADR 0071): "Support för {product}" instead.
  it.each(["sv", "nb"] as const)("%s: never declined", (locale) => {
    const declined = [...flat(templates[locale])].filter(([, m]) => /\{product\}\p{L}/u.test(m));
    expect(declined.map(([key]) => key)).toEqual([]);
  });

  it("is filled in, and an installation may use its own", () => {
    expect(translate("sv", "common.appName")).toBe("Laganda");
    for (const locale of SUPPORTED_LOCALES) {
      expect(JSON.stringify(withFallback(locale))).not.toContain("{product}");
    }
    setProductName("Testklubben");
    try {
      expect(productName()).toBe("Testklubben");
      expect(translate("sv", "common.appName")).toBe("Testklubben");
      expect(JSON.stringify(withFallback("nb"))).not.toContain("Laganda");
    } finally {
      setProductName("Laganda");
    }
    expect(() => setProductName("{evil}")).toThrow();
  });
});

describe("negotiateLocale", () => {
  it.each([
    [undefined, "en"],
    ["", "en"],
    ["sv-SE,sv;q=0.9,en;q=0.8", "sv"],
    ["en-GB,en;q=0.9", "en"],
    ["de-DE,sv;q=0.5", "sv"],
    ["nb-NO,nb;q=0.9", "nb"],
    ["no", "nb"],
    ["en;q=0.4,sv;q=0.6", "sv"],
    ["sv;q=0", "en"],
  ])("%s → %s", (header, expected) => {
    expect(negotiateLocale(header)).toBe(expected);
  });
});

describe("localeOf", () => {
  it.each([
    ["sv-SE", "sv"],
    ["nb-NO", "nb"],
    ["nn", "nb"],
    ["en", "en"],
    ["de-DE", null],
    [null, null],
  ])("%s → %s", (tag, expected) => {
    expect(localeOf(tag)).toBe(expected);
  });
});

describe("translate", () => {
  it("returns the message in the requested language", () => {
    expect(translate("sv", "problem.not-found")).toBe("Hittades inte");
    expect(translate("en", "problem.not-found")).toBe("Not found");
    expect(translate("nb", "problem.not-found")).toBe("Ikke funnet");
  });
});

describe("format", () => {
  it("fills placeholders", () => {
    expect(format("sv", "account.loggedInAs", { name: "Anna" })).toBe("Inloggad som Anna");
    expect(format("en", "account.loggedInAs")).toBe("Logged in as {name}");
  });
});

describe("rule cards", () => {
  it("have every text, and the catalogue has no text that no card uses", () => {
    const used = new Set(
      RULE_CARDS.flatMap((c) => [...c.news, ...c.sections.flatMap((s) => s.rules)]),
    );
    for (const key of used) expect(enumKey("matchRules.texts", key), key).not.toBe("common.other");
    const written = [...flat(catalogues.sv).keys()]
      .filter((k) => k.startsWith("matchRules.texts."))
      .map((k) => k.slice("matchRules.texts.".length));
    expect(written.filter((k) => !used.has(k))).toEqual([]);
  });

  it("have a name for every class a net height is given for", () => {
    for (const { format } of SHIPPED_MATCH_FORMATS) {
      for (const { group } of format.facts?.net ?? []) {
        expect(enumKey("matchRules.groups", group), group).not.toBe("common.other");
      }
    }
  });
});

describe("enumKey", () => {
  it("uses the value's message, and 'Other' for values a newer API added", () => {
    expect(enumKey("functions", "head_coach")).toBe("functions.head_coach");
    expect(enumKey("functions", "goalkeeper_coach")).toBe("common.other");
    expect(translate("sv", enumKey("kinds", "something_new"))).toBe("Övrigt");
  });
});
