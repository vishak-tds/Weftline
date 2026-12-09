import { addDays, type Day } from "@/engine/dates";
import { MILLI, isCounted, wholeUp, type Milli } from "@/engine/num";
import type { Dept } from "@/config/modules";
import type { R } from "../core";
import { OWN } from "../ledgers/stock";
import { lineQty } from "../sales/queries";
import { makerOf, nextLevel } from "../textile/bom";
import type { Item, SalesOrder, Unit } from "../schema";
import { DEPT_KINDS, planFor } from "./tna";

/** Days a supplier usually takes, when the item does not say. */
export const BUY_LEAD: Record<string, number> = { cotton: 21, yarn: 14, trim: 10, packing: 10, dye: 7, chemical: 7 };
export const buyLead = (item: Item): number => Number(item.attrs.leadDays ?? 0) || BUY_LEAD[item.kind] || 10;
/** Days before shipping each kind of goods is needed, when the order has no plan. */
const NEED_BACK: Record<string, number> = { garment: 0, finished: 35, trim: 35, packing: 10, grey: 55, yarn: 75, mixing: 82, cotton: 85, dye: 50, chemical: 50 };
/** The department that uses each kind of goods: its stage start is when the goods are needed. */
const USED_IN: Record<string, Dept> = { finished: "garments", trim: "garments", packing: "garments", grey: "processing", yarn: "weaving", mixing: "spinning", cotton: "spinning" };

export interface MrpOrder {
  orderId: string;
  number: string;
  buyerPo: string;
  qty: Milli;
  needBy: Day;
}
export interface MrpRow {
  item: Item;
  maker: Dept | "";
  gross: Milli;
  /** Covered by goods held for the order or free in stock. */
  fromStock: Milli;
  /** Covered by purchase orders still due. */
  onOrder: Milli;
  toMake: Milli;
  toBuy: Milli;
  stock: Milli;
  open: Milli;
  needBy: Day;
  /** Bought goods needed sooner than a supplier can bring them, or made goods needed before today. */
  late: boolean;
  orders: MrpOrder[];
}

/** Own stock that can be used: not on hold, not waste, not on the road. */
function usableStock(r: R, tenantId: string): Map<string, Milli> {
  const m = new Map<string, Milli>();
  for (const b of r.all("stockBals")) {
    if (b.tenantId !== tenantId || b.ownerId !== OWN || b.qty <= 0) continue;
    const loc = r.get("locations", b.locationId);
    if (!loc || loc.use === "waste" || loc.use === "hold" || loc.kind === "transit") continue;
    m.set(b.itemId, (m.get(b.itemId) ?? 0) + b.qty);
  }
  return m;
}

/** What is left to make of each order line: ordered less what was already made for it. */
export function leftToMake(r: R, o: SalesOrder): { item: Item; qty: Milli }[] {
  const made = new Map<string, Milli>();
  for (const p of r.by("productions", "order", o.id)) {
    if (p.status !== "posted") continue;
    for (const x of p.outputs) made.set(x.itemId, (made.get(x.itemId) ?? 0) + x.qty);
  }
  return o.lines.flatMap((l) => {
    const item = r.get("items", l.itemId);
    if (!item) return [];
    const dept = makerOf(item);
    const kinds = dept ? DEPT_KINDS[dept] : [];
    // Only the department's last step counts as made: cut pieces are not packed garments.
    const done = kinds.length
      ? r
          .by("productions", "order", o.id)
          .filter((p) => p.status === "posted" && kinds.includes(p.kind))
          .reduce((a, p) => a + p.outputs.filter((x) => x.itemId === item.id).reduce((b, x) => b + x.qty, 0), 0)
      : (made.get(item.id) ?? 0);
    const left = lineQty(l) - Math.min(lineQty(l), done);
    return left > 0 ? [{ item, qty: left }] : [];
  });
}

