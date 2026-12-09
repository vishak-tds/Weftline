import { z } from "zod";
import { fmtQty, fmtQu, type Milli } from "@/engine/num";
import { dayOf } from "@/engine/dates";
import { checkPeriod, command, groupNumber, must, newId, notFuture, requireUnit, rule, zDay, zNonNeg, zPos, type Ctx, type R, type T } from "../core";
import { checkFree, spendReservation } from "../inventory/commands";
import { drawPkgs, makePkg } from "../inventory/packages";
import { linkPkgs, postStock } from "../ledgers/stock";
import { placeFor } from "../org/places";
import { inspect, zInspect } from "../production/inspect";
import { lotFor, oldestFirst, postProduction, reverseProduction, type Take } from "../production/post";
import { weighOf } from "../production/weight";
import { deltaECmc, shadeBand } from "../textile/calc";
import type { EtpLog, Inspection, Item, ProcBatch, Production, Recipe, Route, Unit } from "../schema";

/* ---------- rules of the process house ---------- */
/** House tolerance for shade passing, CMC(2:1), in hundredths. Buyers may ask for less. */
export const SHADE_TOL = 100;
/** Beyond this a top-up will not bring the batch back; it is stripped and dyed again. */
export const STRIP_FROM = 300;
/** Processes that put colour on the cloth. A shade check can only follow one of them. */
export const COLOUR_STEPS = ["DYEC", "DYES", "PRINT"];
/** Steps that set the cloth, after which the shade cannot be put right. */
export const SETTING_STEPS = ["STEN", "SANF", "COMP"];
/** The last process of every route. It is the finished inspection, done roll by roll after the batch is finished. */
export const LAST_STEP = "FINSP";
/** More weight lost than this between grey and finished cloth points to a wrong entry. */
export const MAX_LOSS_BP = 2000;

const zShift = z.string().min(1, "Choose a shift.");
const zMoment = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Enter a date and time.");
const zLab = z.tuple([z.number().int().min(0).max(10_000), z.number().int().min(-12_800).max(12_800), z.number().int().min(-12_800).max(12_800)]);

function unitOf(tx: T, ctx: Ctx, unitId: string): Unit {
  const u = tx.get("units", unitId);
  rule(u && u.tenantId === ctx.tenantId && u.dept === "processing", "Choose a process house.", "unitId");
  requireUnit(tx, ctx, u.id);
  return u;
}
/** The grey cloth a finished quality is made from. */
export function greyOf(r: R, finished: Item): Item {
  const g = r.all("items").find((x) => x.tenantId === finished.tenantId && x.kind === "grey" && x.code === finished.attrs.greyCode);
  rule(g, `${finished.name} has no grey quality set in Masters.`, "itemId");
  return g;
}
/** Knits are dyed in rope on soft flow; woven prints and dyes go open width. */
export function routeFor(r: R, finished: Item): Route {
  const code = finished.uom === "kg" ? "R-KDY" : /print/i.test(String(finished.attrs.finish ?? "")) ? "R-WPR" : "R-WDY";
  const x = r.all("routes").find((v) => v.tenantId === finished.tenantId && v.code === code && v.active);
  rule(x, `Set up route ${code} in Masters.`, "itemId");
  return x;
}
/** The steps a batch goes through before it is finished, in order. */
export const stepsOf = (r: R, b: Pick<ProcBatch, "routeId">): string[] => must(r, "routes", b.routeId).processIds.filter((p) => r.get("processes", p)?.code !== LAST_STEP);
export const nextStep = (r: R, b: ProcBatch): string | undefined => stepsOf(r, b)[b.stages.length];
export const isColourStep = (r: R, processId: string): boolean => COLOUR_STEPS.includes(r.get("processes", processId)?.code ?? "");
export const coloured = (r: R, b: ProcBatch): boolean => b.stages.some((s) => isColourStep(r, s.processId));
export const shadePassed = (b: ProcBatch): boolean => !b.shadeId || b.checks.at(-1)?.result === "pass";

