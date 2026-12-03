import { mulDiv, type Milli, type Paise } from "@/engine/num";
import type { Day } from "@/engine/dates";
import type { StockBal } from "../schema";
import { must, newId, rule, type Ctx, type R, type T } from "../core";

export const OWN = "own";

export interface StockPost {
  date: Day;
  itemId: string;
  lotId: string;
  locationId: string;
  ownerId?: string;
  pkgId?: string;
  /** Positive in, negative out. */
  qty: Milli;
  /** Required for receipts of own stock; issues take the running average. */
  value?: Paise;
  docType: string;
  docId: string;
  reason: string;
}

export const balId = (p: { itemId: string; lotId: string; locationId: string; ownerId: string }): string =>
  `sb|${p.itemId}|${p.lotId}|${p.locationId}|${p.ownerId}`;

/** Posts one stock movement and returns the value moved (always 0 for goods owned by others). */
export function postStock(tx: T, ctx: Ctx, p: StockPost): Paise {
  rule(p.qty !== 0, "Quantity cannot be zero.", "qty");
  const ownerId = p.ownerId ?? OWN;
  const loc = must(tx, "locations", p.locationId);
  const unit = must(tx, "units", loc.unitId);
  const item = must(tx, "items", p.itemId);
  const id = balId({ ...p, ownerId });
  const bal: StockBal = tx.get("stockBals", id) ?? {
    id,
    tenantId: ctx.tenantId,
    entityId: unit.entityId,
    unitId: unit.id,
    itemId: p.itemId,
    lotId: p.lotId,
    locationId: p.locationId,
    ownerId,
    qty: 0,
    value: 0,
  };
  let value = 0;
  if (p.qty < 0) {
    const out = -p.qty;
    rule(bal.qty >= out, `Not enough ${item.name} in ${loc.name}: ${bal.qty / 1000} available, ${out / 1000} asked for.`, "qty");
    // Issue at the running average; the last issue takes whatever value is left, so nothing strands.
    value = ownerId !== OWN ? 0 : bal.qty === out ? -bal.value : -mulDiv(bal.value, out, bal.qty);
  } else if (ownerId === OWN) {
    rule(p.value !== undefined && p.value >= 0, "A receipt of own stock needs a value.", "value");
    value = p.value;
  } else {
    rule(!p.value, "Goods owned by others carry no value in our books.");
  }
  tx.put("stockBals", { ...bal, qty: bal.qty + p.qty, value: bal.value + value });
  tx.insert("stockMoves", {
    id: newId(tx, "sm"),
    tenantId: ctx.tenantId,
    entityId: unit.entityId,
    unitId: unit.id,
    date: p.date,
    itemId: p.itemId,
    lotId: p.lotId,
    locationId: p.locationId,
    ownerId,
    pkgId: p.pkgId ?? "",
    qty: p.qty,
    value,
    docType: p.docType,
    docId: p.docId,
    reason: p.reason,
  });
  return value;
}

export interface OnHand {
  qty: Milli;
  value: Paise;
}
/** Own stock of an item, everywhere the filter allows. Party-owned goods are never counted. */
export function onHand(r: R, itemId: string, filter: (b: StockBal) => boolean = () => true): OnHand {
  const out = { qty: 0, value: 0 };
  for (const b of r.by("stockBals", "item", itemId)) {
    if (b.ownerId !== OWN || !filter(b)) continue;
    out.qty += b.qty;
    out.value += b.value;
  }
  return out;
}

/** Rebuilds balances from the movements. Used by tests and the health check. */
export function recomputeStock(r: R): Map<string, OnHand> {
  const m = new Map<string, OnHand>();
  for (const s of r.all("stockMoves")) {
    const id = balId(s);
    const b = m.get(id) ?? { qty: 0, value: 0 };
    b.qty += s.qty;
    b.value += s.value;
    m.set(id, b);
  }
  return m;
}

/* ---------- package genealogy ---------- */
export function linkPkgs(tx: T, ctx: Ctx, fromId: string, toId: string, qty: Milli): void {
  must(tx, "pkgs", fromId);
  must(tx, "pkgs", toId);
  rule(fromId !== toId, "A package cannot come from itself.");
  tx.insert("pkgLinks", { id: newId(tx, "lnk"), tenantId: ctx.tenantId, fromId, toId, qty });
}

export interface TraceNode {
  pkgId: string;
  depth: number;
  via: string;
}
/** Walks the package tree: "back" to raw material, "forward" to shipment. Safe against loops. */
export function trace(r: R, pkgId: string, direction: "back" | "forward"): TraceNode[] {
  const out: TraceNode[] = [];
  const seen = new Set([pkgId]);
  let edge: TraceNode[] = [{ pkgId, depth: 0, via: "" }];
  while (edge.length) {
    const next: TraceNode[] = [];
    for (const n of edge) {
      const links = direction === "back" ? r.by("pkgLinks", "to", n.pkgId) : r.by("pkgLinks", "from", n.pkgId);
      for (const l of links) {
        const id = direction === "back" ? l.fromId : l.toId;
        if (seen.has(id)) continue;
        seen.add(id);
        const node = { pkgId: id, depth: n.depth + 1, via: n.pkgId };
        next.push(node);
        out.push(node);
      }
    }
    edge = next;
  }
  return out;
}
