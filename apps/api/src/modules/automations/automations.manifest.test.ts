// SPDX-License-Identifier: AGPL-3.0-only
import { type AppletManifest, AppletManifestSchema } from "@clubadmin/shared";
import { describe, expect, it } from "vitest";

import { manifestProblem } from "./automations.manifest.ts";
import { waitUntil } from "./automations.runner.ts";
import { parametersProblem } from "./automations.steps.ts";

const base = (patch: Partial<AppletManifest> = {}): AppletManifest =>
  AppletManifestSchema.parse({
    schemaVersion: 1,
    key: "club.test-applet",
    version: "1.0.0",
    name: { sv: "Test" },
    description: { sv: "Test" },
    trigger: { key: "member.joined" },
    steps: [
      {
        action: "message",
        to: "subject",
        title: { sv: "Välkommen till {club_name}" },
        body: { sv: "Hej {person_givenName}!" },
      },
    ],
    ...patch,
  });

describe("manifest checks", () => {
  it("accept a welcome message naming the person in its body", () => {
    expect(manifestProblem(base())).toBeNull();
  });

  it("refuse a person's name in a title, a task or an announcement", () => {
    const title = base({
      steps: [
        {
          action: "message",
          to: "subject",
          title: { sv: "Hej {person_givenName}" },
          body: { sv: "x" },
        },
      ],
    });
    expect(manifestProblem(title)).toBe("template_person_variable");
    const task = base({
      steps: [
        {
          action: "task",
          to: { role: "0190a000-0000-7000-8000-000000000001" },
          title: { sv: "Ring {person_givenName}" },
        },
      ],
    });
    expect(manifestProblem(task)).toBe("template_person_variable");
  });

  it("refuse variables the trigger does not offer and broken ICU", () => {
    const amount = base({
      steps: [{ action: "message", to: "subject", title: { sv: "{amount}" }, body: { sv: "x" } }],
    });
    expect(manifestProblem(amount)).toBe("template_unknown_variable");
    const broken = base({
      steps: [{ action: "message", to: "subject", title: { sv: "{club_name" }, body: { sv: "x" } }],
    });
    expect(manifestProblem(broken)).toBe("template_syntax");
  });

  it("refuse filters the trigger lacks, unknown parameters and messages without a person", () => {
    expect(
      manifestProblem(
        base({ trigger: { key: "member.joined", group: "0190a000-0000-7000-8000-000000000001" } }),
      ),
    ).toBe("filter_not_offered");
    expect(
      manifestProblem(
        base({
          steps: [
            { action: "message", to: "subject", title: { param: "nope" }, body: { sv: "x" } },
          ],
        }),
      ),
    ).toBe("unknown_parameter");
    expect(manifestProblem(base({ trigger: { key: "document.published" } }))).toBe(
      "message_needs_person",
    );
    expect(manifestProblem(base({ trigger: { key: "schedule.weekly" } }))).not.toBeNull();
  });

  it("check parameter values against their kinds and require the required ones", () => {
    const manifest = base({
      parameters: [
        { key: "group", kind: "group", label: { sv: "Grupp" } },
        { key: "days", kind: "offset", label: { sv: "Dagar" }, default: 7 },
      ],
    });
    expect(parametersProblem(manifest, {})).toBe("parameter_missing");
    expect(parametersProblem(manifest, { group: "x" })).toBe("parameter_kind");
    expect(
      parametersProblem(manifest, { group: "0190a000-0000-7000-8000-000000000001", days: 3 }),
    ).toBe("parameter_kind");
    expect(
      parametersProblem(manifest, { group: "0190a000-0000-7000-8000-000000000001" }),
    ).toBeNull();
    expect(parametersProblem(manifest, { other: true })).toBe("parameter_unknown");
  });
});

describe("waitUntil", () => {
  it("waits its days and then the local time, the day after when the time has passed", () => {
    const now = new Date("2027-03-10T12:00:00Z"); // 13:00 in Stockholm
    expect(
      waitUntil({ action: "wait", days: 1, at: "18:00" }, now, "Europe/Stockholm").toISOString(),
    ).toBe("2027-03-11T17:00:00.000Z");
    expect(waitUntil({ action: "wait", at: "09:00" }, now, "Europe/Stockholm").toISOString()).toBe(
      "2027-03-11T08:00:00.000Z",
    );
    expect(waitUntil({ action: "wait", hours: 2 }, now, "Europe/Stockholm").toISOString()).toBe(
      "2027-03-10T14:00:00.000Z",
    );
  });
});
