// SPDX-License-Identifier: AGPL-3.0-only
// The report: one PDF made in the browser, without a library. Each page is
// drawn on a canvas, so every alphabet and emoji looks as on the screen, and
// becomes one picture in the PDF. The photographs are put in as they are,
// not drawn on the canvas, so they keep all their detail. On top lies the
// same text once more, invisible, so that the report can be searched and
// copied. One page at a time: a phone never holds more than one canvas.
//
// A classic script that sets globalThis.FeedbackReport; `layout` and `writer`
// need no browser, so Node can test them (report.test.mjs).
//
// A report: { name, date, made, overview, sections: [{ player, messages:
// [{ who, leader, day, time, text, picture?: { w, h, key } }] }] }, where all
// but the numbers are texts ready to show.

(function () {
  "use strict";

  // A4 in points (1/72 inch), y from the top.
  const PAGE = { w: 595.28, h: 841.89 };
  const LEFT = 42;
  const WIDTH = PAGE.w - 2 * LEFT;
  const TOP = 66;
  const BOTTOM = 792;
  const INK = "#1d1626";
  const MUTED = "#5b5366";
  const ACCENT = "#7650ad";
  const LINE = "#dcd5e5";
  const DPI = 200;

  const BODY = { size: 11, weight: 400, color: INK };
  const LINE_HEIGHT = 15.5;
  const META_HEIGHT = 17;
  const INDENT = 12;
  const GAP = 16;

  const segmenter =
    typeof Intl.Segmenter === "function"
      ? new Intl.Segmenter("sv", { granularity: "grapheme" })
      : null;
  /** What a reader sees as characters: an emoji made of several parts is one. */
  const characters = (s) =>
    segmenter ? Array.from(segmenter.segment(s), (x) => x.segment) : Array.from(s);

  /**
   * Text in lines no wider than `width`. Each line knows where in the text
   * the next one starts (`end`), so the rest can be laid out in another width.
   */
  function wrap(text, width, measure) {
    const lines = [];
    let pos = 0;
    while (pos < text.length) {
      const nl = text.indexOf("\n", pos);
      const end = nl < 0 ? text.length : nl;
      if (end === pos) lines.push({ str: "", end: pos + 1 });
      while (pos < end) {
        let cut = -1;
        for (const m of text.slice(pos, end).matchAll(/\s+|$/g)) {
          if (measure(text.slice(pos, pos + m.index)) > width) break;
          cut = pos + m.index;
        }
        if (cut <= pos) {
          // One word wider than the line (or spaces first): break it between characters.
          cut = pos;
          for (const c of characters(text.slice(pos, end))) {
            if (cut > pos && measure(text.slice(pos, cut + c.length)) > width) break;
            cut += c.length;
          }
        }
        let next = cut;
        while (next < end && /\s/.test(text[next])) next++;
        lines.push({ str: text.slice(pos, cut), end: next === end ? end + 1 : next });
        pos = next;
      }
      pos = end + 1;
    }
    return lines;
  }

  /** How large a photograph is on the page: at most about 10 x 12 cm, never blown up. */
  function pictureSize({ w, h }) {
    const scale = Math.min(290 / w, 340 / h, 0.75);
    return { w: w * scale, h: h * scale };
  }

  /**
   * The report as pages of things to draw: { type: "text", x, y (baseline),
   * str, size, weight, color }, { type: "rect", x, y, w, h, color } and
   * { type: "picture", x, y, w, h, pixels, key }. `measure(str, size, weight)` gives
   * a text's width.
   */
  function layout(report, measure) {
    const pages = [];
    let page;
    let y;
    let section = "";
    const widthOf = (str, style) => measure(str, style.size, style.weight);
    const lines = (str, width, style) => wrap(str, width, (s) => widthOf(s, style));
    const put = (str, x, baseline, style) => {
      if (str) page.ops.push({ type: "text", x, y: baseline, str, ...style });
    };
    const rect = (x, top, w, h, color) => page.ops.push({ type: "rect", x, y: top, w, h, color });
    /** One line, cut with an ellipsis when it is too long. */
    const fit = (str, width, style) => {
      if (widthOf(str, style) <= width) return str;
      const chars = characters(str);
      while (chars.length && widthOf(chars.join("") + "…", style) > width) chars.pop();
      return chars.join("") + "…";
    };
    const right = (str, x, baseline, style) => put(str, x - widthOf(str, style), baseline, style);

    function newPage() {
      page = { ops: [], section };
      pages.push(page);
      y = TOP;
      // Every page says which session, which day and whom it is about.
      const style = { size: 9, weight: 400, color: MUTED };
      const who = fit(section, WIDTH * 0.35, { ...style, weight: 700 });
      const room = WIDTH - widthOf(who, { ...style, weight: 700 }) - 12;
      const tail = " · " + report.date;
      put(fit(report.name, room - widthOf(tail, style), style) + tail, LEFT, 40, style);
      right(who, LEFT + WIDTH, 40, { ...style, weight: 700 });
      rect(LEFT, 47, WIDTH, 0.7, LINE);
    }
    const title = (str, size) => {
      const style = { size, weight: 800, color: INK };
      for (const l of lines(str, WIDTH, style)) {
        y += size * 1.2;
        put(l.str, LEFT, y - size * 0.2, style);
      }
    };
    const paragraph = (str, style) => {
      for (const l of lines(str, WIDTH, style)) {
        y += style.size * 1.45;
        put(l.str, LEFT, y - style.size * 0.35, style);
      }
    };
    const quiet = { size: 11, weight: 400, color: MUTED };

    function meta(m, x, more) {
      const style = { size: 10, weight: 700, color: m.leader ? ACCENT : INK };
      const when = { size: 9.5, weight: 400, color: MUTED };
      const rest =
        (m.leader ? " · ledare" : " · spelare") + " · " + m.time + (more ? " · fortsättning" : "");
      const who = fit(m.who, WIDTH - INDENT - widthOf(rest, when), style);
      put(who, x, y + 10, style);
      put(rest, x + widthOf(who, style), y + 10, when);
      y += META_HEIGHT;
    }

    function message(m, startOfDay) {
      const x = LEFT + INDENT;
      const width = WIDTH - INDENT;
      const bar = (from) => rect(LEFT, from, 3, y - from, m.leader ? ACCENT : LINE);
      const dayHeight = startOfDay ? 24 : 0;
      const day = () => {
        if (!startOfDay) return;
        put(m.day, LEFT, y + 12, { size: 11, weight: 700, color: MUTED });
        y += dayHeight;
      };

      let rest = m.text;
      let from;
      if (m.picture) {
        const size = pictureSize(m.picture);
        const side = width - size.w - 14;
        const beside = lines(rest, side, BODY).slice(0, Math.floor(size.h / LINE_HEIGHT));
        // A picture is never cut, and stands with who sent it and its text.
        const height = Math.max(size.h, beside.length * LINE_HEIGHT);
        if (y + dayHeight + META_HEIGHT + height > BOTTOM) newPage();
        day();
        from = y;
        meta(m, x);
        const { w: pw, h: ph, key } = m.picture;
        page.ops.push({ type: "picture", x, y, ...size, pixels: { width: pw, height: ph }, key });
        beside.forEach((l, i) =>
          put(l.str, x + size.w + 14, y + (i + 1) * LINE_HEIGHT - 4.5, BODY),
        );
        y += height;
        rest = beside.length ? rest.slice(beside.at(-1).end) : rest;
        if (rest) y += 6;
      }

      let left = rest ? lines(rest, width, BODY) : [];
      if (!m.picture) {
        const height = dayHeight + META_HEIGHT + left.length * LINE_HEIGHT;
        const room = BOTTOM - y;
        // Short messages stay whole; long ones may continue, but not after a line or two.
        if (
          height > room &&
          (height < (BOTTOM - TOP) / 3 || room < dayHeight + META_HEIGHT + 3 * LINE_HEIGHT)
        )
          newPage();
        day();
        from = y;
        meta(m, x);
      }
      while (left.length) {
        let n = Math.max(0, Math.min(left.length, Math.floor((BOTTOM - y) / LINE_HEIGHT)));
        if (left.length - n === 1 && n > 2) n--; // no line alone on the next page
        for (const l of left.slice(0, n)) {
          y += LINE_HEIGHT;
          put(l.str, x, y - 4.5, BODY);
        }
        left = left.slice(n);
        if (left.length) {
          bar(from);
          newPage();
          from = y;
          meta(m, x, true);
        }
      }
      bar(from);
      y += GAP;
    }

    // --- the overview, then the players, each on a new page -------------------------

    const rows = [];
    if (report.overview) {
      section = "Översikt";
      newPage();
      title(report.name, 26);
      paragraph(report.date, { size: 14, weight: 600, color: INK });
      paragraph("Feedback mellan ledare och spelare. " + report.made, quiet);
      y += 18;
      const head = { size: 10, weight: 700, color: MUTED };
      const cell = { size: 11, weight: 400, color: INK };
      const columns = [LEFT + WIDTH - 130, LEFT + WIDTH - 60, LEFT + WIDTH];
      const header = () => {
        put("Spelare", LEFT, y + 10, head);
        ["Meddelanden", "Bilder", "Sida"].forEach((c, i) => right(c, columns[i], y + 10, head));
        y += 16;
        rect(LEFT, y, WIDTH, 0.7, LINE);
        y += 4;
      };
      header();
      for (const s of report.sections) {
        if (y + 20 > BOTTOM) {
          newPage();
          header();
        }
        put(fit(s.player, WIDTH - 230, cell), LEFT, y + 13, { ...cell, weight: 600 });
        right(String(s.messages.length), columns[0], y + 13, cell);
        right(String(s.messages.filter((m) => m.picture).length), columns[1], y + 13, cell);
        rows.push({ page, y: y + 13, style: cell });
        y += 20;
      }
    }
    const starts = [];
    for (const [i, s] of report.sections.entries()) {
      section = s.player;
      newPage();
      starts.push({ title: s.player, page: pages.length - 1 });
      if (rows[i]) {
        // Now the overview can say where the player starts.
        const { style } = rows[i];
        const n = String(pages.length);
        const x = LEFT + WIDTH - widthOf(n, style);
        rows[i].page.ops.push({ type: "text", x, y: rows[i].y, str: n, ...style });
      }
      title(s.player, 24);
      paragraph(`${report.name} · ${report.date}`, { size: 13, weight: 600, color: INK });
      if (!report.overview) paragraph(report.made, { ...quiet, size: 10 });
      y += 16;
      if (!s.messages.length) paragraph("Inga meddelanden.", quiet);
      let before;
      for (const m of s.messages) {
        message(m, m.day !== before);
        before = m.day;
      }
    }

    const foot = { size: 9, weight: 400, color: MUTED };
    pages.forEach((p, i) => {
      page = p;
      put("Laganda · Feedback", LEFT, 818, foot);
      right(`Sida ${i + 1} av ${pages.length}`, LEFT + WIDTH, 818, foot);
    });
    return { pages, starts };
  }

  // --- the PDF file ---------------------------------------------------------------------

  const num = (n) => String(Math.round(n * 100) / 100);
  const hex = (n, digits) => n.toString(16).toUpperCase().padStart(digits, "0");
  const utf16 = (s) => Array.from({ length: s.length }, (_, i) => hex(s.charCodeAt(i), 4)).join("");
  /** A text in the file's own data (title, bookmarks). */
  const pdfText = (s) => `<FEFF${utf16(s)}>`;

  /** Text that is read from right to left keeps its order as one piece. */
  const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;

  /**
   * Collects the file's parts. `page({ image, pictures, texts })` adds one
   * page, `end()` gives all parts in order: strings of ASCII, bytes, and what
   * was given as pictures ({ data, size, width, height, gray }).
   */
  function writer({ title, measure }) {
    const parts = [];
    const offsets = [];
    let size = 0;
    const add = (data, bytes) => {
      parts.push(data);
      size += bytes ?? data.length;
    };
    const reserve = () => offsets.push(0); // the new object's number, from 1
    const object = (n, ...content) => {
      offsets[n - 1] = size;
      add(`${n} 0 obj\n`);
      for (const c of content) {
        if (typeof c === "string") add(c);
        else add(c.data, c.size);
      }
      add("\nendobj\n");
      return n;
    };
    const stream = (dict, body) => [
      `<< ${dict} /Length ${typeof body === "string" ? body.length : body.size} >>\nstream\n`,
      body,
      "\nendstream",
    ];

    add("%PDF-1.7\n");
    // Bytes above 127 tell programs that the file is not plain text.
    add(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]), 6);
    const catalog = reserve();
    const tree = reserve();
    const info = reserve();
    const fontList = reserve();
    const glyph = object(reserve(), ...stream("", "1000 0 d0"));
    const pageNumbers = [];

    // The invisible text's fonts: empty letters, 255 per font, that only say
    // which character they stand for (ToUnicode). So any alphabet can be
    // searched without a font file in the report.
    const fonts = [];
    const codes = new Map();
    const codeOf = (c) => {
      let code = codes.get(c);
      if (!code) {
        if (!fonts.length || fonts.at(-1).length === 255) fonts.push([]);
        fonts.at(-1).push(c);
        code = { font: fonts.length - 1, code: fonts.at(-1).length };
        codes.set(c, code);
      }
      return code;
    };

    function textLayer(texts) {
      const out = ["BT 3 Tr"];
      for (const t of texts) {
        const pieces = RTL.test(t.str)
          ? [{ index: 0, 0: t.str }]
          : [...t.str.matchAll(/\S+\s*|^\s+/g)];
        for (const piece of pieces) {
          const chars = characters(piece[0]).map(codeOf);
          const width = measure(piece[0], t.size, t.weight);
          if (!(width > 0)) continue;
          const x = t.x + measure(t.str.slice(0, piece.index), t.size, t.weight);
          // Every empty letter is as wide as the text is high; Tz makes the word its real width.
          out.push(
            `${num((100 * width) / (chars.length * t.size))} Tz 1 0 0 1 ${num(x)} ${num(PAGE.h - t.y)} Tm`,
          );
          for (let i = 0; i < chars.length;) {
            const { font } = chars[i];
            let run = "";
            for (; i < chars.length && chars[i].font === font; i++) run += hex(chars[i].code, 2);
            out.push(`/F${font} ${num(t.size)} Tf <${run}> Tj`);
          }
        }
      }
      return out.concat("ET").join("\n");
    }

    const image = (p) =>
      object(
        reserve(),
        ...stream(
          `/Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} ` +
            `/ColorSpace /${p.gray ? "DeviceGray" : "DeviceRGB"} /BitsPerComponent 8 /Filter /DCTDecode`,
          p,
        ),
      );

    function endFonts() {
      const numbers = fonts.map((chars) => {
        const maps = [];
        for (let i = 0; i < chars.length; i += 100) {
          const some = chars.slice(i, i + 100);
          maps.push(
            `${some.length} beginbfchar`,
            ...some.map((c, k) => `<${hex(i + k + 1, 2)}> <${utf16(c)}>`),
            "endbfchar",
          );
        }
        const cmap = [
          "/CIDInit /ProcSet findresource begin 12 dict begin begincmap",
          "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def",
          "/CMapName /Adobe-Identity-UCS def /CMapType 2 def",
          "1 begincodespacerange <00> <FF> endcodespacerange",
          ...maps,
          "endcmap CMapName currentdict /CMap defineresource pop end end",
        ];
        const unicode = object(reserve(), ...stream("", cmap.join("\n")));
        const names = chars.map((_, i) => "/g" + (i + 1));
        return object(
          reserve(),
          "<< /Type /Font /Subtype /Type3 /FontBBox [0 -250 1000 750] /FontMatrix [0.001 0 0 0.001 0 0] " +
            `/CharProcs << ${names.map((n) => `${n} ${glyph} 0 R`).join(" ")} >> ` +
            `/Encoding << /Type /Encoding /Differences [1 ${names.join(" ")}] >> ` +
            `/FirstChar 1 /LastChar ${chars.length} /Widths [${chars.map(() => 1000).join(" ")}] ` +
            `/Resources << >> /ToUnicode ${unicode} 0 R >>`,
        );
      });
      object(fontList, `<< ${numbers.map((n, i) => `/F${i} ${n} 0 R`).join(" ")} >>`);
    }

    /** The bookmarks, one per player; what the catalog says about them. */
    function endBookmarks(starts) {
      if (starts.length < 2) return "";
      const root = reserve();
      const items = starts.map(() => reserve());
      starts.forEach((s, i) =>
        object(
          items[i],
          `<< /Title ${pdfText(s.title)} /Parent ${root} 0 R /Dest [${pageNumbers[s.page]} 0 R /Fit]` +
            (i ? ` /Prev ${items[i - 1]} 0 R` : "") +
            (i < items.length - 1 ? ` /Next ${items[i + 1]} 0 R` : "") +
            " >>",
        ),
      );
      object(
        root,
        `<< /Type /Outlines /First ${items[0]} 0 R /Last ${items.at(-1)} 0 R /Count ${items.length} >>`,
      );
      return ` /Outlines ${root} 0 R`;
    }

    return {
      page({ image: background, pictures, texts }) {
        const names = [`/P ${image(background)} 0 R`];
        const content = [`q ${PAGE.w} 0 0 ${PAGE.h} 0 0 cm /P Do Q`];
        pictures.forEach((p, i) => {
          names.push(`/I${i} ${image(p)} 0 R`);
          content.push(
            `q ${num(p.w)} 0 0 ${num(p.h)} ${num(p.x)} ${num(PAGE.h - p.y - p.h)} cm /I${i} Do Q`,
          );
        });
        content.push(textLayer(texts));
        const contents = object(reserve(), ...stream("", content.join("\n")));
        pageNumbers.push(
          object(
            reserve(),
            `<< /Type /Page /Parent ${tree} 0 R /MediaBox [0 0 ${PAGE.w} ${PAGE.h}] ` +
              `/Contents ${contents} 0 R /Resources << /XObject << ${names.join(" ")} >> /Font ${fontList} 0 R >> >>`,
          ),
        );
      },
      /** `starts`: { title, page }, the bookmarks. */
      end(starts) {
        endFonts();
        const outlines = endBookmarks(starts);
        object(
          tree,
          `<< /Type /Pages /Count ${pageNumbers.length} /Kids [${pageNumbers.map((n) => n + " 0 R").join(" ")}] >>`,
        );
        object(info, `<< /Title ${pdfText(title)} /Creator ${pdfText("Laganda")} >>`);
        object(
          catalog,
          `<< /Type /Catalog /Pages ${tree} 0 R /Lang (sv-SE) /ViewerPreferences << /DisplayDocTitle true >>${outlines} >>`,
        );
        const start = size;
        add(`xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n`);
        for (const o of offsets) add(String(o).padStart(10, "0") + " 00000 n \n");
        add(
          `trailer\n<< /Size ${offsets.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${start}\n%%EOF\n`,
        );
        return parts;
      },
    };
  }

  // --- drawing, in the browser --------------------------------------------------------------

  const fontOf = (size, weight) =>
    `${weight} ${size}px Figtree, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;

  /** Is this JPEG in shades of grey only? Read from its frame header. */
  async function isGray(blob) {
    const b = new DataView(await blob.arrayBuffer());
    let i = 2;
    while (i + 10 < b.byteLength) {
      const marker = b.getUint8(i + 1);
      if (marker >= 0xc0 && marker <= 0xc2) return b.getUint8(i + 9) === 1;
      i += 2 + b.getUint16(i + 2);
    }
    return false;
  }

  /**
   * The report as a PDF (a Blob). `getPicture(key)` gives a photograph's JPEG
   * as a Blob, or null when it is deleted; `progress(done, all)` is called
   * for each page; `stopped()` ends the work early (then null is returned).
   */
  async function create(report, { getPicture, progress = () => {}, stopped = () => false }) {
    await Promise.all([400, 600, 700, 800].map((w) => document.fonts.load(fontOf(16, w))));
    const canvas = document.createElement("canvas");
    const scale = DPI / 72;
    canvas.width = Math.round(PAGE.w * scale);
    canvas.height = Math.round(PAGE.h * scale);
    const ctx = canvas.getContext("2d", { alpha: false });
    let font = "";
    const setFont = (size, weight) => {
      const next = fontOf(size, weight);
      if (next !== font) ctx.font = font = next;
    };
    const measure = (str, size, weight) => {
      setFont(size, weight);
      return ctx.measureText(str).width;
    };
    try {
      const { pages, starts } = layout(report, measure);
      const file = writer({ title: `${report.name} · ${report.date}`, measure });
      for (const [i, page] of pages.entries()) {
        progress(i, pages.length);
        const pictures = [];
        ctx.setTransform(scale, 0, 0, scale, 0, 0);
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, PAGE.w, PAGE.h);
        for (const op of page.ops) {
          if (stopped()) return null;
          if (op.type === "rect") {
            ctx.fillStyle = op.color;
            ctx.fillRect(op.x, op.y, op.w, op.h);
          } else if (op.type === "text") {
            setFont(op.size, op.weight);
            ctx.fillStyle = op.color;
            ctx.fillText(op.str, op.x, op.y);
          } else {
            const blob = await getPicture(op.key);
            if (blob) {
              const gray = await isGray(blob);
              pictures.push({ ...op, data: blob, size: blob.size, gray, ...op.pixels });
            } else {
              ctx.fillStyle = "#f6f4f9";
              ctx.fillRect(op.x, op.y, op.w, op.h);
              setFont(10, 400);
              ctx.fillStyle = MUTED;
              ctx.fillText("Bilden är borttagen.", op.x + 10, op.y + 20, op.w - 20);
            }
          }
        }
        const drawn = await new Promise((r) => canvas.toBlob(r, "image/jpeg", 0.88));
        if (!drawn) throw new Error("the canvas could not be read");
        file.page({
          image: { data: drawn, size: drawn.size, width: canvas.width, height: canvas.height },
          pictures,
          texts: page.ops.filter((op) => op.type === "text"),
        });
      }
      progress(pages.length, pages.length);
      return new Blob(file.end(starts), { type: "application/pdf" });
    } finally {
      canvas.width = canvas.height = 0; // gives the memory back at once (Safari)
    }
  }

  globalThis.FeedbackReport = { wrap, pictureSize, layout, writer, create, PAGE };
})();
