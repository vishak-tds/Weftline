import { addDays, diffDays, type Day } from "@/engine/dates";
import { mulDiv, ratioBp, type BasisPoints, type Milli, type Paise } from "@/engine/num";
import { must, type R } from "../core";
import { lineAmount, toInr } from "../money";
import { accountByKey, balance } from "../ledgers/gl";
import { stockByItem } from "../inventory/queries";
import type { CottonContract, Grn, Indent, Item, Minor, PayTerm, PoLine, PurchaseOrder, Rfq, SupplierQuote } from "../schema";

/* ---------- purchase orders ---------- */
export const poGoods = (p: Pick<PurchaseOrder, "lines">): Minor => p.lines.reduce((a, l) => a + lineAmount(l.qty, l.rate), 0);
export const poValue = (p: Pick<PurchaseOrder, "lines" | "freight">): Minor => poGoods(p) + p.freight;
export const poInr = (p: Pick<PurchaseOrder, "lines" | "freight" | "fx">): Paise => toInr(poValue(p), p.fx);
export const lineOpen = (l: Pick<PoLine, "qty" | "accepted">): Milli => Math.max(0, l.qty - l.accepted);
export const poOpenInr = (p: PurchaseOrder): Paise => toInr(p.lines.reduce((a, l) => a + lineAmount(lineOpen(l), l.rate), 0), p.fx);
export const poDoneBp = (p: Pick<PurchaseOrder, "lines">): BasisPoints => {
  const want = p.lines.reduce((a, l) => a + lineAmount(l.qty, l.rate), 0);
  const got = p.lines.reduce((a, l) => a + lineAmount(Math.min(l.qty, l.accepted), l.rate), 0);
  return ratioBp(got, want);
};
/** More than ordered is accepted up to this share; less than this share short still closes a line. */
export const OVER_BP = 500;
export const SHORT_BP = 200;
export const isLate = (p: Pick<PurchaseOrder, "status" | "dueOn">, today: Day): boolean => p.status === "open" && p.dueOn < today;

/** How much of each item is still to come. */
export function incoming(r: R, tenantId: string): Map<string, Milli> {
  const m = new Map<string, Milli>();
  for (const p of r.all("purchaseOrders")) {
    if (p.tenantId !== tenantId || (p.status !== "open" && p.status !== "waiting")) continue;
    for (const l of p.lines) m.set(l.itemId, (m.get(l.itemId) ?? 0) + lineOpen(l));
  }
  return m;
}
/** Indented and not yet on a purchase order. */
export function onIndent(r: R, tenantId: string): Map<string, Milli> {
  const m = new Map<string, Milli>();
  for (const i of r.all("indents")) {
    if (i.tenantId !== tenantId || (i.status !== "waiting" && i.status !== "approved")) continue;
    for (const l of i.lines) m.set(l.itemId, (m.get(l.itemId) ?? 0) + Math.max(0, l.qty - l.ordered));
  }
  return m;
}
/** Items under their reorder level with nothing already asked for. */
export function toReorder(r: R, tenantId: string, today: Day): { item: Item; free: Milli; coming: Milli; suggest: Milli }[] {
  const inc = incoming(r, tenantId);
  const ind = onIndent(r, tenantId);
  return stockByItem(r, tenantId, today)
    .filter((s) => s.low && ["cotton", "dye", "chemical", "trim", "packing", "spare", "fuel"].includes(s.item.kind))
    .map((s) => ({ item: s.item, free: s.free, coming: (inc.get(s.item.id) ?? 0) + (ind.get(s.item.id) ?? 0) }))
    .filter((x) => x.free + x.coming < x.item.reorderLevel)
    .map((x) => ({ ...x, suggest: x.item.reorderLevel * 2 - x.free - x.coming }));
}
export const openLines = (i: Indent): Milli => i.lines.reduce((a, l) => a + Math.max(0, l.qty - l.ordered), 0);
/** The last price paid for an item, in rupees. */
export function lastRate(r: R, itemId: string): { rate: Paise; partyId: string; date: Day } | undefined {
  let best: { rate: Paise; partyId: string; date: Day } | undefined;
  for (const p of r.all("purchaseOrders")) {
    if (p.status === "waiting" || p.status === "rejected" || p.status === "cancelled") continue;
    for (const l of p.lines) if (l.itemId === itemId && (!best || p.date >= best.date)) best = { rate: toInr(l.rate, p.fx), partyId: p.partyId, date: p.date };
  }
  return best;
}