/** The colour a batch is matched to: the approved lab dip when there is one, else the shade card. In hundredths. */
export function standardOf(r: R, b: Pick<ProcBatch, "shadeId" | "recipeId">): [number, number, number] | undefined {
  const recipe = b.recipeId ? r.get("recipes", b.recipeId) : undefined;
  const dip = recipe?.sampleId ? r.get("samples", recipe.sampleId) : undefined;
  const ok = dip?.rounds.flatMap((x) => x.options).find((o) => o.decision === "approved" && o.lab);
  if (ok?.lab) return ok.lab;
  const s = b.shadeId ? r.get("shades", b.shadeId) : undefined;
  return s ? [s.labL, s.labA, s.labB] : undefined;
}
const real = (x: [number, number, number]): [number, number, number] => [x[0] / 100, x[1] / 100, x[2] / 100];
/** CMC(2:1) from the standard, in hundredths. */
export const shadeDe = (std: [number, number, number], lab: [number, number, number]): number => Math.round(deltaECmc(real(std), real(lab)) * 100);
export const bandOf = (std: [number, number, number], lab: [number, number, number]): string => shadeBand(real(std), real(lab));

/**
 * What a recipe needs for a weight of cloth. Dyes go on the weight of the cloth and are scaled to bulk;
 * chemicals go by the litres of liquor the cloth is run in.
 */
export function recipeNeed(rc: Pick<Recipe, "lines" | "liquor" | "bulkBp">, kg: Milli): { itemId: string; qty: Milli }[] {
  return rc.lines.map((l) => ({
    itemId: l.itemId,
    qty: l.unit === "owf" ? Math.round((kg * l.amount * rc.bulkBp) / 1e9) : Math.round((kg * rc.liquor * l.amount) / 1e8),
  }));
}
/** Weight of cloth from its measured width (hundredths of a cm) and weight per square metre. */
export const clothKg = (metres: Milli, gsm: number, widthCm: number): Milli => Math.round((metres * gsm * widthCm) / 1e7);

/* ---------- recipes ---------- */
const zRecipeLine = z.object({ itemId: z.string().min(1, "Choose a dye or chemical."), unit: z.enum(["owf", "gpl"]), amount: zPos });
export const saveRecipe = command({
  name: "processing.recipe",
  module: "processing",
  action: "create",
  input: z.object({
    id: z.string(),
    date: zDay,
    shadeId: z.string().min(1, "Choose a shade."),
    itemId: z.string().min(1, "Choose a finished quality."),
    sampleId: z.string(),
    method: z.enum(["pad", "exhaust", "print"]),
    liquor: z.number("Enter the liquor.").int().positive("Enter the liquor.").max(3000, "That liquor is too long."),
    lines: z.array(zRecipeLine).min(1, "Add a dye or chemical."),
    bulkBp: z.number("Enter the bulk strength.").int().min(5000, "Bulk below half the lab strength looks wrong.").max(15_000, "Bulk over 150% of the lab looks wrong."),
    note: z.string(),
  }),
  run: (tx, i, ctx): Recipe => {
    const item = must(tx, "items", i.itemId);
    rule(item.kind === "finished", "Choose a finished quality.", "itemId");
    must(tx, "shades", i.shadeId);
    i.lines.forEach((l, n) => {
      const x = must(tx, "items", l.itemId);
      rule(x.kind === "dye" || x.kind === "chemical", "Choose a dye or chemical.", `lines.${n}.itemId`);
      rule(l.unit === "gpl" || x.kind === "dye", "Chemicals go in grams a litre.", `lines.${n}.unit`);
    });
    rule(new Set(i.lines.map((l) => l.itemId)).size === i.lines.length, "A dye or chemical is entered twice.", "lines");
    rule(i.lines.some((l) => must(tx, "items", l.itemId).kind === "dye"), "A recipe needs at least one dye.", "lines");
    if (i.sampleId) {
      const s = must(tx, "samples", i.sampleId);
      rule(s.type === "labdip" || s.type === "strikeoff", "Choose a lab dip or strike-off.", "sampleId");
      rule(s.status === "approved", "That sample is not approved yet.", "sampleId");
    }
    if (i.id) {
      const was = must(tx, "recipes", i.id);
      if (was.status === "draft") return tx.update("recipes", was.id, { ...i, number: was.number, version: was.version });
      // An approved recipe is never changed; the change becomes its next version.
      return tx.insert("recipes", { ...was, ...i, id: newId(tx, "rcp"), version: was.version + 1, status: "draft", by: ctx.userId });
    }
    const number = groupNumber(tx, ctx, "recipe", i.date);
    return tx.insert("recipes", { ...i, id: newId(tx, "rcp"), tenantId: ctx.tenantId, number, version: 1, status: "draft", by: ctx.userId });
  },
  summary: (_i, o, r) => `Recipe ${o.number} v${o.version} for ${r.get("shades", o.shadeId)?.name} saved`,
  ref: (_i, o) => o.id,
});
export const approveRecipe = command({
  name: "processing.approveRecipe",
  module: "processing",
  action: "approve",
  input: z.object({ id: z.string() }),
  run: (tx, i): Recipe => {
    const x = must(tx, "recipes", i.id);
    rule(x.status === "draft", "Only a draft recipe can be approved.");
    // One approved recipe per shade and quality: the older one is retired.
    for (const o of tx.by("recipes", "shade", x.shadeId)) if (o.id !== x.id && o.itemId === x.itemId && o.status === "approved") tx.update("recipes", o.id, { status: "retired" });
    return tx.update("recipes", x.id, { status: "approved" });
  },
  summary: (_i, o) => `Recipe ${o.number} v${o.version} approved for bulk`,
  ref: (i) => i.id,
});

