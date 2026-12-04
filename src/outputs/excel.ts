import type { Milli } from "@/engine/num";
import { milli } from "@/engine/num";

/** Sheets go out and come back as plain rows, so the reading rules can be tested without a file. */
export type Cell = string | number | boolean | Date | null | undefined;
export interface Sheet {
  name: string;
  head: string[];
  rows: (string | number)[][];
  /** Column widths in characters. */
  widths?: number[];
}

/** Sheet names may not be longer than 31 letters or hold : \ / ? * [ ] */
export const sheetName = (s: string): string => s.replace(/[:\\/?*[\]]/g, "-").slice(0, 31) || "Sheet";

type OutCell = { value: string | number; type: StringConstructor | NumberConstructor; fontWeight?: "bold"; align?: "right" };
export function toCells(s: Sheet): OutCell[][] {
  const numeric = s.head.map((_, i) => s.rows.some((r) => typeof r[i] === "number"));
  return [
    s.head.map((h, i): OutCell => ({ value: h, type: String, fontWeight: "bold", ...(numeric[i] ? { align: "right" as const } : {}) })),
    ...s.rows.map((r) => r.map((v): OutCell => (typeof v === "number" ? { value: v, type: Number } : { value: v, type: String }))),
  ];
}
export const columnWidths = (s: Sheet): { width: number }[] => s.head.map((h, i) => ({ width: s.widths?.[i] ?? Math.min(48, Math.max(10, h.length + 2, ...s.rows.slice(0, 200).map((r) => String(r[i] ?? "").length + 2))) }));

