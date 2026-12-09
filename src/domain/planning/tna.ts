import { addDays, diffDays, type Day } from "@/engine/dates";
import { mulDiv, type Milli } from "@/engine/num";
import type { Dept } from "@/config/modules";
import type { R } from "../core";
import { lineQty, orderQty } from "../sales/queries";
import { explode, flatten, issuedPack } from "../textile/bom";
import type { Item, OrderPlan, PlanStage, PlanTask, Production, SalesOrder, TnaEvent } from "../schema";

export const EVENT_NAME: Record<TnaEvent, string> = {
  confirm: "Order confirmed",
  labdip: "Lab dip approved",
  techpack: "Tech pack issued",
  pp: "Pre-production sample approved",
  yarn: "Yarn in house",
  grey: "Grey fabric ready",
  fabric: "Finished fabric in house",
  cut: "Cutting started",
  sewing: "Sewing started",
  aql: "Final inspection passed",
  packed: "Packed",
  ship: "Shipped",
};
/** How each task is ticked off when the records show it happened. */
export const EVENT_RULE: Record<TnaEvent, string> = {
  confirm: "The order was confirmed.",
  labdip: "A lab dip for the order was approved by the buyer.",
  techpack: "A tech pack for the style was issued.",
  pp: "A pre-production sample for the order was approved.",
  yarn: "The yarn the order needs was made or held for it, or yarn was first put on a machine for it.",
  grey: "The grey cloth the order needs was made or held for it, or the grey was first dyed or cut for it.",
  fabric: "The finished cloth the order needs was made or held for it, or cutting started.",
  cut: "The first cutting entry for the order.",
  sewing: "The first day a sewing line worked on the order.",
  aql: "The first final inspection of the order that passed.",
  packed: "All the order's quantity was packed or made.",
  ship: "The order was shipped.",
};

/** The share of a need that counts as covered: a little short is normal. */
const COVER_BP = 9_500;
/** What each department's step makes, for reading progress off production entries. */
export const DEPT_KINDS: Record<Dept, string[]> = { spinning: ["cone", "jobwork"], weaving: ["weave", "fell", "jobwork"], knitting: ["knit", "jobwork"], processing: ["dye", "jobwork"], garments: ["pack", "jobwork"] };

const prodsOf = (r: R, orderId: string): Production[] => r.by("productions", "order", orderId).filter((p) => p.status === "posted").sort((a, b) => (a.date < b.date ? -1 : 1));
const firstOf = (ps: Production[], kinds: string[]): Day => ps.find((p) => kinds.includes(p.kind))?.date ?? "";
const earliest = (...ds: Day[]): Day => ds.filter(Boolean).sort()[0] ?? "";

/** What the order needs of each kind of goods, all the way down, before any stock is used. */
export function needByKind(r: R, o: SalesOrder): Map<string, { itemIds: Set<string>; qty: Milli }> {
  const out = new Map<string, { itemIds: Set<string>; qty: Milli }>();
  for (const l of o.lines) {
    const item = r.get("items", l.itemId);
    if (!item) continue;
    for (const n of flatten(explode(r, o.tenantId, item, lineQty(l)))) {
      const it = r.get("items", n.itemId);
      if (!it) continue;
      const k = it.kind === "grey" ? "grey" : it.kind;
      const x = out.get(k) ?? { itemIds: new Set<string>(), qty: 0 };
      x.itemIds.add(it.id);
      x.qty += n.qty;
      out.set(k, x);
    }
  }
  return out;
}

/** The day the order's need of one kind was covered by goods made for it or held for it. */
function coveredOn(r: R, o: SalesOrder, ps: Production[], kind: string, need: { itemIds: Set<string>; qty: Milli } | undefined): Day {
  if (!need || need.qty <= 0) return "";
  const target = mulDiv(need.qty, COVER_BP, 10_000);
  const events: [Day, Milli][] = [];
  for (const p of ps) for (const x of p.outputs) if (need.itemIds.has(x.itemId)) events.push([p.date, x.qty]);
  for (const v of r.by("reservations", "order", o.id)) if (need.itemIds.has(v.itemId) && v.status !== "released") events.push([v.date, v.qty]);
  events.sort((a, b) => (a[0] < b[0] ? -1 : 1));
  let sum = 0;
  for (const [d, q] of events) {
    sum += q;
    if (sum >= target) return d;
  }
  return "";
}
const approvedOn = (r: R, orderId: string, type: string): Day =>
  r
    .by("samples", "order", orderId)
    .filter((s) => s.type === type && s.status === "approved")
    .map((s) => [...s.rounds].reverse().find((x) => x.result === "approved")?.decidedOn ?? "")
    .filter(Boolean)
    .sort()[0] ?? "";