/* ---------- batches ---------- */
function checkMachine(tx: T, unit: Unit, machineId: string, field = "machineId"): void {
  if (!machineId) return;
  const m = tx.get("machines", machineId);
  rule(m && m.unitId === unit.id && m.active, "Choose a machine of this process house.", field);
}
export const planBatch = command({
  name: "processing.plan",
  module: "processing",
  action: "create",
  input: z.object({
    id: z.string(),
    date: zDay,
    unitId: z.string().min(1, "Choose a unit."),
    itemId: z.string().min(1, "Choose a finished quality."),
    shadeId: z.string(),
    orderId: z.string(),
    recipeId: z.string(),
    machineId: z.string().min(1, "Choose the dyeing machine."),
    qty: zPos,
    planStart: zMoment,
    planHours: z.number("Enter the hours.").int().positive("Enter the hours.").max(72, "A batch over 72 hours looks wrong."),
    note: z.string(),
  }),
  run: (tx, i, ctx): ProcBatch => {
    const unit = unitOf(tx, ctx, i.unitId);
    const item = must(tx, "items", i.itemId);
    rule(item.kind === "finished", "Choose a finished quality.", "itemId");
    const grey = greyOf(tx, item);
    const route = routeFor(tx, item);
    checkMachine(tx, unit, i.machineId);
    if (/bleach/i.test(String(item.attrs.finish))) rule(!i.shadeId, "Bleached cloth has no shade.", "shadeId");
    else rule(i.shadeId, "Choose the shade.", "shadeId");
    if (i.recipeId) {
      const rc = must(tx, "recipes", i.recipeId);
      rule(rc.status === "approved", "Use an approved recipe.", "recipeId");
      rule(rc.shadeId === i.shadeId && rc.itemId === i.itemId, "That recipe is for another shade or quality.", "recipeId");
    } else rule(!i.shadeId, "Choose the recipe for this shade.", "recipeId");
    if (i.orderId) rule(must(tx, "salesOrders", i.orderId).status === "confirmed", "That order is not open.", "orderId");
    const kg = weighOf(grey, i.qty);
    if (i.id) {
      const was = must(tx, "procBatches", i.id);
      rule(was.status === "planned", "Only a planned batch can be changed.");
      return tx.update("procBatches", was.id, { ...i, unitId: was.unitId, date: was.date, greyId: grey.id, routeId: route.id, kg });
    }
    const number = groupNumber(tx, ctx, "batch", i.date);
    const lot = lotFor(tx, ctx, item.id, `${item.code.replace(/^[A-Z]-/, "")}-${number.slice(-4)}`, i.date, { batch: number, ...(i.shadeId ? { shade: must(tx, "shades", i.shadeId).code } : {}) });
    return tx.insert("procBatches", {
      ...i,
      id: newId(tx, "pbt"),
      tenantId: ctx.tenantId,
      number,
      entityId: unit.entityId,
      greyId: grey.id,
      lotId: lot.id,
      routeId: route.id,
      grey: [],
      pkgIds: [],
      kg,
      stages: [],
      doses: [],
      checks: [],
      status: "planned",
      productionId: "",
      by: ctx.userId,
    });
  },
  summary: (_i, o, r) => `Batch ${o.number} planned: ${fmtQu(o.qty, r.get("items", o.greyId)?.uom)} on ${r.get("machines", o.machineId)?.code}`,
  ref: (_i, o) => o.id,
});
export const moveBatchPlan = command({
  name: "processing.replan",
  module: "processing",
  action: "edit",
  input: z.object({ id: z.string(), machineId: z.string().min(1, "Choose a machine."), planStart: zMoment, planHours: z.number().int().positive().max(72, "A batch over 72 hours looks wrong.") }),
  run: (tx, i, ctx): ProcBatch => {
    const b = must(tx, "procBatches", i.id);
    checkMachine(tx, unitOf(tx, ctx, b.unitId), i.machineId);
    rule(b.status === "planned", "Only a planned batch can be moved.");
    return tx.update("procBatches", b.id, { machineId: i.machineId, planStart: i.planStart, planHours: i.planHours });
  },
  summary: (_i, o, r) => `Batch ${o.number} moved to ${r.get("machines", o.machineId)?.code}, ${o.planStart.replace("T", " ")}`,
  ref: (i) => i.id,
});
export const cancelBatch = command({
  name: "processing.cancel",
  module: "processing",
  action: "cancel",
  input: z.object({ id: z.string(), reason: z.string().trim().min(3, "Say why.") }),
  run: (tx, i, ctx): ProcBatch => {
    const b = must(tx, "procBatches", i.id);
    unitOf(tx, ctx, b.unitId);
    rule(b.status === "planned", "A batch that has started is finished or stripped, not cancelled.");
    return tx.update("procBatches", b.id, { status: "cancelled", note: [b.note, `Cancelled: ${i.reason}`].filter(Boolean).join("\n") });
  },
  summary: (i, o) => `Batch ${o.number} cancelled: ${i.reason}`,
  ref: (i) => i.id,
});

