import { BUILT_MILESTONE, MODULES, type ModuleId } from "../src/config/modules";
import { SCREENS } from "../src/config/screens";
import { buildWorld } from "../src/seed/world";
import type { AppDb } from "../src/domain/core";
import { materialPlan } from "../src/domain/planning/mrp";
import { TENANT, TODAY } from "../src/seed/setup";

export const world: AppDb = buildWorld();
const built = new Set<string>(MODULES.filter((m) => m.milestone <= BUILT_MILESTONE).map((m) => m.id));
export const screens = SCREENS.filter((s) => built.has(s.module));

/** Someone whose role may do the work of each module. The administrator may only look at these. */
const MAKER: Record<string, string> = { planning: "user_merch", jobwork: "user_weave", costing: "user_cfo", sales: "user_merch", pd: "user_merch", procurement: "user_purchase", inventory: "user_stores", spinning: "user_spin", weaving: "user_weave", knitting: "user_knit", floor: "user_floor_wvg", processing: "user_process", garments: "user_garment", quality: "user_quality" };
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
const batches = world.all("procBatches");
const batch = (what: string, test: (x: (typeof batches)[number]) => boolean) => id(batches, what, test);
const toInspect = id(world.all("pkgs"), "finished roll waiting for inspection", (k) => k.kind === "roll" && k.status === "open" && k.locationId === "loc_prc_qc" && k.attrs.grade === undefined);
const ncrs = world.all("ncrs");
const sky = world.all("pkgs").find((k) => k.kind === "carton" && k.attrs.shade === "SH-301")!;
const orderNo = (number: string) => id(so, `order ${number}`, (o) => o.number === number);
const plans = world.all("orderPlans");
const replanned = id(plans, "replanned order", (p) => p.orderId === orderNo("SO/26-27/00003"));
const late = id(plans, "order replanned past its ship date", (p) => p.orderId === orderNo("SO/26-27/00009"));
const toBuyItem = materialPlan(world, TENANT, TODAY).find((m) => m.toBuy > 0)?.item.id ?? "";
const jobs = world.all("jobOrders");
const job = (number: string) => id(jobs, `job order ${number}`, (j) => j.number === number);
const moves = world.all("jobMoves");
const sheets = world.all("costSheets");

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
  // Processing
  { path: `/processing/batches?id=${batch("planned batch", (b) => b.status === "planned")}`, module: "processing" },
  { path: `/processing/batches?id=${batch("batch on the floor", (b) => b.status === "running" && !b.checks.length)}`, module: "processing" },
  { path: `/processing/batches?id=${batch("batch to strip", (b) => b.status === "running" && b.checks.at(-1)?.result === "strip")}`, module: "processing" },
  { path: `/processing/batches?id=${batch("finished batch", (b) => b.status === "done")}`, module: "processing" },
  { path: "/processing/batches?new=1", module: "processing" },
  { path: `/processing/recipes?id=${id(world.all("recipes"), "approved recipe", (x) => x.status === "approved")}`, module: "processing" },
  { path: `/processing/recipes?id=${id(world.all("recipes"), "draft recipe", (x) => x.status === "draft")}`, module: "processing" },
  { path: "/processing/recipes?new=1", module: "processing" },
  { path: `/processing/kitchen?id=${batch("batch to weigh out", (b) => b.status === "running" && !b.doses.length)}`, module: "processing" },
  { path: `/processing/inspection?roll=${toInspect}`, module: "processing" },
  { path: `/processing/inspection?id=${id(world.all("inspections"), "finished roll inspected", (x) => x.dept === "processing")}`, module: "processing" },
  { path: "/floor/production", module: "floor", user: "user_floor_prc" },
  { path: "/daily/new?dept=processing", module: "daily", user: "user_process" },
  // Garments
  { path: `/garments/cutting?id=${id(world.all("lays"), "cut lay", (x) => x.status === "cut")}`, module: "garments" },
  { path: "/garments/cutting?new=1", module: "garments" },
  { path: `/garments/lines?id=${machine("LN-09")}`, module: "garments" },
  { path: `/stock/trace?code=${sky.code}`, module: "inventory" },
  { path: "/floor/production", module: "floor", user: "user_floor_gmt" },
  { path: "/daily/new?dept=garments", module: "daily", user: "user_garment" },
  // Quality
  ...(["plans", "checks", "aql", "lab", "ncr", "holds", "certificates", "complaints"] as const).map((p) => ({ path: `/quality/${p}?new=1`, module: "quality" as const })),
  { path: `/quality/plans?id=${id(world.all("qcPlans"), "plan in use", (x) => x.active)}`, module: "quality" },
  { path: `/quality/checks?id=${id(world.all("qcChecks"), "failed check", (x) => x.result === "fail")}`, module: "quality" },
  { path: `/quality/aql?id=${id(world.all("aqls"), "failed final inspection", (x) => x.result === "fail")}`, module: "quality" },
  { path: `/quality/lab?id=${id(world.all("fabricTests"), "failed lab test", (x) => x.results.some((r) => !r.ok))}`, module: "quality" },
  ...(["open", "action", "verify", "closed"] as const).map((st) => ({ path: `/quality/ncr?id=${id(ncrs, `${st} report`, (x) => x.status === st)}`, module: "quality" as const })),
  { path: `/quality/holds?id=${id(world.all("holds"), "goods on hold", (x) => x.status === "held")}`, module: "quality" },
  { path: `/quality/certificates?id=${id(world.all("certs"), "certificate ending soon", (x) => x.validTo > "2026-12-03" && x.validTo < "2027-02-01")}`, module: "quality" },
  { path: `/quality/complaints?id=${id(world.all("complaints"), "open complaint", (x) => x.status === "open")}`, module: "quality" },
  { path: `/quality/fourpoint?id=${id(world.all("inspections"), "roll with faults", (x) => x.faults.length > 2)}`, module: "quality" },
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
  // Planning
  { path: `/planning/tna?id=${replanned}`, module: "planning" },
  { path: `/planning/tna?id=${late}`, module: "planning" },
  { path: "/planning/tna?new=1", module: "planning" },
  { path: `/planning/capacity?dept=processing&order=${orderNo("SO/26-27/00003")}`, module: "planning" },
  { path: "/planning/capacity?dept=garments", module: "planning" },
  { path: `/planning/materials?id=${toBuyItem}`, module: "planning" },
  { path: "/planning/materials?show=buy", module: "planning" },
  { path: `/planning/templates?id=${id(world.all("tnaTemplates"), "template", (t) => t.active)}`, module: "planning" },
  { path: "/planning/templates?id=new", module: "planning" },
  // Job work
  { path: `/jobwork/orders?id=${job("JWO/26-27/0001")}`, module: "jobwork" },
  { path: `/jobwork/orders?id=${job("JWO/26-27/0003")}`, module: "jobwork" },
  { path: `/jobwork/orders?id=${job("JWO/26-27/0002")}`, module: "jobwork", user: "user_knit" },
  { path: "/jobwork/orders?new=1", module: "jobwork" },
  { path: `/jobwork/challans?id=${id(moves, "goods sent", (m) => m.kind === "send")}`, module: "jobwork" },
  { path: `/jobwork/challans?id=${id(moves, "goods received back", (m) => m.kind === "receive")}`, module: "jobwork" },
  { path: `/jobwork/challans?id=${id(moves, "work done", (m) => m.kind === "work")}`, module: "jobwork", user: "user_knit" },
  { path: `/jobwork/bills?id=${id(world.all("jobBills"), "job worker's bill", (b) => b.recovery > 0)}`, module: "jobwork", user: "user_cfo" },
  { path: "/jobwork/stock?way=in", module: "jobwork" },
  { path: "/jobwork/itc04?half=before", module: "jobwork", user: "user_cfo" },
  // Costing
  { path: `/costing?id=${orderNo("SO/26-27/00013")}`, module: "costing" },
  { path: `/costing?id=${orderNo("SO/26-27/00009")}`, module: "costing" },
  { path: `/costing/sheets?id=${id(sheets, "approved sheet", (x) => x.status === "approved" && x.kind === "garment")}`, module: "costing" },
  { path: "/costing/sheets?new=1", module: "costing" },
  { path: `/costing/sheets?new=1&from=${id(sheets, "yarn sheet", (x) => x.kind === "yarn")}`, module: "costing" },
];