/** The day each event happened for an order, from its records. Missing means not yet. */
export function eventDates(r: R, o: SalesOrder): Partial<Record<TnaEvent, Day>> {
  const ps = prodsOf(r, o.id);
  const need = needByKind(r, o);
  const kindOf = (id: string): Item | undefined => r.get("items", id);
  const sold = o.lines.map((l) => kindOf(l.itemId)?.kind ?? "");
  const cut = firstOf(ps, ["cut"]);
  const dyed = firstOf(ps, ["dye"]);
  const spun = firstOf(ps, ["warp", "knit"]);
  const plans = r.all("linePlans").filter((x) => x.orderId === o.id);
  const sewing = r
    .all("lineDays")
    .filter((d) => d.orderId === o.id && d.hours.some((h) => h > 0))
    .map((d) => d.date)
    .sort()[0];
  const packedQty = (kinds: string[]) => {
    const ids = new Set(o.lines.map((l) => l.itemId));
    const target = mulDiv(orderQty(o), 9_800, 10_000);
    let sum = 0;
    for (const p of ps)
      if (kinds.includes(p.kind))
        for (const x of p.outputs)
          if (ids.has(x.itemId)) {
            sum += x.qty;
            if (sum >= target) return p.date;
          }
    return "";
  };
  const packs = o.lines.map((l) => issuedPack(r, l.itemId)?.issuedOn ?? "").filter(Boolean);
  const aql = r
    .all("aqls")
    .filter((a) => a.orderId === o.id && a.result === "pass")
    .map((a) => a.date)
    .sort()[0];
  const out: Partial<Record<TnaEvent, Day>> = {
    confirm: o.confirmedOn || undefined,
    labdip: approvedOn(r, o.id, "labdip") || undefined,
    pp: approvedOn(r, o.id, "pp") || undefined,
    techpack: packs.length === o.lines.length ? packs.sort().at(-1) : undefined,
    yarn: earliest(coveredOn(r, o, ps, "yarn", need.get("yarn")), spun, dyed, cut) || undefined,
    grey: earliest(coveredOn(r, o, ps, "grey", need.get("grey")), dyed, cut) || undefined,
    fabric: earliest(coveredOn(r, o, ps, "finished", need.get("finished")), cut) || undefined,
    cut: cut || undefined,
    sewing: sewing ?? (plans.length ? undefined : firstOf(ps, ["pack"]) || undefined),
    aql,
    packed: (sold.includes("garment") ? packedQty(["pack"]) : sold.includes("finished") ? packedQty(["dye", "jobwork"]) : sold.includes("grey") ? packedQty(["weave", "fell", "knit"]) : packedQty(["cone"])) || undefined,
    ship: o.status === "shipped" ? o.shipDate : undefined,
  };
  return out;
}

export type TaskState = "done" | "doneLate" | "late" | "due" | "open";
export interface TaskView {
  t: PlanTask;
  doneOn: Day;
  /** Ticked off by the records, not by hand. */
  auto: boolean;
  /** Days past the plan: late if open, how late it finished if done. */
  late: number;
  state: TaskState;
}
export function taskView(t: PlanTask, ev: Partial<Record<TnaEvent, Day>>, today: Day): TaskView {
  const auto = t.event ? (ev[t.event] ?? "") : "";
  const doneOn = t.done || auto;
  if (doneOn) {
    const late = Math.max(0, diffDays(doneOn, t.planned));
    return { t, doneOn, auto: !t.done && !!auto, late, state: late > 0 ? "doneLate" : "done" };
  }
  const late = diffDays(today, t.planned);
  return { t, doneOn: "", auto: false, late: Math.max(0, late), state: late > 0 ? "late" : late >= -7 ? "due" : "open" };
}

