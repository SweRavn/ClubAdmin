// SPDX-License-Identifier: AGPL-3.0-only
// The plugin's texts in sv, en and nb: its name and its source's name.

type Texts = Record<string, string>;

const nb: Texts = {
  "plugin.name": "Norges idrettsforbunds nyheter",
  "source.nyheter": "Norges idrettsforbund: nyheter",
};

const sv: Texts = {
  "plugin.name": "Norges idrettsforbunds nyheter (Norge)",
  "source.nyheter": "Norges idrettsforbund (Norge): nyheter",
};

const en: Texts = {
  "plugin.name": "Norwegian Olympic and Paralympic Committee and Confederation of Sports news",
  "source.nyheter": "Norwegian Confederation of Sports (NIF): news",
};

export const TEXTS = { sv, en, nb };
