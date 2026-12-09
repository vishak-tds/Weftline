import type { jsPDF } from "jspdf";
import { BRAND } from "@/config/brand";
import { fmtDay, fmtMonth } from "@/engine/dates";
import { fmtMoney, fmtPct, fmtQty } from "@/engine/num";
import { amountInWords } from "@/engine/words";
import { must, type R } from "@/domain/core";
import { fmtCur, lineAmount } from "@/domain/money";
import { lineValue, matrixOf, orderQty, orderValue, quoteValue } from "@/domain/sales/queries";
import { candyToKg, contractValue, poGoods, poValue } from "@/domain/procurement/queries";
import { colourRuns, drawdown, faceColour, floats, fullRepeat, warpFace } from "@/domain/pd/weave";
import type { Entity, Party, Unit, Weave } from "@/domain/schema";
import type { PdfDoc, PdfSection } from "./pdf";

/** What each document says. Drawing is in pdf.ts, so the words can be tested without a page. */
export const FOOT = `Made with ${BRAND.product}. Demonstration document for a fictional company.`;
const qty = (n: number, uom: string): string => `${fmtQty(n, uom === "pcs" ? 0 : 2)} ${uom}`;
export const company = (e: Entity, u?: Unit): PdfDoc["from"] => ({ name: e.name, lines: [u ? `${u.name}, ${u.city}, ${u.state}` : e.address, [u?.gstin ? `GSTIN ${u.gstin}` : "", `PAN ${e.pan}`, `CIN ${e.cin}`].filter(Boolean).join(" · ")] });
const partyLines = (p: Party): string[] => [[p.city, p.state, p.country].filter((x, i, a) => x && a.indexOf(x) === i).join(", "), p.contact, p.gstin ? `GSTIN ${p.gstin}` : "", p.email];
export const person = (r: R, id: string): string => r.get("users", id)?.name ?? "System";
const term = (r: R, id: string): string => r.get("payTerms", id)?.name ?? "";
const itemName = (r: R, id: string): string => {
  const i = must(r, "items", id);
  return `${i.code} · ${i.name}`;
};

export function quoteDoc(r: R, id: string): PdfDoc {
  const q = must(r, "quotes", id);
  const p = must(r, "parties", q.partyId);
  const total = quoteValue(q);
  return {
    file: `Quote ${q.number.replaceAll("/", "-")}`,
    title: "Quotation",
    number: q.revision > 0 ? `${q.number}, revision ${q.revision}` : q.number,
    status: q.status === "draft" ? "Draft" : q.status === "waiting" ? "Waiting for approval" : undefined,
    from: company(must(r, "entities", q.entityId)),
    parties: [{ label: "For", name: p.name, lines: partyLines(p) }],
    meta: [
      ["Date", fmtDay(q.date)],
      ["Valid till", fmtDay(q.validTill)],
      ["Payment", term(r, q.payTermId)],
      ["Delivery", q.incoterm],
    ],
    sections: [
      {
        kind: "table",
        head: ["#", "Goods", "Quantity", "Rate", "Amount"],
        right: [2, 3, 4],
        widths: { 0: 9, 2: 32, 3: 32, 4: 36 },
        rows: q.lines.map((l, i) => {
          const it = must(r, "items", l.itemId);
          return [String(i + 1), l.note ? `${it.name}\n${l.note}` : it.name, qty(l.qty, it.uom), `${fmtCur(l.rate, q.currency)} / ${it.uom}`, fmtCur(lineAmount(l.qty, l.rate), q.currency)];
        }),
      },
      { kind: "text", title: "Terms", lines: [...(q.note ? [q.note] : []), "Prices do not include taxes, which are added as they apply on the day of supply.", "Quantity may vary by 5% more or less."] },
    ],
    totals: [["Total", fmtCur(total, q.currency)]],
    words: amountInWords(total, q.currency),
    sign: [`Prepared by ${person(r, q.by)}`, "For the company"],
    footer: FOOT,
  };
}

