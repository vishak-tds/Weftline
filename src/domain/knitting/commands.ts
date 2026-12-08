import { z } from "zod";
import { allocate, fmtQty, fmtQu } from "@/engine/num";
import { command, groupNumber, must, newId, requireUnit, rule, zDay, zNonNeg, zPos, type Ctx, type T } from "../core";
import { placeFor } from "../org/places";
import { inspect, zInspect } from "../production/inspect";
import { freeHere, lotFor, postProduction, reverseProduction, type Piece } from "../production/post";
import { isKnit } from "../weaving/calc";
import type { Inspection, KnitRun, Production, Unit } from "../schema";

const zShift = z.string().min(1, "Choose a shift.");
function unitOf(tx: T, ctx: Ctx, unitId: string): Unit {
  const u = tx.get("units", unitId);
  rule(u && u.tenantId === ctx.tenantId && u.dept === "knitting", "Choose a knitting unit.", "unitId");
  requireUnit(tx, ctx, u.id);
  return u;
}
function checkMachines(tx: T, unit: Unit, ids: string[], runId: string): void {
  rule(new Set(ids).size === ids.length, "A machine is chosen twice.", "machineIds");
  for (const id of ids) {
    const m = tx.get("machines", id);
    rule(m && m.unitId === unit.id && m.active, "Choose a knitting machine.", "machineIds");
    const on = tx.by("knitRuns", "status", "running").find((x) => x.id !== runId && x.machineIds.includes(id));
    rule(!on, `${m.code} is on ${on?.number}.`, "machineIds");
  }
}

/* ---------- programmes ---------- */
export const saveKnitRun = command({
  name: "knitting.save",
  module: "knitting",
  action: "create",
  input: z.object({
    id: z.string(),
    date: zDay,
    unitId: z.string().min(1, "Choose a unit."),
    itemId: z.string().min(1, "Choose a fabric."),
    orderId: z.string(),
    qty: zPos,
    rollKg: zPos,
    loopMm: z.number("Enter the loop length.").positive("Enter the loop length.").max(12, "That loop is too long."),
    gsm: z.number("Enter the weight.").int().positive("Enter the weight."),
    yarns: z.array(z.object({ itemId: z.string().min(1, "Choose a yarn."), shareBp: zPos })).min(1, "Choose a yarn."),
    machineIds: z.array(z.string()),
    dueOn: zDay,
    note: z.string(),
  }),
  run: (tx, i, ctx): KnitRun => {
    const unit = unitOf(tx, ctx, i.unitId);
    const item = must(tx, "items", i.itemId);
    rule(isKnit(item), "Choose a knitted fabric.", "itemId");
    rule(i.yarns.reduce((a, y) => a + y.shareBp, 0) === 10_000, "The yarn shares must add up to 100%.", "yarns");
    i.yarns.forEach((y, n) => rule(must(tx, "items", y.itemId).kind === "yarn", "Choose a yarn.", `yarns.${n}.itemId`));
    rule(new Set(i.yarns.map((y) => y.itemId)).size === i.yarns.length, "A yarn is entered twice.", "yarns");
    if (i.orderId) rule(must(tx, "salesOrders", i.orderId).status === "confirmed", "That order is not open.", "orderId");
    checkMachines(tx, unit, i.machineIds, i.id);
    if (i.id) {
      const was = must(tx, "knitRuns", i.id);
      rule(was.status === "planned", "Only a planned programme can be changed. Move machines from the programme instead.");
      return tx.update("knitRuns", was.id, { ...i, unitId: was.unitId, date: was.date });
    }
    const number = groupNumber(tx, ctx, "programme", i.date);
    const lot = lotFor(tx, ctx, item.id, `${item.code.replace(/^[A-Z]-/, "")}-${number.slice(-4)}`, i.date);
    return tx.insert("knitRuns", { ...i, id: newId(tx, "knr"), tenantId: ctx.tenantId, number, entityId: unit.entityId, lotId: lot.id, status: "planned", by: ctx.userId });
  },
  summary: (_i, o, r) => `Programme ${o.number}: ${fmtQu(o.qty, "kg")} of ${r.get("items", o.itemId)?.name}`,
  ref: (_i, o) => o.id,
});
export const moveKnitRun = command({
  name: "knitting.status",
  module: "knitting",
  action: "edit",
  input: z.object({ id: z.string(), to: z.enum(["running", "done", "cancelled"]) }),
  run: (tx, i, ctx): KnitRun => {
    const x = must(tx, "knitRuns", i.id);
    const unit = unitOf(tx, ctx, x.unitId);
    if (i.to === "running") {
      rule(x.status === "planned", "This programme has already started.");
      rule(x.machineIds.length > 0, "Choose at least one machine first.", "machineIds");
      checkMachines(tx, unit, x.machineIds, x.id);
    } else if (i.to === "done") rule(x.status === "running", "Only a running programme can be finished.");
    else rule(x.status === "planned", "A programme that has started is finished, not cancelled.");
    return tx.update("knitRuns", x.id, { status: i.to });
  },
  summary: (i, o) => `Programme ${o.number} ${i.to === "running" ? "started" : i.to === "done" ? "finished" : "cancelled"}`,
  ref: (i) => i.id,
});
export const setKnitMachines = command({
  name: "knitting.machines",
  module: "knitting",
  action: "edit",
  input: z.object({ id: z.string(), machineIds: z.array(z.string()) }),
  run: (tx, i, ctx): KnitRun => {
    const x = must(tx, "knitRuns", i.id);
    const unit = unitOf(tx, ctx, x.unitId);
    rule(x.status === "running" || x.status === "planned", "This programme is closed.");
    rule(x.status !== "running" || i.machineIds.length > 0, "A running programme needs a machine.", "machineIds");
    checkMachines(tx, unit, i.machineIds, x.id);
    return tx.update("knitRuns", x.id, { machineIds: i.machineIds });
  },
  summary: (_i, o) => `Programme ${o.number} runs on ${o.machineIds.length} ${o.machineIds.length === 1 ? "machine" : "machines"}`,
  ref: (i) => i.id,
});