/** Grey cloth is taken off the grey store onto the process floor and stitched into one batch. */
export const startBatch = command({
  name: "processing.start",
  module: "processing",
  action: "create",
  input: z.object({
    id: z.string(),
    date: zDay,
    grey: z.array(z.object({ lotId: z.string().min(1, "Choose a lot."), qty: zPos, pkgIds: z.array(z.string()) })).min(1, "Choose the grey cloth."),
    note: z.string(),
  }),
  run: (tx, i, ctx): ProcBatch => {
    const b = must(tx, "procBatches", i.id);
    const unit = unitOf(tx, ctx, b.unitId);
    rule(b.status === "planned", `${b.number} has already started.`);
    notFuture(i.date, ctx);
    checkPeriod(tx, unit.entityId, i.date);
    rule(new Set(i.grey.map((g) => g.lotId)).size === i.grey.length, "A lot is entered twice.", "grey");
    const grey = must(tx, "items", b.greyId);
    const store = placeFor(tx, unit.id, "grey");
    const floor = placeFor(tx, unit.id, "floor");
    const reason = `Batch ${b.number} started`;
    const pkgIds: string[] = [];
    const lines = i.grey.map((g, n) => {
      const at = { itemId: grey.id, lotId: g.lotId, locationId: store.id };
      checkFree(tx, grey.id, g.lotId, store, g.qty, b.orderId, `grey.${n}.qty`);
      const draws = drawPkgs(tx, ctx, at, g.qty, { pkgIds: g.pkgIds });
      const value = -postStock(tx, ctx, { ...at, date: i.date, qty: -g.qty, docType: "batch", docId: b.id, reason });
      postStock(tx, ctx, { ...at, locationId: floor.id, date: i.date, qty: g.qty, value, docType: "batch", docId: b.id, reason });
      if (b.orderId) spendReservation(tx, b.orderId, at, g.qty);
      const label = makePkg(tx, ctx, { itemId: grey.id, lotId: g.lotId, locationId: floor.id }, "batch", g.qty, { batch: b.number, ...(b.shadeId ? { shade: must(tx, "shades", b.shadeId).code } : {}) });
      for (const d of draws) linkPkgs(tx, ctx, d.pkgId, label.id, d.qty);
      pkgIds.push(label.id);
      return { lotId: g.lotId, qty: g.qty, pkgIds: draws.map((d) => d.pkgId) };
    });
    const qty = lines.reduce((a, g) => a + g.qty, 0);
    return tx.update("procBatches", b.id, { grey: lines, pkgIds, qty, kg: weighOf(grey, qty), status: "running", note: [b.note, i.note].filter(Boolean).join("\n") });
  },
  summary: (_i, o, r) => `Batch ${o.number} started with ${fmtQu(o.qty, r.get("items", o.greyId)?.uom)} of grey`,
  ref: (i) => i.id,
});

