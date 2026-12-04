import { addDays, diffDays, type Day } from "@/engine/dates";
import { milli, mulDiv, ratioBp, type BasisPoints, type Milli, type Paise } from "@/engine/num";
import { must, type R } from "../core";
import { lineAmount, toInr } from "../money";
import { accountByKey } from "../ledgers/gl";
import * as calc from "../textile/calc";
import type { Entity, Item, MatrixCell, Minor, OrderLine, Quote, QuoteLine, SaleKind, SalesOrder, Shade, Unit } from "../schema";

export const KIND_NAME: Record<SaleKind, string> = { yarn: "Yarn", grey: "Grey fabric", finished: "Finished fabric", garment: "Garments" };
export const INCOTERMS = ["Ex works", "FOR", "FOB", "CFR", "CIF", "DAP"] as const;

/* ---------- order arithmetic ---------- */
export const lineQty = (l: Pick<OrderLine, "cells">): Milli => l.cells.reduce((a, c) => a + c.qty, 0);
export const lineValue = (l: Pick<OrderLine, "cells" | "rate">): Minor => lineAmount(lineQty(l), l.rate);
export const orderQty = (o: Pick<SalesOrder, "lines">): Milli => o.lines.reduce((a, l) => a + lineQty(l), 0);
export const orderValue = (o: Pick<SalesOrder, "lines">): Minor => o.lines.reduce((a, l) => a + lineValue(l), 0);
export const orderInr = (o: Pick<SalesOrder, "lines" | "fx">): Paise => toInr(orderValue(o), o.fx);
export const uomOf = (r: R, o: Pick<SalesOrder, "lines">): string => r.get("items", o.lines[0]?.itemId ?? "")?.uom ?? "";
export const quoteValue = (q: { lines: Pick<QuoteLine, "qty" | "rate">[] }): Minor => q.lines.reduce((a, l) => a + lineAmount(l.qty, l.rate), 0);
export const quoteCost = (l: Pick<QuoteLine, "material" | "making" | "trims" | "overhead">): Paise => l.material + l.making + l.trims + l.overhead;
/** Margin as a share of the selling price. */
export const marginBp = (sell: Paise, cost: Paise): BasisPoints => ratioBp(sell - cost, sell);
export const MARGIN_FLOOR_BP = 800;
export function quoteMargin(q: Pick<Quote, "lines" | "fx">): BasisPoints {
  const sell = q.lines.reduce((a, l) => a + lineAmount(l.qty, toInr(l.rate, q.fx)), 0);
  const cost = q.lines.reduce((a, l) => a + lineAmount(l.qty, quoteCost(l)), 0);
  return marginBp(sell, cost);
}
/** Commission due to the agent if the order ships as booked. */
export const commissionOf = (o: SalesOrder): Paise => mulDiv(orderInr(o), o.commissionBp, 10_000);

/* ---------- lookups ---------- */
const DEPTS_FOR: Record<SaleKind, Unit["dept"][]> = { yarn: ["spinning"], grey: ["weaving", "knitting"], finished: ["processing"], garment: ["garments"] };
/** The company that makes this kind of goods. */
export function makerEntity(r: R, tenantId: string, kind: SaleKind): string {
  const u = r.all("units").find((x) => x.tenantId === tenantId && x.active && DEPTS_FOR[kind].includes(x.dept));
  return u?.entityId ?? r.all("entities").find((e) => e.tenantId === tenantId)?.id ?? "";
}
export const entitiesOf = (r: R, tenantId: string): Entity[] => r.all("entities").filter((e) => e.tenantId === tenantId && e.active);

/** Sizes an item is sold in; goods without sizes have one unnamed column. */
export function sizesOf(r: R, item: Item | undefined): string[] {
  const code = item?.kind === "garment" ? String(item.attrs.sizeSet ?? "") : "";
  const set = code ? r.all("sizeSets").find((s) => s.tenantId === item!.tenantId && s.code === code) : undefined;
  return set ? set.sizes.split(",").map((s) => s.trim()) : [""];
}
/** Grey and yarn are sold undyed, so they have no shade. */
export const hasShades = (kind: SaleKind): boolean => kind === "finished" || kind === "garment";

