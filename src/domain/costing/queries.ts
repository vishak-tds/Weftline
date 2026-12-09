import type { Day } from "@/engine/dates";
import { mulDiv, ratioBp, type BasisPoints, type Milli, type Paise } from "@/engine/num";
import type { Dept } from "@/config/modules";
import type { R } from "../core";
import { INVENTORY_KEY } from "../ledgers/gl";
import { OWN } from "../ledgers/stock";
import { toInr } from "../money";
import * as calc from "../textile/calc";
import { commissionOf, lineQty, orderInr, orderQty, quoteCost } from "../sales/queries";
import { issuedPack, makerOf } from "../textile/bom";
import { DEPT_KINDS } from "../planning/tna";
import type { CostKind, CostSheet, Item, Production, SalesOrder } from "../schema";
import { byElement, totalOf, type Element } from "./calc";

export function costKindOf(item: Item): CostKind | "" {
  if (item.kind === "yarn") return "yarn";
  if (item.kind === "garment") return "garment";
  if (item.kind === "grey") return Number(item.attrs.epi ?? 0) > 0 ? "fabric" : "knit";
  if (item.kind === "finished") return item.uom === "kg" ? "knit" : "fabric";
  return "";
}
const byCode = (r: R, tenantId: string, code: unknown): Item | undefined => r.all("items").find((i) => i.tenantId === tenantId && i.code === code);
const rs = (rupees: unknown): number => Math.round(Number(rupees ?? 0) * 100);

/** A sensible starting sheet, from the item's masters, its tech pack and the order's price. */
export function costDefaults(r: R, tenantId: string, item: Item, order?: SalesOrder): { kind: CostKind; inputs: Record<string, number>; price: Paise } | undefined {
  const kind = costKindOf(item);
  if (!kind) return undefined;
  const line = order?.lines.find((l) => l.itemId === item.id);
  const price = line && order ? toInr(line.rate, order.fx) : item.stdRate;
  if (kind === "yarn") {
    const mix = byCode(r, tenantId, item.attrs.mixing);
    const real = Number(mix?.attrs.realisation ?? 100);
    const making = rs(item.attrs.making);
    const waste = byCode(r, tenantId, String(item.attrs.system) === "Carded" || String(item.attrs.system) === "Open end" ? "W-FLAT" : "W-COMB");
    const extraKg = Math.max(0, 100 / real - 1);
    const unitRate = 750;
    return {
      kind,
      price,
      inputs: {
        cottonRate: mix?.stdRate ?? 0,
        realisationBp: Math.round(real * 100),
        wasteCredit: Math.round(extraKg * 0.75 * (waste?.stdRate ?? 0)),
        units: Math.round((making * 0.45 * 1000) / unitRate),
        unitRate,
        wages: Math.round(making * 0.3),
        stores: Math.round(making * 0.1),
        packing: 300,
        overhead: Math.round(making * 0.15),
      },
    };
  }
  if (kind === "fabric") {
    const grey = item.kind === "finished" ? byCode(r, tenantId, item.attrs.greyCode) : item;
    if (!grey) return undefined;
    const g = (k: string) => Number(grey.attrs[k] ?? 0);
    const s = { warpNe: g("warpNe"), weftNe: g("weftNe"), epi: g("epi"), ppi: g("ppi"), widthIn: g("widthIn"), warpCrimp: g("warpCrimp"), weftCrimp: g("weftCrimp") };
    const yarn = (ne: number, use: string) => r.by("items", "kind", "yarn").find((y) => y.tenantId === tenantId && Number(y.attrs.ne) === ne && y.attrs.use === use);
    const fin = item.kind === "finished";
    return {
      kind,
      price,
      inputs: {
        warpGpm: Math.round(calc.warpGramsPerMetre(s) * 1000),
        weftGpm: Math.round(calc.weftGramsPerMetre(s) * 1000),
        warpRate: yarn(s.warpNe, "Warp")?.stdRate ?? 0,
        weftRate: yarn(s.weftNe, "Weft")?.stdRate ?? 0,
        wasteBp: 400,
        ppi: s.ppi,
        pickRate: s.ppi > 0 ? Math.round((rs(grey.attrs.making) * 100) / s.ppi) : 0,
        sizing: 120,
        processLossBp: fin ? 300 : 0,
        process: fin ? rs(item.attrs.making) : 0,
        overhead: 150,
      },
    };
  }
  if (kind === "knit") {
    const grey = item.kind === "finished" ? byCode(r, tenantId, item.attrs.greyCode) : item;
    if (!grey) return undefined;
    const yarn = r.by("items", "kind", "yarn").find((y) => y.tenantId === tenantId && Number(y.attrs.ne) === Number(grey.attrs.weftNe) && y.attrs.use === "Knitting");
    const fin = item.kind === "finished";
    return { kind, price, inputs: { yarnRate: yarn?.stdRate ?? 0, wasteBp: 200, knitting: rs(grey.attrs.making), processLossBp: fin ? 300 : 0, process: fin ? rs(item.attrs.making) : 0, overhead: 400 } };
  }
  const fabric = byCode(r, tenantId, item.attrs.fabricCode);
  const pack = issuedPack(r, item.id);
  const fab = pack?.bom.find((b) => b.itemId === fabric?.id);
  const trims = (pack?.bom ?? [])
    .filter((b) => b.itemId !== fabric?.id)
    .reduce((a, b) => a + mulDiv(mulDiv(b.perPc, 10_000 + b.wastageBp, 10_000), r.get("items", b.itemId)?.stdRate ?? 0, 1000), 0);
  const smv = Number(item.attrs.smv ?? 0);
  const effBp = 6000;
  return {
    kind,
    price,
    inputs: {
      consumption: fab?.perPc ?? Math.round(Number(item.attrs.consumption ?? 0) * 1000),
      fabricRate: fabric?.stdRate ?? 0,
      wastageBp: fab?.wastageBp ?? 500,
      trims,
      smv: Math.round(smv * 100),
      cpm: smv > 0 ? Math.round((rs(item.attrs.making) * effBp) / 10_000 / smv) : 0,
      effBp,
      washing: 0,
      packing: 600,
      overheadBp: 600,
      commissionBp: order?.commissionBp ?? 0,
      financeBp: 150,
    },
  };
}

