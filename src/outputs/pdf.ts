import { jsPDF } from "jspdf";
import autoTable, { type CellInput, type RowInput } from "jspdf-autotable";

/** Base64 of the two Figtree weights. The standard PDF fonts have no rupee sign. */
export interface PdfFonts {
  regular: string;
  bold: string;
}
export interface PdfParty {
  label: string;
  name: string;
  lines: string[];
}
export interface PdfTable {
  kind: "table";
  title?: string;
  head: string[];
  rows: string[][];
  foot?: string[];
  /** Column numbers set to the right. */
  right?: number[];
  widths?: Record<number, number>;
}
export interface PdfFacts {
  kind: "facts";
  title?: string;
  rows: [string, string][];
}
export interface PdfText {
  kind: "text";
  title?: string;
  lines: string[];
}
export interface PdfDrawing {
  kind: "drawing";
  title?: string;
  height: number;
  draw: (doc: jsPDF, x: number, y: number, w: number) => void;
}
export type PdfSection = PdfTable | PdfFacts | PdfText | PdfDrawing;

export interface PdfDoc {
  file: string;
  title: string;
  number: string;
  /** Printed beside the title, e.g. "Waiting for approval". */
  status?: string;
  from: { name: string; lines: string[] };
  parties: PdfParty[];
  meta: [string, string][];
  sections: PdfSection[];
  totals?: [string, string][];
  words?: string;
  sign?: string[];
  footer: string;
}

export const PAGE = { w: 210, h: 297, m: 14 };
const INK: [number, number, number] = [16, 27, 45];
const MUTED: [number, number, number] = [84, 98, 120];
const LINE: [number, number, number] = [214, 222, 233];
const WELL: [number, number, number] = [243, 246, 250];
const INNER = PAGE.w - PAGE.m * 2;
const BOTTOM = PAGE.h - 22;

export function newPdf(fonts: PdfFonts, opts: { format?: [number, number] | "a4"; orientation?: "p" | "l" } = {}): jsPDF {
  const doc = new jsPDF({ unit: "mm", format: opts.format ?? "a4", orientation: opts.orientation ?? "p", compress: true });
  doc.addFileToVFS("Figtree-400.ttf", fonts.regular);
  doc.addFileToVFS("Figtree-600.ttf", fonts.bold);
  doc.addFont("Figtree-400.ttf", "Figtree", "normal");
  doc.addFont("Figtree-600.ttf", "Figtree", "bold");
  doc.setFont("Figtree", "normal");
  doc.setTextColor(...INK);
  return doc;
}

