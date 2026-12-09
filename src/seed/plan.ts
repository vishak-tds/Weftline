import { addDays, type Day } from "@/engine/dates";
import { execute, type AppDb, type Ctx } from "@/domain/core";
import { approveCostSheet, saveCostSheet } from "@/domain/costing/commands";
import { costDefaults } from "@/domain/costing/queries";
import { markTask, moveStage, planOrder, replanTask, saveTemplate } from "@/domain/planning/commands";
import { eventDates, planFor } from "@/domain/planning/tna";
import type { Dept } from "@/config/modules";
import type { SaleKind, TnaEvent } from "@/domain/schema";
import { hash } from "./random";
import { TENANT } from "./setup";

const at = (userId: string, day: Day, time: string): Ctx => ({ tenantId: TENANT, userId, today: day, now: `${day}T${time}` });

type T = [name: string, role: string, offset: number, event: TnaEvent | "", critical: boolean];
const TEMPLATES: { code: string; name: string; kind: SaleKind; leadDays: number; tasks: T[]; stages: [Dept, number, number][] }[] = [
  {
    code: "TNA-GMT",
    name: "Garment export order",
    kind: "garment",
    leadDays: 110,
    tasks: [
      ["Order confirmed", "Merchandising", -110, "confirm", true],
      ["Lab dip approved", "Merchandising", -95, "labdip", true],
      ["Tech pack issued", "Merchandising", -90, "techpack", false],
      ["Yarn in house", "Purchase", -80, "yarn", false],
      ["Grey fabric ready", "Weaving or knitting", -58, "grey", false],
      ["Finished fabric in house", "Processing", -40, "fabric", true],
      ["Pre-production sample approved", "Merchandising", -36, "pp", true],
      ["Cutting started", "Garments", -32, "cut", false],
      ["Sewing started", "Garments", -28, "sewing", false],
      ["Final inspection passed", "Quality", -6, "aql", true],
      ["Packed", "Garments", -4, "packed", false],
      ["Shipped", "Dispatch", 0, "ship", true],
    ],
    stages: [["spinning", -100, -80], ["weaving", -82, -58], ["knitting", -78, -58], ["processing", -60, -40], ["garments", -34, -5]],
  },
  {
    code: "TNA-FAB",
    name: "Finished fabric order",
    kind: "finished",
    leadDays: 90,
    tasks: [
      ["Order confirmed", "Merchandising", -90, "confirm", true],
      ["Lab dip approved", "Merchandising", -75, "labdip", true],
      ["Yarn in house", "Purchase", -65, "yarn", false],
      ["Grey fabric ready", "Weaving or knitting", -40, "grey", false],
      ["Finished fabric ready", "Processing", -8, "fabric", true],
      ["Packed", "Processing", -3, "packed", false],
      ["Shipped", "Dispatch", 0, "ship", true],
    ],
    stages: [["spinning", -85, -65], ["weaving", -66, -38], ["knitting", -60, -38], ["processing", -36, -8]],
  },
  {
    code: "TNA-GREY",
    name: "Grey fabric order",
    kind: "grey",
    leadDays: 60,
    tasks: [
      ["Order confirmed", "Merchandising", -60, "confirm", true],
      ["Yarn in house", "Purchase", -48, "yarn", false],
      ["Grey fabric ready", "Weaving or knitting", -6, "grey", true],
      ["Shipped", "Dispatch", 0, "ship", true],
    ],
    stages: [["spinning", -58, -46], ["weaving", -46, -6], ["knitting", -40, -6]],
  },
  {
    code: "TNA-YARN",
    name: "Yarn order",
    kind: "yarn",
    leadDays: 45,
    tasks: [
      ["Order confirmed", "Merchandising", -45, "confirm", true],
      ["Yarn spun and packed", "Spinning", -5, "yarn", true],
      ["Shipped", "Dispatch", 0, "ship", true],
    ],
    stages: [["spinning", -40, -5]],
  },
];

/** The templates the merchandising team starts from. */
export function seedTemplates(db: AppDb, day: Day): void {
  for (const t of TEMPLATES) {
    if (db.all("tnaTemplates").some((x) => x.code === t.code)) continue;
    execute(
      db,
      saveTemplate,
      {
        id: "",
        code: t.code,
        name: t.name,
        kind: t.kind,
        leadDays: t.leadDays,
        tasks: t.tasks.map(([name, role, offset, event, critical], n) => ({ id: `t${n + 1}`, name, role, offset, event, critical })),
        stages: t.stages.map(([dept, from, to]) => ({ dept, from, to })),
        active: true,
      },
      at("user_merch", day, "11:00"),
    );
  }
}

