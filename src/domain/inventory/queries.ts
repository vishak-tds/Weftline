import { diffDays, type Day } from "@/engine/dates";
import type { Milli, Paise } from "@/engine/num";
import type { R } from "../core";
import { OWN } from "../ledgers/stock";
import type { Item, ItemKind, Location, Lot, Reservation, StockBal, StockMove, Unit } from "../schema";

export const ITEM_KIND_NAME: Record<ItemKind, string> = {
  cotton: "Cotton and fibre",
  mixing: "Fibre in process",
  yarn: "Yarn",
  grey: "Grey fabric",
  finished: "Finished fabric",
  garment: "Garments",
  dye: "Dyes",
  chemical: "Chemicals",
  trim: "Trims",
  packing: "Packing",
  spare: "Spares",
  fuel: "Fuel",
  waste: "Waste",
};

/* ---------- reservations ---------- */
export const openRes = (v: Reservation): Milli => (v.status === "active" ? v.qty - v.used : 0);
/** Held for orders at one place, or everywhere when no place is given. */
export function reservedAt(r: R, itemId: string, at?: { lotId: string; locationId: string }, exceptOrder = ""): Milli {
  return r
    .by("reservations", "item", itemId)
    .filter((v) => (!at || (v.lotId === at.lotId && v.locationId === at.locationId)) && v.orderId !== exceptOrder)
    .reduce((a, v) => a + openRes(v), 0);
}
/** Own stock at a place that no other order has a claim on. */
export function freeAt(r: R, b: Pick<StockBal, "itemId" | "lotId" | "locationId">, qty: Milli, forOrder = ""): Milli {
  return qty - reservedAt(r, b.itemId, { lotId: b.lotId, locationId: b.locationId }, forOrder);
}

/* ---------- stock on hand ---------- */
export interface StockRow {
  id: string;
  item: Item;
  lot?: Lot;
  location: Location;
  unit: Unit;
  ownerId: string;
  owner: string;
  qty: Milli;
  value: Paise;
  reserved: Milli;
  age: number;
}
export function stockRows(r: R, tenantId: string, today: Day): StockRow[] {
  const out: StockRow[] = [];
  for (const b of r.all("stockBals")) {
    if (b.tenantId !== tenantId || b.qty === 0) continue;
    const item = r.get("items", b.itemId);
    const location = r.get("locations", b.locationId);
    const unit = location && r.get("units", location.unitId);
    if (!item || !location || !unit) continue;
    const lot = r.get("lots", b.lotId);
    out.push({
      id: b.id,
      item,
      lot,
      location,
      unit,
      ownerId: b.ownerId,
      owner: b.ownerId === OWN ? "Ours" : (r.get("parties", b.ownerId)?.name ?? ""),
      qty: b.qty,
      value: b.value,
      reserved: b.ownerId === OWN ? reservedAt(r, b.itemId, b) : 0,
      age: lot ? Math.max(0, diffDays(today, lot.createdOn)) : 0,
    });
  }
  return out;
}
export interface ItemStock {
  item: Item;
  qty: Milli;
  value: Paise;
  reserved: Milli;
  free: Milli;
  lots: number;
  places: number;
  low: boolean;
}
export function stockByItem(r: R, tenantId: string, today: Day): ItemStock[] {
  const m = new Map<string, StockRow[]>();
  for (const s of stockRows(r, tenantId, today)) if (s.ownerId === OWN) m.set(s.item.id, [...(m.get(s.item.id) ?? []), s]);
  const out: ItemStock[] = [];
  for (const item of r.all("items")) {
    if (item.tenantId !== tenantId) continue;
    const rows = m.get(item.id) ?? [];
    if (rows.length === 0 && (!item.active || item.reorderLevel === 0)) continue;
    const qty = rows.reduce((a, s) => a + s.qty, 0);
    const reserved = rows.reduce((a, s) => a + s.reserved, 0);
    out.push({ item, qty, value: rows.reduce((a, s) => a + s.value, 0), reserved, free: qty - reserved, lots: new Set(rows.map((s) => s.lot?.id)).size, places: new Set(rows.map((s) => s.location.id)).size, low: item.reorderLevel > 0 && qty - reserved < item.reorderLevel });
  }
  return out;
}

/* ---------- ledger ---------- */
export interface LedgerRow {
  m: StockMove;
  balance: Milli;
  value: Paise;
}
/** Movements of one item, oldest first, with the running balance. */
export function itemLedger(r: R, itemId: string, filter: { locationId?: string; lotId?: string; ownerId?: string } = {}): LedgerRow[] {
  let balance = 0;
  let value = 0;
  return r
    .by("stockMoves", "item", itemId)
    .filter((m) => (!filter.locationId || m.locationId === filter.locationId) && (!filter.lotId || m.lotId === filter.lotId) && (!filter.ownerId || m.ownerId === filter.ownerId))
    .sort((a, b) => (a.date === b.date ? seq(a.id) - seq(b.id) : a.date < b.date ? -1 : 1))
    .map((m) => ({ m, balance: (balance += m.qty), value: (value += m.value) }));
}
const seq = (id: string): number => Number(id.slice(id.lastIndexOf("_") + 1));

/* ---------- ageing ---------- */
export const AGE_BUCKETS = [
  { label: "0 to 30 days", upTo: 30 },
  { label: "31 to 60 days", upTo: 60 },
  { label: "61 to 90 days", upTo: 90 },
  { label: "91 to 180 days", upTo: 180 },
  { label: "Over 180 days", upTo: Infinity },
] as const;
export const ageBucket = (age: number): number => AGE_BUCKETS.findIndex((b) => age <= b.upTo);
export function ageing(r: R, tenantId: string, today: Day): { kind: ItemKind; values: Paise[]; total: Paise }[] {
  const m = new Map<ItemKind, Paise[]>();
  for (const s of stockRows(r, tenantId, today)) {
    if (s.ownerId !== OWN) continue;
    const row = m.get(s.item.kind) ?? AGE_BUCKETS.map(() => 0);
    const i = ageBucket(s.age);
    row[i] = (row[i] ?? 0) + s.value;
    m.set(s.item.kind, row);
  }
  return [...m].map(([kind, values]) => ({ kind, values, total: values.reduce((a, b) => a + b, 0) })).sort((a, b) => b.total - a.total);
}

/* ---------- order cover ---------- */
export interface Cover {
  itemId: string;
  need: Milli;
  reserved: Milli;
  issued: Milli;
  onOrder: Milli;
  free: Milli;
  short: Milli;
}
/** How an order's needs are met: held for it, coming for it, or still missing. */
export function orderCover(r: R, orderId: string, needs: { itemId: string; qty: Milli }[]): Cover[] {
  return needs.map(({ itemId, qty }) => {
    const mine = r.by("reservations", "order", orderId).filter((v) => v.itemId === itemId && v.status !== "released");
    const reserved = mine.reduce((a, v) => a + openRes(v), 0);
    const issued = mine.reduce((a, v) => a + v.used, 0);
    let onOrder = 0;
    for (const p of r.by("purchaseOrders", "order", orderId)) {
      if (p.status !== "open" && p.status !== "waiting") continue;
      for (const l of p.lines) if (l.itemId === itemId) onOrder += Math.max(0, l.qty - l.accepted);
    }
    const own = r.by("stockBals", "item", itemId).filter((b) => b.ownerId === OWN);
    const free = own.reduce((a, b) => a + Math.max(0, freeAt(r, b, b.qty)), 0);
    return { itemId, need: qty, reserved, issued, onOrder, free, short: Math.max(0, qty - reserved - issued - onOrder) };
  });
}