/* ---------- rolls ---------- */
export const doffKnit = command({
  name: "knitting.doff",
  module: "knitting",
  action: "create",
  input: z.object({
    date: zDay,
    shift: zShift,
    runId: z.string().min(1, "Choose a programme."),
    lines: z.array(z.object({ machineId: z.string().min(1, "Choose a machine."), rolls: z.number("Enter the rolls.").int().positive("Enter the rolls.").max(60, "Enter at most 60 rolls."), kg: zPos })).min(1, "Choose at least one machine."),
    waste: zNonNeg,
    /** Left off, the weight goes to the grey godown without roll labels. */
    labels: z.boolean(),
    note: z.string(),
  }),
  run: (tx, i, ctx): Production => {
    const x = must(tx, "knitRuns", i.runId);
    const unit = unitOf(tx, ctx, x.unitId);
    rule(x.status === "running", `${x.number} is not running.`, "runId");
    const floor = placeFor(tx, unit.id, "floor");
    const kg = i.lines.reduce((a, l) => a + l.kg, 0);
    rule(i.waste * 10 <= kg, "Waste over 10% looks wrong.", "waste");
    rule(new Set(i.lines.map((l) => l.machineId)).size === i.lines.length, "A machine is entered twice.", "lines");
    i.lines.forEach((l, n) => rule(x.machineIds.includes(l.machineId), `${tx.get("machines", l.machineId)?.code ?? "That machine"} is not on ${x.number}.`, `lines.${n}.machineId`));
    const need = allocate(kg + i.waste, x.yarns.map((y) => y.shareBp));
    x.yarns.forEach((y, n) => {
      const here = freeHere(tx, y.itemId, floor.id, x.orderId);
      rule(here >= need[n]!, `Only ${fmtQu(here, "kg")} of ${must(tx, "items", y.itemId).name} is on the knitting floor. Issue more yarn first.`, "lines");
    });
    const pieces: Piece[] = i.labels
      ? i.lines.flatMap((l) => {
          const code = must(tx, "machines", l.machineId).code;
          return allocate(l.kg, Array.from({ length: l.rolls }, () => 1)).map((qty) => ({ kind: "roll" as const, qty, attrs: { machine: code }, machineId: l.machineId, runId: x.id }));
        })
      : [];
    const hard = tx.by("items", "kind", "waste").find((w) => w.active && w.attrs.from === "knitting");
    rule(i.waste === 0 || hard, "Set up knitting waste in Masters.", "waste");
    return postProduction(tx, ctx, {
      kind: "knit",
      date: i.date,
      shift: i.shift,
      unitId: unit.id,
      refId: x.id,
      orderId: x.orderId,
      takes: x.yarns.map((y, n) => ({ itemId: y.itemId, locationId: floor.id, qty: need[n]!, field: "lines" })),
      makes: [{ itemId: x.itemId, lotId: x.lotId, locationId: placeFor(tx, unit.id, i.labels ? "qc" : "grey").id, qty: kg, kg, pieces }],
      waste: i.waste ? [{ itemId: hard!.id, qty: i.waste }] : [],
      split: Object.fromEntries(i.lines.map((l) => [l.machineId, l.kg])),
      note: i.note,
    });
  },
  summary: (i, o) => `Knitted ${fmtQty(o.outputs[0]!.qty)} kg on ${i.lines.length} ${i.lines.length === 1 ? "machine" : "machines"}, ${o.number}`,
  ref: (_i, o) => o.id,
});

export const inspectKnit = command({
  name: "knitting.inspect",
  module: "knitting",
  action: "create",
  input: zInspect,
  run: (tx, i, ctx): Inspection[] => inspect(tx, ctx, "knitting", i),
  summary: (_i, o) => (o.length === 1 ? `Inspected roll ${o[0]!.number}: grade ${o[0]!.grade}` : `Inspected ${o.length} rolls`),
  ref: (_i, o) => o[0]!.id,
});
export const undoKnitting = command({
  name: "knitting.undo",
  module: "knitting",
  action: "cancel",
  input: z.object({ id: z.string(), reason: z.string().trim().min(3, "Say why.") }),
  run: (tx, i, ctx): Production => {
    rule(must(tx, "productions", i.id).dept === "knitting", "That entry is not from knitting.");
    return reverseProduction(tx, ctx, i.id, i.reason);
  },
  summary: (i, o) => `${o.number} taken back: ${i.reason}`,
  ref: (i) => i.id,
});
