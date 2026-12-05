// SPDX-License-Identifier: AGPL-3.0-only
// SIE 4 (the Swedish standard for moving books between systems, P3.5
// decision 11): the PC8 code page (IBM 437), the line format (a #LABEL,
// fields separated by spaces, "quoted" strings with \" escapes, {object
// lists}), a writer for type 4 (vouchers, balances and the chart) and a
// strict reader. The reader ignores labels it does not know, as the
// standard asks, and reports every line it cannot read.

/** IBM code page 437, bytes 0x80–0xFF (SIE's "PC8"). */
const CP437_HIGH =
  "ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■ ";
const ENCODE = new Map([...CP437_HIGH].map((c, i) => [c, 0x80 + i]));

/** Text as PC8 bytes; characters PC8 lacks (ø, Ø, €, …) become "?". */
export function encodePc8(text: string): Buffer {
  const bytes: number[] = [];
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0x3f;
    if (code < 0x80) bytes.push(code);
    else bytes.push(ENCODE.get(char) ?? 0x3f);
  }
  return Buffer.from(bytes);
}

export function decodePc8(bytes: Uint8Array): string {
  let text = "";
  for (const byte of bytes) {
    text += byte < 0x80 ? String.fromCharCode(byte) : (CP437_HIGH[byte - 0x80] ?? "?");
  }
  return text;
}

// --- Writing ------------------------------------------------------------------------------