export const recordStage = command({
  name: "processing.stage",
  module: "processing",
  action: "create",
  input: z.object({ id: z.string(), processId: z.string().min(1, "Choose the process."), machineId: z.string(), at: zMoment, note: z.string() }),
  run: (tx, i, ctx): ProcBatch => {
    const b = must(tx, "procBatches", i.id);
    const unit = unitOf(tx, ctx, b.unitId);
    rule(b.status === "running", `${b.number} is not on the floor.`);
    rule(i.at <= ctx.now, "That time has not come yet.", "at");
    checkPeriod(tx, unit.entityId, dayOf(i.at));
    checkMachine(tx, unit, i.machineId);
    const next = nextStep(tx, b);
    rule(next, "Every step is done. Finish the batch.");
    rule(i.processId === next, `${must(tx, "processes", next).name} comes next.`, "processId");
    rule(!b.stages.length || i.at >= b.stages.at(-1)!.at, "This step cannot come before the one before it.", "at");
    if (isColourStep(tx, i.processId) && b.shadeId) rule(b.doses.some((d) => !d.add), "Weigh out the recipe in the dye kitchen first.", "processId");
    if (b.shadeId && SETTING_STEPS.includes(must(tx, "processes", i.processId).code)) rule(shadePassed(b), "Pass the shade check before the cloth is set on the stenter.", "processId");
    return tx.update("procBatches", b.id, { stages: [...b.stages, { processId: i.processId, machineId: i.machineId, at: i.at, by: ctx.userId, note: i.note }] });
  },
  summary: (i, o, r) => `Batch ${o.number}: ${r.get("processes", i.processId)?.name} done`,
  ref: (i) => i.id,
});

/** The dye kitchen weighs dyes and chemicals out of the store onto the floor for one batch. */
export const weighOut = command({
  name: "processing.weigh",
  module: "processing",
  action: "create",
  input: z.object({ id: z.string(), at: zMoment, add: z.boolean(), lines: z.array(z.object({ itemId: z.string().min(1, "Choose a dye or chemical."), qty: zPos })).min(1, "Add a dye or chemical.") }),
  run: (tx, i, ctx): ProcBatch => {
    const b = must(tx, "procBatches", i.id);
    const unit = unitOf(tx, ctx, b.unitId);
    rule(b.status === "running", `${b.number} is not on the floor.`);
    rule(i.at <= ctx.now, "That time has not come yet.", "at");
    const date = dayOf(i.at);
    checkPeriod(tx, unit.entityId, date);
    if (i.add) rule(b.checks.at(-1)?.result === "add" || b.checks.at(-1)?.result === "strip", "A top-up follows a shade check that asked for one.", "add");
    else rule(!b.doses.some((d) => !d.add), "The recipe has been weighed out. Use a top-up for more.", "add");
    rule(new Set(i.lines.map((l) => l.itemId)).size === i.lines.length, "A dye or chemical is entered twice.", "lines");
    const store = placeFor(tx, unit.id, "dyes");
    const floor = placeFor(tx, unit.id, "floor");
    const reason = `Dye kitchen, batch ${b.number}`;
    const doses = i.lines.flatMap((l, n) => {
      const item = must(tx, "items", l.itemId);
      rule(item.kind === "dye" || item.kind === "chemical", "Choose a dye or chemical.", `lines.${n}.itemId`);
      let left = l.qty;
      const out: ProcBatch["doses"] = [];
      for (const x of oldestFirst(tx, item.id, store.id)) {
        if (left <= 0) break;
        const q = Math.min(left, x.free);
        const at = { itemId: item.id, lotId: x.lotId, locationId: store.id };
        drawPkgs(tx, ctx, at, q);
        const value = -postStock(tx, ctx, { ...at, date, qty: -q, docType: "batch", docId: b.id, reason });
        postStock(tx, ctx, { ...at, locationId: floor.id, date, qty: q, value, docType: "batch", docId: b.id, reason });
        out.push({ itemId: item.id, lotId: x.lotId, qty: q, at: i.at, add: i.add });
        left -= q;
      }
      rule(left === 0, `Only ${fmtQu(l.qty - left, item.uom)} of ${item.name} is in ${store.name}.`, `lines.${n}.qty`);
      return out;
    });
    return tx.update("procBatches", b.id, { doses: [...b.doses, ...doses] });
  },
  summary: (i, o) => `${i.add ? "Top-up" : "Recipe"} weighed out for batch ${o.number}: ${i.lines.length} ${i.lines.length === 1 ? "line" : "lines"}`,
  ref: (i) => i.id,
});