export function renderPdf(spec: PdfDoc, fonts: PdfFonts): jsPDF {
  const doc = newPdf(fonts);
  doc.setProperties({ title: `${spec.title} ${spec.number}`.trim(), subject: spec.title, creator: spec.footer });
  let y = header(doc, spec);
  const space = (need: number) => {
    if (y + need <= BOTTOM) return;
    doc.addPage();
    y = PAGE.m + 4;
  };
  const heading = (t: string | undefined, next: number) => {
    if (!t) return;
    space(next + 8);
    doc.setFont("Figtree", "bold").setFontSize(10).setTextColor(...INK);
    doc.text(t, PAGE.m, y + 3);
    y += 6;
  };

  for (const s of spec.sections) {
    if (s.kind === "table") {
      heading(s.title, 20);
      const right = new Set(s.right ?? []);
      const cell = (content: string, i: number): CellInput => ({ content, styles: { halign: right.has(i) ? "right" : "left" } });
      const body: RowInput[] = s.rows.map((r) => r.map(cell));
      autoTable(doc, {
        startY: y,
        margin: { left: PAGE.m, right: PAGE.m, bottom: PAGE.h - BOTTOM, top: PAGE.m + 4 },
        head: [s.head.map(cell)],
        body,
        foot: s.foot ? [s.foot.map(cell)] : undefined,
        showFoot: "lastPage",
        theme: "plain",
        styles: { font: "Figtree", fontSize: 8.4, cellPadding: { top: 1.7, bottom: 1.7, left: 2, right: 2 }, textColor: INK, lineColor: LINE, lineWidth: { bottom: 0.2 } as never, valign: "top" },
        headStyles: { fontStyle: "bold", fillColor: WELL, textColor: MUTED, fontSize: 7.8 },
        footStyles: { fontStyle: "bold", lineWidth: 0 },
        columnStyles: Object.fromEntries(Object.entries(s.widths ?? {}).map(([i, w]) => [i, { cellWidth: w }])),
        rowPageBreak: "avoid",
      });
      y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 6;
    } else if (s.kind === "facts") {
      heading(s.title, 12);
      y = facts(doc, s.rows, y, 2, space) + 4;
    } else if (s.kind === "text") {
      heading(s.title, 8);
      doc.setFont("Figtree", "normal").setFontSize(8.6).setTextColor(...INK);
      for (const line of s.lines) {
        for (const part of doc.splitTextToSize(line, INNER) as string[]) {
          space(5);
          doc.text(part, PAGE.m, y + 2.6);
          y += 4.3;
        }
      }
      y += 4;
    } else {
      heading(s.title, s.height);
      space(s.height);
      s.draw(doc, PAGE.m, y, INNER);
      y += s.height + 6;
    }
  }

  if (spec.totals?.length) {
    space(spec.totals.length * 5.6 + 6);
    const x = PAGE.w - PAGE.m - 84;
    spec.totals.forEach(([label, value], i) => {
      const last = i === spec.totals!.length - 1;
      if (last) {
        doc.setFillColor(...WELL).rect(x, y - 0.8, 84, 7, "F");
      }
      doc.setFont("Figtree", last ? "bold" : "normal").setFontSize(last ? 10 : 9).setTextColor(...(last ? INK : MUTED));
      doc.text(label, x + 3, y + 3.8);
      doc.setTextColor(...INK).text(value, PAGE.w - PAGE.m - 3, y + 3.8, { align: "right" });
      y += last ? 8 : 5.6;
    });
    y += 2;
  }
  if (spec.words) {
    space(8);
    doc.setFont("Figtree", "normal").setFontSize(8.6).setTextColor(...MUTED);
    for (const part of doc.splitTextToSize(spec.words, INNER) as string[]) {
      doc.text(part, PAGE.m, y + 2.6);
      y += 4.3;
    }
    y += 3;
  }
  if (spec.sign?.length) {
    space(28);
    y += 14;
    const w = INNER / spec.sign.length;
    spec.sign.forEach((label, i) => {
      doc.setDrawColor(...LINE).setLineWidth(0.3).line(PAGE.m + i * w, y, PAGE.m + i * w + w - 10, y);
      doc.setFont("Figtree", "normal").setFontSize(8.2).setTextColor(...MUTED).text(label, PAGE.m + i * w, y + 4.4);
    });
  }
  footers(doc, spec);
  return doc;
}

