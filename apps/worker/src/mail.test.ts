// SPDX-License-Identifier: AGPL-3.0-only
import { SUPPORTED_LOCALES } from "@laganda/i18n";
import { describe, expect, it } from "vitest";

import { bilingual, memoryMailProvider, render, restrictedMailProvider } from "./mail.ts";

const VALUES = {
  club: "Sjöviks VK",
  inviter: "Anna Berg",
  hasInviter: "yes",
  person: "Sofie Dahl",
  change: "appointed",
  hasMessage: "yes",
  message: "Welcome!",
  url: "https://laganda.test/",
  expires: "1 November 2026",
  waits: "no",
  opens: "25 October 2026",
  text: "We have corrected it.",
  reference: "A815B320",
  hasForm: "yes",
};

const KEYS = [
  "footer",
  "invitation.subject",
  "invitation.body",
  "joinRequest.approvedSubject",
  "joinRequest.approvedBody",
  "joinRequest.rejectedSubject",
  "joinRequest.rejectedBody",
  "managers.subject",
  "managers.body",
  "clubCreation.approvedSubject",
  "clubCreation.approvedBody",
  "clubCreation.rejectedSubject",
  "clubCreation.rejectedBody",
  "privacyAnswer.subject",
  "privacyAnswer.body",
];

describe("email templates", () => {
  it("render in every language", () => {
    for (const locale of SUPPORTED_LOCALES) {
      for (const key of KEYS) {
        const text = render(locale, key, VALUES);
        expect(text, `${locale} ${key}`).not.toMatch(/[{}]/);
        expect(text.length).toBeGreaterThan(0);
      }
    }
  });

  it("leaves out the inviter and an empty message", () => {
    const body = render("en", "invitation.body", { ...VALUES, hasInviter: "no" });
    expect(body).toMatch(/^You are invited to join Sjöviks VK/);
    expect(render("sv", "joinRequest.rejectedBody", { ...VALUES, hasMessage: "no" })).not.toContain(
      "Welcome!",
    );
    for (const change of ["removed", "handed_over", "claimed", "reassigned"]) {
      expect(render("sv", "managers.body", { ...VALUES, change })).toContain("Sofie Dahl");
    }
  });

  it("say when an operator's invitation opens (P3.26)", () => {
    for (const locale of SUPPORTED_LOCALES) {
      expect(render(locale, "invitation.body", { ...VALUES, waits: "yes" })).toContain(
        VALUES.opens,
      );
      expect(render(locale, "invitation.body", VALUES)).not.toContain(VALUES.opens);
    }
  });
});

describe("an invitation in two languages", () => {
  const body = (locale: "sv" | "en" | "nb") =>
    bilingual(locale, (l) => render(l, "invitation.body", VALUES));

  it("has the club's language first and English below a line", () => {
    for (const [locale, words] of [
      ["sv", "Tacka ja till inbjudan"],
      ["nb", "Godta invitasjonen"],
    ] as const) {
      const [own, english, ...rest] = body(locale).split("---------- In English ----------");
      expect(own).toContain(words);
      expect(english).toContain("Accept the invitation");
      expect(rest).toEqual([]);
    }
  });

  it("is written once for a club whose language is English", () => {
    expect(body("en")).toBe(render("en", "invitation.body", VALUES));
  });
});

describe("a test server's email (ADR 0075)", () => {
  it("goes to the listed addresses and domains only", async () => {
    const inner = memoryMailProvider();
    const withheld: string[] = [];
    const provider = restrictedMailProvider(
      inner,
      ["Tester@klubb.example", "@laganda.example"],
      (id) => withheld.push(id),
    );
    const send = (to: string) => provider.send({ to, subject: "s", text: "t", messageId: to });
    for (const to of [
      "tester@klubb.example",
      "tester+erik@klubb.example",
      "anyone@laganda.example",
      "other@klubb.example",
      "anna.lindqvist@example.test",
      "tester@klubb.example.evil.example",
      "x@sub.laganda.example",
    ]) {
      await send(to);
    }
    expect(inner.sent.map((m) => m.to)).toEqual([
      "tester@klubb.example",
      "tester+erik@klubb.example",
      "anyone@laganda.example",
    ]);
    expect(withheld).toHaveLength(4);
  });

  it("goes to nobody with an empty list", async () => {
    const inner = memoryMailProvider();
    const provider = restrictedMailProvider(inner, [], () => undefined);
    await provider.send({ to: "a@b.example", subject: "s", text: "t", messageId: "m" });
    expect(inner.sent).toEqual([]);
  });
});