export const checkShade = command({
  name: "processing.shade",
  module: "processing",
  action: "create",
  input: z.object({ id: z.string(), at: zMoment, lab: zLab, result: z.enum(["", "add", "strip"]), note: z.string() }),
  run: (tx, i, ctx): ProcBatch => {
    const b = must(tx, "procBatches", i.id);
    unitOf(tx, ctx, b.unitId);
    rule(b.status === "running", `${b.number} is not on the floor.`);
    rule(b.shadeId, "Bleached cloth has no shade to check.");
    rule(coloured(tx, b), "Check the shade after dyeing or printing.");
    rule(i.at <= ctx.now, "That time has not come yet.", "at");
    rule(!shadePassed(b), "The shade has already passed.");
    const std = standardOf(tx, b);
    rule(std, "The shade has no colour reading to match against.");
    const de = shadeDe(std, i.lab);
    const result = de <= SHADE_TOL ? "pass" : i.result || (de <= STRIP_FROM ? "add" : "strip");
    return tx.update("procBatches", b.id, { checks: [...b.checks, { at: i.at, lab: i.lab, de, result, note: i.note, by: ctx.userId }] });
  },
  summary: (_i, o) => {
    const c = o.checks.at(-1)!;
    return `Batch ${o.number} shade ΔE ${(c.de / 100).toFixed(2)}: ${c.result === "pass" ? "passed" : c.result === "add" ? "top-up needed" : "to be stripped"}`;
  },
  ref: (i) => i.id,
});

/** The batch comes off the stenter as finished rolls, weighed and measured, and waits for inspection. */
export const finishBatch = command({
  name: "processing.finish",
  module: "processing",
  action: "create",
  input: z.object({
    id: z.string(),
    date: zDay,
    shift: zShift,
    rolls: z.array(zPos).min(1, "Enter the rolls."),
    widthCm: z.number("Enter the width.").int().positive("Enter the width."),
    gsm: z.number("Enter the weight.").int().positive("Enter the weight."),
    shrinkL: z.number("Enter the shrinkage.").int().min(-1500).max(1500),
    shrinkW: z.number("Enter the shrinkage.").int().min(-1500).max(1500),
    note: z.string(),
  }),
  run: (tx, i, ctx): ProcBatch => {
    const b = must(tx, "procBatches", i.id);
    const unit = unitOf(tx, ctx, b.unitId);
    rule(b.status === "running", `${b.number} is not on the floor.`);
    const left = nextStep(tx, b);
    if (left) rule(false, `${must(tx, "processes", left).name} is not done yet.`);
    rule(shadePassed(b), "The shade has not passed.");
    const item = must(tx, "items", b.itemId);
    const grey = must(tx, "items", b.greyId);
    const floor = placeFor(tx, unit.id, "floor");
    const qty = i.rolls.reduce((a, x) => a + x, 0);
    const kgOut = item.uom === "kg" ? qty : clothKg(qty, i.gsm, i.widthCm);
    rule(kgOut <= b.kg, `${fmtQty(kgOut, 1)} kg of finished cloth from ${fmtQty(b.kg, 1)} kg of grey: check the weight or width.`, "gsm");
    rule((b.kg - kgOut) * 10_000 <= b.kg * MAX_LOSS_BP, `More than ${MAX_LOSS_BP / 100}% of the weight lost: check the rolls.`, "rolls");
    const std = standardOf(tx, b);
    const last = b.checks.at(-1);
    const band = std && last ? bandOf(std, last.lab) : "";
    const shade = b.shadeId ? must(tx, "shades", b.shadeId).code : "";
    const machineId = [...b.stages].reverse().find((s) => s.machineId)?.machineId ?? b.machineId;
    // Dyes and chemicals add cost but no weight; the weight washed out stays in the cloth's value.
    const doses = new Map<string, Take>();
    for (const d of b.doses) {
      const k = `${d.itemId}|${d.lotId}`;
      const had = doses.get(k);
      doses.set(k, { itemId: d.itemId, lotId: d.lotId, locationId: floor.id, qty: (had?.qty ?? 0) + d.qty, extra: true });
    }
    const p: Production = postProduction(tx, ctx, {
      kind: "dye",
      date: i.date,
      shift: i.shift,
      unitId: unit.id,
      refId: b.id,
      orderId: b.orderId,
      takes: [...b.grey.map((g, n) => ({ itemId: grey.id, lotId: g.lotId, locationId: floor.id, qty: g.qty, kg: weighOf(grey, g.qty), pkgIds: [b.pkgIds[n]!] })), ...doses.values()],
      makes: [
        {
          itemId: item.id,
          lotId: b.lotId,
          locationId: placeFor(tx, unit.id, "qc").id,
          qty,
          kg: kgOut,
          pieces: i.rolls.map((r) => ({ kind: "roll" as const, qty: r, attrs: { batch: b.number, ...(shade ? { shade, band } : {}), gsm: i.gsm, widthCm: (i.widthCm / 100).toFixed(1) }, machineId, runId: b.id })),
        },
      ],
      lossQty: b.kg - kgOut,
      keepLoss: true,
      note: i.note,
    });
    return tx.update("procBatches", b.id, { status: "done", productionId: p.id, finish: { widthCm: i.widthCm, gsm: i.gsm, shrinkL: i.shrinkL, shrinkW: i.shrinkW } });
  },
  summary: (_i, o, r) => `Batch ${o.number} finished: ${fmtQu(r.get("productions", o.productionId)?.outputs[0]?.qty ?? 0, r.get("items", o.itemId)?.uom)}`,
  ref: (i) => i.id,
});

