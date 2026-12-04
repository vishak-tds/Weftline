import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import writeXlsx from "write-excel-file/node";
import { readSheet } from "read-excel-file/node";
import { BinaryBitmap, Code128Reader, HybridBinarizer, QRCodeReader, RGBLuminanceSource } from "@zxing/library";
import { amountInWords } from "@/engine/words";
import { milli } from "@/engine/num";
import { findCode } from "@/domain/lookup";
import { buildWorld } from "@/seed/world";
import type { AppDb } from "@/domain/core";
import { paint } from "./codes";
import { contractDoc, gatePassDoc, grnDoc, orderDoc, poDoc, quoteDoc, techPackDoc, weaveDoc } from "./docs";
import { columnWidths, parseCsv, readCount, readMatrix, readPackages, sheetName, toCells } from "./excel";
import { renderLabels } from "./labels";
import { renderPdf, type PdfDoc, type PdfFonts } from "./pdf";

const font = (w: number) => readFileSync(`public/fonts/Figtree-${w}.ttf`).toString("base64");
const fonts: PdfFonts = { regular: font(400), bold: font(600) };
let db: AppDb;
beforeAll(async () => {
  db = (await buildWorld()) as unknown as AppDb;
}, 60_000);

async function textOf(bytes: ArrayBuffer): Promise<{ pages: number; text: string }> {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const pdf = await getDocument({ data: new Uint8Array(bytes) }).promise;
  let text = "";
  for (let p = 1; p <= pdf.numPages; p++) {
    const c = await (await pdf.getPage(p)).getTextContent();
    text += c.items.map((i) => ("str" in i ? i.str : "")).join(" ");
  }
  return { pages: pdf.numPages, text: text.replace(/\s+/g, " ") };
}
const open = (d: PdfDoc) => textOf(renderPdf(d, fonts).output("arraybuffer"));

describe("PDF documents open and say the right things", () => {
  const cases: [string, () => PdfDoc, () => string[]][] = [
    ["order", () => orderDoc(db, db.all("salesOrders").find((o) => o.buyerPo === "BW-27-10442")!.id), () => ["Order confirmation", "BW-27-10442", "only", "Page 1 of"]],
    ["quote", () => quoteDoc(db, db.all("quotes")[0]!.id), () => ["Quotation", db.all("quotes")[0]!.number]],
    ["purchase order", () => poDoc(db, db.all("purchaseOrders")[0]!.id), () => ["Purchase order", db.all("purchaseOrders")[0]!.number, "₹"]],
    ["goods receipt", () => grnDoc(db, db.all("grns")[0]!.id), () => ["Goods receipt", db.all("grns")[0]!.challan]],
    ["cotton contract", () => contractDoc(db, db.all("contracts")[0]!.id), () => ["Cotton contract", "candy"]],
    ["gate pass", () => gatePassDoc(db, db.all("gatePasses")[0]!.id), () => [db.all("gatePasses")[0]!.number]],
    ["tech pack", () => techPackDoc(db, db.all("techPacks")[0]!.id), () => ["Tech pack", "Bill of materials", "Sewing operations"]],
    ["peg plan", () => weaveDoc(db, db.all("designs").find((d) => d.weave)!.id), () => ["Peg plan", "Lift these shafts"]],
  ];
  it.each(cases)("%s", async (_name, make, want) => {
    const { pages, text } = await open(make());
    expect(pages).toBeGreaterThan(0);
    for (const w of want()) expect(text).toContain(w);
    expect(text).toContain("fictional company");
  });
});

describe("labels", () => {
  it.each(["code128", "qr"] as const)("%s reads back", (kind) => {
    for (const k of db.all("pkgs").slice(0, 12)) {
      const { width, height, luma } = paint(kind, k.code);
      const bitmap = new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(luma, width, height)));
      const reader = kind === "qr" ? new QRCodeReader() : new Code128Reader();
      expect(reader.decode(bitmap).getText()).toBe(k.code);
      expect(findCode(db, k.tenantId, k.code)?.id).toBe(k.id);
    }
  });
  it("a sheet of eleven takes two pages", async () => {
    const labels = db.all("pkgs").slice(0, 11).map((k) => ({ code: k.code, kind: k.kind, title: "Goods", facts: [["Net", "10 kg"]] as [string, string][] }));
    const { pages, text } = await textOf(renderLabels(labels, "sheet", fonts, "Demo").output("arraybuffer"));
    expect(pages).toBe(2);
    for (const l of labels) expect(text).toContain(l.code);
  });
});

describe("Excel", () => {
  const roundTrip = async (head: string[], rows: (string | number)[][]) => {
    const s = { name: "List", head, rows };
    const buf = await writeXlsx([{ data: toCells(s), sheet: sheetName(s.name), columns: columnWidths(s) }] as never).toBuffer();
    return (await readSheet(buf as never)) as never[][];
  };
  it("writes text that looks like a formula as text", async () => {
    expect(await roundTrip(["A", "B"], [["=1+1", 2.5]])).toEqual([["A", "B"], ["=1+1", 2.5]]);
  });
  it("reads a colour and size matrix", async () => {
    const rows = await roundTrip(["Colour", "S", "M"], [["W01 White", 10, 20], ["Nope", 1, 1]]);
    const got = readMatrix(rows, [{ id: "s1", code: "W01", name: "White" }], ["S", "M"]);
    expect(got.rows).toEqual([{ shadeId: "s1", size: "S", qty: milli(10) }, { shadeId: "s1", size: "M", qty: milli(20) }]);
    expect(got.errors).toHaveLength(1);
  });
  it("reads a bale list and a count sheet", async () => {
    const bales = readPackages(await roundTrip(["Bale", "Net kg", "Staple"], [["B1", 170.25, 29], ["B2", 0, 29]]));
    expect(bales.rows).toEqual([{ qty: 170_250, attrs: { Bale: "B1", Staple: 29 } }]);
    expect(bales.errors).toHaveLength(1);
    const count = readCount(await roundTrip(["Item", "Lot", "Book", "Counted", "Reason"], [["D-1", "L1", 5, 4.5, "Spill"], ["D-2", "L2", 5, "", ""]]));
    expect(count).toEqual({ rows: [{ item: "D-1", lot: "L1", counted: 4500, reason: "Spill" }], errors: [] });
  });
  it("reads a quoted CSV", () => expect(parseCsv('a,"b ""x"", y"\r\n1,2')).toEqual([["a", 'b "x", y'], ["1", "2"]]));
});

it("writes amounts in words", () => {
  expect(amountInWords(12_050_050, "INR")).toBe("Rupees one lakh twenty thousand five hundred and fifty paise only");
  expect(amountInWords(123_456_700, "USD")).toBe("US dollars one million two hundred thirty-four thousand five hundred sixty-seven only");
});