export function orderDoc(r: R, id: string): PdfDoc {
  const o = must(r, "salesOrders", id);
  const p = must(r, "parties", o.partyId);
  const total = orderValue(o);
  const uom = must(r, "items", o.lines[0]!.itemId).uom;
  const sections: PdfSection[] = o.lines.map((l, i) => {
    const it = must(r, "items", l.itemId);
    const m = matrixOf(r, l);
    const plain = m.sizes.length === 1 && m.sizes[0] === "";
    return {
      kind: "table",
      title: `${i + 1}. ${it.code} · ${it.name}`,
      head: ["Colour", ...(plain ? ["Quantity"] : m.sizes), ...(plain ? [] : ["Total"]), "Rate", "Amount"],
      right: Array.from({ length: m.sizes.length + (plain ? 0 : 1) + 2 }, (_, k) => k + 1),
      rows: m.rows.map((row) => [
        row.shade ? `${row.shade.code} ${row.shade.name}` : "Not dyed",
        ...(plain ? [qty(row.total, it.uom)] : [...row.cells.map((c) => (c ? fmtQty(c) : "–")), qty(row.total, it.uom)]),
        fmtCur(l.rate, o.currency),
        fmtCur(lineAmount(row.total, l.rate), o.currency),
      ]),
      foot: ["Total", ...(plain ? [qty(m.total, it.uom)] : [...m.bySize.map((c) => fmtQty(c)), qty(m.total, it.uom)]), "", fmtCur(lineValue(l), o.currency)],
    };
  });
  return {
    file: `Order ${o.number.replaceAll("/", "-")}`,
    title: "Order confirmation",
    number: o.revision > 0 ? `${o.number}, revision ${o.revision}` : o.number,
    status: o.status === "draft" ? "Draft" : o.status === "waiting" ? "Waiting for approval" : o.status === "cancelled" ? "Cancelled" : undefined,
    from: company(must(r, "entities", o.entityId)),
    parties: [
      { label: "Buyer", name: p.name, lines: partyLines(p) },
      { label: "Goods go to", name: o.destination || p.city, lines: [o.incoterm] },
    ],
    meta: [
      ["Buyer's order", o.buyerPo],
      ["Order date", fmtDay(o.date)],
      ["Ship by", fmtDay(o.shipDate)],
      ["Payment", term(r, o.payTermId)],
    ],
    sections: [...sections, { kind: "text", title: "Terms", lines: [...(o.note ? [o.note] : []), "Taxes and duties are added as they apply on the day of supply.", "Shade as per the approved lab dip. Quantity may vary by 5% more or less."] }],
    totals: [
      ["Quantity", qty(orderQty(o), uom)],
      ["Order value", fmtCur(total, o.currency)],
    ],
    words: amountInWords(total, o.currency),
    sign: ["For the company", "Accepted by the buyer"],
    footer: FOOT,
  };
}

export function poDoc(r: R, id: string): PdfDoc {
  const o = must(r, "purchaseOrders", id);
  const p = must(r, "parties", o.partyId);
  const u = must(r, "units", o.unitId);
  const contract = o.contractId ? r.get("contracts", o.contractId) : undefined;
  const total = poValue(o);
  return {
    file: `PO ${o.number.replaceAll("/", "-")}`,
    title: "Purchase order",
    number: o.number,
    status: o.status === "waiting" ? "Waiting for approval, not valid yet" : o.status === "cancelled" || o.status === "rejected" ? "Not valid" : undefined,
    from: company(must(r, "entities", o.entityId)),
    parties: [
      { label: "Supplier", name: p.name, lines: partyLines(p) },
      { label: "Deliver to", name: u.name, lines: [`${u.city}, ${u.state}`, u.gstin ? `GSTIN ${u.gstin}` : ""] },
    ],
    meta: [
      ["Date", fmtDay(o.date)],
      ["Deliver by", fmtDay(o.dueOn)],
      ["Payment", term(r, o.payTermId)],
      ["Reference", contract ? `Contract ${contract.number}` : o.orderId ? `Sales order ${r.get("salesOrders", o.orderId)?.number ?? ""}` : "Stock"],
    ],
    sections: [
      {
        kind: "table",
        head: ["#", "Goods", "Quantity", "Rate", "Amount"],
        right: [2, 3, 4],
        widths: { 0: 9, 2: 32, 3: 32, 4: 36 },
        rows: o.lines.map((l, i) => {
          const it = must(r, "items", l.itemId);
          return [String(i + 1), `${it.code} · ${it.name}`, qty(l.qty, it.uom), `${fmtCur(l.rate, o.currency)} / ${it.uom}`, fmtCur(lineAmount(l.qty, l.rate), o.currency)];
        }),
      },
      {
        kind: "text",
        title: "Terms",
        lines: [
          ...(o.note ? [o.note] : []),
          "Write this order number on every challan and invoice.",
          "Up to 5% over the ordered quantity is accepted. Goods that fail inspection go back at the supplier's cost.",
          "Taxes are added as they apply on the day of supply.",
        ],
      },
    ],
    totals: [
      ["Goods", fmtCur(poGoods(o), o.currency)],
      ["Freight", fmtCur(o.freight, o.currency)],
      ["Total", fmtCur(total, o.currency)],
    ],
    words: amountInWords(total, o.currency),
    sign: [`Prepared by ${person(r, o.by)}`, "Authorised signatory"],
    footer: FOOT,
  };
}

