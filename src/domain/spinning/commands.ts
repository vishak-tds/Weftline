import { z } from "zod";
import { amount, fmtQty, fmtQu, milli, type Milli } from "@/engine/num";
import { fmtDay } from "@/engine/dates";
import { command, groupNumber, must, newId, notFuture, requireUnit, rule, zDay, zNonNeg, zPos, zText, checkPeriod, type Ctx, type T } from "../core";
import { pkgsAt } from "../inventory/packages";
import { placeFor } from "../org/places";
import { holdForOrder } from "../production/inspect";
import { freeHere, lotFor, postProduction, reverseProduction, type Take } from "../production/post";
import type { Laydown, LabTest, Production, SpinLot, SpinShift, Unit } from "../schema";
import { judge, laydownFibre, limitProblems, SPIN_STAGES, type PickedLine } from "./calc";

const zShift = z.string().min(1, "Choose a shift.");
function unitOf(tx: T, ctx: Ctx, unitId: string): Unit {
  const u = tx.get("units", unitId);
  rule(u && u.tenantId === ctx.tenantId && u.dept === "spinning", "Choose a spinning unit.", "unitId");
  requireUnit(tx, ctx, u.id);
  return u;
}

/* ---------- laydown ---------- */
export const postLaydown = command({
  name: "spinning.laydown",
  module: "spinning",
  action: "create",
  input: z.object({
    date: zDay,
    shift: zShift,
    unitId: z.string().min(1, "Choose a unit."),
    mixItemId: z.string().min(1, "Choose a mixing."),
    lines: z
      .array(z.object({ itemId: z.string().min(1, "Choose a fibre."), lotId: z.string().min(1, "Choose a lot."), bales: z.number().int().positive("Enter the number of bales."), qty: zPos, pkgIds: z.array(z.string()) }))
      .min(1, "Choose at least one bale."),
    note: z.string(),
  }),
  run: (tx, i, ctx): Laydown => {
    const unit = unitOf(tx, ctx, i.unitId);
    const mix = must(tx, "items", i.mixItemId);
    rule(mix.kind === "mixing", "Choose a mixing.", "mixItemId");
    const godown = placeFor(tx, unit.id, "bale");
    const seen = new Set<string>();
    const picked: PickedLine[] = i.lines.map((l, n) => {
      const key = `${l.itemId}|${l.lotId}`;
      rule(!seen.has(key), "The same lot is entered twice.", `lines.${n}.lotId`);
      seen.add(key);
      rule(must(tx, "items", l.itemId).kind === "cotton", "Only fibre goes into a laydown.", `lines.${n}.itemId`);
      const pkgs = l.pkgIds.map((id) => must(tx, "pkgs", id));
      if (pkgs.length) {
        rule(pkgs.length === l.bales, "The bales chosen do not match the number of bales.", `lines.${n}.bales`);
        rule(pkgs.reduce((a, k) => a + k.qty, 0) === l.qty, "The weight does not match the bales chosen.", `lines.${n}.qty`);
      }
      return { itemId: l.itemId, lotId: l.lotId, bales: l.bales, qty: l.qty, pkgs };
    });
    const { fibre, micCvBp, byLine } = laydownFibre(tx, picked);
    const problems = limitProblems(mix, fibre);
    rule(problems.length === 0 || i.note.trim() !== "", `Outside the mixing's limits: ${problems.join(", ")}. Say why it is used.`, "note");
    const id = newId(tx, "ldn");
    const kg = picked.reduce((a, l) => a + l.qty, 0);
    const floor = placeFor(tx, unit.id, "floor");
    const number = tx.by("laydowns", "mix", mix.id).length + 1;
    const lot = lotFor(tx, ctx, mix.id, `${mix.code}-${String(number).padStart(4, "0")}`, i.date, { staple: fibre.staple / 100, mic: fibre.mic / 100, strength: fibre.strength / 100, trash: fibre.trash / 100 });
    rule(tx.by("laydowns", "lot", lot.id).length === 0, "That laydown lot has been used.");
    const takes: Take[] = picked.map((l, n) => ({ itemId: l.itemId, lotId: l.lotId, locationId: godown.id, qty: l.qty, pkgIds: l.pkgs.map((k) => k.id), field: `lines.${n}.qty` }));
    const p = postProduction(tx, ctx, {
      kind: "laydown",
      date: i.date,
      shift: i.shift,
      unitId: unit.id,
      refId: id,
      takes,
      makes: [{ itemId: mix.id, lotId: lot.id, locationId: floor.id, qty: kg, kg, pieces: [{ kind: "mix", qty: kg, attrs: { bales: picked.reduce((a, l) => a + l.bales, 0) } }] }],
      note: i.note,
    });
    return tx.insert("laydowns", {
      id,
      tenantId: ctx.tenantId,
      number: p.number,
      date: i.date,
      entityId: unit.entityId,
      unitId: unit.id,
      mixItemId: mix.id,
      lotId: lot.id,
      productionId: p.id,
      bales: picked.reduce((a, l) => a + l.bales, 0),
      qty: kg,
      lines: picked.map((l, n) => ({ itemId: l.itemId, lotId: l.lotId, bales: l.bales, qty: l.qty, fibre: byLine[n]! })),
      fibre,
      micCvBp,
      note: i.note,
      by: ctx.userId,
    });
  },
  summary: (_i, o, r) => `Laydown ${o.number}: ${o.bales} bales for ${r.get("items", o.mixItemId)?.name}`,
  ref: (_i, o) => o.id,
});