/** Open orders netted level by level against held stock, free stock and purchase orders, earliest ship date first. */
export function materialPlan(r: R, tenantId: string, today: Day): MrpRow[] {
  const stock = usableStock(r, tenantId);
  const free = new Map(stock);
  const held = new Map<string, Milli>();
  for (const v of r.all("reservations")) {
    if (v.tenantId !== tenantId || v.status !== "active") continue;
    const q = v.qty - v.used;
    if (q <= 0) continue;
    held.set(`${v.orderId}|${v.itemId}`, (held.get(`${v.orderId}|${v.itemId}`) ?? 0) + q);
    free.set(v.itemId, (free.get(v.itemId) ?? 0) - q);
  }
  const po = new Map<string, Milli>();
  for (const p of r.all("purchaseOrders")) {
    if (p.tenantId !== tenantId || (p.status !== "open" && p.status !== "waiting")) continue;
    for (const l of p.lines) po.set(l.itemId, (po.get(l.itemId) ?? 0) + Math.max(0, l.qty - l.received));
  }
  const openPo = new Map(po);
  const rows = new Map<string, MrpRow>();
  const rowFor = (item: Item): MrpRow => {
    let x = rows.get(item.id);
    if (!x) {
      x = { item, maker: makerOf(item), gross: 0, fromStock: 0, onOrder: 0, toMake: 0, toBuy: 0, stock: stock.get(item.id) ?? 0, open: openPo.get(item.id) ?? 0, needBy: "", late: false, orders: [] };
      rows.set(item.id, x);
    }
    return x;
  };
  const orders = r
    .all("salesOrders")
    .filter((o) => o.tenantId === tenantId && o.status === "confirmed")
    .sort((a, b) => (a.shipDate === b.shipDate ? a.number.localeCompare(b.number) : a.shipDate < b.shipDate ? -1 : 1));
  for (const o of orders) {
    const plan = planFor(r, o.id);
    const needBy = (item: Item): Day => {
      const dept = item.kind === "yarn" && item.attrs.use === "Knitting" ? "knitting" : USED_IN[item.kind];
      const stage = plan?.stages.find((s) => s.dept === dept);
      if (stage) return stage.start;
      if (item.kind === "yarn" && plan) {
        const knit = plan.stages.find((s) => s.dept === "knitting");
        if (knit) return knit.start;
      }
      return addDays(o.shipDate, -(NEED_BACK[item.kind] ?? 30));
    };
    const visit = (item: Item, need: Milli, depth: number) => {
      const qty = wholeUp(need, item.uom);
      if (qty <= 0 || depth > 8) return;
      const row = rowFor(item);
      row.gross += qty;
      let left = qty;
      const hk = `${o.id}|${item.id}`;
      // Counted goods come out of stock whole: a part-used cone does not cover a new one.
      const whole = (q: Milli) => (isCounted(item.uom) ? Math.floor(q / MILLI) * MILLI : q);
      const h = whole(Math.min(left, held.get(hk) ?? 0));
      held.set(hk, (held.get(hk) ?? 0) - h);
      left -= h;
      const f = whole(Math.min(left, Math.max(0, free.get(item.id) ?? 0)));
      free.set(item.id, (free.get(item.id) ?? 0) - f);
      left -= f;
      row.fromStock += h + f;
      if (left <= 0) return;
      // The ordered goods are needed packed a few days before shipping; what goes into them, by their stage.
      const when = depth === 0 ? addDays(o.shipDate, -3) : needBy(item);
      if (!row.maker) {
        const p = Math.min(left, po.get(item.id) ?? 0);
        po.set(item.id, (po.get(item.id) ?? 0) - p);
        row.onOrder += p;
        left -= p;
        if (left <= 0) return;
        row.toBuy += left;
      } else {
        row.toMake += left;
      }
      row.orders.push({ orderId: o.id, number: o.number, buyerPo: o.buyerPo, qty: left, needBy: when });
      if (!row.needBy || when < row.needBy) row.needBy = when;
      if (row.maker) for (const n of nextLevel(r, tenantId, item, left, { spin: true })) {
        const child = r.get("items", n.itemId);
        if (child) visit(child, n.qty, depth + 1);
      }
    };
    for (const l of leftToMake(r, o)) visit(l.item, l.qty, 0);
  }
  for (const x of rows.values()) {
    if (!x.needBy) continue;
    x.late = x.toBuy > 0 ? x.needBy < addDays(today, buyLead(x.item)) : x.toMake > 0 && x.needBy < today;
  }
  const order: Record<string, number> = { garment: 0, finished: 1, grey: 2, yarn: 3, mixing: 4, cotton: 5, trim: 6, packing: 7 };
  return [...rows.values()].sort((a, b) => (order[a.item.kind] ?? 9) - (order[b.item.kind] ?? 9) || a.item.name.localeCompare(b.item.name));
}

/** The unit that buys an item for production. */
export function buyingUnit(r: R, tenantId: string, item: Item): Unit | undefined {
  const dept: Dept | "office" =
    item.kind === "cotton" || item.kind === "mixing" ? "spinning" : item.kind === "yarn" ? (item.attrs.use === "Knitting" ? "knitting" : "weaving") : item.kind === "trim" || item.kind === "packing" ? "garments" : item.kind === "dye" || item.kind === "chemical" ? "processing" : "office";
  return r.all("units").find((u) => u.tenantId === tenantId && u.dept === dept);
}
