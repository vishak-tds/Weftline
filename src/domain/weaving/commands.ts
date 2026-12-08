import { z } from "zod";
import { allocate, fmtQty, fmtQu, ratioBp, type Milli } from "@/engine/num";
import { fmtDay, type Day, type Moment } from "@/engine/dates";
import { checkPeriod, command, must, newId, notFuture, requireUnit, rule, zDay, zNonNeg, zPos, type Ctx, type T } from "../core";
import { placeFor } from "../org/places";
import { inspect, zInspect } from "../production/inspect";
import { machineSpec } from "../production/machine";
import { lotFor, postProduction, reverseProduction, type Piece, type Take } from "../production/post";
import type { Inspection, Item, LoomRun, LoomShift, Machine, Pkg, Production, Unit, WarpSet } from "../schema";
import { clothOf, countOf, isWoven, metresOf, warpIn, warpQty, weftIn } from "./calc";

const zShift = z.string().min(1, "Choose a shift.");
function unitOf(tx: T, ctx: Ctx, unitId: string): Unit {
  const u = tx.get("units", unitId);
  rule(u && u.tenantId === ctx.tenantId && u.dept === "weaving", "Choose a weaving unit.", "unitId");
  requireUnit(tx, ctx, u.id);
  return u;
}
function machineOf(tx: T, unit: Unit, id: string, type: RegExp, what: string, field: string): Machine {
  const m = tx.get("machines", id);
  rule(m && m.unitId === unit.id && type.test(m.type) && m.active, `Choose a ${what}.`, field);
  return m;
}
const loomOf = (tx: T, unit: Unit, id: string, field = "loomId") => machineOf(tx, unit, id, /loom/i, "loom", field);
function hardWaste(tx: T): string {
  const w = tx.by("items", "kind", "waste").find((x) => x.active && x.attrs.from === "weaving" && x.attrs.soft === "Hard");
  rule(w, "Set up hard waste for weaving in Masters.");
  return w.id;
}
/** The most a beam may hold when it is called finished. */
const LEFTOVER: Milli = 60_000;

/* ---------- warping ---------- */
export const postWarp = command({
  name: "weaving.warp",
  module: "weaving",
  action: "create",
  input: z.object({
    date: zDay,
    shift: zShift,
    unitId: z.string().min(1, "Choose a unit."),
    itemId: z.string().min(1, "Choose a cloth."),
    yarnId: z.string().min(1, "Choose a warp yarn."),
    /** Empty takes the oldest free lots. */
    lotId: z.string(),
    machineId: z.string(),
    ends: z.number("Enter the ends.").int().positive("Enter the ends."),
    metres: zPos,
    waste: zNonNeg,
    orderId: z.string(),
    note: z.string(),
  }),
  run: (tx, i, ctx): WarpSet => {
    const unit = unitOf(tx, ctx, i.unitId);
    const sort = must(tx, "items", i.itemId);
    rule(isWoven(sort), "Choose a woven cloth.", "itemId");
    const yarn = must(tx, "items", i.yarnId);
    rule(yarn.kind === "yarn", "Choose a yarn.", "yarnId");
    const want = Number(sort.attrs.warpNe);
    rule(Math.abs(countOf(yarn) - want) <= want * 0.05, `${sort.name} needs ${want}s warp. ${yarn.name} is ${countOf(yarn)}s.`, "yarnId");
    machineOf(tx, unit, i.machineId, /warping/i, "warping machine", "machineId");
    if (i.orderId) rule(must(tx, "salesOrders", i.orderId).status === "confirmed", "That order is not open.", "orderId");
    const id = newId(tx, "wps");
    const kg = warpQty(i.ends, i.metres, yarn);
    rule(i.waste * 20 <= kg, "Waste over 5% of the set looks wrong.", "waste");
    const lot = lotFor(tx, ctx, yarn.id, `WB-${String(tx.all("warpSets").length + 701).padStart(4, "0")}`, i.date, { sort: sort.code });
    const beamPlace = placeFor(tx, unit.id, "beam");
    const p = postProduction(tx, ctx, {
      kind: "warp",
      date: i.date,
      shift: i.shift,
      unitId: unit.id,
      refId: id,
      orderId: i.orderId,
      takes: [{ itemId: yarn.id, locationId: placeFor(tx, unit.id, "yarn").id, qty: kg + i.waste, ...(i.lotId ? { lotId: i.lotId } : {}), field: "metres" }],
      makes: [{ itemId: yarn.id, lotId: lot.id, locationId: beamPlace.id, qty: kg, kg, pieces: [{ kind: "set", qty: kg, attrs: { ends: i.ends, metres: i.metres / 1000 }, machineId: i.machineId }] }],
      waste: i.waste ? [{ itemId: hardWaste(tx), qty: i.waste }] : [],
      note: i.note,
    });
    return tx.insert("warpSets", { id, tenantId: ctx.tenantId, number: p.number, date: i.date, entityId: unit.entityId, unitId: unit.id, itemId: sort.id, yarnId: yarn.id, lotId: lot.id, pkgId: p.outputs[0]!.pieces[0]!.pkgId, orderId: i.orderId, machineId: i.machineId, ends: i.ends, metres: i.metres, kg, status: "warped", beams: [], sizedOn: "", sizeMachineId: "", pickupBp: 0, by: ctx.userId });
  },
  summary: (_i, o, r) => `Warp set ${o.number} for ${r.get("items", o.itemId)?.name}: ${fmtQty(o.metres)} m`,
  ref: (_i, o) => o.id,
});

