import { z } from "zod";
import { addDays, diffDays, fmtDay, type Day } from "@/engine/dates";
import { DEPTS, type Dept } from "@/config/modules";
import { command, must, newId, rule, zDay, zText, type Ctx, type T } from "../core";
import { OWN } from "../ledgers/stock";
import { freeAt } from "../inventory/queries";
import { lineQty } from "../sales/queries";
import { explode, flatten } from "../textile/bom";
import { TNA_EVENTS, SALE_KINDS, type OrderPlan, type PlanStage, type PlanTask, type SalesOrder, type TnaTemplate } from "../schema";
import { EVENT_NAME, dateFrom, fitOffsets, planFor } from "./tna";

const zTask = z.object({
  id: z.string(),
  name: zText("the task"),
  role: z.string(),
  offset: z.number("Enter the days before shipping.").int("Whole days.").min(-400, "More than 400 days before shipping looks wrong.").max(0, "A task cannot fall after shipping."),
  event: z.enum([...TNA_EVENTS, ""]),
  critical: z.boolean(),
});
const zStage = z.object({ dept: z.enum(DEPTS), from: z.number().int().max(0), to: z.number().int().max(0) });

export const saveTemplate = command({
  name: "planning.template",
  module: "planning",
  action: "edit",
  input: z.object({
    id: z.string(),
    code: zText("a code"),
    name: zText("a name"),
    kind: z.enum(SALE_KINDS),
    leadDays: z.number("Enter the usual lead time.").int().min(7, "At least a week.").max(400, "More than 400 days looks wrong."),
    tasks: z.array(zTask).min(1, "Add at least one task."),
    stages: z.array(zStage),
    active: z.boolean(),
  }),
  run: (tx, i, ctx): TnaTemplate => {
    i.stages.forEach((s, n) => rule(s.from < s.to, "A stage must start before it ends.", `stages.${n}.from`));
    rule(new Set(i.stages.map((s) => s.dept)).size === i.stages.length, "A department is in the stages twice.", "stages");
    i.tasks.forEach((t, n) => rule(-t.offset <= i.leadDays, "This task falls before the usual lead time starts.", `tasks.${n}.offset`));
    const code = i.code.trim().toUpperCase();
    rule(!tx.all("tnaTemplates").some((t) => t.tenantId === ctx.tenantId && t.code === code && t.id !== i.id), `Template ${code} already exists.`, "code");
    const tasks = i.tasks.map((t, n) => ({ ...t, id: t.id || `t${n + 1}` }));
    const row = { ...i, code, tasks };
    if (i.id) return tx.update("tnaTemplates", must(tx, "tnaTemplates", i.id).id, row);
    return tx.insert("tnaTemplates", { ...row, id: newId(tx, "tna"), tenantId: ctx.tenantId });
  },
  summary: (_i, o) => `Time-and-action template ${o.code} saved`,
  ref: (_i, o) => o.id,
});

/** The departments an order still needs, from its materials netted against free stock today. */
function stagesFor(tx: T, ctx: Ctx, o: SalesOrder, t: TnaTemplate, have: number): PlanStage[] {
  const used = new Map<string, number>();
  const take = (itemId: string, qty: number): number => {
    let free = 0;
    for (const b of tx.by("stockBals", "item", itemId)) {
      if (b.ownerId !== OWN || b.qty <= 0) continue;
      const loc = tx.get("locations", b.locationId);
      if (!loc || loc.use === "waste" || loc.use === "hold" || loc.kind === "transit") continue;
      free += Math.max(0, freeAt(tx, b, b.qty, o.id));
    }
    const got = Math.min(qty, Math.max(0, free - (used.get(itemId) ?? 0)));
    used.set(itemId, (used.get(itemId) ?? 0) + got);
    return got;
  };
  const merged = new Map<string, PlanStage>();
  for (const l of o.lines) {
    const item = must(tx, "items", l.itemId);
    // The ordered goods are always made for the order; only what goes into them may come from stock.
    const root = explode(tx, ctx.tenantId, item, lineQty(l), { take: (id, q) => (id === item.id ? 0 : take(id, q)) });
    for (const n of flatten(root)) {
      const it = must(tx, "items", n.itemId);
      const make = n.qty - n.fromStock;
      if (!n.maker || it.kind === "mixing" || make <= 0) continue;
      const ts = t.stages.find((s) => s.dept === n.maker);
      if (!ts) continue;
      const key = `${n.maker}|${it.id}`;
      const start = dateFrom(o.shipDate, fitOffsets(ts.from, t.leadDays, have));
      const end = dateFrom(o.shipDate, fitOffsets(ts.to, t.leadDays, have));
      const had = merged.get(key);
      merged.set(key, { dept: n.maker as Dept, itemId: it.id, qty: (had?.qty ?? 0) + make, start, end, originalStart: start, originalEnd: end });
    }
  }
  return [...merged.values()].sort((a, b) => DEPTS.indexOf(a.dept) - DEPTS.indexOf(b.dept));
}

