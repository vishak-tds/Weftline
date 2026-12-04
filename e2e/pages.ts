import { BUILT_MILESTONE, MODULES, type ModuleId } from "../src/config/modules";
import { SCREENS } from "../src/config/screens";
import { buildWorld } from "../src/seed/world";
import type { AppDb } from "../src/domain/core";

export const world: AppDb = buildWorld();
const built = new Set<string>(MODULES.filter((m) => m.milestone <= BUILT_MILESTONE).map((m) => m.id));
export const screens = SCREENS.filter((s) => built.has(s.module));

/** Someone whose role may do the work of each module. The administrator may only look at these. */
const MAKER: Record<string, string> = { sales: "user_merch", pd: "user_merch", procurement: "user_purchase", inventory: "user_stores" };
export const maker = (module: string): string => MAKER[module] ?? "user_admin";

const id = <T extends { id: string }>(rows: T[], what: string, test: (x: T) => boolean): string => {
  const x = rows.find(test);
  if (!x) throw new Error(`The demo data has no ${what}`);
  return x.id;
};
const so = world.all("salesOrders");
const golden = id(so, "golden order", (o) => o.buyerPo === "BW-27-10442");
const po = world.all("purchaseOrders");
const inside = id(world.all("gateEntries"), "vehicle inside", (g) => g.status === "inside");
const toBuy = id(world.all("indents"), "indent to buy", (d) => d.status === "approved");
const rejected = id(world.all("grns"), "receipt with rejects", (g) => g.lines.some((l) => l.rejected > l.returned));

export interface Detail {
  path: string;
  module: ModuleId;
  user?: string;
}

/** Screens for one record, and forms and drawers that open on top of a list. */
export const details: Detail[] = [
  ...[golden, id(so, "draft order", (o) => o.status === "draft"), id(so, "waiting order", (o) => o.status === "waiting")].map((x) => ({ path: `/orders/book/${x}`, module: "sales" as const })),
  ...["materials", "samples", "buying", "changes", "history"].map((v) => ({ path: `/orders/book/${golden}?view=${v}`, module: "sales" as const })),
  { path: `/orders/book/${golden}?view=materials`, module: "sales", user: "user_stores" },
  { path: "/orders/inquiries?new=1", module: "sales" },
  { path: `/orders/inquiries?id=${id(world.all("inquiries"), "open inquiry", (q) => q.status === "open")}`, module: "sales" },
  { path: "/orders/quotes?new=1", module: "sales" },
  { path: `/orders/quotes?id=${id(world.all("quotes"), "sent quote", (q) => q.status === "sent")}`, module: "sales" },
  { path: `/orders/customers?id=${so[0]!.partyId}`, module: "sales" },
  ...world.all("designs").filter((d, n, all) => all.findIndex((x) => x.kind === d.kind) === n).map((d) => ({ path: `/orders/designs/${d.id}`, module: "pd" as const })),
  { path: `/orders/samples?id=${id(world.all("samples"), "sample with a buyer", (s) => s.status === "sent")}`, module: "pd" },
  { path: "/orders/samples?new=1", module: "pd" },
  { path: "/orders/designs?new=1", module: "pd" },
  { path: "/orders/techpacks?new=1", module: "pd" },
  { path: `/orders/techpacks/${id(world.all("techPacks"), "issued tech pack", (t) => t.status === "issued")}`, module: "pd" },
  { path: `/orders/techpacks/${id(world.all("techPacks"), "draft tech pack", (t) => t.status === "draft")}`, module: "pd" },
  { path: "/supply/indents?new=1", module: "procurement" },
  { path: `/supply/indents?id=${toBuy}`, module: "procurement" },
  { path: "/supply/rfqs?new=1", module: "procurement" },
  { path: `/supply/rfqs/${id(world.all("rfqs"), "open request", (q) => q.status === "open")}`, module: "procurement" },
  { path: `/supply/rfqs/${id(world.all("rfqs"), "awarded request", (q) => q.status === "awarded")}`, module: "procurement" },
  { path: `/supply/orders/new?indent=${toBuy}`, module: "procurement" },
  { path: `/supply/orders/${id(po, "part received order", (p) => p.status === "open" && p.lines.some((l) => l.received > 0))}`, module: "procurement" },
  { path: `/supply/orders/${id(po, "order with nothing received", (p) => p.status === "open" && p.lines.every((l) => l.received === 0))}`, module: "procurement" },
  { path: "/supply/contracts?new=1", module: "procurement" },
  { path: `/supply/contracts?id=${id(world.all("contracts"), "open contract", (c) => c.status === "open")}`, module: "procurement" },
  { path: `/supply/gate?new=${id(po, "order to come", (p) => p.status === "open" && p.lines.every((l) => l.received === 0))}`, module: "procurement", user: "user_stores" },
  { path: `/supply/gate?id=${inside}`, module: "procurement", user: "user_stores" },
  { path: `/supply/receipts/new?gate=${inside}`, module: "inventory", user: "user_stores" },
  { path: `/supply/receipts/${rejected}`, module: "inventory", user: "user_stores" },
  { path: "/supply/returns?new=1", module: "inventory", user: "user_stores" },
  { path: `/supply/suppliers?id=${po[0]!.partyId}`, module: "procurement" },
  { path: `/supply/returns?id=${world.all("purchaseReturns")[0]!.id}`, module: "inventory" },
  { path: "/stock?view=lots", module: "inventory" },
  { path: `/stock?item=${world.all("items").find((i) => i.kind === "dye")!.id}`, module: "inventory" },
  { path: "/stock?lot=FP40-2188", module: "inventory" },
  { path: `/stock/ledger?item=${world.all("items").find((i) => i.kind === "dye")!.id}`, module: "inventory" },
  { path: `/stock/packages?id=${world.all("pkgs").find((k) => k.status === "open")!.id}`, module: "inventory" },
  { path: "/stock/packages?new=1", module: "inventory" },
  { path: "/stock/trace?code=CN005101", module: "inventory" },
  { path: "/stock/transfers?new=1", module: "inventory" },
  { path: `/stock/transfers?id=${id(world.all("transfers"), "transfer on the way", (t) => t.status === "sent")}`, module: "inventory" },
  { path: `/stock/issues?new=${golden}`, module: "inventory" },
  { path: `/stock/issues?id=${world.all("stockIssues")[0]!.id}`, module: "inventory" },
  { path: `/stock/held?new=${golden}`, module: "inventory" },
  { path: `/stock/counts/${id(world.all("stockCounts"), "open count", (c) => c.status === "counting")}`, module: "inventory" },
  { path: `/stock/counts/${id(world.all("stockCounts"), "waiting count", (c) => c.status === "waiting")}`, module: "inventory" },
  { path: "/stock/counts?new=1", module: "inventory" },
  { path: "/stock/passes?new=1", module: "inventory" },
  { path: `/stock/passes?id=${id(world.all("gatePasses"), "pass out", (g) => g.status === "out")}`, module: "inventory" },
  { path: "/approvals?view=waiting", module: "overview", user: "user_md" },
];
