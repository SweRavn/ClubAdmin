// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { fromEditable, labelsOf, mentionLabels, toEditable } from "./post-mentions.ts";

const id = (n: number) => `0199a000-0000-7000-8000-00000000000${n}`;
const [alva, anna, annaMaria, twin] = [id(1), id(2), id(3), id(4)];
const TEAM = [
  { id: alva, label: "Alva Berg" },
  { id: anna, label: "Anna Lind" },
  { id: annaMaria, label: "Anna Lindström" },
];

describe("people in a post's text", () => {
  it("go to names and back unchanged", () => {
    const body = `@{${alva}} gjorde tre mål, @{${anna}} två och @{${annaMaria}}s passning var fin.`;
    const { text, labels } = toEditable(body, TEAM, "någon");
    expect(text).toBe(
      "@Alva Berg gjorde tre mål, @Anna Lind två och @Anna Lindströms passning var fin.",
    );
    expect(fromEditable(text, labels)).toBe(body);
  });

  it("keep somebody the writer may not see, without a name", () => {
    const body = `@{${alva}} och @{${twin}} men inte @{}`;
    const { text, labels } = toEditable(body, TEAM, "någon");
    expect(text).toBe("@Alva Berg och @någon men inte någon");
    expect(fromEditable(text, labels)).toBe(`@{${alva}} och @{${twin}} men inte någon`);
  });

  it("know a first name only one of them has", () => {
    expect(fromEditable("@alva! @Anna. @Alvar x@alva.se", TEAM)).toBe(
      `@{${alva}}! @Anna. @Alvar x@alva.se`,
    );
  });

  it("tell two with the same name apart", () => {
    const labels = mentionLabels([TEAM[0]!, { id: twin, label: "Alva Berg" }, TEAM[0]!]);
    expect(labels.map((l) => l.label)).toEqual(["Alva Berg", "Alva Berg 2"]);
    expect(fromEditable("@Alva Berg 2 och @Alva Berg", labels)).toBe(`@{${twin}} och @{${alva}}`);
  });

  it("come from the form's own fields only", () => {
    const form = new FormData();
    form.append(`m.${alva}`, "Alva Berg");
    form.append("m.not-an-id", "X");
    form.append("title", "Vi vann");
    expect(labelsOf(form)).toEqual([TEAM[0]]);
  });
});
