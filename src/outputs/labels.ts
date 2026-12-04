import type { jsPDF } from "jspdf";
import { newPdf, type PdfFonts } from "./pdf";
import { code128, qrCode } from "./codes";

export interface Label {
  /** The code scanned back, e.g. a package number. */
  code: string;
  /** "Bale", "Roll"… */
  kind: string;
  title: string;
  facts: [string, string][];
}
export const LABEL_SIZES = {
  roll: { name: "Roll label, 100 × 60 mm", w: 100, h: 60, perPage: 1 },
  sheet: { name: "A4 sheet, 10 to a page", w: 95, h: 54, perPage: 10 },
} as const;
export type LabelSize = keyof typeof LABEL_SIZES;

export function drawLabel(doc: jsPDF, l: Label, x: number, y: number, w: number, h: number, from: string): void {
  const qr = qrCode(l.code);
  const q = 24;
  const cell = q / qr.length;
  doc.setDrawColor(190, 200, 214).setLineWidth(0.2).roundedRect(x, y, w, h, 2, 2, "S");
  doc.setTextColor(84, 98, 120).setFont("Figtree", "normal").setFontSize(7).text(from, x + 4, y + 5.6);
  doc.setTextColor(16, 27, 45).setFont("Figtree", "bold").setFontSize(16).text(l.code, x + 4, y + 13);
  doc.setFont("Figtree", "bold").setFontSize(8.6);
  const title = (doc.splitTextToSize(l.title, w - q - 12) as string[]).slice(0, 2);
  title.forEach((t, i) => doc.text(t, x + 4, y + 18.6 + i * 3.8));
  let fy = y + 18.6 + title.length * 3.8 + 1.2;
  doc.setFontSize(7.6);
  for (const [k, v] of l.facts.slice(0, 4)) {
    doc.setFont("Figtree", "normal").setTextColor(84, 98, 120).text(k, x + 4, fy);
    doc.setFont("Figtree", "bold").setTextColor(16, 27, 45).text(v, x + 22, fy);
    fy += 3.7;
  }
  doc.setFillColor(0, 0, 0);
  qr.forEach((row, r) =>
    row.forEach((on, c) => {
      if (on) doc.rect(x + w - q - 4 + c * cell, y + 4 + r * cell, cell + 0.02, cell + 0.02, "F");
    }),
  );
  doc.setFont("Figtree", "normal").setFontSize(7.4).setTextColor(84, 98, 120).text(l.kind, x + w - 4, y + 4 + q + 3.6, { align: "right" });
  const bars = code128(l.code);
  const bw = Math.min(w - 14, bars.width * 0.5);
  const unit = bw / bars.width;
  const bx = x + (w - bw) / 2;
  for (const [at, n] of bars.bars) doc.rect(bx + at * unit, y + h - 12.5, n * unit, 9.5, "F");
}

export function renderLabels(labels: Label[], size: LabelSize, fonts: PdfFonts, from: string): jsPDF {
  const s = LABEL_SIZES[size];
  if (size === "roll") {
    const doc = newPdf(fonts, { format: [s.w, s.h], orientation: "l" });
    labels.forEach((l, i) => {
      if (i > 0) doc.addPage([s.w, s.h], "l");
      drawLabel(doc, l, 1, 1, s.w - 2, s.h - 2, from);
    });
    return doc;
  }
  const doc = newPdf(fonts);
  labels.forEach((l, i) => {
    const n = i % s.perPage;
    if (i > 0 && n === 0) doc.addPage();
    drawLabel(doc, l, 9 + (n % 2) * (s.w + 2), 10 + Math.floor(n / 2) * (s.h + 2), s.w, s.h, from);
  });
  return doc;
}
