// SPDX-License-Identifier: AGPL-3.0-only
// Adds our languages to Zitadel's login UI v2 source (infra/zitadel/login-image/Dockerfile):
// copies locales/<lang>.json into apps/login/locales and lists the languages
// in apps/login/src/lib/i18n.ts. Fails if upstream's files no longer look as
// expected, so a new Zitadel version is checked rather than built wrongly.
//   node patch.mjs <zitadel source directory>
import { copyFileSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const NAMES = { sv: "Svenska", nb: "Norsk bokmål" };

const src = process.argv[2];
if (!src) throw new Error("usage: node patch.mjs <zitadel source directory>");
const here = dirname(fileURLToPath(import.meta.url));
const login = join(src, "apps/login");

const keys = (o, p = "") =>
  Object.entries(o).flatMap(([k, v]) =>
    v && typeof v === "object" ? keys(v, `${p}${k}.`) : [`${p}${k}`],
  );
const english = new Set(keys(JSON.parse(readFileSync(join(login, "locales/en.json"), "utf8"))));

const languages = [];
for (const file of readdirSync(join(here, "locales"))) {
  const lang = file.replace(/\.json$/, "");
  if (!(lang in NAMES)) throw new Error(`no language name for ${lang}`);
  const ours = new Set(keys(JSON.parse(readFileSync(join(here, "locales", file), "utf8"))));
  // The same messages as upstream's English: none missing, none it no longer has.
  const missing = [...english].filter((k) => !ours.has(k));
  const extra = [...ours].filter((k) => !english.has(k));
  if (missing.length > 0 || extra.length > 0) {
    throw new Error(
      `${file}: missing ${missing.join(", ") || "-"}; unknown ${extra.join(", ") || "-"}`,
    );
  }
  copyFileSync(join(here, "locales", file), join(login, "locales", file));
  languages.push(lang);
}

const i18n = join(login, "src/lib/i18n.ts");
const anchor = `  {\n    name: "English",\n    code: "en",\n  },\n`;
const source = readFileSync(i18n, "utf8");
if (!source.includes(anchor)) throw new Error("apps/login/src/lib/i18n.ts: LANGS has changed");
const added = languages
  .map((lang) => `  {\n    name: ${JSON.stringify(NAMES[lang])},\n    code: "${lang}",\n  },\n`)
  .join("");
writeFileSync(i18n, source.replace(anchor, anchor + added));
console.log(`login UI v2: added ${languages.join(", ")}`);
