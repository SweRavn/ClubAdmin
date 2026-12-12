// SPDX-License-Identifier: AGPL-3.0-only
// The automation forms (P3.18): an installer's parameter values and a
// manifest from the editor's När/Om/Gör rows.
import { AppletManifestSchema } from "@clubadmin/shared";
import { describe, expect, it } from "vitest";

import { manifestFromForm, parameterValues } from "./automation-actions.ts";

const GROUP = "0199a000-0000-7000-8001-000000000001";
const ROLE = "0199a000-0000-7000-8001-000000000002";
const DOC = "0199a000-0000-7000-8001-000000000003";

const form = (values: Record<string, string | string[]>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) {
    for (const v of Array.isArray(value) ? value : [value]) data.append(name, v);
  }
  return data;
};

describe("parameterValues", () => {
  it("reads each listed parameter by its kind", () => {
    expect(
      parameterValues(
        form({
          paramKeys:
            "text:markdown,board:group,registrar:role,documents:documents,nextDay:boolean,at:time,days:offset,source:watch_source",
          "param.text.sv": "Välkommen!",
          "param.text.en": "",
          "param.board": GROUP,
          "param.registrar": ROLE,
          "param.documents": [DOC, "not-an-id"],
          "param.nextDay": "on",
          "param.at": "18:00",
          "param.days": "7",
          "param.source": DOC,
        }),
      ),
    ).toEqual({
      text: { sv: "Välkommen!" },
      board: GROUP,
      registrar: ROLE,
      documents: [DOC],
      nextDay: true,
      at: "18:00",
      days: 7,
      source: DOC,
    });
  });

  it("leaves out what is empty or malformed", () => {
    expect(
      parameterValues(
        form({
          paramKeys: "text:text,board:group,at:time,Bad-Key:text,nextDay:boolean",
          "param.board": "x",
          "param.at": "25:00",
          "param.Bad-Key.sv": "x",
        }),
      ),
    ).toEqual({ nextDay: false });
  });
});

const editor = (extra: Record<string, string>) =>
  form({
    key: "club1.welcome",
    version: "1.0.0",
    "name.sv": "Välkommen",
    trigger: "member.joined",
    "label.group.sv": "Grupp",
    "label.group.en": "Group",
    "label.role.sv": "Roll",
    "label.role.en": "Role",
    ...extra,
  });

describe("manifestFromForm", () => {
  it("builds a manifest the API accepts, steps in their chosen order", () => {
    const manifest = manifestFromForm(
      editor({
        "cond.0.kind": "age",
        "cond.0.max": "17",
        "cond.1.kind": "in_group",
        "cond.1.group": "param",
        "step.0.order": "2",
        "step.0.action": "message",
        "step.0.title.sv": "Hej",
        "step.0.body.sv": "Hej {person_givenName}!",
        "step.0.welcome": "on",
        "step.1.order": "1",
        "step.1.action": "task",
        "step.1.target": `role:${ROLE}`,
        "step.1.title.sv": "Ring",
        "step.1.dueInDays": "3",
        "step.2.order": "3",
        "step.2.action": "notify",
        "step.2.target": "role:param",
        "step.2.title.sv": "Ny medlem",
        "step.2.body.sv": "En ny medlem",
      }),
    );
    if ("invalid" in manifest) throw new Error(manifest.invalid);
    expect(AppletManifestSchema.safeParse(manifest).success).toBe(true);
    expect(manifest.description).toEqual({ sv: "Välkommen" });
    expect(manifest.conditions).toEqual([
      { kind: "age", max: 17 },
      { kind: "in_group", group: { param: "group1" } },
    ]);
    expect(manifest.parameters).toEqual([
      { key: "group1", kind: "group", label: { sv: "Grupp", en: "Group" } },
      { key: "role1", kind: "role", label: { sv: "Roll", en: "Role" } },
    ]);
    expect(manifest.steps.map((s) => s.action)).toEqual(["task", "message", "notify"]);
    expect(manifest.steps[0]).toMatchObject({ to: { role: ROLE }, dueInDays: 3 });
    expect(manifest.steps[1]).toMatchObject({ to: "subject", welcome: true });
    expect(manifest.steps[2]).toMatchObject({ to: { role: { param: "role1" } } });
  });

  it("reads the watched source and keyword filters (P3.19), the source left to the installer", () => {
    const manifest = manifestFromForm(
      editor({
        trigger: "watch.item",
        "label.source.sv": "Källa",
        "label.source.en": "Source",
        "filter.source": "param",
        "filter.keyword": "ungdom",
        // Filters the trigger does not offer are left out.
        "filter.group": GROUP,
        "step.0.action": "announcement",
        "step.0.target": "club:",
        "step.0.title.sv": "{item_title}",
        "step.0.body.sv": "{item_summary} {item_link}",
      }),
    );
    if ("invalid" in manifest) throw new Error(manifest.invalid);
    expect(AppletManifestSchema.safeParse(manifest).success).toBe(true);
    expect(manifest.trigger).toEqual({
      key: "watch.item",
      source: { param: "source" },
      keyword: "ungdom",
    });
    expect(manifest.parameters).toEqual([
      { key: "source", kind: "watch_source", label: { sv: "Källa", en: "Source" } },
    ]);
    const fixed = manifestFromForm(
      editor({
        trigger: "watch.item",
        "filter.source": GROUP,
        "step.0.action": "announcement",
        "step.0.target": "club:",
        "step.0.title.sv": "{item_title}",
        "step.0.body.sv": "{item_link}",
      }),
    );
    if ("invalid" in fixed) throw new Error(fixed.invalid);
    expect(fixed.trigger).toEqual({ key: "watch.item", source: GROUP });
    expect(fixed.parameters).toEqual([]);
  });

  it("refuses an editor without a name, a trigger or steps", () => {
    expect(manifestFromForm(editor({ "name.sv": "" }))).toEqual({
      invalid: "automation_name_required",
    });
    expect(manifestFromForm(editor({ trigger: "nope" }))).toEqual({
      invalid: "automation_trigger_required",
    });
    expect(manifestFromForm(editor({}))).toEqual({ invalid: "automation_steps_required" });
    expect(
      manifestFromForm(editor({ "step.0.action": "message", "step.0.title.sv": "Hej" })),
    ).toEqual({ invalid: "automation_step_incomplete" });
  });
});
