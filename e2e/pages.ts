import { BUILT_MILESTONE, MODULES, type ModuleId } from "../src/config/modules";
import { SCREENS } from "../src/config/screens";
import { buildWorld } from "../src/seed/world";
import type { AppDb } from "../src/domain/core";

export const world: AppDb = buildWorld();
const built = new Set<string>(MODULES.filter((m) => m.milestone <= BUILT_MILESTONE).map((m) => m.id));
export const screens = SCREENS.filter((s) => built.has(s.module));

/** Someone whose role may do the work of each module. The administrator may only look at these. */
const MAKER: Record<string, string> = { sales: "user_merch", pd: "user_merch", procurement: "user_purchase", inventory: "user_stores", spinning: "user_spin", weaving: "user_weave", knitting: "user_knit", floor: "user_floor_wvg" };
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
const grns = world.all("grns");
// Rejects still in the store if there are any, otherwise rejects already sent back.
const rejected = grns.find((g) => g.lines.some((l) => l.rejected > l.returned))?.id ?? id(grns, "receipt with rejects", (g) => g.lines.some((l) => l.rejected > 0));
const made = world.all("productions").filter((p) => p.status === "posted");
const madeOf = (kind: string) => id(made, `${kind} entry`, (p) => p.kind === kind);
const machine = (code: string) => id(world.all("machines"), `machine ${code}`, (m) => m.code === code);
const knitRuns = world.all("knitRuns");
const running = id(knitRuns, "running programme", (x) => x.status === "running");
const sets = world.all("warpSets");
const warped = sets.find((x) => x.status === "warped");
const roll = world.all("pkgs").find((k) => k.kind === "roll" && k.status === "open")!;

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
  // Spinning
  { path: `/spinning/frames?id=${machine("RF-05")}`, module: "spinning" },
  { path: `/spinning/laydown?mix=${world.all("items").find((i) => i.kind === "mixing")?.id ?? ""}`, module: "spinning" },
  { path: "/spinning/lab?new=1", module: "spinning" },
  { path: `/spinning/lab?id=${world.all("labTests").at(-1)!.id}`, module: "spinning" },
  { path: "/spinning/lots?new=1", module: "spinning" },
  { path: `/spinning/lots?id=${id(world.all("spinLots"), "running yarn lot", (l) => l.status === "running")}`, module: "spinning" },
  { path: "/spinning/packing?new=1", module: "spinning" },
  { path: `/spinning/packing?id=${madeOf("cone")}`, module: "spinning" },
  { path: "/spinning/waste?new=1", module: "spinning" },
  { path: `/spinning/waste?id=${madeOf("spinwaste")}`, module: "spinning" },
  { path: "/spinning/stages?stage=RING", module: "spinning" },
  // Weaving
  { path: "/weaving/warping?new=1", module: "weaving" },
  { path: `/weaving/warping?id=${sets.at(-1)!.id}`, module: "weaving" },
  ...(warped ? [{ path: `/weaving/warping?size=${warped.id}`, module: "weaving" as const }] : []),
  { path: `/weaving/beams?id=${id(world.all("pkgs"), "beam in store", (k) => k.kind === "beam" && k.status === "open")}`, module: "weaving" },
  { path: `/weaving/looms?id=${machine("L-032")}`, module: "weaving" },
  { path: `/weaving/shed?id=${machine("L-041")}`, module: "weaving" },
  { path: `/weaving/picks?id=${machine("L-020")}`, module: "weaving" },
  { path: "/weaving/doffs?new=1", module: "weaving" },
  { path: `/weaving/doffs?id=${madeOf("weave")}`, module: "weaving" },
  // Knitting
  { path: `/knitting/machines?id=${machine("KM-05")}`, module: "knitting" },
  { path: "/knitting/programmes?new=1", module: "knitting" },
  { path: `/knitting/programmes?id=${running}`, module: "knitting" },
  ...knitRuns.filter((x) => x.status === "planned").slice(0, 1).map((x) => ({ path: `/knitting/programmes?id=${x.id}`, module: "knitting" as const })),
  { path: "/knitting/rolls?new=1", module: "knitting" },
  { path: `/knitting/rolls?new=${running}`, module: "knitting" },
  { path: `/knitting/rolls?id=${madeOf("knit")}`, module: "knitting" },
  { path: "/knitting/yarn?issue=1", module: "knitting" },
  { path: `/orders/book/${knitRuns.find((x) => x.orderId)!.orderId}`, module: "sales" },
  // Production and the floor
  { path: `/make/register?id=${madeOf("laydown")}`, module: "daily" },
  { path: `/make/breakdowns?id=${id(world.all("breakdowns"), "open breakdown", (b) => b.status === "open")}`, module: "floor", user: "user_maint" },
  { path: `/make/breakdowns?id=${id(world.all("breakdowns"), "breakdown being repaired", (b) => b.status === "working")}`, module: "floor", user: "user_maint" },
  { path: `/make/checks?id=${id(world.all("floorChecks"), "open quality note", (c) => c.status === "open")}`, module: "floor", user: "user_quality" },
  { path: `/make/stops?id=${id(world.all("stops"), "open stop", (x) => !x.to)}`, module: "floor" },
  { path: "/make/stops?new=1", module: "floor" },
  { path: "/daily/new?dept=knitting", module: "daily", user: "user_knit" },
  { path: `/stock/labels?made=${madeOf("knit")}`, module: "inventory" },
  { path: `/floor/qc?pkg=${roll.code}`, module: "floor" },
  { path: "/floor/production", module: "floor", user: "user_floor_spn" },
  { path: "/floor/production", module: "floor", user: "user_floor_knt" },
  { path: "/floor", module: "floor", user: "user_floor_knt" },
];
