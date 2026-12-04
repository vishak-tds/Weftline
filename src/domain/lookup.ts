import type { R } from "./core";
import { findPkg } from "./inventory/packages";

export interface Found {
  kind: "Package" | "Lot" | "Item" | "Sales order" | "Purchase order" | "Goods receipt" | "Gate entry" | "Transfer" | "Gate pass" | "Sample" | "Indent" | "Quote" | "Inquiry" | "Party" | "Design";
  id: string;
  title: string;
  note: string;
  href: string;
  module: "sales" | "pd" | "procurement" | "inventory" | "masters";
}
const same = (a: string, b: string): boolean => a.toLowerCase() === b;

/** Whatever a printed code stands for, or undefined. */
export function findCode(r: R, tenantId: string, text: string): Found | undefined {
  const t = text.trim().toLowerCase();
  if (!t) return undefined;
  const k = findPkg(r, tenantId, t);
  if (k) return { kind: "Package", id: k.id, title: k.code, note: r.get("items", k.itemId)?.name ?? "", href: `/stock/trace?code=${encodeURIComponent(k.code)}`, module: "inventory" };
  return searchAll(r, tenantId, t, 1, true)[0];
}

/** Records whose number, code or name holds every word typed. */
export function searchAll(r: R, tenantId: string, text: string, limit: number, exact = false): Found[] {
  const words = text.toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const out: Found[] = [];
  const party = (id: string) => r.get("parties", id)?.name ?? "";
  const take = <X extends { tenantId: string }>(rows: readonly X[], codes: (x: X) => string[], make: (x: X) => Found) => {
    let n = 0;
    for (let i = rows.length - 1; i >= 0 && n < limit; i--) {
      const x = rows[i]!;
      if (x.tenantId !== tenantId) continue;
      const cs = codes(x);
      const hit = exact ? cs.some((c) => same(c, words.join(" "))) : words.every((w) => cs.some((c) => c.toLowerCase().includes(w)));
      if (!hit) continue;
      out.push(make(x));
      n++;
    }
  };
  take(r.all("salesOrders"), (o) => [o.number, o.buyerPo, exact ? "" : party(o.partyId)], (o) => ({ kind: "Sales order", id: o.id, title: `${o.number} · ${o.buyerPo}`, note: party(o.partyId), href: `/orders/book/${o.id}`, module: "sales" }));
  take(r.all("purchaseOrders"), (o) => [o.number, exact ? "" : party(o.partyId)], (o) => ({ kind: "Purchase order", id: o.id, title: o.number, note: party(o.partyId), href: `/supply/orders/${o.id}`, module: "procurement" }));
  take(r.all("grns"), (o) => [o.number, o.challan], (o) => ({ kind: "Goods receipt", id: o.id, title: o.number, note: party(o.partyId), href: `/supply/receipts/${o.id}`, module: "inventory" }));
  take(r.all("gateEntries"), (o) => [o.number, o.vehicle], (o) => ({ kind: "Gate entry", id: o.id, title: `${o.number} · ${o.vehicle}`, note: party(o.partyId), href: `/supply/gate?id=${o.id}`, module: "procurement" }));
  take(r.all("indents"), (o) => [o.number], (o) => ({ kind: "Indent", id: o.id, title: o.number, note: o.reason, href: `/supply/indents?id=${o.id}`, module: "procurement" }));
  take(r.all("quotes"), (o) => [o.number, exact ? "" : party(o.partyId)], (o) => ({ kind: "Quote", id: o.id, title: o.number, note: party(o.partyId), href: `/orders/quotes?id=${o.id}`, module: "sales" }));
  take(r.all("inquiries"), (o) => [o.number, exact ? "" : o.title], (o) => ({ kind: "Inquiry", id: o.id, title: `${o.number} · ${o.title}`, note: party(o.partyId), href: `/orders/inquiries?id=${o.id}`, module: "sales" }));
  take(r.all("samples"), (o) => [o.number], (o) => ({ kind: "Sample", id: o.id, title: o.number, note: party(o.partyId), href: `/orders/samples?id=${o.id}`, module: "pd" }));
  take(r.all("designs"), (o) => [o.code, o.name], (o) => ({ kind: "Design", id: o.id, title: `${o.code} · ${o.name}`, note: "Design library", href: o.kind === "weave" ? `/orders/designs/${o.id}` : `/orders/designs?id=${o.id}`, module: "pd" }));
  take(r.all("transfers"), (o) => [o.number], (o) => ({ kind: "Transfer", id: o.id, title: o.number, note: r.get("locations", o.toId)?.name ?? "", href: `/stock/transfers?id=${o.id}`, module: "inventory" }));
  take(r.all("gatePasses"), (o) => [o.number], (o) => ({ kind: "Gate pass", id: o.id, title: o.number, note: party(o.partyId), href: `/stock/passes?id=${o.id}`, module: "inventory" }));
  if (!exact) take(r.all("pkgs"), (o) => [o.code], (o) => ({ kind: "Package", id: o.id, title: o.code, note: r.get("items", o.itemId)?.name ?? "", href: `/stock/trace?code=${encodeURIComponent(o.code)}`, module: "inventory" }));
  take(r.all("lots"), (o) => [o.code], (o) => ({ kind: "Lot", id: o.id, title: `Lot ${o.code}`, note: r.get("items", o.itemId)?.name ?? "", href: `/stock?lot=${encodeURIComponent(o.code)}`, module: "inventory" }));
  take(r.all("items"), (o) => [o.code, o.name], (o) => ({ kind: "Item", id: o.id, title: `${o.code} · ${o.name}`, note: "Item", href: `/masters/${o.kind}?id=${o.id}`, module: "masters" }));
  take(r.all("parties"), (o) => [o.code, o.name], (o) => ({ kind: "Party", id: o.id, title: o.name, note: "Party", href: `/masters/parties?id=${o.id}`, module: "masters" }));
  return out;
}