export function contractDoc(r: R, id: string): PdfDoc {
  const c = must(r, "contracts", id);
  const p = must(r, "parties", c.partyId);
  return {
    file: `Cotton contract ${c.number.replaceAll("/", "-")}`,
    title: "Cotton contract",
    number: c.number,
    status: c.status === "waiting" ? "Waiting for approval, not valid yet" : c.status === "rejected" || c.status === "cancelled" ? "Not valid" : undefined,
    from: company(must(r, "entities", c.entityId), must(r, "units", c.unitId)),
    parties: [{ label: "Seller", name: p.name, lines: partyLines(p) }],
    meta: [
      ["Date", fmtDay(c.date)],
      ["Variety", itemName(r, c.itemId)],
      ["Station", c.station],
      ["Crop", c.cropYear],
    ],
    sections: [
      {
        kind: "facts",
        title: "Quantity and price",
        rows: [
          ["Bales", fmtQty(c.bales * 1000)],
          ["Weight", qty(c.qty, "kg")],
          ["Rate per candy of 355.62 kg", fmtMoney(c.candyRate)],
          ["Rate per kg", fmtMoney(candyToKg(c.candyRate))],
          ["Contract value", fmtMoney(contractValue(c))],
          ["Payment", term(r, c.payTermId)],
        ],
      },
      {
        kind: "facts",
        title: "Quality limits",
        rows: [
          ["Staple, at least", `${c.spec.staple} mm`],
          ["Strength, at least", `${c.spec.strength} g/tex`],
          ["Micronaire", `${c.spec.micMin} to ${c.spec.micMax}`],
          ["Trash, at most", `${c.spec.trash}%`],
          ["Moisture, at most", `${c.spec.moisture}%`],
        ],
      },
      { kind: "table", title: "Deliveries", head: ["Month", "Bales"], right: [1], rows: c.deliveries.map((d) => [fmtMonth(d.month), String(d.bales)]) },
      { kind: "text", title: "Terms", lines: ["Trash and moisture above the limit come off the weight paid for, kilogram for kilogram.", "Bales outside the staple, strength or micronaire limits may be refused.", "Taxes are added as they apply on the day of supply."] },
    ],
    sign: ["For the buyer", "For the seller"],
    footer: FOOT,
  };
}

export function grnDoc(r: R, id: string): PdfDoc {
  const g = must(r, "grns", id);
  const p = must(r, "parties", g.partyId);
  const po = must(r, "purchaseOrders", g.poId);
  const gate = r.get("gateEntries", g.gateId);
  const v = r.get("vouchers", g.voucherId);
  return {
    file: `GRN ${g.number.replaceAll("/", "-")}`,
    title: "Goods receipt",
    number: g.number,
    status: g.status === "cancelled" ? "Cancelled" : undefined,
    from: company(must(r, "entities", g.entityId), must(r, "units", g.unitId)),
    parties: [
      { label: "Supplier", name: p.name, lines: partyLines(p) },
      { label: "Put in", name: must(r, "locations", g.locationId).name, lines: [must(r, "units", g.unitId).name] },
    ],
    meta: [
      ["Date", fmtDay(g.date)],
      ["Purchase order", po.number],
      ["Challan", g.challan],
      ["Gate entry", gate ? `${gate.number}, ${gate.vehicle}` : ""],
    ],
    sections: [
      {
        kind: "table",
        head: ["Goods", "Lot", "Received", "Rejected", "Accepted", "Value"],
        right: [2, 3, 4, 5],
        rows: g.lines.map((l) => {
          const it = must(r, "items", l.itemId);
          return [`${it.code} · ${it.name}${l.reason ? `\nRejected: ${l.reason}` : ""}`, r.get("lots", l.lotId)?.code ?? "", qty(l.qty, it.uom), l.rejected ? qty(l.rejected, it.uom) : "–", qty(l.qty - l.rejected, it.uom), fmtMoney(l.value)];
        }),
        foot: ["Total", "", "", "", "", fmtMoney(g.lines.reduce((a, l) => a + l.value, 0))],
      },
      { kind: "text", lines: [v ? `Posted in the books as ${v.number}. The value includes the order's freight.` : "Nothing was accepted, so nothing was posted in the books.", "Rejected goods stay the supplier's until they are returned."] },
    ],
    sign: ["Stores", "Quality", "Gate"],
    footer: FOOT,
  };
}

