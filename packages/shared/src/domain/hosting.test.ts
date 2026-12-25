// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { isPlaceholderName, OPERATOR_GIVEN_NAME, PRODUCT_NAME } from "../product-name.ts";
import {
  hasHostingOrganization,
  hostingTextFor,
  UpdateHostingOrganizationSchema,
} from "./hosting.ts";

const none = { sv: null, en: null, nb: null };
const input = (patch: object) => ({ name: "Riksringen", url: null, texts: none, ...patch });

describe("the hosting organisation", () => {
  it("takes https links only, without a login in them", () => {
    const ok = (url: string) => UpdateHostingOrganizationSchema.safeParse(input({ url })).success;
    expect(ok("https://example.org/om")).toBe(true);
    for (const url of [
      "http://example.org",
      "javascript:alert(1)",
      "https://",
      "https://a:b@example.org",
      "example.org",
    ])
      expect(ok(url), url).toBe(false);
  });

  it("keeps empty fields as none, and refuses long texts", () => {
    const parsed = UpdateHostingOrganizationSchema.parse(
      input({ name: "  ", url: "", texts: { sv: " Hej ", en: "", nb: null } }),
    );
    expect(parsed).toEqual({ name: null, url: null, texts: { sv: "Hej", en: null, nb: null } });
    const long = input({ texts: { ...none, sv: "a".repeat(301) } });
    expect(UpdateHostingOrganizationSchema.safeParse(long).success).toBe(false);
  });

  it("shows the reader's language, else English, else what there is", () => {
    expect(hostingTextFor({ sv: "s", en: "e", nb: "n" }, "nb")).toEqual({
      text: "n",
      locale: "nb",
    });
    expect(hostingTextFor({ sv: "s", en: "e", nb: null }, "nb")?.text).toBe("e");
    expect(hostingTextFor({ sv: "s", en: null, nb: null }, "en")).toEqual({
      text: "s",
      locale: "sv",
    });
    expect(hostingTextFor(none, "sv")).toBeNull();
  });

  it("has nothing to show until something is set (a link alone is nothing)", () => {
    const empty = { name: null, url: "https://example.org", texts: none, logo: null };
    expect(hasHostingOrganization(empty)).toBe(false);
    expect(hasHostingOrganization({ ...empty, name: "Riksringen" })).toBe(true);
  });
});

describe("a name nobody has chosen", () => {
  it("is the installer's, or the one of a login without names", () => {
    const person = (givenName: string, familyName: string) => ({ givenName, familyName });
    expect(isPlaceholderName(person(OPERATOR_GIVEN_NAME, PRODUCT_NAME))).toBe(true);
    expect(isPlaceholderName(person("-", "-"))).toBe(true);
    expect(isPlaceholderName(person("Operator", "Andersson"))).toBe(false);
    expect(isPlaceholderName(person("Anna", PRODUCT_NAME))).toBe(false);
  });
});
