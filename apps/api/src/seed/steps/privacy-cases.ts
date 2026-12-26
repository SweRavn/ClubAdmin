// SPDX-License-Identifier: AGPL-3.0-only
// Demo questions about personal data (P3.31, ADR 0091; docs/seed-data.md):
// Mikael is SVK's data protection contact. Johan asked three weeks ago what
// the club knows about him and has his answer; Erik asked four days ago for
// something about Maja to be corrected, which waits and is not opened yet.
// Before the notifications step: the events are history, not news.

import type { TenantContext } from "@laganda/db";

import type { DemoStep } from "../environment.ts";

export const privacyCasesDemoStep: DemoStep = {
  name: "privacy-cases",
  async run(env, _data, core) {
    const s = env.services;
    // Sealed with the field-encryption key: without one there is nothing to seal.
    if (!s.encryption.available) {
      env.log?.("privacy-cases: skipped (no ENCRYPTION_MASTER_KEYS)");
      return;
    }
    const id = (key: string) => {
      const value = core.ids.get(key);
      if (!value) throw new Error(`no id for ${key}`);
      return value;
    };
    const as = (person: string, at: Parameters<typeof env.clock.at>[0]): TenantContext => ({
      actorKind: "person",
      personId: id(person),
      clubId: id("svk"),
      requestId: "seed",
      seedTime: env.clock.at(at),
    });
    const answered = await s.privacyCases.ask(as("johan", "-21d"), id("johan"), {
      kind: "access",
      text: "Vilka uppgifter har föreningen om mig, och vem kan se mitt telefonnummer?",
    });
    await s.privacyCases.open(as("mikael", "-20d"), answered.id);
    await s.privacyCases.answer(as("mikael", "-20d"), answered.id, {
      text: "Hej! Vi har ditt namn, din födelsedag, dina kontaktuppgifter, dina grupper och din närvaro. Telefonnumret ser ledarna i dina grupper och de medlemsansvariga. Du kan ladda ner allt under Integritet och skydd.",
    });
    const waiting = await s.privacyCases.ask(as("erik", "-4d"), id("maja"), {
      kind: "correction",
      subjectPersonId: id("maja"),
      text: "Majas födelsedag är fel i registret. Kan ni rätta den?",
    });
    // The rows' own times, as if the days had passed.
    await env.admin(`
      UPDATE public.privacy_cases SET asked_at = asked_at - interval '21 days',
        due_at = due_at - interval '21 days', answered_at = now() - interval '20 days',
        created_at = created_at - interval '21 days' WHERE id = '${answered.id}';
      UPDATE public.privacy_case_messages SET created_at = created_at - interval '20 days'
        WHERE case_id = '${answered.id}' AND from_club;
      UPDATE public.privacy_case_messages SET created_at = created_at - interval '21 days'
        WHERE case_id = '${answered.id}' AND NOT from_club;
      UPDATE public.privacy_cases SET asked_at = asked_at - interval '4 days',
        due_at = due_at - interval '4 days', created_at = created_at - interval '4 days'
        WHERE id = '${waiting.id}';
      UPDATE public.privacy_case_messages SET created_at = created_at - interval '4 days'
        WHERE case_id = '${waiting.id}';`);
  },
};
