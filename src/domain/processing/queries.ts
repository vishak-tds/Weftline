import { addDays, dayOf, type Day, type Moment } from "@/engine/dates";
import { ratioBp, type BasisPoints, type Milli } from "@/engine/num";
import type { R } from "../core";
import { posted, productionsIn } from "../production/queries";
import { metresIn } from "../production/weight";
import { shadeWords } from "../textile/calc";
import type { EtpLog, Item, Machine, ProcBatch, Production, Recipe, SalesOrder, Shade, ShadeCheck } from "../schema";
import { COLOUR_STEPS, SETTING_STEPS, coloured, nextStep, recipeNeed, SHADE_TOL, shadePassed, standardOf, stepsOf } from "./commands";

export const BATCH_STATUS: Record<ProcBatch["status"], string> = { planned: "Planned", running: "On the floor", done: "Finished", cancelled: "Cancelled" };
export const RECIPE_STATUS: Record<Recipe["status"], string> = { draft: "Draft", approved: "Approved", retired: "Retired" };
export const METHOD_NAME: Record<Recipe["method"], string> = { pad: "Pad, cold batch", exhaust: "Exhaust", print: "Print paste" };
export const RESULT_NAME: Record<ShadeCheck["result"], string> = { pass: "Passed", add: "Top-up", strip: "Strip and redye" };

/** Batches of a unit, newest first. */
export function batchesOf(r: R, unitId: string, status?: ProcBatch["status"]): ProcBatch[] {
  const rows = status ? r.by("procBatches", "status", status) : r.all("procBatches");
  return rows.filter((b) => b.unitId === unitId).sort((a, b) => (a.date === b.date ? (a.number < b.number ? 1 : -1) : a.date < b.date ? 1 : -1));
}

/** A batch with what the screens show next to it. */
export interface BatchRow {
  b: ProcBatch;
  item?: Item;
  grey?: Item;
  shade?: Shade;
  machine?: Machine;
  order?: SalesOrder;
  waits: string;
  bp: BasisPoints;
  uom: string;
}
export function batchRows(r: R, unitId: string): BatchRow[] {
  return batchesOf(r, unitId).map((b) => {
    const grey = r.get("items", b.greyId);
    return { b, item: r.get("items", b.itemId), grey, shade: b.shadeId ? r.get("shades", b.shadeId) : undefined, machine: r.get("machines", b.machineId), order: b.orderId ? r.get("salesOrders", b.orderId) : undefined, waits: batchWaits(r, b), bp: batchProgress(r, b), uom: grey?.uom ?? "m" };
  });
}

/** What a batch is waiting for, in a few words. */
export function batchWaits(r: R, b: ProcBatch): string {
  if (b.status === "planned") return "Grey to be taken in";
  if (b.status !== "running") return BATCH_STATUS[b.status];
  const last = b.checks.at(-1);
  const next = nextStep(r, b);
  // The wash-off comes before the shade is read; the stenter waits for it to pass.
  const setting = !next || SETTING_STEPS.includes(r.get("processes", next)?.code ?? "");
  if (b.shadeId && coloured(r, b) && !shadePassed(b) && (last || setting)) {
    if (!last) return "Shade check";
    const topped = b.doses.some((d) => d.add && d.at > last.at);
    return topped ? "Shade check after top-up" : last.result === "strip" ? "Strip, then top-up" : "Top-up in the dye kitchen";
  }
  if (next && b.shadeId && COLOUR_STEPS.includes(r.get("processes", next)?.code ?? "") && !b.doses.some((d) => !d.add)) return "Recipe to be weighed out";
  return next ? (r.get("processes", next)?.name ?? "") : "Ready to finish";
}
/** Share of the route done, in basis points. */
export const batchProgress = (r: R, b: ProcBatch): BasisPoints => (b.status === "done" ? 10_000 : b.status === "planned" ? 0 : ratioBp(b.stages.length, stepsOf(r, b).length + 1));