export const sheetsOf = (r: R, tenantId: string): CostSheet[] => r.all("costSheets").filter((s) => s.tenantId === tenantId);
/** The approved sheet an order's item is compared against: the order's own, else the item's general one. */
export function sheetFor(r: R, itemId: string, orderId: string): CostSheet | undefined {
  const all = r.by("costSheets", "item", itemId).filter((s) => s.status === "approved");
  return all.find((s) => s.orderId === orderId) ?? all.find((s) => !s.orderId);
}

/* ---------- actual cost, from the ledgers ---------- */
export interface OrderCost {
  prods: Production[];
  /** Goods and stores that came into the order's steps from outside them. */
  material: Paise;
  /** Making cost added at each step, by department. Job work charges are counted on their own. */
  making: Record<Dept, Paise>;
  jobwork: Paise;
  /** The order's finished goods, packed or made. */
  finished: Paise;
  finishedQty: Milli;
  /** Goods made for the order and not yet used by its next step: cut pieces, cloth not yet cut. */
  wip: Paise;
  /** Saleable waste kept at value, and loss written off. */
  waste: Paise;
  loss: Paise;
  /** How much of the finished goods' value is making, followed step by step from the goods that went in. */
  finishedMaking: Paise;
}
/**
 * Everything spent on an order, read from its production entries. Each entry obeys "what went in plus making
 * equals what came out plus waste plus loss", so material plus making always equals finished plus work in progress
 * plus waste plus loss: the books balance by construction.
 */