export function gatePassDoc(r: R, id: string): PdfDoc {
  const g = must(r, "gatePasses", id);
  const p = must(r, "parties", g.partyId);
  return {
    file: `Gate pass ${g.number.replaceAll("/", "-")}`,
    title: g.returnable ? "Returnable gate pass" : "Gate pass",
    number: g.number,
    from: company(must(r, "entities", g.entityId), must(r, "units", g.unitId)),
    parties: [{ label: "To", name: p.name, lines: partyLines(p) }],
    meta: [
      ["Date", fmtDay(g.date)],
      ["Purpose", g.purpose],
      ["Vehicle", g.vehicle],
      ["Due back", g.returnable ? fmtDay(g.backBy) : "Not returnable"],
    ],
    sections: [{ kind: "table", head: ["#", "Goods", "Quantity", "Came back"], right: [2, 3], widths: { 0: 9 }, rows: g.lines.map((l, i) => [String(i + 1), l.what, qty(l.qty, l.uom), g.returnable ? qty(l.returned, l.uom) : "–"]) }],
    sign: ["Issued by", "Carried by", "Gate security"],
    footer: FOOT,
  };
}

export function techPackDoc(r: R, id: string): PdfDoc {
  const t = must(r, "techPacks", id);
  const style = must(r, "items", t.itemId);
  const buyer = t.partyId ? r.get("parties", t.partyId) : undefined;
  const sizes = [...new Set(t.measures.flatMap((m) => Object.keys(m.bySize)))];
  const smv = t.ops.reduce((a, o) => a + o.smv, 0);
  return {
    file: `Tech pack ${style.code} v${t.version}`,
    title: "Tech pack",
    number: `${style.code}, version ${t.version}`,
    status: t.status === "draft" ? "Draft, not for production" : undefined,
    from: { name: BRAND.group, lines: ["Product development"] },
    parties: [{ label: "Style", name: style.name, lines: [buyer ? `For ${buyer.name}` : "House style"] }],
    meta: [
      ["Issued", t.issuedOn ? fmtDay(t.issuedOn) : "Not yet"],
      ["Prepared by", person(r, t.by)],
      ["Sizes", sizes.join(", ")],
      ["Sewing time", `${fmtQty(smv, 2)} min`],
    ],
    sections: [
      {
        kind: "table",
        title: "Bill of materials, per piece",
        head: ["Material", "Where used", "Quantity", "Wastage"],
        right: [2, 3],
        rows: t.bom.map((b) => {
          const it = must(r, "items", b.itemId);
          return [`${it.code} · ${it.name}`, b.placement, `${fmtQty(b.perPc, 3)} ${it.uom}`, fmtPct(b.wastageBp)];
        }),
      },
      { kind: "table", title: "Finished measurements, cm", head: ["Point", "Tolerance", ...sizes], right: sizes.map((_, i) => i + 2).concat(1), rows: t.measures.map((m) => [m.point, `± ${(m.tol / 10).toFixed(1)}`, ...sizes.map((s) => (m.bySize[s] ? (m.bySize[s] / 10).toFixed(1) : "–"))]) },
      { kind: "table", title: "Sewing operations", head: ["#", "Operation", "Stitch", "Stitches per inch", "Minutes"], right: [3, 4], widths: { 0: 9 }, rows: t.ops.map((o, i) => [String(i + 1), o.name, o.stitch, o.spi ? String(o.spi) : "–", fmtQty(o.smv, 2)]), foot: ["", "Total", "", "", fmtQty(smv, 2)] },
      { kind: "facts", title: "Wash and packing", rows: [["Wash care", t.wash], ["Packing", t.packing]] },
    ],
    sign: ["Merchandiser", "Technical", "Production"],
    footer: FOOT,
  };
}