function header(doc: jsPDF, spec: PdfDoc): number {
  doc.setFillColor(...INK).rect(0, 0, PAGE.w, 2.4, "F");
  let y = PAGE.m + 3;
  doc.setFont("Figtree", "bold").setFontSize(12).setTextColor(...INK).text(spec.from.name, PAGE.m, y);
  doc.setFont("Figtree", "normal").setFontSize(8).setTextColor(...MUTED);
  const left = spec.from.lines.flatMap((l) => doc.splitTextToSize(l, 100) as string[]);
  left.forEach((l, i) => doc.text(l, PAGE.m, y + 4.6 + i * 3.8));
  doc.setFont("Figtree", "bold").setFontSize(16).setTextColor(...INK).text(spec.title, PAGE.w - PAGE.m, y + 0.6, { align: "right" });
  doc.setFont("Figtree", "normal").setFontSize(10).setTextColor(...MUTED).text(spec.number, PAGE.w - PAGE.m, y + 6.2, { align: "right" });
  if (spec.status) doc.setFont("Figtree", "bold").setFontSize(8.6).setTextColor(...INK).text(spec.status, PAGE.w - PAGE.m, y + 11, { align: "right" });
  y += Math.max(13, 5 + left.length * 3.8) + 2;
  doc.setDrawColor(...LINE).setLineWidth(0.3).line(PAGE.m, y, PAGE.w - PAGE.m, y);
  y += 5;

  if (spec.parties.length) {
    const w = INNER / spec.parties.length;
    let tall = 0;
    spec.parties.forEach((p, i) => {
      const x = PAGE.m + i * w;
      doc.setFont("Figtree", "normal").setFontSize(7.8).setTextColor(...MUTED).text(p.label, x, y + 1);
      doc.setFont("Figtree", "bold").setFontSize(9.6).setTextColor(...INK);
      const name = doc.splitTextToSize(p.name, w - 6) as string[];
      name.forEach((l, k) => doc.text(l, x, y + 5.6 + k * 4.2));
      doc.setFont("Figtree", "normal").setFontSize(8.2).setTextColor(...MUTED);
      const lines = p.lines.filter(Boolean).flatMap((l) => doc.splitTextToSize(l, w - 6) as string[]);
      lines.forEach((l, k) => doc.text(l, x, y + 6 + name.length * 4.2 + k * 3.8));
      tall = Math.max(tall, 6 + name.length * 4.2 + lines.length * 3.8);
    });
    y += tall + 4;
  }
  if (spec.meta.length) y = facts(doc, spec.meta, y, 4) + 4;
  return y;
}

function facts(doc: jsPDF, rows: [string, string][], top: number, cols: number, space?: (need: number) => void): number {
  const w = INNER / cols;
  let y = top;
  for (let i = 0; i < rows.length; i += cols) {
    const part = rows.slice(i, i + cols);
    doc.setFont("Figtree", "bold").setFontSize(8.8);
    const wrapped = part.map(([, v]) => doc.splitTextToSize(v || "–", w - 5) as string[]);
    const tall = 4 + Math.max(...wrapped.map((x) => x.length)) * 4 + 2.4;
    space?.(tall);
    part.forEach(([label], k) => {
      const x = PAGE.m + k * w;
      doc.setFont("Figtree", "normal").setFontSize(7.8).setTextColor(...MUTED).text(label, x, y + 2);
      doc.setFont("Figtree", "bold").setFontSize(8.8).setTextColor(...INK);
      wrapped[k]!.forEach((l, n) => doc.text(l, x, y + 6.2 + n * 4));
    });
    y += tall;
  }
  return y;
}

function footers(doc: jsPDF, spec: PdfDoc): void {
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    doc.setDrawColor(...LINE).setLineWidth(0.3).line(PAGE.m, PAGE.h - 14, PAGE.w - PAGE.m, PAGE.h - 14);
    doc.setFont("Figtree", "normal").setFontSize(7.4).setTextColor(...MUTED);
    doc.text(spec.footer, PAGE.m, PAGE.h - 9.6);
    doc.text(`${spec.number ? `${spec.number} · ` : ""}Page ${p} of ${pages}`, PAGE.w - PAGE.m, PAGE.h - 9.6, { align: "right" });
  }
}

/* ---------- browser ---------- */
let cached: Promise<PdfFonts> | undefined;
async function fetchB64(url: string): Promise<string> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not load ${url}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
export function loadFonts(): Promise<PdfFonts> {
  cached ??= Promise.all([fetchB64("/fonts/Figtree-400.ttf"), fetchB64("/fonts/Figtree-600.ttf")])
    .then(([regular, bold]) => ({ regular, bold }))
    .catch((e: unknown) => {
      cached = undefined;
      throw e;
    });
  return cached;
}