export interface Matrix {
  sizes: string[];
  rows: { shade?: Shade; shadeId: string; cells: Milli[]; total: Milli }[];
  bySize: Milli[];
  total: Milli;
}
export function matrixOf(r: R, line: Pick<OrderLine, "itemId" | "cells">): Matrix {
  const sizes = [...sizesOf(r, r.get("items", line.itemId))];
  for (const c of line.cells) if (!sizes.includes(c.size)) sizes.push(c.size);
  const shadeIds = [...new Set(line.cells.map((c) => c.shadeId))];
  const at = (s: string, z: string) => line.cells.filter((c) => c.shadeId === s && c.size === z).reduce((a, c) => a + c.qty, 0);
  const rows = shadeIds.map((shadeId) => {
    const cells = sizes.map((z) => at(shadeId, z));
    return { shadeId, shade: shadeId ? r.get("shades", shadeId) : undefined, cells, total: cells.reduce((a, b) => a + b, 0) };
  });
  const bySize = sizes.map((_, i) => rows.reduce((a, row) => a + row.cells[i]!, 0));
  return { sizes, rows, bySize, total: bySize.reduce((a, b) => a + b, 0) };
}
export const cleanCells = (cells: MatrixCell[]): MatrixCell[] => cells.filter((c) => c.qty > 0);

/* ---------- credit ---------- */
export interface Credit {
  limit: Paise;
  owed: Paise;
  open: Paise;
  used: Paise;
  room: Paise;
  usedBp: BasisPoints;
}
/** Debit-positive balance of each party on one account, from the books. */
export function partyBalances(r: R, tenantId: string, key: string): Map<string, Paise> {
  const account = accountByKey(r, tenantId, key).id;
  const m = new Map<string, Paise>();
  for (const v of r.all("vouchers")) {
    if (v.tenantId !== tenantId) continue;
    for (const l of v.lines) if (l.accountId === account && l.partyId) m.set(l.partyId, (m.get(l.partyId) ?? 0) + l.dr - l.cr);
  }
  return m;
}
export function credit(r: R, partyId: string, opts: { exceptOrder?: string; owed?: Map<string, Paise> } = {}): Credit {
  const p = must(r, "parties", partyId);
  const owed = Math.max(0, (opts.owed ?? partyBalances(r, p.tenantId, "debtors")).get(partyId) ?? 0);
  const open = r
    .by("salesOrders", "party", partyId)
    .filter((o) => (o.status === "confirmed" || o.status === "waiting") && o.id !== opts.exceptOrder)
    .reduce((a, o) => a + orderInr(o), 0);
  const used = owed + open;
  return { limit: p.creditLimit, owed, open, used, room: p.creditLimit - used, usedBp: ratioBp(used, p.creditLimit) };
}

/* ---------- what an order needs ---------- */
export interface Need {
  itemId: string;
  qty: Milli;
  why: string;
}
/** Extra to buy or make. A planning assumption until costing sets measured norms. */
const EXTRA_BP = { processing: 300, weaving: 400, knitting: 200 };
const plus = (q: Milli, bp: BasisPoints): Milli => mulDiv(q, 10_000 + bp, 10_000);

/** The next level down only: cloth for a garment, grey for cloth, yarn for grey. */
export function orderNeeds(r: R, o: SalesOrder): Need[] {
  const byCode = (code: unknown): Item | undefined => r.all("items").find((i) => i.tenantId === o.tenantId && i.code === code);
  const yarn = (ne: number, use: string) => r.by("items", "kind", "yarn").find((y) => y.tenantId === o.tenantId && y.active && Number(y.attrs.ne) === ne && y.attrs.use === use);
  const out = new Map<string, Need>();
  const add = (itemId: string | undefined, qty: Milli, why: string) => {
    if (!itemId || qty <= 0) return;
    const n = out.get(itemId);
    out.set(itemId, { itemId, why, qty: (n?.qty ?? 0) + qty });
  };
  for (const l of o.lines) {
    const item = r.get("items", l.itemId);
    const qty = lineQty(l);
    if (!item) continue;
    if (item.kind === "garment") {
      const pack = issuedPack(r, item.id);
      if (pack) for (const b of pack.bom) add(b.itemId, plus(lineAmount(qty, b.perPc), b.wastageBp), `Tech pack, version ${pack.version}`);
      else add(byCode(item.attrs.fabricCode)?.id, lineAmount(qty, milli(Number(item.attrs.consumption ?? 0))), "Style consumption");
    } else if (item.kind === "finished") {
      add(byCode(item.attrs.greyCode)?.id, plus(qty, EXTRA_BP.processing), "Order plus 3% process loss");
    } else if (item.kind === "grey") {
      const n = (k: string) => Number(item.attrs[k] ?? 0);
      if (n("epi") > 0) {
        const s = { warpNe: n("warpNe"), weftNe: n("weftNe"), epi: n("epi"), ppi: n("ppi"), widthIn: n("widthIn"), warpCrimp: n("warpCrimp"), weftCrimp: n("weftCrimp") };
        add(yarn(s.warpNe, "Warp")?.id, plus(Math.round((qty * calc.warpGramsPerMetre(s)) / 1000), EXTRA_BP.weaving), "Warp weight plus 4% waste");
        add(yarn(s.weftNe, "Weft")?.id, plus(Math.round((qty * calc.weftGramsPerMetre(s)) / 1000), EXTRA_BP.weaving), "Weft weight plus 4% waste");
      } else {
        add(yarn(n("weftNe"), "Knitting")?.id, plus(qty, EXTRA_BP.knitting), "Order weight plus 2% waste");
      }
    }
  }
  return [...out.values()];
}
/** The latest tech pack released for a style. */
export const issuedPack = (r: R, itemId: string) =>
  r
    .by("techPacks", "item", itemId)
    .filter((t) => t.status === "issued")
    .sort((a, b) => b.version - a.version)[0];