/* ---------- quotations compared ---------- */
export interface Offer {
  quote: SupplierQuote;
  partyId: string;
  name: string;
  goods: Paise;
  freight: Paise;
  landed: Paise;
  lead: number;
  creditDays: number;
  /** Landed cost less the worth of the credit, so a longer term counts for something. */
  effective: Paise;
  complete: boolean;
  /** Missing until the supplier has delivered something. */
  rating?: BasisPoints;
}
/** Yearly cost of money used to value credit days. An assumption shown on the screen. */
export const MONEY_COST_BP = 1000;
export function compareOffers(r: R, rfq: Rfq): { offers: Offer[]; bestLine: Map<string, string>; best?: Offer } {
  const offers = r.by("supplierQuotes", "rfq", rfq.id).map((quote): Offer => {
    const term = r.get("payTerms", quote.payTermId) as PayTerm | undefined;
    const goods = rfq.lines.reduce((a, l) => a + lineAmount(l.qty, quote.lines.find((q) => q.rfqLineId === l.id)?.rate ?? 0), 0);
    const landed = goods + quote.freight;
    const creditDays = mulDiv(term?.days ?? 0, 10_000 - (term?.advanceBp ?? 0), 10_000);
    return {
      quote,
      partyId: quote.partyId,
      name: r.get("parties", quote.partyId)?.name ?? "",
      goods,
      freight: quote.freight,
      landed,
      lead: Math.max(0, ...quote.lines.map((l) => l.leadDays)),
      creditDays,
      effective: landed - mulDiv(mulDiv(landed, MONEY_COST_BP, 10_000), creditDays, 365),
      complete: rfq.lines.every((l) => (quote.lines.find((q) => q.rfqLineId === l.id)?.rate ?? 0) > 0),
      rating: supplierScore(r, quote.partyId)?.score,
    };
  });
  const bestLine = new Map<string, string>();
  for (const l of rfq.lines) {
    const rates = offers.map((o) => ({ id: o.partyId, rate: o.quote.lines.find((q) => q.rfqLineId === l.id)?.rate ?? 0 })).filter((x) => x.rate > 0);
    const low = rates.sort((a, b) => a.rate - b.rate)[0];
    if (low) bestLine.set(l.id, low.id);
  }
  offers.sort((a, b) => Number(b.complete) - Number(a.complete) || a.effective - b.effective);
  return { offers, bestLine, best: offers.find((o) => o.complete) };
}

/* ---------- supplier rating ---------- */
export interface Score {
  partyId: string;
  orders: number;
  receipts: number;
  spend: Paise;
  onTimeBp: BasisPoints;
  qualityBp: BasisPoints;
  fullBp: BasisPoints;
  score: BasisPoints;
  lateDays: number;
}
/** On time 40, accepted 40, full quantity 20. */
export const SCORE_WEIGHTS = { onTime: 40, quality: 40, full: 20 };
export function supplierScore(r: R, partyId: string): Score | undefined {
  const grns = r.by("grns", "party", partyId).filter((g) => g.status === "posted");
  const pos = r.by("purchaseOrders", "party", partyId).filter((p) => !["waiting", "rejected", "cancelled"].includes(p.status));
  if (grns.length === 0) return undefined;
  let onTime = 0;
  let late = 0;
  let got = 0;
  let bad = 0;
  let spend = 0;
  for (const g of grns) {
    const days = diffDays(g.date, must(r, "purchaseOrders", g.poId).dueOn);
    if (days <= 0) onTime++;
    else late += days;
    for (const l of g.lines) {
      got += l.qty;
      bad += l.rejected;
      spend += l.value;
    }
  }
  const done = pos.filter((p) => p.status === "received" || p.status === "closed");
  const full = done.filter((p) => p.lines.every((l) => l.accepted >= mulDiv(l.qty, 10_000 - SHORT_BP, 10_000))).length;
  const onTimeBp = ratioBp(onTime, grns.length);
  const qualityBp = ratioBp(got - bad, got);
  const fullBp = done.length ? ratioBp(full, done.length) : 10_000;
  const score = Math.round((onTimeBp * SCORE_WEIGHTS.onTime + qualityBp * SCORE_WEIGHTS.quality + fullBp * SCORE_WEIGHTS.full) / 100);
  return { partyId, orders: pos.length, receipts: grns.length, spend, onTimeBp, qualityBp, fullBp, score, lateDays: late === 0 ? 0 : Math.round(late / (grns.length - onTime)) };
}