export const inspectFinished = command({
  name: "processing.inspect",
  module: "processing",
  action: "create",
  input: zInspect,
  run: (tx, i, ctx): Inspection[] => inspect(tx, ctx, "processing", i),
  summary: (_i, o) => (o.length === 1 ? `Inspected roll ${o[0]!.number}: grade ${o[0]!.grade}` : `Inspected ${o.length} rolls`),
  ref: (_i, o) => o[0]!.id,
});

/** Takes a finished batch back onto the floor, while its rolls still wait for inspection. */
export const undoProcessing = command({
  name: "processing.undo",
  module: "processing",
  action: "cancel",
  input: z.object({ id: z.string(), reason: z.string().trim().min(3, "Say why.") }),
  run: (tx, i, ctx): Production => {
    const p = must(tx, "productions", i.id);
    rule(p.dept === "processing", "That entry is not from processing.");
    const out = reverseProduction(tx, ctx, i.id, i.reason);
    const b = tx.get("procBatches", p.refId);
    if (b) tx.update("procBatches", b.id, { status: "running", productionId: "" });
    return out;
  },
  summary: (i, o) => `${o.number} taken back: ${i.reason}`,
  ref: (i) => i.id,
});

/* ---------- effluent ---------- */
const zReadings = z.record(z.string(), z.number().int().min(0));
export const recordEtp = command({
  name: "processing.etp",
  module: "processing",
  action: "create",
  input: z.object({ date: zDay, unitId: z.string().min(1, "Choose a unit."), waterKl: zNonNeg, effluentKl: zNonNeg, recycledKl: zNonNeg, sludgeKg: zNonNeg, inlet: zReadings, outlet: zReadings, note: z.string() }),
  run: (tx, i, ctx): EtpLog => {
    unitOf(tx, ctx, i.unitId);
    notFuture(i.date, ctx);
    rule(i.recycledKl <= i.effluentKl, "More water recycled than effluent treated.", "recycledKl");
    const was = tx.by("etpLogs", "date", i.date).find((x) => x.unitId === i.unitId);
    if (was) return tx.update("etpLogs", was.id, { ...i, by: ctx.userId });
    return tx.insert("etpLogs", { ...i, id: newId(tx, "etp"), tenantId: ctx.tenantId, by: ctx.userId });
  },
  summary: (_i, o) => `Effluent log for ${o.date}: ${fmtQty(o.effluentKl)} kl treated`,
  ref: (_i, o) => o.id,
});