/* ---------- lists and dashboard ---------- */
export const daysLeft = (o: Pick<SalesOrder, "shipDate">, today: Day): number => diffDays(o.shipDate, today);

export interface SalesBoard {
  open: number;
  openValue: Paise;
  due30: number;
  late: number;
  waiting: number;
  bookedMonth: Paise;
  bookedBefore: Paise;
  byKind: { kind: SaleKind; value: Paise; orders: number }[];
  byMonth: { month: string; value: Paise; orders: number }[];
  byBuyer: { partyId: string; name: string; value: Paise; orders: number }[];
  openInquiries: number;
  quotesOut: number;
  quotesValue: Paise;
  winBp: BasisPoints;
  decided: number;
}
export function salesBoard(r: R, tenantId: string, today: Day): SalesBoard {
  const orders = r.all("salesOrders").filter((o) => o.tenantId === tenantId);
  const open = orders.filter((o) => o.status === "confirmed");
  const month = today.slice(0, 7);
  const before = addDays(`${month}-01`, -1).slice(0, 7);
  const sum = (xs: SalesOrder[]) => xs.reduce((a, o) => a + orderInr(o), 0);
  const booked = orders.filter((o) => o.status === "confirmed" || o.status === "shipped");
  const group = <K extends string>(key: (o: SalesOrder) => K): [K, SalesOrder[]][] => {
    const m = new Map<K, SalesOrder[]>();
    for (const o of open) m.set(key(o), [...(m.get(key(o)) ?? []), o]);
    return [...m.entries()];
  };
  const inquiries = r.all("inquiries").filter((i) => i.tenantId === tenantId);
  const decided = inquiries.filter((i) => i.status === "won" || i.status === "lost");
  const out = r.all("quotes").filter((q) => q.tenantId === tenantId && q.status === "sent");
  return {
    open: open.length,
    openValue: sum(open),
    due30: open.filter((o) => daysLeft(o, today) >= 0 && daysLeft(o, today) <= 30).length,
    late: open.filter((o) => daysLeft(o, today) < 0).length,
    waiting: orders.filter((o) => o.status === "waiting").length,
    bookedMonth: sum(booked.filter((o) => o.confirmedOn.startsWith(month))),
    bookedBefore: sum(booked.filter((o) => o.confirmedOn.startsWith(before))),
    byKind: group((o) => o.kind)
      .map(([kind, xs]) => ({ kind, value: sum(xs), orders: xs.length }))
      .sort((a, b) => b.value - a.value),
    byMonth: group((o) => o.shipDate.slice(0, 7))
      .map(([m, xs]) => ({ month: m, value: sum(xs), orders: xs.length }))
      .sort((a, b) => (a.month < b.month ? -1 : 1)),
    byBuyer: group((o) => o.partyId)
      .map(([partyId, xs]) => ({ partyId, name: r.get("parties", partyId)?.name ?? "", value: sum(xs), orders: xs.length }))
      .sort((a, b) => b.value - a.value),
    openInquiries: inquiries.filter((i) => i.status === "open" || i.status === "quoted").length,
    quotesOut: out.length,
    quotesValue: out.reduce((a, q) => a + toInr(quoteValue(q), q.fx), 0),
    winBp: ratioBp(decided.filter((i) => i.status === "won").length, decided.length),
    decided: decided.length,
  };
}