/* ---------- sizing and beaming ---------- */
export const postSize = command({
  name: "weaving.size",
  module: "weaving",
  action: "create",
  input: z.object({
    setId: z.string(),
    date: zDay,
    shift: zShift,
    machineId: z.string(),
    beams: z.number("Enter the number of beams.").int().min(1, "Enter the number of beams.").max(40, "At most 40 beams from one set."),
    /** Size materials by weight. None for a set that is only beamed, such as two-ply yarn. */
    size: z.array(z.object({ itemId: z.string().min(1, "Choose a material."), qty: zPos })),
    waste: zNonNeg,
    note: z.string(),
  }),
  run: (tx, i, ctx): WarpSet => {
    const s = must(tx, "warpSets", i.setId);
    rule(s.status === "warped", "This set is already on beams.", "setId");
    const unit = unitOf(tx, ctx, s.unitId);
    if (i.size.length) machineOf(tx, unit, i.machineId, /sizing/i, "sizing machine", "machineId");
    const set = must(tx, "pkgs", s.pkgId);
    const beamPlace = placeFor(tx, unit.id, "beam");
    const kg = set.qty - i.waste;
    rule(i.waste * 20 <= set.qty, "Waste over 5% of the set looks wrong.", "waste");
    const ones = Array.from({ length: i.beams }, () => 1);
    const each = allocate(kg, ones);
    // Waste shortens the set, so the beams share the length that is left.
    const metres = allocate(Math.round((s.metres * kg) / set.qty / 1000), ones);
    const stores = i.size.length ? placeFor(tx, unit.id, "stores").id : "";
    const takes: Take[] = [{ itemId: s.yarnId, lotId: s.lotId, locationId: beamPlace.id, qty: set.qty, pkgIds: [set.id] }, ...i.size.map((x, n) => ({ itemId: x.itemId, locationId: stores, qty: x.qty, extra: true, field: `size.${n}.qty` }))];
    const pickupBp = ratioBp(i.size.reduce((a, x) => a + x.qty, 0), kg);
    rule(pickupBp <= 3000, "More than 30% size on the yarn looks wrong.", "size");
    const machine = tx.get("machines", i.machineId);
    const p = postProduction(tx, ctx, {
      kind: "size",
      date: i.date,
      shift: i.shift,
      unitId: unit.id,
      refId: s.id,
      orderId: s.orderId,
      takes,
      makes: [{ itemId: s.yarnId, lotId: s.lotId, locationId: beamPlace.id, qty: kg, kg, pieces: each.map((qty, n) => ({ kind: "beam" as const, qty, attrs: { ends: s.ends, metres: metres[n]!, ...(i.size.length ? { sizing: machine?.code ?? "", sizeAdded: `${(pickupBp / 100).toFixed(1)}%` } : {}) }, machineId: i.machineId })) }],
      waste: i.waste ? [{ itemId: hardWaste(tx), qty: i.waste }] : [],
      note: i.note,
    });
    return tx.update("warpSets", s.id, { status: "ready", beams: p.outputs[0]!.pieces.map((x) => x.pkgId), sizedOn: i.date, sizeMachineId: i.size.length ? i.machineId : "", pickupBp });
  },
  summary: (i, o) => `${i.size.length ? "Sized" : "Beamed"} ${o.number} into ${o.beams.length} ${o.beams.length === 1 ? "beam" : "beams"}`,
  ref: (_i, o) => o.id,
});