/**
 * Orders confirmed on a day are planned and costed that day: a plan from the template for their kind, and a cost
 * sheet for each item, approved by finance in the afternoon. Anything already planned or costed is left alone.
 */
export function planDay(db: AppDb, day: Day): void {
  planNew(db, day);
  tickByHand(db, day);
  replanStories(db, day);
}
function planNew(db: AppDb, day: Day): void {
  const orders = db.all("salesOrders").filter((o) => o.status === "confirmed" && o.confirmedOn && o.confirmedOn <= day);
  for (const o of orders) {
    if (!planFor(db, o.id)) {
      const t = db.all("tnaTemplates").find((x) => x.kind === o.kind && x.active);
      if (t) execute(db, planOrder, { orderId: o.id, templateId: t.id }, at("user_merch", day, "11:20"));
    }
    for (const itemId of new Set(o.lines.map((l) => l.itemId))) {
      if (db.by("costSheets", "item", itemId).some((s) => s.orderId === o.id)) continue;
      const item = db.get("items", itemId)!;
      const d = costDefaults(db, TENANT, item, o);
      if (!d) continue;
      const sheet = execute(db, saveCostSheet, { id: "", date: day, kind: d.kind, itemId, orderId: o.id, inputs: d.inputs, price: d.price, note: "" }, at("user_merch", day, "11:40")).out;
      execute(db, approveCostSheet, { id: sheet.id }, at("user_cfo", day, "16:30"));
    }
  }
}

/** Approvals the team had by mail and ticks by hand, a few days after the date. These stay open, for the story. */
const KEEP_OPEN = new Set(["labdip|SO/26-27/00022", "labdip|SO/26-27/00023", "pp|SO/26-27/00008", "pp|SO/26-27/00012"]);
function tickByHand(db: AppDb, day: Day): void {
  for (const p of db.all("orderPlans")) {
    const o = db.get("salesOrders", p.orderId);
    if (!o || o.status !== "confirmed" || p.status !== "active") continue;
    const ev = eventDates(db, o);
    for (const t of p.tasks) {
      if (t.done || (t.event !== "labdip" && t.event !== "techpack" && t.event !== "pp") || ev[t.event] || KEEP_OPEN.has(`${t.event}|${o.number}`)) continue;
      const on = addDays(t.planned, hash(`${o.id}|${t.id}`) % 4);
      if (on !== day) continue;
      execute(db, markTask, { planId: p.id, taskId: t.id, done: on, note: t.event === "techpack" ? "Issued to the factory by mail." : "Buyer approved by mail." }, at("user_merch", day, "17:10"));
    }
  }
}

/** Two orders behind at the process house: one replanned to still ship on time, one that cannot. */
function replanStories(db: AppDb, day: Day): void {
  const plan = (number: string) => {
    const o = db.all("salesOrders").find((x) => x.number === number);
    return o ? planFor(db, o.id) : undefined;
  };
  const task = (p: NonNullable<ReturnType<typeof plan>>, event: string) => p.tasks.find((t) => t.event === event);
  const done = (p: NonNullable<ReturnType<typeof plan>>, reason: string) => p.replans.some((r) => r.reason === reason);
  if (day === "2026-12-01") {
    const p = plan("SO/26-27/00003");
    const why = "Half the poplin is still waiting for the stenter. The process house needs four more days; packing is squeezed so the ship date holds.";
    const fab = p && task(p, "fabric");
    if (p && fab && !fab.done && !done(p, why)) {
      const c = at("user_merch", day, "14:30");
      execute(db, replanTask, { planId: p.id, taskId: fab.id, date: "2026-12-06", carry: false, reason: why }, c);
      const pk = task(db.get("orderPlans", p.id)!, "packed");
      if (pk && !pk.done) execute(db, replanTask, { planId: p.id, taskId: pk.id, date: "2026-12-08", carry: false, reason: "Packing in two days instead of five, on both shifts." }, c);
      const st = db.get("orderPlans", p.id)!.stages.find((s) => s.dept === "processing");
      if (st) execute(db, moveStage, { planId: p.id, dept: "processing", start: st.start, end: "2026-12-06", reason: "Stenter time added for the rest of the poplin." }, c);
    }
  }
  if (day === "2026-12-02") {
    const p = plan("SO/26-27/00009");
    const why = "The rotary printer was down for two days and three screens are being engraved again. Printing ends a week later, and everything after it moves.";
    const fab = p && task(p, "fabric");
    if (p && fab && !fab.done && !done(p, why)) execute(db, replanTask, { planId: p.id, taskId: fab.id, date: addDays(fab.planned, 7), carry: true, reason: why }, at("user_merch", day, "11:00"));
  }
}