export function orderCost(r: R, o: SalesOrder): OrderCost {
  const prods = r.by("productions", "order", o.id).filter((p) => p.status === "posted");
  const made = new Set(prods.flatMap((p) => p.outputs.map((x) => `${x.itemId}|${x.lotId}`)));
  const sold = new Set(o.lines.map((l) => l.itemId));
  const isFinal = (p: Production, itemId: string) => {
    const item = r.get("items", itemId);
    const dept = item ? makerOf(item) : "";
    return sold.has(itemId) && !!dept && DEPT_KINDS[dept].includes(p.kind);
  };
  const making = { spinning: 0, weaving: 0, knitting: 0, processing: 0, garments: 0 } as Record<Dept, Paise>;
  let material = 0;
  let internal = 0;
  let finished = 0;
  let finishedQty = 0;
  let middle = 0;
  let waste = 0;
  let loss = 0;
  let jobwork = 0;
  // Share of each lot's value that is making, so the finished goods can be split into material and making.
  const lots = new Map<string, { value: number; making: number }>();
  let finishedMaking = 0;
  for (const p of prods) {
    let inValue = 0;
    let inMaking = 0;
    for (const x of p.inputs) {
      const key = `${x.itemId}|${x.lotId}`;
      if (made.has(key) && !x.extra) internal += x.value;
      else material += x.value;
      const l = lots.get(key);
      inValue += x.value;
      inMaking += l && l.value > 0 ? (x.value * l.making) / l.value : 0;
    }
    if (p.kind === "jobwork") jobwork += p.making;
    else making[p.dept] += p.making;
    const part = inValue + p.making > 0 ? (inMaking + p.making) / (inValue + p.making) : 0;
    for (const x of p.outputs) {
      const key = `${x.itemId}|${x.lotId}`;
      const l = lots.get(key) ?? { value: 0, making: 0 };
      lots.set(key, { value: l.value + x.value, making: l.making + x.value * part });
      if (isFinal(p, x.itemId)) {
        finished += x.value;
        finishedQty += x.qty;
        finishedMaking += x.value * part;
      } else middle += x.value;
    }
    waste += p.waste.reduce((a, w) => a + w.value, 0);
    loss += p.lossValue;
  }
  return { prods, material, making, jobwork, finished, finishedQty, wip: middle - internal, waste, loss, finishedMaking: Math.round(finishedMaking) };
}
export const makingTotal = (c: Pick<OrderCost, "making" | "jobwork">): Paise => Object.values(c.making).reduce((a, v) => a + v, 0) + c.jobwork;

/* ---------- profit ---------- */
export interface OrderProfit {
  order: SalesOrder;
  item?: Item;
  sales: Paise;
  qty: Milli;
  /** Planned cost of one unit, without commission, and where it came from. */
  planUnit: Paise;
  /** The part of it the floor spends: materials, trims, making and packing. */
  planFloorUnit: Paise;
  /** Overheads and finance on the whole order, at the plan's rate: the floor does not book these. */
  overheads: Paise;
  planFrom: "sheet" | "quote" | "standard";
  sheet?: CostSheet;
  planCost: Paise;
  commission: Paise;
  planProfit: Paise;
  planMarginBp: BasisPoints;
  cost: OrderCost;
  /** What finished goods have cost the floor so far, for each one. */
  actualUnit: Paise;
  /** Spent and still to spend, at the plan for what is not made yet. */
  estimate: Paise;
  profit: Paise;
  marginBp: BasisPoints;
  /** Finished goods by element: plan for the quantity made against what it really took. Trims and packing are counted in material, as the floor books them. */
  variance: { element: Element; plan: Paise; actual: Paise }[];
  doneBp: BasisPoints;
}
/** The planned cost of one unit of a line, and where it came from. */
function planned(r: R, o: SalesOrder, itemId: string): { unit: Paise; from: OrderProfit["planFrom"]; sheet?: CostSheet; elements: Record<Element, Paise> } {
  const sheet = sheetFor(r, itemId, o.id);
  if (sheet) {
    const lines = sheet.lines.filter((l) => l.key !== "commission");
    return { unit: totalOf(lines), from: "sheet", sheet, elements: byElement(lines) };
  }
  const q = o.quoteId ? r.get("quotes", o.quoteId)?.lines.find((l) => l.itemId === itemId) : undefined;
  if (q) return { unit: quoteCost(q), from: "quote", elements: { material: q.material, trims: q.trims, making: q.making, packing: 0, overhead: q.overhead } };
  const item = r.get("items", itemId);
  const std = item?.stdRate ?? 0;
  return { unit: std, from: "standard", elements: { material: std, trims: 0, making: 0, packing: 0, overhead: 0 } };
}
const floorOf = (e: Record<Element, Paise>): Paise => e.material + e.trims + e.making + e.packing;
export function orderProfit(r: R, o: SalesOrder): OrderProfit {
  const sales = orderInr(o);
  const qty = orderQty(o);
  const cost = orderCost(r, o);
  const plans = o.lines.map((l) => ({ l, p: planned(r, o, l.itemId) }));
  const planCost = plans.reduce((a, x) => a + mulDiv(lineQty(x.l), x.p.unit, 1000), 0);
  const planFloor = plans.reduce((a, x) => a + mulDiv(lineQty(x.l), floorOf(x.p.elements), 1000), 0);
  const per = (v: Paise) => (qty > 0 ? mulDiv(v, 1000, qty) : 0);
  const planUnit = per(planCost);
  const planFloorUnit = per(planFloor);
  const overheads = planCost - planFloor;
  const commission = commissionOf(o);
  const planProfit = sales - planCost - commission;
  const left = Math.max(0, qty - cost.finishedQty);
  // What the floor has spent, the rest of the floor work at plan, and the office costs at plan for the whole order.
  const estimate = cost.finished + cost.loss + Math.max(cost.wip, mulDiv(left, planFloorUnit, 1000)) + overheads + commission;
  const profit = sales - estimate;
  const actualUnit = cost.finishedQty > 0 ? mulDiv(cost.finished, 1000, cost.finishedQty) : 0;
  const made = (v: Paise) => Math.round((v * cost.finishedQty) / Math.max(1, qty));
  const plannedOf = (pick: (e: Record<Element, Paise>) => Paise) => made(plans.reduce((a, x) => a + mulDiv(lineQty(x.l), pick(x.p.elements), 1000), 0));
  const variance: OrderProfit["variance"] =
    cost.finishedQty > 0
      ? [
          { element: "material", plan: plannedOf((e) => e.material + e.trims + e.packing), actual: cost.finished - cost.finishedMaking },
          { element: "making", plan: plannedOf((e) => e.making), actual: cost.finishedMaking },
        ]
      : [];
  return {
    order: o,
    item: r.get("items", o.lines[0]?.itemId ?? ""),
    sales,
    qty,
    planUnit,
    planFloorUnit,
    overheads,
    planFrom: plans[0]?.p.from ?? "standard",
    sheet: plans[0]?.p.sheet,
    planCost,
    commission,
    planProfit,
    planMarginBp: ratioBp(planProfit, sales),
    cost,
    actualUnit,
    estimate,
    profit,
    marginBp: ratioBp(profit, sales),
    variance,
    doneBp: ratioBp(Math.min(cost.finishedQty, qty), qty),
  };
}
export const profitsOf = (r: R, tenantId: string): OrderProfit[] =>
  r
    .all("salesOrders")
    .filter((o) => o.tenantId === tenantId && (o.status === "confirmed" || o.status === "shipped"))
    .map((o) => orderProfit(r, o))
    .sort((a, b) => a.marginBp - b.marginBp);