export interface StageView {
  s: PlanStage;
  item?: Item;
  made: Milli;
  /** First and last day anything was made for it. */
  from: Day;
  to: Day;
  state: "done" | "running" | "late" | "waiting";
  /** Days the stage is behind its planned end. */
  late: number;
}
export function stageView(r: R, orderId: string, s: PlanStage, today: Day, ps = prodsOf(r, orderId)): StageView {
  const mine = ps.filter((p) => DEPT_KINDS[s.dept].includes(p.kind) && p.outputs.some((x) => x.itemId === s.itemId));
  // Goods held for the order count as made: they are ready and set aside for it.
  const held = r.by("reservations", "order", orderId).filter((v) => v.itemId === s.itemId && v.status !== "released").reduce((a, v) => a + v.qty, 0);
  const made = held + mine.reduce((a, p) => a + p.outputs.filter((x) => x.itemId === s.itemId).reduce((b, x) => b + x.qty, 0), 0);
  const done = s.qty > 0 && made >= mulDiv(s.qty, COVER_BP, 10_000);
  const from = mine[0]?.date ?? "";
  const to = mine.at(-1)?.date ?? "";
  const late = done ? Math.max(0, diffDays(to, s.end)) : Math.max(0, diffDays(today, s.end));
  const state = done ? "done" : late > 0 ? "late" : made > 0 || s.start <= today ? "running" : "waiting";
  return { s, item: r.get("items", s.itemId), made, from, to, state, late };
}

export type Risk = "late" | "risk" | "ok" | "done";
export const RISK_TEXT: Record<Risk, string> = { late: "Late", risk: "At risk", ok: "On plan", done: "Done" };
export interface PlanView {
  plan: OrderPlan;
  order: SalesOrder;
  tasks: TaskView[];
  stages: StageView[];
  /** Critical tasks past their date and still open. */
  critical: TaskView[];
  late: TaskView[];
  next?: TaskView;
  /** Days between the last stage's planned end and the ship date; negative means it ends after shipping. */
  buffer: number;
  risk: Risk;
}
export function planView(r: R, plan: OrderPlan, today: Day): PlanView | undefined {
  const order = r.get("salesOrders", plan.orderId);
  if (!order) return undefined;
  const ev = eventDates(r, order);
  const ps = prodsOf(r, order.id);
  const tasks = plan.tasks.map((t) => taskView(t, ev, today)).sort((a, b) => (a.t.planned < b.t.planned ? -1 : a.t.planned > b.t.planned ? 1 : 0));
  const stages = plan.stages.map((s) => stageView(r, order.id, s, today, ps));
  const late = tasks.filter((t) => t.state === "late");
  const critical = late.filter((t) => t.t.critical);
  // The buffer is the time between the last stage and the buyer's date; a ship task moved past that date eats it.
  const ship = tasks.find((t) => t.t.event === "ship");
  const lastEnd = [...plan.stages.map((s) => s.end), ...(ship && ship.t.planned > order.shipDate ? [ship.t.planned] : [])].sort().at(-1) ?? order.shipDate;
  const buffer = diffDays(order.shipDate, lastEnd);
  const allDone = tasks.every((t) => t.doneOn) || order.status === "shipped";
  const stageLate = stages.some((s) => s.state === "late");
  const risk: Risk = allDone ? "done" : critical.length > 0 || buffer < 0 || today > order.shipDate ? "late" : late.length > 0 || stageLate || buffer < 3 ? "risk" : "ok";
  return { plan, order, tasks, stages, critical, late, next: tasks.find((t) => !t.doneOn), buffer, risk };
}
/** Active plans of open orders. A cancelled order's plan drops out with it. */
export const plansOf = (r: R, tenantId: string): OrderPlan[] =>
  r.all("orderPlans").filter((p) => p.tenantId === tenantId && p.status === "active" && r.get("salesOrders", p.orderId)?.status === "confirmed");
export const planFor = (r: R, orderId: string): OrderPlan | undefined => r.by("orderPlans", "order", orderId).find((p) => p.status !== "cancelled");

/** Spreads template offsets into the time the order has, so a short order keeps the same order of steps. */
export function fitOffsets(offset: number, leadDays: number, have: number): number {
  return have >= leadDays || leadDays <= 0 ? offset : Math.round((offset * have) / leadDays);
}
export const dateFrom = (shipDate: Day, offset: number): Day => addDays(shipDate, offset);