/** Dye kitchen work: recipes to weigh and top-ups asked for. */
export interface KitchenJob {
  batch: ProcBatch;
  add: boolean;
  lines: { itemId: string; qty: Milli }[];
}
export function kitchenQueue(r: R, unitId: string): KitchenJob[] {
  const out: KitchenJob[] = [];
  for (const b of batchesOf(r, unitId, "running")) {
    if (!b.shadeId || !b.recipeId) continue;
    const rc = r.get("recipes", b.recipeId);
    if (!rc) continue;
    if (!b.doses.some((d) => !d.add)) {
      out.push({ batch: b, add: false, lines: recipeNeed(rc, b.kg) });
      continue;
    }
    const last = b.checks.at(-1);
    if (last && last.result !== "pass" && !b.doses.some((d) => d.add && d.at > last.at)) {
      // A top-up is a share of the dyes only: 8% for each unit of ΔE over the tolerance, and more after a strip.
      const share = last.result === "strip" ? 6000 : Math.min(4000, Math.max(500, Math.round(((last.de - SHADE_TOL) / 100) * 800)));
      const dyes = recipeNeed(rc, b.kg).filter((l) => r.get("items", l.itemId)?.kind === "dye");
      out.push({ batch: b, add: true, lines: dyes.map((l) => ({ itemId: l.itemId, qty: Math.max(1, Math.round((l.qty * share) / 10_000)) })) });
    }
  }
  return out;
}

/** One shade reading set against its standard, for the ΔE panel. */
export interface ShadePoint {
  batch: ProcBatch;
  check: ShadeCheck;
  first: boolean;
  dL: number;
  da: number;
  db: number;
  words: string[];
}
export function shadePoints(r: R, unitId: string, from: Day): ShadePoint[] {
  const out: ShadePoint[] = [];
  for (const b of r.all("procBatches")) {
    if (b.unitId !== unitId || !b.checks.length) continue;
    const std = standardOf(r, b);
    if (!std) continue;
    b.checks.forEach((check, n) => {
      if (dayOf(check.at) < from) return;
      const [L, a, bb] = check.lab;
      out.push({ batch: b, check, first: n === 0, dL: L - std[0], da: a - std[1], db: bb - std[2], words: shadeWords([std[0] / 100, std[1] / 100, std[2] / 100], [L / 100, a / 100, bb / 100]) });
    });
  }
  return out.sort((a, b) => (a.check.at < b.check.at ? 1 : -1));
}
/** Batches that passed at their first check, in basis points. */
export function rightFirstTime(rows: ProcBatch[]): { checked: number; first: number; bp: BasisPoints } {
  const checked = rows.filter((b) => b.checks.length > 0);
  const first = checked.filter((b) => b.checks[0]!.result === "pass").length;
  return { checked: checked.length, first, bp: ratioBp(first, checked.length) };
}

/* ---------- output ---------- */
export interface ProcOutput {
  metres: Milli;
  kg: Milli;
  greyKg: Milli;
  lossBp: BasisPoints;
  batches: number;
}
/** Finished cloth made: woven in metres, knits in kg, and the weight lost on the way. */
export function procOutput(r: R, from: Day, to: Day, unitId?: string): ProcOutput {
  const rows = posted(productionsIn(r, "processing", from, to, "dye")).filter((p) => !unitId || p.unitId === unitId);
  let metres = 0;
  let kg = 0;
  let greyKg = 0;
  let out = 0;
  for (const p of rows) {
    for (const o of p.outputs) {
      if (r.get("items", o.itemId)?.uom === "m") metres += o.qty;
      else kg += o.qty;
      out += o.kg;
    }
    greyKg += p.inputs.reduce((a, x) => (x.extra ? a : a + (x.kg ?? x.qty)), 0);
  }
  return { metres, kg, greyKg, lossBp: ratioBp(greyKg - out, greyKg), batches: rows.length };
}
/** Output in metres for the daily report: knits are turned into metres from their weight. */
export function procMetres(r: R, p: Production): Milli {
  return p.outputs.reduce((a, o) => {
    const item = r.get("items", o.itemId);
    if (!item) return a;
    return a + (item.uom === "m" ? o.qty : metresIn(item, o.qty));
  }, 0);
}
/** Finished output per day for a chart, oldest first. */
export function outputByDay(r: R, unitId: string, to: Day, days: number): { day: Day; metres: Milli; kg: Milli }[] {
  const out: { day: Day; metres: Milli; kg: Milli }[] = [];
  for (let n = days - 1; n >= 0; n--) {
    const day = addDays(to, -n);
    const o = procOutput(r, day, day, unitId);
    out.push({ day, metres: o.metres, kg: o.kg });
  }
  return out;
}

