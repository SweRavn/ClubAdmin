// SPDX-License-Identifier: AGPL-3.0-only
// The report's layout and PDF file, without a browser: nothing outside the
// page or lost at a page break, and a file whose table points right.
import assert from "node:assert/strict";
import { test } from "node:test";
import "./report.js";

const { wrap, pictureSize, layout, writer, PAGE } = globalThis.FeedbackReport;
const measure = (str, size) => str.length * size * 0.5;

const message = (over = {}) => ({
  who: "Eva",
  leader: true,
  day: "onsdag 1 juli 2026",
  time: "10:00",
  text: "Hej",
  ...over,
});
const report = (sections, overview = true) => ({
  name: "Sommarläger",
  date: "1 juli 2026",
  made: "Rapporten skapades i dag.",
  overview,
  sections,
});
const texts = (page) => page.ops.filter((o) => o.type === "text").map((o) => o.str);

test("text is broken into lines, and nothing of it is lost", () => {
  const width = 100;
  const m = (s) => s.length * 10;
  assert.deepEqual(
    wrap("ett två tre fyra", width, m).map((l) => l.str),
    ["ett två", "tre fyra"],
  );
  assert.deepEqual(
    wrap("a\n\nb", width, m).map((l) => l.str),
    ["a", "", "b"],
  );
  // A word wider than the line, and emoji that must stay whole.
  assert.deepEqual(
    wrap("abcdefghijklmn", width, m).map((l) => l.str),
    ["abcdefghij", "klmn"],
  );
  const family = "👨‍👩‍👧‍👦".repeat(3);
  assert.equal(wrap(family, 120, m).length, 3);
  const text = "En lång text med  många ord och\nnya rader, ".repeat(9);
  const lines = wrap(text, width, m);
  const strip = (s) => s.replace(/\s/g, "");
  assert.equal(strip(lines.map((l) => l.str).join("")), strip(text));
  for (const [i, l] of lines.entries())
    assert.equal(
      strip(text.slice(l.end)),
      strip(
        lines
          .slice(i + 1)
          .map((x) => x.str)
          .join(""),
      ),
    );
});

test("pictures are large but never blown up", () => {
  assert.deepEqual(pictureSize({ w: 1280, h: 960 }), { w: 290, h: 217.5 });
  assert.equal(pictureSize({ w: 960, h: 1280 }).h, 340);
  assert.deepEqual(pictureSize({ w: 100, h: 100 }), { w: 75, h: 75 });
});

test("everything lies on the page, every player starts a new one", () => {
  const words = Array.from({ length: 160 }, (_, i) => "ord" + i).join(" ");
  const messages = Array.from({ length: 60 }, (_, i) =>
    message({
      text: i % 7 === 0 ? words : i % 5 === 0 ? "\n".repeat(80) + "slut" : "Kort text " + i,
      day: "dag " + Math.floor(i / 9),
      ...(i % 4 === 0
        ? { picture: { w: i % 8 ? 1280 : 700, h: i % 8 ? 700 : 1280, key: { message: i } } }
        : {}),
    }),
  );
  const many = Array.from({ length: 60 }, (_, i) => ({ player: "Spelare " + i, messages: [] }));
  const { pages, starts } = layout(
    report([{ player: "Moa", messages }, { player: "Ali", messages: [] }, ...many]),
    measure,
  );
  for (const [i, page] of pages.entries()) {
    assert.ok(texts(page).includes(`Sida ${i + 1} av ${pages.length}`));
    assert.ok(texts(page)[0].endsWith("Sommarläger · 1 juli 2026"));
    for (const op of page.ops) {
      assert.ok(op.x >= 0 && op.y >= 0, "inside the page");
      const right = op.x + (op.w ?? measure(op.str, op.size));
      assert.ok(right <= PAGE.w - 41, `${op.type} ends at ${right}`);
      const bottom = op.y + (op.h ?? 0);
      assert.ok(bottom <= (op.str?.startsWith("Sida ") || op.y === 818 ? 818 : 793));
    }
    // No text runs through a picture.
    for (const p of page.ops.filter((o) => o.type === "picture"))
      for (const t of page.ops.filter((o) => o.type === "text" && o.y > p.y + 5 && o.y < p.y + p.h))
        assert.ok(t.x >= p.x + p.w);
  }
  assert.equal(pages.flatMap((p) => p.ops).filter((o) => o.type === "picture").length, 15);
  const all = pages.flatMap(texts).join(" ");
  assert.equal(all.match(/ord159/g).length, 9);
  assert.equal(all.match(/slut/g).length, 10);

  // The overview says where each player starts.
  assert.equal(starts.length, 62);
  const ali = starts[1].page;
  assert.ok(texts(pages[ali]).includes("Inga meddelanden."));
  const row = pages[0].ops.find((o) => o.str === "Ali");
  assert.ok(pages[0].ops.some((o) => o.y === row.y && o.str === String(ali + 1)));
});

test("one player's report has no overview", () => {
  const { pages } = layout(report([{ player: "Moa", messages: [message()] }], false), measure);
  assert.equal(pages.length, 1);
  assert.ok(texts(pages[0]).includes("Moa"));
  assert.ok(!texts(pages[0]).includes("Spelare"));
});

test("the PDF's table of contents points at its objects", () => {
  const { pages, starts } = layout(
    report([
      { player: "Åsa 😀", messages: [message({ text: "Grüße, Привет, مرحبا" })] },
      { player: "Moa", messages: [] },
    ]),
    measure,
  );
  const file = writer({ title: "Sommarläger", measure });
  const data = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
  const image = { data, size: 4, width: 1, height: 1 };
  for (const p of pages)
    file.page({
      image,
      pictures: [{ ...image, x: 0, y: 0, w: 10, h: 10, gray: true }],
      texts: p.ops.filter((o) => o.type === "text"),
    });
  const parts = file.end(starts);
  for (const p of parts) if (typeof p === "string") assert.match(p, /^[\x00-\x7f]*$/);
  const pdf = Buffer.concat(parts.map((p) => Buffer.from(p))).toString("latin1");
  const at = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(pdf)[1]);
  assert.equal(pdf.slice(at, at + 5), "xref\n");
  const offsets = [...pdf.slice(at).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
  offsets.forEach((o, i) => assert.ok(pdf.startsWith(`${i + 1} 0 obj\n`, o), "object " + (i + 1)));
  for (const m of pdf.matchAll(/\/Length (\d+) >>\nstream\n/g)) {
    const start = m.index + m[0].length;
    assert.equal(pdf.slice(start + Number(m[1])).slice(0, 10), "\nendstream");
  }
  assert.match(pdf, new RegExp(`/Count ${pages.length} `));
  // Letters of any alphabet are in the searchable text.
  for (const c of ["00C5", "00FC", "D83DDE00", "0438", "0645"])
    assert.ok(pdf.includes(`<${c}>`), c);
});
