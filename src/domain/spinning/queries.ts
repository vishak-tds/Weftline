import { addDays, type Day } from "@/engine/dates";
import { mulDiv, ratioBp, type BasisPoints, type Milli } from "@/engine/num";
import type { R } from "../core";
import { deptDay } from "../daily";
import { findPlace } from "../org/places";
import { machineSpec } from "../production/machine";
import { oldestFirst } from "../production/post";
import { posted, productionsIn } from "../production/queries";
import type { Item, LabTest, Laydown, Machine, SpinLot } from "../schema";
import { gramsPerSpindle, SPIN_STAGES, yieldOf, type Yield } from "./calc";

/* ---------- fibre in process ---------- */
export interface MixState {
  mix: Item;
  wip: Milli;
  lots: number;
  lastLaydown?: Laydown;
  /** Fibre used per day over the last seven days. */
  perDay: Milli;
  days: number;
}
export function mixStates(r: R, unitId: string, today: Day): MixState[] {
  const floor = findPlace(r, unitId, "floor");
  const recent = posted(productionsIn(r, "spinning", addDays(today, -7), addDays(today, -1)));
  return r
    .by("items", "kind", "mixing")
    .filter((m) => m.active)
    .map((mix) => {
      const here = floor ? oldestFirst(r, mix.id, floor.id) : [];
      const wip = here.reduce((a, x) => a + x.free, 0);
      const used = recent.filter((p) => p.kind !== "laydown").flatMap((p) => p.inputs).filter((x) => x.itemId === mix.id).reduce((a, x) => a + x.qty, 0);
      const perDay = Math.round(used / 7);
      return { mix, wip, lots: here.length, lastLaydown: [...r.by("laydowns", "mix", mix.id)].sort((a, b) => (a.number < b.number ? -1 : 1)).at(-1), perDay, days: perDay ? wip / perDay : 0 };
    })
    .sort((a, b) => b.perDay - a.perDay);
}

/* ---------- realisation ---------- */
/** Fibre laid, yarn packed and waste taken off, for one mixing or all. */
export function realisation(r: R, from: Day, to: Day, mixItemId = ""): Yield {
  let laid = 0;
  let packed = 0;
  let waste = 0;
  let loss = 0;
  for (const p of posted(productionsIn(r, "spinning", from, to))) {
    const mix = p.kind === "laydown" ? p.outputs[0]?.itemId : p.inputs.find((x) => !x.extra)?.itemId;
    if (mixItemId && mix !== mixItemId) continue;
    if (p.kind === "laydown") laid += p.outputs.reduce((a, o) => a + o.kg, 0);
    if (p.kind === "cone") packed += p.outputs.reduce((a, o) => a + o.kg, 0);
    waste += p.waste.reduce((a, w) => a + w.qty, 0);
    loss += p.lossQty;
  }
  return yieldOf(packed, waste, loss, laid);
}
export interface WasteRow {
  itemId: string;
  name: string;
  qty: Milli;
  value: number;
  shareBp: BasisPoints;
}
export function wasteByKind(r: R, from: Day, to: Day, mixItemId = ""): WasteRow[] {
  const m = new Map<string, { qty: number; value: number }>();
  for (const p of posted(productionsIn(r, "spinning", from, to))) {
    if (mixItemId && !p.inputs.some((x) => x.itemId === mixItemId)) continue;
    for (const w of p.waste) {
      const g = m.get(w.itemId) ?? { qty: 0, value: 0 };
      m.set(w.itemId, { qty: g.qty + w.qty, value: g.value + w.value });
    }
  }
  const total = [...m.values()].reduce((a, x) => a + x.qty, 0);
  return [...m].map(([itemId, x]) => ({ itemId, name: r.get("items", itemId)?.name ?? "", ...x, shareBp: ratioBp(x.qty, total) })).sort((a, b) => b.qty - a.qty);
}