/* ---------- machine plan ---------- */
export interface PlanBar {
  batch: ProcBatch;
  from: Moment;
  hours: number;
  actual: boolean;
}
/** What each machine holds: the plan for batches yet to run, the real times for the rest. */
export function machinePlan(r: R, unitId: string, from: Moment, to: Moment): Map<string, PlanBar[]> {
  const m = new Map<string, PlanBar[]>();
  for (const b of r.all("procBatches")) {
    if (b.unitId !== unitId || b.status === "cancelled") continue;
    const colour = b.stages.find((s) => s.machineId === b.machineId);
    const start = colour?.at ?? b.planStart;
    const end = new Date(Date.parse(`${start}:00Z`) + b.planHours * 3_600_000).toISOString().slice(0, 16);
    if (end < from || start > to) continue;
    const list = m.get(b.machineId) ?? [];
    list.push({ batch: b, from: start, hours: b.planHours, actual: !!colour });
    m.set(b.machineId, list);
  }
  for (const list of m.values()) list.sort((a, b) => (a.from < b.from ? -1 : 1));
  return m;
}

/* ---------- effluent ---------- */
/**
 * Readings the effluent plant logs. The limits are the ones found in a parliamentary reply on textile units;
 * they could not be read in the gazette itself, so the screens show them as not verified.
 */
export const ETP_PARAMS: { key: string; name: string; unit: string; dp: number; found: { min?: number; max?: number } }[] = [
  { key: "ph", name: "pH", unit: "", dp: 1, found: { min: 550, max: 900 } },
  { key: "tss", name: "Suspended solids", unit: "mg/l", dp: 0, found: { max: 10_000 } },
  { key: "bod", name: "BOD, 3 days at 27 °C", unit: "mg/l", dp: 0, found: { max: 3000 } },
  { key: "cod", name: "COD", unit: "mg/l", dp: 0, found: { max: 25_000 } },
  { key: "tds", name: "Dissolved solids", unit: "mg/l", dp: 0, found: {} },
  { key: "colour", name: "Colour", unit: "Pt-Co units", dp: 0, found: { max: 15_000 } },
];
export const etpOk = (key: string, v: number): boolean => {
  const p = ETP_PARAMS.find((x) => x.key === key);
  if (!p) return true;
  return (p.found.min === undefined || v >= p.found.min) && (p.found.max === undefined || v <= p.found.max);
};
export function etpLogs(r: R, unitId: string, from: Day, to: Day): EtpLog[] {
  return r
    .all("etpLogs")
    .filter((x) => x.unitId === unitId && x.date >= from && x.date <= to)
    .sort((a, b) => (a.date < b.date ? 1 : -1));
}
/** Water used for each kg of finished cloth, in litres. */
export function waterPerKg(r: R, unitId: string, from: Day, to: Day): number {
  const water = etpLogs(r, unitId, from, to).reduce((a, x) => a + x.waterKl, 0);
  const o = procOutput(r, from, to, unitId);
  const kg = o.greyKg - Math.round((o.greyKg * o.lossBp) / 10_000);
  return kg > 0 ? Math.round((water * 1000) / kg) : 0;
}