/* ---------- stock valuation ---------- */
export interface ValuationRow {
  entityId: string;
  key: string;
  account: string;
  qtyRows: number;
  value: Paise;
  books: Paise;
}
/** Own stock at its running value, beside the inventory account it should equal. Party goods carry no value. */
export function stockValuation(r: R, tenantId: string, upTo?: Day): { rows: ValuationRow[]; party: { items: number; qty: Milli } } {
  const rows = new Map<string, ValuationRow>();
  const keyOf = (e: string, k: string) => `${e}|${k}`;
  const get = (entityId: string, key: string) => {
    const id = keyOf(entityId, key);
    let x = rows.get(id);
    if (!x) {
      const acc = r.by("accounts", "key", `${tenantId}|${key}`)[0];
      x = { entityId, key, account: acc?.name ?? key, qtyRows: 0, value: 0, books: 0 };
      rows.set(id, x);
    }
    return x;
  };
  let partyItems = 0;
  let partyQty = 0;
  for (const b of r.all("stockBals")) {
    if (b.tenantId !== tenantId || b.qty === 0) continue;
    if (b.ownerId !== OWN) {
      partyItems += 1;
      partyQty += b.qty;
      continue;
    }
    const item = r.get("items", b.itemId);
    if (!item) continue;
    const x = get(b.entityId, INVENTORY_KEY[item.kind]);
    x.qtyRows += 1;
    x.value += b.value;
  }
  const keys = new Set(Object.values(INVENTORY_KEY));
  for (const a of r.all("accounts")) {
    if (a.tenantId !== tenantId || !keys.has(a.key)) continue;
    for (const bal of r.by("accountBals", "account", a.id)) {
      if (upTo && bal.month > upTo.slice(0, 7)) continue;
      get(bal.entityId, a.key).books += bal.dr - bal.cr;
    }
  }
  return { rows: [...rows.values()].filter((x) => x.value !== 0 || x.books !== 0).sort((a, b) => (a.entityId === b.entityId ? a.key.localeCompare(b.key) : a.entityId.localeCompare(b.entityId))), party: { items: partyItems, qty: partyQty } };
}