/* ---------- cotton ---------- */
/** 784 lb, the Indian candy, in hundredths of a kilogram. */
export const CANDY_KG_X100 = 35_562;
export const candyToKg = (candy: Paise): Paise => mulDiv(candy, 100, CANDY_KG_X100);
export const contractValue = (c: Pick<CottonContract, "qty" | "candyRate">): Paise => lineAmount(c.qty, candyToKg(c.candyRate));
export interface Hvi {
  staple: number;
  mic: number;
  strength: number;
  trash: number;
  moisture: number;
}
export interface Settlement {
  faults: string[];
  /** Weight paid for after the agreed kilogram-for-kilogram allowance on trash and moisture. */
  allowance: Milli;
  payable: Milli;
}
/** Compares arrived cotton with the contract. Trash and moisture above the limit come off the weight. */
export function settleCotton(spec: CottonContract["spec"], got: Hvi, qty: Milli): Settlement {
  const faults: string[] = [];
  if (got.staple < spec.staple) faults.push(`Staple ${got.staple} mm is under ${spec.staple} mm`);
  if (got.mic < spec.micMin || got.mic > spec.micMax) faults.push(`Micronaire ${got.mic} is outside ${spec.micMin} to ${spec.micMax}`);
  if (got.strength < spec.strength) faults.push(`Strength ${got.strength} g/tex is under ${spec.strength} g/tex`);
  if (got.trash > spec.trash) faults.push(`Trash ${got.trash}% is over ${spec.trash}%`);
  if (got.moisture > spec.moisture) faults.push(`Moisture ${got.moisture}% is over ${spec.moisture}%`);
  const excess = Math.max(0, got.trash - spec.trash) + Math.max(0, got.moisture - spec.moisture);
  const allowance = mulDiv(qty, Math.round(excess * 100), 10_000);
  return { faults, allowance, payable: qty - allowance };
}
export function contractProgress(r: R, c: CottonContract): { called: Milli; arrived: Milli; calledBales: number } {
  let called = 0;
  let arrived = 0;
  for (const p of r.by("purchaseOrders", "contract", c.id)) {
    if (p.status === "rejected" || p.status === "cancelled") continue;
    for (const l of p.lines) {
      called += p.status === "closed" ? l.accepted : l.qty;
      arrived += l.accepted;
    }
  }
  return { called, arrived, calledBales: c.qty === 0 ? 0 : Math.round((called * c.bales) / c.qty) };
}

/* ---------- dashboard ---------- */
export interface SupplyBoard {
  openPos: number;
  openValue: Paise;
  late: PurchaseOrder[];
  dueWeek: PurchaseOrder[];
  indentsWaiting: number;
  indentsToBuy: number;
  rfqsOpen: number;
  atGate: number;
  toBill: Paise;
  received30: Paise;
  byMonth: { month: string; value: Paise }[];
  rejected: { grn: Grn; itemId: string; qty: Milli; reason: string }[];
}
export function supplyBoard(r: R, tenantId: string, today: Day): SupplyBoard {
  const pos = r.all("purchaseOrders").filter((p) => p.tenantId === tenantId);
  const open = pos.filter((p) => p.status === "open");
  const grns = r.all("grns").filter((g) => g.tenantId === tenantId && g.status === "posted");
  const value = (g: Grn) => g.lines.reduce((a, l) => a + l.value, 0);
  const months = new Map<string, Paise>();
  for (const g of grns) months.set(g.date.slice(0, 7), (months.get(g.date.slice(0, 7)) ?? 0) + value(g));
  const indents = r.all("indents").filter((i) => i.tenantId === tenantId);
  return {
    openPos: open.length,
    openValue: open.reduce((a, p) => a + poOpenInr(p), 0),
    late: open.filter((p) => isLate(p, today)).sort((a, b) => (a.dueOn < b.dueOn ? -1 : 1)),
    dueWeek: open.filter((p) => p.dueOn >= today && p.dueOn <= addDays(today, 7)).sort((a, b) => (a.dueOn < b.dueOn ? -1 : 1)),
    indentsWaiting: indents.filter((i) => i.status === "waiting").length,
    indentsToBuy: indents.filter((i) => i.status === "approved" && openLines(i) > 0).length,
    rfqsOpen: r.all("rfqs").filter((q) => q.tenantId === tenantId && q.status === "open").length,
    atGate: r.by("gateEntries", "status", "inside").filter((g) => g.tenantId === tenantId).length,
    toBill: -balance(r, accountByKey(r, tenantId, "grni").id),
    received30: grns.filter((g) => diffDays(today, g.date) <= 30).reduce((a, g) => a + value(g), 0),
    byMonth: [...months].map(([month, v]) => ({ month, value: v })).sort((a, b) => (a.month < b.month ? -1 : 1)),
    rejected: grns.flatMap((grn) => grn.lines.filter((l) => l.rejected - l.returned > 0).map((l) => ({ grn, itemId: l.itemId, qty: l.rejected - l.returned, reason: l.reason }))),
  };
}
