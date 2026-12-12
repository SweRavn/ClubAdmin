// SPDX-License-Identifier: AGPL-3.0-only
// The plugin's texts in sv, en and nb: its name and its source's name.

type Texts = Record<string, string>;

const sv: Texts = {
  "plugin.name": "Riksidrottsförbundets nyheter",
  "source.nyhetsarkiv": "Riksidrottsförbundet: nyheter och pressmeddelanden",
};

const en: Texts = {
  "plugin.name": "Swedish Sports Confederation news",
  "source.nyhetsarkiv": "Swedish Sports Confederation (RF): news and press releases",
};

const nb: Texts = {
  "plugin.name": "Riksidrottsförbundets nyheter (Sverige)",
  "source.nyhetsarkiv": "Riksidrottsförbundet (Sverige): nyheter og pressemeldinger",
};

export const TEXTS = { sv, en, nb };