/* ---------- yarn lots ---------- */
export const openSpinLot = command({
  name: "spinning.openLot",
  module: "spinning",
  action: "create",
  input: z.object({ date: zDay, unitId: z.string().min(1, "Choose a unit."), itemId: z.string().min(1, "Choose a yarn."), mixItemId: z.string().min(1, "Choose a mixing."), code: zText("a lot code"), orderId: z.string(), note: z.string() }),
  run: (tx, i, ctx): SpinLot => {
    const unit = unitOf(tx, ctx, i.unitId);
    notFuture(i.date, ctx);
    const yarn = must(tx, "items", i.itemId);
    rule(yarn.kind === "yarn", "Choose a yarn.", "itemId");
    const mix = must(tx, "items", i.mixItemId);
    rule(mix.kind === "mixing", "Choose a mixing.", "mixItemId");
    if (i.orderId) rule(must(tx, "salesOrders", i.orderId).status === "confirmed", "That order is not open.", "orderId");
    const code = i.code.trim().toUpperCase();
    rule(!tx.all("spinLots").some((l) => l.tenantId === ctx.tenantId && l.code === code), `Lot ${code} already exists.`, "code");
    const lot = lotFor(tx, ctx, yarn.id, code, i.date, { mixing: mix.code });
    return tx.insert("spinLots", { id: newId(tx, "spl"), tenantId: ctx.tenantId, code, date: i.date, entityId: unit.entityId, unitId: unit.id, itemId: yarn.id, mixItemId: mix.id, lotId: lot.id, orderId: i.orderId, realisationBp: Math.round(Number(mix.attrs.realisation ?? 75) * 100), status: "running", closedOn: "", note: i.note, by: ctx.userId });
  },
  summary: (_i, o, r) => `Yarn lot ${o.code} opened for ${r.get("items", o.itemId)?.name}`,
  ref: (_i, o) => o.id,
});
export const closeSpinLot = command({
  name: "spinning.closeLot",
  module: "spinning",
  action: "edit",
  input: z.object({ id: z.string(), date: zDay }),
  run: (tx, i, ctx): SpinLot => {
    const l = must(tx, "spinLots", i.id);
    requireUnit(tx, ctx, l.unitId);
    notFuture(i.date, ctx);
    rule(l.status === "running", "This lot is already closed.");
    return tx.update("spinLots", l.id, { status: "closed", closedOn: i.date });
  },
  summary: (_i, o) => `Yarn lot ${o.code} closed`,
  ref: (i) => i.id,
});