export const planOrder = command({
  name: "planning.plan",
  module: "planning",
  action: "create",
  input: z.object({ orderId: z.string().min(1, "Choose an order."), templateId: z.string().min(1, "Choose a template.") }),
  run: (tx, i, ctx): OrderPlan => {
    const o = must(tx, "salesOrders", i.orderId);
    rule(o.status === "confirmed", "Only a confirmed order can be planned.", "orderId");
    rule(!planFor(tx, o.id), `${o.number} already has a plan. Replan it instead.`, "orderId");
    const t = must(tx, "tnaTemplates", i.templateId);
    rule(t.active, "That template is not in use.", "templateId");
    rule(t.kind === o.kind, `That template is for ${t.kind} orders.`, "templateId");
    const from = o.confirmedOn || ctx.today;
    const have = Math.max(1, diffDays(o.shipDate, from));
    const items = o.lines.map((l) => must(tx, "items", l.itemId));
    const dyed = items.some((x) => x.kind === "garment" || (x.kind === "finished" && !/bleach/i.test(String(x.attrs.finish ?? ""))));
    const garment = items.some((x) => x.kind === "garment");
    const tasks: PlanTask[] = t.tasks
      .filter((x) => (x.event !== "labdip" || dyed) && ((x.event !== "techpack" && x.event !== "pp" && x.event !== "cut" && x.event !== "sewing" && x.event !== "aql") || garment))
      .map((x) => {
        const planned = x.event === "confirm" ? from : dateFrom(o.shipDate, fitOffsets(x.offset, t.leadDays, have));
        return { id: x.id, name: x.name || (x.event ? EVENT_NAME[x.event] : ""), role: x.role, event: x.event, critical: x.critical, planned, original: planned, done: "", doneBy: "", note: "" };
      });
    const stages = stagesFor(tx, ctx, o, t, have);
    // Material the order can take from stock today needs no date of its own: it is ticked as covered.
    const has = (d: Dept) => stages.some((s) => s.dept === d);
    const covered = (e: string) =>
      (e === "yarn" && o.kind !== "yarn" && !has("spinning")) || (e === "grey" && o.kind !== "grey" && !has("weaving") && !has("knitting")) || (e === "fabric" && o.kind === "garment" && !has("processing"));
    const ticked = tasks.map((x) => (covered(x.event) ? { ...x, done: from, doneBy: ctx.userId, note: "Covered from stock when planned." } : x));
    return tx.insert("orderPlans", { id: newId(tx, "pln"), tenantId: ctx.tenantId, orderId: o.id, templateId: t.id, tasks: ticked, stages, replans: [], status: "active", by: ctx.userId });
  },
  summary: (_i, o, r) => `Planned ${r.get("salesOrders", o.orderId)?.number}: ${o.tasks.length} tasks, ${o.stages.length} stages`,
  ref: (_i, o) => o.id,
});

const activePlan = (tx: T, id: string): OrderPlan => {
  const p = must(tx, "orderPlans", id);
  rule(p.status === "active", "This plan is closed.");
  return p;
};