/** A field: quoted when it has spaces, quotes, braces or is empty. Control characters go. */
export function sieString(value: string): string {
  const clean = [...value].map((c) => (c < " " || c === "\u007f" ? " " : c)).join("");
  return `"${clean.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

export const sieDate = (iso: string) => iso.replaceAll("-", "");
export const sieAmount = (minor: number) => {
  const sign = minor < 0 ? "-" : "";
  const abs = Math.abs(minor);
  return `${sign}${Math.trunc(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
};

export type SieKind = "T" | "S" | "I" | "K";

export interface SieExport {
  program: { name: string; version: string };
  generatedOn: string;
  companyName: string;
  year: { startsOn: string; endsOn: string };
  currency: string;
  accounts: { number: string; name: string; kind: SieKind; sru: string | null }[];
  dimensions: { id: number; name: string }[];
  objects: { dimension: number; code: string; name: string }[];
  opening: { account: string; amountMinor: number }[];
  closing: { account: string; amountMinor: number }[];
  result: { account: string; amountMinor: number }[];
  vouchers: {
    series: string;
    number: number;
    date: string;
    text: string;
    registeredOn: string;
    lines: {
      account: string;
      objects: [number, string][];
      amountMinor: number;
      text: string | null;
    }[];
  }[];
}

/** A SIE 4 file (type 4E: vouchers included), as text before PC8 encoding. */
export function writeSie(file: SieExport): string {
  const out: string[] = [
    "#FLAGGA 0",
    "#FORMAT PC8",
    "#SIETYP 4",
    `#PROGRAM ${sieString(file.program.name)} ${sieString(file.program.version)}`,
    `#GEN ${sieDate(file.generatedOn)}`,
    `#FNAMN ${sieString(file.companyName)}`,
    `#RAR 0 ${sieDate(file.year.startsOn)} ${sieDate(file.year.endsOn)}`,
    `#VALUTA ${file.currency}`,
  ];
  for (const a of file.accounts) {
    out.push(`#KONTO ${a.number} ${sieString(a.name)}`, `#KTYP ${a.number} ${a.kind}`);
    if (a.sru) out.push(`#SRU ${a.number} ${a.sru}`);
  }
  for (const d of file.dimensions) out.push(`#DIM ${d.id} ${sieString(d.name)}`);
  for (const o of file.objects) {
    out.push(`#OBJEKT ${o.dimension} ${sieString(o.code)} ${sieString(o.name)}`);
  }
  for (const b of file.opening) out.push(`#IB 0 ${b.account} ${sieAmount(b.amountMinor)}`);
  for (const b of file.closing) out.push(`#UB 0 ${b.account} ${sieAmount(b.amountMinor)}`);
  for (const b of file.result) out.push(`#RES 0 ${b.account} ${sieAmount(b.amountMinor)}`);
  for (const v of file.vouchers) {
    out.push(
      `#VER ${v.series} ${v.number} ${sieDate(v.date)} ${sieString(v.text)} ${sieDate(v.registeredOn)}`,
      "{",
    );
    for (const l of v.lines) {
      const objects = l.objects.map(([d, code]) => `${d} ${sieString(code)}`).join(" ");
      out.push(
        `   #TRANS ${l.account} {${objects}} ${sieAmount(l.amountMinor)}` +
          (l.text ? ` "" ${sieString(l.text)}` : ""),
      );
    }
    out.push("}");
  }
  return out.join("\r\n") + "\r\n";
}

// --- Reading ------------------------------------------------------------------------------

export interface SieIssue {
  line: number;
  code: string;
}

export interface SieFile {
  format: string | null;
  sieType: string | null;
  program: string | null;
  companyName: string | null;
  /** #RAR 0: the file's current year. */
  year: { startsOn: string; endsOn: string } | null;
  currency: string | null;
  accounts: Map<string, { name: string; kind: SieKind | null; sru: string | null }>;
  dimensions: Map<number, string>;
  objects: { dimension: number; code: string; name: string }[];
  /** #IB 0 (balances at the start of the current year). */
  opening: { account: string; amountMinor: number; line: number }[];
  vouchers: SieVoucher[];
  issues: SieIssue[];
}

export interface SieVoucher {
  line: number;
  series: string;
  number: number | null;
  date: string;
  text: string;
  lines: {
    account: string;
    objects: [number, string][];
    amountMinor: number;
    text: string | null;
  }[];
}

/** One line's fields: words, "strings" and {object lists} (kept with their braces). */
export function tokenize(line: string): string[] | null {
  const tokens: string[] = [];
  let i = 0;
  while (i < line.length) {
    const c = line[i];
    if (c === " " || c === "\t") {
      i += 1;
      continue;
    }
    if (c === '"') {
      let value = "";
      i += 1;
      for (;;) {
        if (i >= line.length) return null;
        const d = line[i];
        if (d === "\\" && i + 1 < line.length) {
          value += line[i + 1];
          i += 2;
        } else if (d === '"') {
          i += 1;
          break;
        } else {
          value += d;
          i += 1;
        }
      }
      tokens.push(value);
      continue;
    }
    if (c === "{") {
      const end = line.indexOf("}", i);
      if (end < 0) return null;
      tokens.push(line.slice(i, end + 1));
      i = end + 1;
      continue;
    }
    let word = "";
    while (i < line.length && line[i] !== " " && line[i] !== "\t") {
      word += line[i];
      i += 1;
    }
    tokens.push(word);
  }
  return tokens;
}

function parseDate(value: string | undefined): string | null {
  if (!value || !/^\d{8}$/.test(value)) return null;
  const iso = `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`;
  const d = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso ? null : iso;
}

function parseAmount(value: string | undefined): number | null {
  if (!value || !/^-?\d{1,13}(\.\d{1,2})?$/.test(value)) return null;
  const negative = value.startsWith("-");
  const [whole = "0", fraction = ""] = value.replace("-", "").split(".");
  const minor = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return negative ? -minor : minor;
}

function parseObjects(value: string | undefined): [number, string][] | null {
  if (value === undefined) return [];
  if (!value.startsWith("{") || !value.endsWith("}")) return null;
  const inner = tokenize(value.slice(1, -1));
  if (!inner || inner.length % 2 !== 0) return null;
  const pairs: [number, string][] = [];
  for (let i = 0; i < inner.length; i += 2) {
    const dim = Number(inner[i]);
    if (!Number.isInteger(dim) || dim < 1) return null;
    pairs.push([dim, inner[i + 1] ?? ""]);
  }
  return pairs;
}

const ACCOUNT = /^[0-9]{1,10}$/;
const MAX_ISSUES = 100;

/** Reads a SIE file (already decoded from PC8). */
export function readSie(text: string): SieFile {
  const file: SieFile = {
    format: null,
    sieType: null,
    program: null,
    companyName: null,
    year: null,
    currency: null,
    accounts: new Map(),
    dimensions: new Map(),
    objects: [],
    opening: [],
    vouchers: [],
    issues: [],
  };
  const issue = (line: number, code: string) => {
    if (file.issues.length < MAX_ISSUES) file.issues.push({ line, code });
  };
  const account = (n: string) => {
    let a = file.accounts.get(n);
    if (!a) {
      a = { name: n, kind: null, sru: null };
      file.accounts.set(n, a);
    }
    return a;
  };
  const lines = text.split(/\r?\n/);
  let voucher: SieVoucher | null = null;
  let inBlock = false;
  lines.forEach((raw, index) => {
    const no = index + 1;
    const line = raw.trim();
    if (line === "") return;
    if (line === "{") {
      if (!voucher || inBlock) issue(no, "sie_unexpected_brace");
      inBlock = true;
      return;
    }
    if (line === "}") {
      if (!inBlock) issue(no, "sie_unexpected_brace");
      inBlock = false;
      voucher = null;
      return;
    }
    if (!line.startsWith("#")) {
      issue(no, "sie_invalid_line");
      return;
    }
    const tokens = tokenize(line);
    if (!tokens) {
      issue(no, "sie_invalid_line");
      return;
    }
    const [label = "", ...f] = tokens;
    if (inBlock && label !== "#TRANS" && label !== "#RTRANS" && label !== "#BTRANS") {
      issue(no, "sie_invalid_line");
      return;
    }
    switch (label) {
      case "#FORMAT":
        file.format = f[0] ?? null;
        break;
      case "#SIETYP":
        file.sieType = f[0] ?? null;
        break;
      case "#PROGRAM":
        file.program = f[0] ?? null;
        break;
      case "#FNAMN":
        file.companyName = f[0] ?? null;
        break;
      case "#VALUTA":
        if (!/^[A-Z]{3}$/.test(f[0] ?? "")) issue(no, "sie_invalid_currency");
        else file.currency = f[0] ?? null;
        break;
      case "#RAR": {
        if (f[0] !== "0") break;
        const startsOn = parseDate(f[1]);
        const endsOn = parseDate(f[2]);
        if (!startsOn || !endsOn || startsOn > endsOn) issue(no, "sie_invalid_date");
        else file.year = { startsOn, endsOn };
        break;
      }
      case "#KONTO": {
        const n = f[0] ?? "";
        const name = (f[1] ?? "").trim();
        if (!ACCOUNT.test(n)) issue(no, "sie_invalid_account");
        else if (!name || name.length > 100) issue(no, "sie_invalid_name");
        else account(n).name = name;
        break;
      }
      case "#KTYP": {
        const n = f[0] ?? "";
        const kind = f[1];
        if (!ACCOUNT.test(n)) issue(no, "sie_invalid_account");
        else if (kind !== "T" && kind !== "S" && kind !== "I" && kind !== "K") {
          issue(no, "sie_invalid_kind");
        } else account(n).kind = kind;
        break;
      }
      case "#SRU": {
        const n = f[0] ?? "";
        if (!ACCOUNT.test(n) || !/^[0-9]{1,10}$/.test(f[1] ?? "")) issue(no, "sie_invalid_account");
        else account(n).sru = f[1] ?? null;
        break;
      }
      case "#DIM": {
        const id = Number(f[0]);
        if (!Number.isInteger(id) || id < 1 || !(f[1] ?? "").trim()) issue(no, "sie_invalid_line");
        else file.dimensions.set(id, (f[1] ?? "").trim());
        break;
      }
      case "#OBJEKT": {
        const dimension = Number(f[0]);
        const code = f[1] ?? "";
        const name = (f[2] ?? "").trim();
        if (!Number.isInteger(dimension) || !code || !name) issue(no, "sie_invalid_line");
        else file.objects.push({ dimension, code, name });
        break;
      }
      case "#IB": {
        if (f[0] !== "0") break;
        const amountMinor = parseAmount(f[2]);
        if (!ACCOUNT.test(f[1] ?? "")) issue(no, "sie_invalid_account");
        else if (amountMinor === null) issue(no, "sie_invalid_amount");
        else file.opening.push({ account: f[1] ?? "", amountMinor, line: no });
        break;
      }
      case "#VER": {
        const date = parseDate(f[2]);
        const series = f[0] ?? "";
        const number = f[1] ? Number(f[1]) : null;
        if (!date) issue(no, "sie_invalid_date");
        else if (!/^[A-Z0-9]{1,4}$/.test(series)) issue(no, "sie_invalid_series");
        else if (number !== null && (!Number.isInteger(number) || number < 1)) {
          issue(no, "sie_invalid_line");
        } else {
          voucher = { line: no, series, number, date, text: (f[3] ?? "").trim(), lines: [] };
          file.vouchers.push(voucher);
          return;
        }
        voucher = null;
        break;
      }
      case "#TRANS": {
        if (!inBlock) {
          issue(no, "sie_invalid_line");
          break;
        }
        if (!voucher) break; // the #VER was refused already
        const amountMinor = parseAmount(f[2]);
        const objects = parseObjects(f[1]);
        if (!ACCOUNT.test(f[0] ?? "")) issue(no, "sie_invalid_account");
        else if (amountMinor === null) issue(no, "sie_invalid_amount");
        else if (!objects) issue(no, "sie_invalid_line");
        else {
          const text = (f[4] ?? "").trim();
          voucher.lines.push({
            account: f[0] ?? "",
            objects,
            amountMinor,
            text: text ? text.slice(0, 200) : null,
          });
        }
        break;
      }
      // Corrections after the fact: a #RTRANS is followed by the same #TRANS,
      // a #BTRANS was removed. Both are read as their #TRANS lines say.
      case "#RTRANS":
      case "#BTRANS":
        break;
      default:
        break;
    }
  });
  if (inBlock) issue(lines.length, "sie_unexpected_brace");
  return file;
}