export async function downloadXlsx(name: string, sheets: Sheet[]): Promise<void> {
  const { default: write } = await import("write-excel-file/browser");
  const { download } = await import("./csv");
  const blob = await write(sheets.map((s) => ({ data: toCells(s), sheet: sheetName(s.name), columns: columnWidths(s), stickyRowsCount: 1 })) as never).toBlob();
  download(`${name}.xlsx`, blob, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
}

/** First sheet of a workbook, or a CSV, as rows. */
export async function readRows(file: File): Promise<Cell[][]> {
  if (/\.csv$/i.test(file.name) || file.type === "text/csv") return parseCsv(await file.text());
  const { readSheet } = await import("read-excel-file/browser");
  return (await readSheet(file)) as Cell[][];
}
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const s = text.replace(/^﻿/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (cell !== "" || row.length) rows.push([...row, cell]);
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

/* ---------- reading ---------- */
export interface Parsed<X> {
  rows: X[];
  errors: string[];
}
const text = (c: Cell): string => (c === null || c === undefined ? "" : c instanceof Date ? c.toISOString().slice(0, 10) : String(c).trim());
/** A number typed as a number or as "1,234.5". Undefined when the cell is empty, NaN when it is not a number. */
const num = (c: Cell): number | undefined => {
  if (typeof c === "number") return c;
  const t = text(c).replace(/,/g, "");
  if (t === "" || t === "–" || t === "-") return undefined;
  return Number(t);
};
const key = (c: Cell): string => text(c).toLowerCase().replace(/[^a-z0-9]/g, "");
function columns(rows: Cell[][], want: Record<string, string[]>): { at: Record<string, number>; start: number } | undefined {
  for (let i = 0; i < Math.min(rows.length, 10); i++) {
    const heads = rows[i]!.map(key);
    const at: Record<string, number> = {};
    for (const [name, words] of Object.entries(want)) {
      const n = heads.findIndex((h) => words.includes(h));
      if (n >= 0) at[name] = n;
    }
    if (Object.keys(at).length === Object.keys(want).length) return { at, start: i + 1 };
  }
  return undefined;
}

/** A colour-by-size sheet: shades down the first column, sizes along the top. */
export function readMatrix(rows: Cell[][], shades: { id: string; code: string; name: string }[], sizes: string[]): Parsed<{ shadeId: string; size: string; qty: Milli }> {
  const errors: string[] = [];
  const out: { shadeId: string; size: string; qty: Milli }[] = [];
  const plain = sizes.length === 1 && sizes[0] === "";
  const headAt = rows.findIndex((r) => r.slice(1).some((c) => (plain ? ["quantity", "qty"].includes(key(c)) : sizes.some((s) => key(s) === key(c)))));
  if (headAt < 0) return { rows: [], errors: [plain ? "There is no Quantity column." : `The first row must hold the sizes: ${sizes.join(", ")}.`] };
  const head = rows[headAt]!;
  const cols = head.flatMap((c, i) => {
    if (i === 0) return [];
    const size = plain ? (["quantity", "qty"].includes(key(c)) ? "" : undefined) : sizes.find((s) => key(s) === key(c));
    return size === undefined ? [] : [{ i, size }];
  });
  for (const [n, r] of rows.entries()) {
    if (n <= headAt || !text(r[0])) continue;
    const label = text(r[0]);
    if (key(label) === "total") continue;
    const code = label.split(/\s/)[0]!.toLowerCase();
    const shade = shades.find((s) => s.code.toLowerCase() === code || s.name.toLowerCase() === label.toLowerCase() || s.code.toLowerCase() === label.toLowerCase());
    if (!shade && shades.length) {
      errors.push(`Row ${n + 1}: there is no shade "${label}".`);
      continue;
    }
    for (const c of cols) {
      const v = num(r[c.i]);
      if (v === undefined || v === 0) continue;
      if (!Number.isFinite(v) || v < 0) errors.push(`Row ${n + 1}${c.size ? `, size ${c.size}` : ""}: "${text(r[c.i])}" is not a quantity.`);
      else out.push({ shadeId: shade?.id ?? "", size: c.size, qty: milli(v) });
    }
  }
  if (out.length === 0 && errors.length === 0) errors.push("No quantities were found.");
  return { rows: out, errors };
}

/** A package list: one row per bale, roll or bag. Only the weight or length is a must. */
export function readPackages(rows: Cell[][]): Parsed<{ qty: Milli; attrs: Record<string, string | number> }> {
  const found = columns(rows, { qty: ["netkg", "net", "kg", "weight", "netweight", "quantity", "qty", "metres", "meters", "length", "m"] });
  if (!found) return { rows: [], errors: ["There is no column headed Net kg, Quantity or Metres."] };
  const head = rows[found.start - 1]!.map(text);
  const errors: string[] = [];
  const out: { qty: Milli; attrs: Record<string, string | number> }[] = [];
  for (let n = found.start; n < rows.length; n++) {
    const r = rows[n]!;
    if (r.every((c) => text(c) === "") || key(r[0]) === "total") continue;
    const v = num(r[found.at.qty!]);
    if (v === undefined || !Number.isFinite(v) || v <= 0) {
      errors.push(`Row ${n + 1}: "${text(r[found.at.qty!])}" is not a quantity.`);
      continue;
    }
    const attrs: Record<string, string | number> = {};
    head.forEach((h, i) => {
      if (i === found.at.qty || !h) return;
      const c = r[i];
      if (text(c) !== "") attrs[h] = typeof c === "number" ? c : text(c);
    });
    out.push({ qty: milli(v), attrs });
  }
  if (out.length === 0 && errors.length === 0) errors.push("No rows were found under the headings.");
  return { rows: out, errors };
}

/** A filled stock-count sheet. */
export function readCount(rows: Cell[][]): Parsed<{ item: string; lot: string; counted: Milli; reason: string }> {
  const found = columns(rows, { item: ["item", "itemcode"], lot: ["lot"], counted: ["counted", "count"] });
  if (!found) return { rows: [], errors: ["The sheet needs the columns Item, Lot and Counted. Start from the sheet this screen gives you."] };
  const why = rows[found.start - 1]!.findIndex((c) => ["reason", "why"].includes(key(c)));
  const errors: string[] = [];
  const out: { item: string; lot: string; counted: Milli; reason: string }[] = [];
  for (let n = found.start; n < rows.length; n++) {
    const r = rows[n]!;
    const item = text(r[found.at.item!]);
    if (!item) continue;
    const v = num(r[found.at.counted!]);
    if (v === undefined) continue;
    if (!Number.isFinite(v) || v < 0) errors.push(`Row ${n + 1}: "${text(r[found.at.counted!])}" is not a quantity.`);
    else out.push({ item, lot: text(r[found.at.lot!]), counted: milli(v), reason: why >= 0 ? text(r[why]) : "" });
  }
  if (out.length === 0 && errors.length === 0) errors.push("No counted quantities were found.");
  return { rows: out, errors };
}