/* ---------- shift production ---------- */
export const postSpinShift = command({
  name: "spinning.shift",
  module: "spinning",
  action: "create",
  input: z.object({
    date: zDay,
    shift: zShift,
    unitId: z.string().min(1, "Choose a unit."),
    processId: z.string().min(1, "Choose a process."),
    lines: z.array(z.object({ machineId: z.string(), spinLotId: z.string(), kg: zNonNeg, effBp: zNonNeg.max(12_000, "Efficiency looks too high."), doffs: zNonNeg, breaks: zNonNeg })).min(1, "Enter at least one machine."),
  }),
  run: (tx, i, ctx): SpinShift => {
    const unit = unitOf(tx, ctx, i.unitId);
    rule(unit.shifts.includes(i.shift), `${unit.name} does not run shift ${i.shift}.`, "shift");
    notFuture(i.date, ctx);
    checkPeriod(tx, unit.entityId, i.date);
    const process = must(tx, "processes", i.processId);
    const stage = SPIN_STAGES.find((s) => s.code === process.code);
    rule(stage, `${process.name} is not recorded by machine.`, "processId");
    const seen = new Set<string>();
    i.lines.forEach((l, n) => {
      const m = must(tx, "machines", l.machineId);
      rule(m.unitId === unit.id && m.type === stage.type, `${m.code} does not do ${process.name.toLowerCase()}.`, `lines.${n}.machineId`);
      rule(!seen.has(m.id), `${m.code} is entered twice.`, `lines.${n}.machineId`);
      seen.add(m.id);
    });
    const was = tx.by("spinShifts", "key", `${i.date}|${i.shift}|${i.processId}`).find((x) => x.unitId === unit.id);
    const lines = i.lines.filter((l) => l.kg > 0 || l.breaks > 0 || l.doffs > 0);
    rule(lines.length > 0, "Enter what at least one machine made.");
    if (was) return tx.update("spinShifts", was.id, { lines, by: ctx.userId });
    return tx.insert("spinShifts", { id: newId(tx, "sps"), tenantId: ctx.tenantId, date: i.date, shift: i.shift, unitId: unit.id, processId: i.processId, lines, by: ctx.userId });
  },
  summary: (i, o, r) => `${r.get("processes", i.processId)?.name}, shift ${i.shift} ${fmtDay(i.date)}: ${fmtQty(o.lines.reduce((a, l) => a + l.kg, 0))} kg`,
  ref: (_i, o) => o.id,
});

/* ---------- waste ---------- */
export const postSpinWaste = command({
  name: "spinning.waste",
  module: "spinning",
  action: "create",
  input: z.object({
    date: zDay,
    shift: zShift,
    unitId: z.string().min(1, "Choose a unit."),
    mixItemId: z.string().min(1, "Choose a mixing."),
    lines: z.array(z.object({ itemId: z.string().min(1, "Choose the waste."), processId: z.string(), qty: zPos })),
    /** Fibre that could not be weighed: dust and moisture. */
    lossQty: zNonNeg,
    note: z.string(),
  }),
  run: (tx, i, ctx): Production => {
    const unit = unitOf(tx, ctx, i.unitId);
    const total = i.lines.reduce((a, l) => a + l.qty, 0) + i.lossQty;
    rule(total > 0, "Enter at least one weight.");
    return postProduction(tx, ctx, { kind: "spinwaste", date: i.date, shift: i.shift, unitId: unit.id, refId: i.mixItemId, takes: [{ itemId: i.mixItemId, locationId: placeFor(tx, unit.id, "floor").id, qty: total, field: "lines" }], makes: [], waste: i.lines, lossQty: i.lossQty, note: i.note });
  },
  summary: (i, o, r) => `Waste ${o.number} from ${r.get("items", i.mixItemId)?.name}: ${fmtQty(i.lines.reduce((a, l) => a + l.qty, 0))} kg`,
  ref: (_i, o) => o.id,
});