/** Draws the point paper: threading on top, weave below it, peg plan at the side, cloth simulation beneath. */
export function drawWeave(doc: jsPDF, w: Weave, x: number, y: number, width: number): void {
  const ends = w.threading.length;
  const picks = w.peg.length;
  const gap = 3;
  const cell = Math.min(5, (width - gap) / (ends + w.shafts), 100 / (picks + w.shafts));
  const box = (cx: number, cy: number, on: boolean) => {
    doc.setDrawColor(190, 200, 214).setLineWidth(0.1);
    if (on) doc.setFillColor(16, 27, 45).rect(cx, cy, cell, cell, "FD");
    else doc.rect(cx, cy, cell, cell, "S");
  };
  for (let s = 0; s < w.shafts; s++) for (let e = 0; e < ends; e++) box(x + e * cell, y + (w.shafts - 1 - s) * cell, w.threading[e] === s);
  const top = y + w.shafts * cell + gap;
  const d = drawdown(w);
  for (let p = 0; p < picks; p++) {
    const cy = top + (picks - 1 - p) * cell;
    for (let e = 0; e < ends; e++) box(x + e * cell, cy, d[p]![e]!);
    for (let s = 0; s < w.shafts; s++) box(x + ends * cell + gap + s * cell, cy, w.peg[p]![s] === "1");
  }
}
export function weaveDoc(r: R, id: string): PdfDoc {
  const d = must(r, "designs", id);
  const w = d.weave!;
  const f = floats(w);
  const full = fullRepeat(w);
  const runs = (cs: string[]) => colourRuns(cs).map(([hex, n]) => `${n} ${hex}`).join(", ");
  return {
    file: `Peg plan ${d.code}`,
    title: "Peg plan",
    number: d.code,
    from: { name: BRAND.group, lines: ["Design studio"] },
    parties: [{ label: "Design", name: d.name, lines: [d.partyId ? `For ${must(r, "parties", d.partyId).name}` : "House design", d.season] }],
    meta: [
      ["Shafts", String(w.shafts)],
      ["Weave repeat", `${w.threading.length} ends × ${w.peg.length} picks`],
      ["Colour repeat", `${full.ends} ends × ${full.picks} picks`],
      ["Longest float", `warp ${f.warp}, weft ${f.weft}`],
    ],
    sections: [
      { kind: "drawing", title: "Threading, weave and peg plan (first pick at the bottom, first end at the left)", height: 110, draw: (doc, x, y, width) => drawWeave(doc, w, x, y, width) },
      {
        kind: "drawing",
        title: "Cloth face",
        height: 46,
        draw: (doc, x, y, width) => {
          const cell = 1;
          for (let p = 0; p < 44; p++)
            for (let e = 0; e < Math.min(width, 180) / cell; e++) {
              const hex = faceColour(w, p, e);
              doc.setFillColor(hex).rect(x + e * cell, y + (43 - p) * cell, cell + 0.03, cell + 0.03, "F");
            }
        },
      },
      { kind: "table", head: ["Pick", "Lift these shafts", "Weft colour"], rows: w.peg.map((row, p) => [String(p + 1), [...row].map((c, s) => (c === "1" ? s + 1 : 0)).filter(Boolean).join(", ") || "none", w.weft[p % Math.max(1, w.weft.length)] ?? ""]) },
      { kind: "facts", rows: [["Draft, end by end", w.threading.map((s) => s + 1).join(" ")], ["Warp showing on the face", fmtPct(Math.round(warpFace(w) * 10_000))], ["Warp colours", runs(w.warp)], ["Weft colours", runs(w.weft)]] },
    ],
    footer: FOOT,
  };
}

/** A job work challan: goods sent to or received from a job worker, or a party's goods taken in or returned. */
export function jobChallanDoc(r: R, id: string): PdfDoc {
  const m = must(r, "jobMoves", id);
  const j = must(r, "jobOrders", m.jobId);
  const p = must(r, "parties", j.partyId);
  const u = must(r, "units", j.unitId);
  const item = must(r, "items", m.itemId);
  const lot = r.get("lots", m.lotId)?.code ?? "";
  const title = { send: "Delivery challan for job work", receive: "Goods received back from job work", take: "Party goods received for job work", work: "Job work done", return: "Delivery challan, job work goods returned" }[m.kind];
  const ours = j.way === "out";
  return {
    file: `Job work challan ${m.number.replaceAll("/", "-")}`,
    title,
    number: m.number,
    from: company(must(r, "entities", u.entityId), u),
    parties: [{ label: m.kind === "send" || m.kind === "return" ? "To" : "From", name: p.name, lines: partyLines(p) }],
    meta: [
      ["Date", fmtDay(m.date)],
      ["Job order", j.number],
      ["Process", j.process],
      ["Vehicle", m.vehicle || "–"],
      ...(m.partyRef ? ([["Their challan", m.partyRef]] as [string, string][]) : []),
    ],
    sections: [
      { kind: "table", head: ["#", "Goods", "Lot", "Quantity", "Weight", ours ? "Value" : "Owner"], right: [3, 4, 5], widths: { 0: 9 }, rows: [["1", itemName(r, item.id), lot, qty(m.qty, item.uom), `${fmtQty(m.kg, 2)} kg`, ours ? fmtMoney(m.value) : p.name]] },
      {
        kind: "text",
        lines: [
          ours ? "The goods remain the property of the sender and are sent for job work only." : "The goods are the property of the party named above and are held for job work only.",
          "Simulated document: no e-way bill was made and nothing was filed.",
        ],
      },
    ],
    sign: ["Issued by", "Received by"],
    footer: FOOT,
  };
}