/* ---------- looms ---------- */
function checkBeam(tx: T, unit: Unit, loom: Machine, beamId: string): { beam: Pkg; set: WarpSet; sort: Item } {
  const beam = tx.get("pkgs", beamId);
  rule(beam && beam.kind === "beam" && beam.status === "open", "Choose a beam in store.", "beamId");
  rule(must(tx, "locations", beam.locationId).unitId === unit.id, `${beam.code} is not in this unit.`, "beamId");
  const on = tx.by("loomRuns", "beam", beam.id).find((x) => x.status === "planned" || x.status === "running");
  rule(!on, `${beam.code} is ${on?.status === "running" ? "on" : "planned for"} ${tx.get("machines", on?.loomId ?? "")?.code}.`, "beamId");
  const set = tx.by("warpSets", "lot", beam.lotId)[0];
  rule(set, `${beam.code} does not belong to a warp set.`, "beamId");
  const sort = must(tx, "items", set.itemId);
  const width = machineSpec(loom).widthCm;
  const cloth = Math.round(Number(sort.attrs.widthIn) * 2.54);
  rule(width === 0 || cloth <= width, `${sort.name} is ${cloth} cm wide. ${loom.code} takes ${width} cm.`, "loomId");
  return { beam, set, sort };
}
export const planLoom = command({
  name: "weaving.plan",
  module: "weaving",
  action: "create",
  input: z.object({ unitId: z.string(), loomId: z.string().min(1, "Choose a loom."), beamId: z.string().min(1, "Choose a beam."), weftId: z.string().min(1, "Choose a weft yarn.") }),
  run: (tx, i, ctx): LoomRun => {
    const unit = unitOf(tx, ctx, i.unitId);
    const loom = loomOf(tx, unit, i.loomId);
    const { beam, set, sort } = checkBeam(tx, unit, loom, i.beamId);
    const next = tx.by("loomRuns", "loom", loom.id).find((x) => x.status === "planned");
    rule(!next, `${loom.code} already has a next beam.`, "loomId");
    const weft = must(tx, "items", i.weftId);
    const want = Number(sort.attrs.weftNe);
    rule(weft.kind === "yarn" && Math.abs(countOf(weft) - want) <= want * 0.05, `${sort.name} needs ${want}s weft.`, "weftId");
    return tx.insert("loomRuns", { id: newId(tx, "lrn"), tenantId: ctx.tenantId, unitId: unit.id, loomId: loom.id, setId: set.id, beamId: beam.id, itemId: sort.id, weftId: weft.id, orderId: set.orderId, status: "planned", plannedOn: ctx.today, startedAt: "", endedAt: "", metres: clothOf(sort, beam.qty), woven: 0, doffed: 0, by: ctx.userId });
  },
  summary: (_i, o, r) => `${r.get("pkgs", o.beamId)?.code} planned for ${r.get("machines", o.loomId)?.code}`,
  ref: (_i, o) => o.id,
});
export const dropPlan = command({
  name: "weaving.dropPlan",
  module: "weaving",
  action: "edit",
  input: z.object({ id: z.string() }),
  run: (tx, i, ctx): LoomRun => {
    const x = must(tx, "loomRuns", i.id);
    requireUnit(tx, ctx, x.unitId);
    rule(x.status === "planned", "Only a planned beam can be taken off the list.");
    return tx.update("loomRuns", x.id, { status: "dropped" });
  },
  summary: (_i, o, r) => `${r.get("pkgs", o.beamId)?.code} taken off the plan for ${r.get("machines", o.loomId)?.code}`,
  ref: (i) => i.id,
});
/** Puts the planned beam on the loom. */
export const gaitLoom = command({
  name: "weaving.gait",
  module: "weaving",
  action: "create",
  input: z.object({ id: z.string(), at: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Enter the time.") }),
  run: (tx, i, ctx): LoomRun => {
    const x = must(tx, "loomRuns", i.id);
    requireUnit(tx, ctx, x.unitId);
    rule(x.status === "planned", "This beam is not planned.");
    rule(i.at.slice(0, 10) <= ctx.today, "The time is in the future.", "at");
    const on = tx.by("loomRuns", "loom", x.loomId).find((o) => o.status === "running");
    const loom = must(tx, "machines", x.loomId);
    rule(!on, `Take ${tx.get("pkgs", on?.beamId ?? "")?.code} off ${loom.code} first.`);
    rule(loom.status !== "maintenance", `${loom.code} is in maintenance.`);
    return tx.update("loomRuns", x.id, { status: "running", startedAt: i.at });
  },
  summary: (_i, o, r) => `${r.get("pkgs", o.beamId)?.code} started on ${r.get("machines", o.loomId)?.code}`,
  ref: (i) => i.id,
});

/** Takes a beam off. What is left on it is waste, unless it goes back to store. */
function fell(tx: T, ctx: Ctx, run: LoomRun, at: Moment, date: Day, shift: string, keep: boolean): LoomRun {
  const beam = must(tx, "pkgs", run.beamId);
  if (beam.status === "open" && !keep) {
    rule(clothOf(must(tx, "items", run.itemId), beam.qty) <= LEFTOVER, `${beam.code} still has more than 60 m on it. Doff the cloth first, or send the beam back to store.`, "keep");
    postProduction(tx, ctx, { kind: "fell", date, shift, unitId: run.unitId, refId: run.id, orderId: run.orderId, takes: [{ itemId: beam.itemId, lotId: beam.lotId, locationId: beam.locationId, qty: beam.qty, pkgIds: [beam.id] }], makes: [], waste: [{ itemId: hardWaste(tx), qty: beam.qty }] });
  }
  return tx.update("loomRuns", run.id, { status: "done", endedAt: at });
}
export const fellBeam = command({
  name: "weaving.fell",
  module: "weaving",
  action: "create",
  input: z.object({ id: z.string(), date: zDay, shift: zShift, keep: z.boolean() }),
  run: (tx, i, ctx): LoomRun => {
    const x = must(tx, "loomRuns", i.id);
    const unit = unitOf(tx, ctx, x.unitId);
    rule(x.status === "running", "This beam is not on a loom.");
    rule(unit.shifts.includes(i.shift), `${unit.name} does not run shift ${i.shift}.`, "shift");
    notFuture(i.date, ctx);
    return fell(tx, ctx, x, ctx.now, i.date, i.shift, i.keep);
  },
  summary: (i, o, r) => `${r.get("pkgs", o.beamId)?.code} taken off ${r.get("machines", o.loomId)?.code}${i.keep ? ", back to store" : ""}`,
  ref: (i) => i.id,
});

/* ---------- picks ---------- */
export const postLoomShift = command({
  name: "weaving.picks",
  module: "weaving",
  action: "create",
  input: z.object({
    date: zDay,
    shift: zShift,
    unitId: z.string().min(1, "Choose a unit."),
    lines: z.array(z.object({ loomId: z.string(), runId: z.string(), picks: zNonNeg, effBp: zNonNeg.max(10_000, "Efficiency cannot be over 100%."), warp: zNonNeg, weft: zNonNeg, lost: zNonNeg.max(480, "A shift has 480 minutes.") })).min(1, "Enter at least one loom."),
  }),
  run: (tx, i, ctx): LoomShift => {
    const unit = unitOf(tx, ctx, i.unitId);
    rule(unit.shifts.includes(i.shift), `${unit.name} does not run shift ${i.shift}.`, "shift");
    notFuture(i.date, ctx);
    checkPeriod(tx, unit.entityId, i.date);
    const was = tx.by("loomShifts", "key", `${i.date}|${i.shift}`).find((x) => x.unitId === unit.id);
    for (const l of was?.lines ?? []) {
      const run = tx.get("loomRuns", l.runId);
      if (run) tx.update("loomRuns", run.id, { woven: run.woven - l.metres });
    }
    const seen = new Set<string>();
    const lines = i.lines.map((l, n) => {
      const loom = loomOf(tx, unit, l.loomId, `lines.${n}.loomId`);
      rule(!seen.has(loom.id), `${loom.code} is entered twice.`, `lines.${n}.loomId`);
      seen.add(loom.id);
      const run = l.runId ? tx.get("loomRuns", l.runId) : tx.by("loomRuns", "loom", loom.id).find((x) => x.status === "running");
      rule(l.picks === 0 || (run && run.loomId === loom.id && run.status !== "planned" && run.status !== "dropped"), `${loom.code} has no beam, so it cannot have picks.`, `lines.${n}.picks`);
      const metres = run ? metresOf(must(tx, "items", run.itemId), l.picks) : 0;
      if (run && metres) tx.update("loomRuns", run.id, { woven: run.woven + metres });
      return { ...l, runId: run?.id ?? "", metres };
    });
    if (was) return tx.update("loomShifts", was.id, { lines, by: ctx.userId });
    return tx.insert("loomShifts", { id: newId(tx, "lsh"), tenantId: ctx.tenantId, date: i.date, shift: i.shift, unitId: unit.id, lines, by: ctx.userId });
  },
  summary: (i, o) => `Picks for shift ${i.shift}, ${fmtDay(i.date)}: ${fmtQty(o.lines.reduce((a, l) => a + l.metres, 0))} m on ${o.lines.filter((l) => l.picks > 0).length} looms`,
  ref: (_i, o) => o.id,
});

/* ---------- doffing ---------- */
export const doffLooms = command({
  name: "weaving.doff",
  module: "weaving",
  action: "create",
  input: z.object({
    date: zDay,
    shift: zShift,
    unitId: z.string().min(1, "Choose a unit."),
    lines: z.array(z.object({ runId: z.string().min(1, "Choose a loom."), metres: zPos, last: z.boolean() })).min(1, "Choose at least one loom."),
    waste: zNonNeg,
    note: z.string(),
  }),
  run: (tx, i, ctx): Production => {
    const unit = unitOf(tx, ctx, i.unitId);
    const shed = placeFor(tx, unit.id, "floor");
    const qc = placeFor(tx, unit.id, "qc");
    const takes: Take[] = [];
    const wefts = new Map<string, number>();
    const makes = new Map<string, { item: Item; qty: Milli; kg: Milli; pieces: Piece[] }>();
    const orders = new Set<string>();
    const seen = new Set<string>();
    i.lines.forEach((l, n) => {
      const f = `lines.${n}`;
      const run = must(tx, "loomRuns", l.runId);
      const loom = must(tx, "machines", run.loomId);
      rule(run.status === "running" && run.unitId === unit.id, `${loom.code} has no beam running.`, `${f}.runId`);
      rule(!seen.has(run.id), `${loom.code} is entered twice.`, `${f}.runId`);
      seen.add(run.id);
      orders.add(run.orderId);
      const sort = must(tx, "items", run.itemId);
      const beam = must(tx, "pkgs", run.beamId);
      const left = clothOf(sort, beam.qty);
      rule(l.metres * 100 <= left * 102, `${beam.code} on ${loom.code} has only ${fmtQu(left, "m")} left.`, `${f}.metres`);
      const warp = Math.min(beam.qty, warpIn(sort, l.metres));
      const weft = weftIn(sort, l.metres);
      const warpAt = takes.push({ itemId: beam.itemId, lotId: beam.lotId, locationId: beam.locationId, qty: warp, pkgIds: [beam.id], field: `${f}.metres` }) - 1;
      if (!wefts.has(run.weftId)) wefts.set(run.weftId, takes.push({ itemId: run.weftId, locationId: shed.id, qty: 0, field: `${f}.metres` }) - 1);
      const weftAt = wefts.get(run.weftId)!;
      takes[weftAt]!.qty += weft;
      const g = makes.get(sort.id) ?? { item: sort, qty: 0, kg: 0, pieces: [] };
      g.qty += l.metres;
      g.kg += warp + weft;
      g.pieces.push({ kind: "roll", qty: l.metres, attrs: { loom: loom.code }, machineId: loom.id, runId: run.id, need: { [warpAt]: warp, [weftAt]: weft } });
      makes.set(sort.id, g);
    });
    if (i.waste) {
      const most = [...wefts.values()].sort((a, b) => takes[b]!.qty - takes[a]!.qty)[0]!;
      rule(i.waste * 10 <= takes[most]!.qty, "Waste over 10% of the weft looks wrong.", "waste");
      takes[most]!.qty += i.waste;
    }
    const p = postProduction(tx, ctx, {
      kind: "weave",
      date: i.date,
      shift: i.shift,
      unitId: unit.id,
      refId: "",
      orderId: orders.size === 1 ? [...orders][0]! : "",
      takes,
      makes: [...makes.values()].map((g) => ({ itemId: g.item.id, lotId: lotFor(tx, ctx, g.item.id, `${g.item.code.replace(/^[A-Z]-/, "")}-${i.date.slice(2, 4)}${i.date.slice(5, 7)}`, i.date).id, locationId: qc.id, qty: g.qty, kg: g.kg, pieces: g.pieces })),
      waste: i.waste ? [{ itemId: hardWaste(tx), qty: i.waste }] : [],
      note: i.note,
    });
    for (const l of i.lines) {
      const run = must(tx, "loomRuns", l.runId);
      const next = tx.update("loomRuns", run.id, { doffed: run.doffed + l.metres, woven: Math.max(run.woven, run.doffed + l.metres) });
      if (l.last) fell(tx, ctx, next, ctx.now, i.date, i.shift, false);
    }
    return p;
  },
  summary: (_i, o) => `Doffed ${o.outputs.reduce((a, x) => a + x.pieces.length, 0)} rolls, ${fmtQty(o.outputs.reduce((a, x) => a + x.qty, 0))} m, ${o.number}`,
  ref: (_i, o) => o.id,
});

/* ---------- inspection ---------- */
export const inspectGrey = command({
  name: "weaving.inspect",
  module: "weaving",
  action: "create",
  input: zInspect,
  run: (tx, i, ctx): Inspection[] => inspect(tx, ctx, "weaving", i),
  summary: (_i, o) => (o.length === 1 ? `Inspected roll ${o[0]!.number}: grade ${o[0]!.grade}` : `Inspected ${o.length} rolls`),
  ref: (_i, o) => o[0]!.id,
});

export const undoWeaving = command({
  name: "weaving.undo",
  module: "weaving",
  action: "cancel",
  input: z.object({ id: z.string(), reason: z.string().trim().min(3, "Say why.") }),
  run: (tx, i, ctx): Production => {
    const p = must(tx, "productions", i.id);
    rule(p.dept === "weaving" && p.kind !== "fell", "That entry cannot be taken back.");
    if (p.kind === "weave")
      for (const x of p.outputs.flatMap((o) => o.pieces)) {
        const run = must(tx, "loomRuns", x.runId);
        rule(run.status === "running", `The beam on ${tx.get("machines", x.machineId)?.code} has been taken off since, so ${p.number} stays.`);
        tx.update("loomRuns", run.id, { doffed: run.doffed - x.qty });
      }
    if (p.kind === "size") {
      const s = must(tx, "warpSets", p.refId);
      for (const b of s.beams) rule(tx.by("loomRuns", "beam", b).every((x) => x.status === "dropped"), "A beam of this set is planned or on a loom.");
      tx.update("warpSets", s.id, { status: "warped", beams: [], sizedOn: "", sizeMachineId: "", pickupBp: 0 });
    }
    if (p.kind === "warp") tx.update("warpSets", p.refId, { status: "cancelled" });
    return reverseProduction(tx, ctx, p.id, i.reason);
  },
  summary: (i, o) => `${o.number} taken back: ${i.reason}`,
  ref: (i) => i.id,
});