/* ---------- cone packing ---------- */
export const packCones = command({
  name: "spinning.pack",
  module: "spinning",
  action: "create",
  input: z.object({
    date: zDay,
    shift: zShift,
    spinLotId: z.string().min(1, "Choose a yarn lot."),
    cones: z.number("Enter the number of cones.").int().positive("Enter the number of cones."),
    coneItemId: z.string(),
    packs: z.array(z.object({ kind: z.enum(["bag", "pallet"]), count: z.number().int().positive("Enter how many."), each: zPos })).min(1, "Add what was packed."),
    hardWaste: zNonNeg,
    note: z.string(),
  }),
  run: (tx, i, ctx): Production => {
    const l = must(tx, "spinLots", i.spinLotId);
    rule(l.status === "running", "This yarn lot is closed.", "spinLotId");
    const unit = unitOf(tx, ctx, l.unitId);
    const qty = i.packs.reduce((a, p) => a + p.count * p.each, 0);
    rule(i.packs.reduce((a, p) => a + p.count, 0) <= 400, "Enter at most 400 packages at once.", "packs");
    const floor = placeFor(tx, unit.id, "floor");
    const need = qty + i.hardWaste;
    const mix = must(tx, "items", l.mixItemId);
    rule(freeHere(tx, mix.id, floor.id) >= need, `Only ${fmtQu(freeHere(tx, mix.id, floor.id), "kg")} of ${mix.name} is in process. Post a laydown first.`, "packs");
    const takes: Take[] = [{ itemId: mix.id, locationId: floor.id, qty: need, field: "packs" }];
    if (i.coneItemId) takes.push({ itemId: i.coneItemId, locationId: placeFor(tx, unit.id, "stores").id, qty: milli(i.cones), extra: true, field: "cones" });
    const hard = tx.by("items", "kind", "waste").find((w) => w.active && w.attrs.from === "spinning" && w.attrs.soft === "Hard");
    rule(i.hardWaste === 0 || hard, "Set up hard waste for spinning in Masters.", "hardWaste");
    const perCone = i.cones / qty;
    const yarn = must(tx, "items", l.itemId);
    const made = postProduction(tx, ctx, {
      kind: "cone",
      date: i.date,
      shift: i.shift,
      unitId: unit.id,
      refId: l.id,
      orderId: "",
      takes,
      makes: [
        {
          itemId: yarn.id,
          lotId: l.lotId,
          locationId: placeFor(tx, unit.id, "yarn").id,
          qty,
          kg: qty,
          pieces: i.packs.flatMap((p) => Array.from({ length: p.count }, () => ({ kind: p.kind, qty: p.each, attrs: { cones: Math.round(p.each * perCone) } }))),
        },
      ],
      waste: i.hardWaste ? [{ itemId: hard!.id, qty: i.hardWaste }] : [],
      note: i.note,
    });
    if (l.orderId) holdForOrder(tx, ctx, { orderId: l.orderId, itemId: yarn.id, lotId: l.lotId, locationId: made.outputs[0]!.locationId, qty, date: i.date });
    return made;
  },
  summary: (_i, o, r) => `Packed ${fmtQty(o.outputs[0]!.qty)} kg of ${r.get("items", o.outputs[0]!.itemId)?.name}, ${o.number}`,
  ref: (_i, o) => o.id,
});

/* ---------- laboratory ---------- */
export const recordLabTest = command({
  name: "spinning.lab",
  module: "spinning",
  action: "create",
  input: z.object({ date: zDay, unitId: z.string().min(1, "Choose a unit."), stage: z.enum(["sliver", "roving", "yarn"]), spinLotId: z.string(), machineId: z.string(), values: z.record(z.string(), zNonNeg), note: z.string() }),
  run: (tx, i, ctx): LabTest => {
    const unit = unitOf(tx, ctx, i.unitId);
    notFuture(i.date, ctx);
    rule(i.stage !== "yarn" || i.spinLotId, "Choose the yarn lot tested.", "spinLotId");
    const values = Object.fromEntries(Object.entries(i.values).filter(([, v]) => v > 0));
    rule(Object.keys(values).length > 0, "Enter at least one reading.");
    const lot = i.spinLotId ? must(tx, "spinLots", i.spinLotId) : undefined;
    const j = judge(i.stage, values, lot && must(tx, "items", lot.itemId));
    return tx.insert("labTests", { id: newId(tx, "lab"), tenantId: ctx.tenantId, number: groupNumber(tx, ctx, "lab", i.date), date: i.date, unitId: unit.id, stage: i.stage, spinLotId: i.spinLotId, machineId: i.machineId, values, result: j.result, note: i.note, by: ctx.userId });
  },
  summary: (_i, o) => `Test ${o.number}: ${o.result === "ok" ? "within limits" : o.result === "watch" ? "near a limit" : "outside limits"}`,
  ref: (_i, o) => o.id,
});

/* ---------- taking back ---------- */
export const undoSpinning = command({
  name: "spinning.undo",
  module: "spinning",
  action: "cancel",
  input: z.object({ id: z.string(), reason: z.string().trim().min(3, "Say why.") }),
  run: (tx, i, ctx): Production => {
    const p = must(tx, "productions", i.id);
    rule(p.dept === "spinning", "That entry is not from spinning.");
    const out = reverseProduction(tx, ctx, p.id, i.reason);
    if (p.kind === "laydown") tx.remove("laydowns", p.refId);
    return out;
  },
  summary: (i, o) => `${o.number} taken back: ${i.reason}`,
  ref: (i) => i.id,
});

/** The free bales of a lot, oldest label first. */
export const balesOf = (tx: Parameters<typeof pkgsAt>[0], itemId: string, lotId: string, locationId: string) => pkgsAt(tx, { itemId, lotId, locationId }).filter((k) => k.kind === "bale");
export const valueOf = (qty: Milli, rate: number): number => amount(qty, rate);
