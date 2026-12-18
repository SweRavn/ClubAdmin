// SPDX-License-Identifier: AGPL-3.0-only
// Builds the shared page as one file for a claude.ai artifact: the part of
// shared.html between <!-- page --> and <!-- /page --> with tournament.js
// and shared.js inlined. Usage: node build-shared.mjs <out.html>
import { readFileSync, writeFileSync } from "node:fs";

const dir = new URL(".", import.meta.url);
const read = (name) => readFileSync(new URL(name, dir), "utf8");
const html = read("shared.html");
const page = html.slice(html.indexOf("<!-- page -->") + 13, html.indexOf("<!-- /page -->"));
const inline = (name) => `<script>\n${read(name).replaceAll("</script", "<\\/script")}\n</script>`;
const out = page
  .replace('<script src="tournament.js"></script>', () => inline("tournament.js"))
  .replace('<script src="shared.js"></script>', () => inline("shared.js"));
const target = process.argv[2];
if (!target) throw new Error("usage: node build-shared.mjs <out.html>");
writeFileSync(target, out.trim() + "\n");