/** Ticks a task off by hand, or clears a tick made by hand. Tasks the records tick off cannot be cleared here. */
export const markTask = command({
  name: "planning.mark",
  module: "planning",
  action: "edit",
  input: z.object({ planId: z.string(), taskId: z.string(), done: z.union([zDay, z.literal("")]), note: z.string() }),
  run: (tx, i, ctx): OrderPlan => {
    const p = activePlan(tx, i.planId);
    const t = p.tasks.find((x) => x.id === i.taskId);
    rule(t, "That task is not in the plan.");
    if (i.done) rule(i.done <= ctx.today, "A task cannot be done in the future.", "done");
    const o = must(tx, "salesOrders", p.orderId);
    if (i.done) rule(!o.confirmedOn || i.done >= o.confirmedOn, "That is before the order was confirmed.", "done");
    return tx.update("orderPlans", p.id, { tasks: p.tasks.map((x) => (x.id === t.id ? { ...x, done: i.done, doneBy: i.done ? ctx.userId : "", note: i.note.trim() || x.note } : x)) });
  },
  summary: (i, o) => `${o.tasks.find((t) => t.id === i.taskId)?.name}: ${i.done ? `done ${fmtDay(i.done)}` : "tick cleared"}`,
  ref: (_i, o) => o.id,
});

/**
 * Moves a task to a new date. With `carry`, every open task and stage after it moves by the same number of days,
 * which is how a delay is passed down the line. The first plan is kept beside the new one.
 */
export const replanTask = command({
  name: "planning.replan",
  module: "planning",
  action: "edit",
  input: z.object({ planId: z.string(), taskId: z.string(), date: zDay, carry: z.boolean(), reason: zText("why it moves") }),
  run: (tx, i, ctx): OrderPlan => {
    const p = activePlan(tx, i.planId);
    const t = p.tasks.find((x) => x.id === i.taskId);
    rule(t, "That task is not in the plan.");
    rule(!t.done, "This task is done. Clear the tick first.", "date");
    const delta = diffDays(i.date, t.planned);
    rule(delta !== 0, "Choose a different date.", "date");
    const o = must(tx, "salesOrders", p.orderId);
    rule(!o.confirmedOn || i.date >= o.confirmedOn, "That is before the order was confirmed.", "date");
    const after = (d: Day) => d > t.planned;
    const tasks = p.tasks.map((x) => (x.id === t.id ? { ...x, planned: i.date } : i.carry && !x.done && x.event !== "confirm" && after(x.planned) ? { ...x, planned: addDays(x.planned, delta) } : x));
    const stages = i.carry ? p.stages.map((s) => (s.start >= t.planned || s.end > t.planned ? { ...s, start: s.start >= t.planned ? addDays(s.start, delta) : s.start, end: addDays(s.end, delta) } : s)) : p.stages;
    return tx.update("orderPlans", p.id, { tasks, stages, replans: [...p.replans, { date: ctx.today, at: t.name, by: ctx.userId, reason: i.reason.trim(), was: t.planned, now: i.date }] });
  },
  summary: (i, o) => `Replanned ${o.tasks.find((t) => t.id === i.taskId)?.name} to ${fmtDay(i.date)}${i.carry ? ", with the tasks after it" : ""}`,
  ref: (_i, o) => o.id,
});

/** Moves a department's stage for an order: its days on the capacity plan. */
export const moveStage = command({
  name: "planning.stage",
  module: "planning",
  action: "edit",
  input: z.object({ planId: z.string(), dept: z.enum(DEPTS), start: zDay, end: zDay, reason: zText("why it moves") }),
  run: (tx, i, ctx): OrderPlan => {
    const p = activePlan(tx, i.planId);
    rule(i.start <= i.end, "The stage must start before it ends.", "end");
    const mine = p.stages.filter((s) => s.dept === i.dept);
    rule(mine.length > 0, "That department has no stage in this plan.", "dept");
    const was = mine[0]!;
    rule(was.start !== i.start || was.end !== i.end, "Choose different days.", "start");
    const o = must(tx, "salesOrders", p.orderId);
    rule(!o.confirmedOn || i.start >= o.confirmedOn, "That is before the order was confirmed.", "start");
    return tx.update("orderPlans", p.id, {
      stages: p.stages.map((s) => (s.dept === i.dept ? { ...s, start: i.start, end: i.end } : s)),
      replans: [...p.replans, { date: ctx.today, at: `${i.dept[0]!.toUpperCase()}${i.dept.slice(1)} stage`, by: ctx.userId, reason: i.reason.trim(), was: was.end, now: i.end }],
    });
  },
  summary: (i, o, r) => `${r.get("salesOrders", o.orderId)?.number}: ${i.dept} moved to ${fmtDay(i.start)} to ${fmtDay(i.end)}`,
  ref: (_i, o) => o.id,
});