/* ---------- stages and frames ---------- */
export interface StageDay {
  code: string;
  name: string;
  processId: string;
  kg: Milli;
  machines: number;
  effBp: BasisPoints;
  shifts: number;
}
export function stageDay(r: R, date: Day): StageDay[] {
  const rows = r.by("spinShifts", "date", date);
  return SPIN_STAGES.map((s) => {
    const process = r.by("processes", "dept", "spinning").find((p) => p.code === s.code);
    const mine = rows.filter((x) => x.processId === process?.id);
    const lines = mine.flatMap((x) => x.lines).filter((l) => l.kg > 0);
    return { code: s.code, name: s.name, processId: process?.id ?? "", kg: lines.reduce((a, l) => a + l.kg, 0), machines: new Set(lines.map((l) => l.machineId)).size, effBp: lines.length ? Math.round(lines.reduce((a, l) => a + l.effBp, 0) / lines.length) : 0, shifts: mine.length };
  });
}
export interface FrameRow {
  machine: Machine;
  spindles: number;
  lot?: SpinLot;
  kg: Milli;
  /** Grams per spindle in a shift, in tenths. */
  gps: number;
  effBp: BasisPoints;
  doffs: number;
  /** End breaks per 1,000 spindle hours, in tenths. */
  breaks: number;
  shifts: number;
}
export function frameRows(r: R, unitId: string, date: Day): FrameRow[] {
  const ring = r.by("processes", "dept", "spinning").find((p) => p.code === "RING");
  const shifts = r.by("spinShifts", "date", date).filter((x) => x.processId === ring?.id && x.unitId === unitId);
  return r
    .by("machines", "unit", unitId)
    .filter((m) => m.type === "Ring frame" && m.active)
    .map((machine) => {
      const { spindles } = machineSpec(machine);
      const lines = shifts.flatMap((s) => s.lines.filter((l) => l.machineId === machine.id));
      const kg = lines.reduce((a, l) => a + l.kg, 0);
      const n = lines.length;
      const breaks = lines.reduce((a, l) => a + l.breaks, 0);
      return {
        machine,
        spindles,
        lot: r.get("spinLots", lines.at(-1)?.spinLotId ?? ""),
        kg,
        gps: n ? Math.round(gramsPerSpindle(kg, spindles) / n) : 0,
        effBp: n ? Math.round(lines.reduce((a, l) => a + l.effBp, 0) / n) : 0,
        doffs: lines.reduce((a, l) => a + l.doffs, 0),
        breaks: n && spindles ? mulDiv(breaks, 10_000, spindles * 8 * n) : 0,
        shifts: n,
      };
    });
}
/** The last day with every ring shift entered, or the last with any. */
export function lastFrameDay(r: R, unitId: string, today: Day): Day {
  const ring = r.by("processes", "dept", "spinning").find((p) => p.code === "RING");
  const need = r.get("units", unitId)?.shifts.length ?? 3;
  let any = "";
  for (let k = 0; k < 40; k++) {
    const d = addDays(today, -k);
    const n = r.by("spinShifts", "date", d).filter((x) => x.processId === ring?.id && x.unitId === unitId).length;
    if (n >= need) return d;
    if (n && !any) any = d;
  }
  return any || today;
}

/* ---------- lots ---------- */
export interface LotRow {
  lot: SpinLot;
  packed: Milli;
  waste: Milli;
  packages: number;
  lastPacked: Day;
  test?: LabTest;
}
export function lotRow(r: R, lot: SpinLot): LotRow {
  const rows = posted(r.by("productions", "ref", lot.id));
  return {
    lot,
    packed: rows.reduce((a, p) => a + p.outputs.reduce((b, o) => b + o.qty, 0), 0),
    waste: rows.reduce((a, p) => a + p.waste.reduce((b, w) => b + w.qty, 0), 0),
    packages: rows.reduce((a, p) => a + p.outputs.reduce((b, o) => b + o.pieces.length, 0), 0),
    lastPacked: rows.map((p) => p.date).sort().at(-1) ?? "",
    test: r.by("labTests", "lot", lot.id).at(-1),
  };
}
export const lotRows = (r: R, tenantId: string): LotRow[] =>
  r
    .all("spinLots")
    .filter((l) => l.tenantId === tenantId)
    .map((lot) => lotRow(r, lot))
    .sort((a, b) => (a.lot.status !== b.lot.status ? (a.lot.status === "running" ? -1 : 1) : a.lot.date < b.lot.date ? 1 : -1));

/* ---------- power ---------- */
/** Units of power for a kilogram of yarn, in hundredths, from the daily reports. */
export function unitsPerKg(r: R, from: Day, to: Day): { day: Day; v: number }[] {
  const out: { day: Day; v: number }[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const x = deptDay(r, "spinning", d);
    if (x.qty > 0) out.push({ day: d, v: mulDiv(x.powerKwh, 100, x.qty) });
  }
  return out;
}
