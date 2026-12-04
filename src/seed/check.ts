import { expect } from "vitest";
import type { AppDb } from "@/domain/core";
import { INVENTORY_KEY, accountByKey, balance, recomputeGl, trialBalance } from "@/domain/ledgers/gl";
import { OWN, balId, recomputeStock } from "@/domain/ledgers/stock";
import { ITEM_KINDS } from "@/domain/schema";
import { TENANT } from "./setup";

/** The checks that must hold after any sequence of commands. */
export function checkBooks(d: AppDb): void {
  for (const v of d.all("vouchers")) {
    const dr = v.lines.reduce((a, l) => a + l.dr, 0);
    const cr = v.lines.reduce((a, l) => a + l.cr, 0);
    expect(dr, v.number).toBe(cr);
  }
  const tb = trialBalance(d, TENANT);
  expect(tb.reduce((a, r) => a + r.dr - r.cr, 0)).toBe(0);
  const gl = recomputeGl(d);
  expect(gl.size).toBe(d.all("accountBals").length);
  for (const b of d.all("accountBals")) expect(gl.get(b.id), b.id).toEqual({ dr: b.dr, cr: b.cr });
  const st = recomputeStock(d);
  expect(st.size).toBe(d.all("stockBals").length);
  for (const b of d.all("stockBals")) {
    expect(st.get(b.id), b.id).toEqual({ qty: b.qty, value: b.value });
    expect(b.qty).toBeGreaterThanOrEqual(0);
    if (b.ownerId !== OWN) expect(b.value).toBe(0);
    if (b.qty === 0) expect(b.value).toBe(0);
  }
  // Labels never claim more than the ledger holds.
  const labelled = new Map<string, number>();
  for (const k of d.all("pkgs")) if (k.status === "open") labelled.set(balId(k), (labelled.get(balId(k)) ?? 0) + k.qty);
  for (const [id, qty] of labelled) expect(qty, id).toBeLessThanOrEqual(d.get("stockBals", id)?.qty ?? 0);
  // Every order line and indent line adds up from the documents below it.
  for (const p of d.all("purchaseOrders")) {
    for (const l of p.lines) {
      const got = d.by("grns", "po", p.id).filter((g) => g.status === "posted").flatMap((g) => g.lines).filter((x) => x.poLineId === l.id);
      expect(l.received, p.number).toBe(got.reduce((a, x) => a + x.qty, 0));
      expect(l.accepted, p.number).toBe(got.reduce((a, x) => a + x.qty - x.rejected - x.returnedGood, 0));
    }
  }
  for (const i of d.all("indents")) {
    for (const l of i.lines) {
      const on = d.all("purchaseOrders").filter((p) => !["rejected", "cancelled"].includes(p.status)).flatMap((p) => p.lines).filter((x) => x.indentId === i.id && x.indentLineId === l.id);
      expect(l.ordered, i.number).toBe(on.reduce((a, x) => a + x.qty, 0));
    }
  }
  for (const v of d.all("reservations")) expect(v.used, v.id).toBeLessThanOrEqual(v.qty);
  for (const key of new Set(ITEM_KINDS.map((k) => INVENTORY_KEY[k]))) {
    const kinds = ITEM_KINDS.filter((k) => INVENTORY_KEY[k] === key);
    const stock = d.all("stockBals").reduce((a, b) => (kinds.includes(d.get("items", b.itemId)!.kind) ? a + b.value : a), 0);
    expect(balance(d, accountByKey(d, TENANT, key).id), key).toBe(stock);
  }
}
