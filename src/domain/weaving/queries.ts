import { addDays, type Day } from "@/engine/dates";
import type { BasisPoints, Milli } from "@/engine/num";
import type { R } from "../core";
import { machineSpec, type MachineSpec } from "../production/machine";
import { findPlace } from "../org/places";
import type { Item, LoomRun, LoomShiftLine, Machine, Pkg, SalesOrder, Stop, WarpSet } from "../schema";
import { clothOf } from "./calc";

/* ---------- looms ---------- */
export interface LoomRow {
  loom: Machine;
  spec: MachineSpec;
  run?: LoomRun;
  next?: LoomRun;
  sort?: Item;
  beam?: Pkg;
  order?: SalesOrder;
  stop?: Stop;
  last?: LoomShiftLine;
  /** Cloth a day at the pace of the last three shifts. */
  perDay: Milli;
  /** Cloth the beam can still give. */
  left: Milli;
  /** Woven and not yet doffed. */
  onLoom: Milli;
  /** Days until the beam is finished; undefined when it is not known. */
  days?: number;
}
export const isLoom = (m: Machine): boolean => /loom/i.test(m.type);

/** The last three shifts' picks, by loom, newest first. */
export function lastShifts(r: R, unitId: string, today: Day): Map<string, LoomShiftLine[]> {
  const m = new Map<string, LoomShiftLine[]>();
  let n = 0;
  for (let k = 0; k < 12 && n < 3; k++) {
    const rows = r.by("loomShifts", "date", addDays(today, -k)).filter((x) => x.unitId === unitId).sort((a, b) => (a.shift < b.shift ? 1 : -1));
    for (const s of rows) {
      if (n++ >= 3) break;
      for (const l of s.lines) m.set(l.loomId, [...(m.get(l.loomId) ?? []), l]);
    }
  }
  return m;
}
export function loomRow(r: R, loom: Machine, lines: LoomShiftLine[] = []): LoomRow {
  const runs = r.by("loomRuns", "loom", loom.id);
  const run = runs.find((x) => x.status === "running");
  const beam = r.get("pkgs", run?.beamId ?? "");
  const sort = r.get("items", run?.itemId ?? "");
  const onLoom = run ? run.woven - run.doffed : 0;
  const left = sort && beam ? Math.max(0, (beam.status === "open" ? clothOf(sort, beam.qty) : 0) - onLoom) : 0;
  const perDay = lines.reduce((a, l) => a + l.metres, 0);
  return { loom, spec: machineSpec(loom), run, next: runs.find((x) => x.status === "planned"), sort, beam, order: r.get("salesOrders", run?.orderId ?? ""), stop: r.by("stops", "machine", loom.id).find((s) => !s.to), last: lines[0], perDay, left, onLoom, days: run && perDay > 0 ? left / perDay : undefined };
}
export function loomRows(r: R, unitId: string, today: Day): LoomRow[] {
  const shifts = lastShifts(r, unitId, today);
  return r
    .by("machines", "unit", unitId)
    .filter((m) => m.active && isLoom(m))
    .map((m) => loomRow(r, m, shifts.get(m.id)));
}
/** Beams that finish within so many days and have no beam planned to follow. */
export const runningOut = (rows: LoomRow[], days: number): LoomRow[] => rows.filter((x) => x.run && !x.next && x.days !== undefined && x.days <= days).sort((a, b) => a.days! - b.days!);

/* ---------- beams and sets ---------- */
export interface BeamRow {
  beam: Pkg;
  set?: WarpSet;
  sort?: Item;
  metres: Milli;
  state: "store" | "planned" | "running";
  run?: LoomRun;
  loom?: Machine;
}
export function beamRows(r: R, unitId: string): BeamRow[] {
  const at = findPlace(r, unitId, "beam");
  if (!at) return [];
  return r
    .by("pkgs", "open", at.id)
    .filter((k) => k.kind === "beam")
    .map((beam): BeamRow => {
      const set = r.by("warpSets", "lot", beam.lotId)[0];
      const sort = r.get("items", set?.itemId ?? "");
      const run = r.by("loomRuns", "beam", beam.id).find((x) => x.status === "running" || x.status === "planned");
      return { beam, set, sort, metres: sort ? clothOf(sort, beam.qty) : 0, state: run?.status === "running" ? "running" : run ? "planned" : "store", run, loom: r.get("machines", run?.loomId ?? "") };
    })
    .sort((a, b) => (a.beam.code < b.beam.code ? -1 : 1));
}
export const freeBeams = (rows: BeamRow[]): BeamRow[] => rows.filter((b) => b.state === "store");

/* ---------- picks ---------- */
export interface ShedDay {
  day: Day;
  metres: Milli;
  picks: number;
  effBp: BasisPoints;
  /** Breaks per loom in a shift, in hundredths. */
  warp: number;
  weft: number;
  looms: number;
  lost: number;
}
export function shedDay(r: R, unitId: string, day: Day): ShedDay {
  const lines = r.by("loomShifts", "date", day).filter((x) => x.unitId === unitId).flatMap((x) => x.lines);
  const on = lines.filter((l) => l.picks > 0);
  const n = on.length || 1;
  const sum = (f: (l: LoomShiftLine) => number): number => on.reduce((a, l) => a + f(l), 0);
  return { day, metres: sum((l) => l.metres), picks: sum((l) => l.picks), effBp: on.length ? Math.round(sum((l) => l.effBp) / n) : 0, warp: Math.round((sum((l) => l.warp) * 100) / n), weft: Math.round((sum((l) => l.weft) * 100) / n), looms: new Set(on.map((l) => l.loomId)).size, lost: lines.reduce((a, l) => a + l.lost, 0) };
}
export function shedSeries(r: R, unitId: string, from: Day, to: Day): ShedDay[] {
  const out: ShedDay[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const x = shedDay(r, unitId, d);
    if (x.looms) out.push(x);
  }
  return out;
}
export interface SortRow {
  item: Item;
  looms: number;
  planned: number;
  metres: Milli;
  effBp: BasisPoints;
  left: Milli;
}
/** Each cloth on the looms, with what it made on a day. */
export function sortRows(r: R, rows: LoomRow[], unitId: string, day: Day): SortRow[] {
  const m = new Map<string, SortRow & { effs: number[] }>();
  for (const x of rows) {
    if (!x.sort) continue;
    const g = m.get(x.sort.id) ?? { item: x.sort, looms: 0, planned: 0, metres: 0, effBp: 0, left: 0, effs: [] };
    m.set(x.sort.id, { ...g, looms: g.looms + 1, planned: g.planned + (x.next ? 1 : 0), left: g.left + x.left });
  }
  for (const s of r.by("loomShifts", "date", day)) {
    if (s.unitId !== unitId) continue;
    for (const l of s.lines) {
      const g = m.get(r.get("loomRuns", l.runId)?.itemId ?? "");
      if (!g || l.picks === 0) continue;
      g.metres += l.metres;
      g.effs.push(l.effBp);
    }
  }
  return [...m.values()].map(({ effs, ...x }) => ({ ...x, effBp: effs.length ? Math.round(effs.reduce((a, b) => a + b, 0) / effs.length) : 0 })).sort((a, b) => b.looms - a.looms);
}
/** Loom shifts already entered on a day. */
export const shiftsDone = (r: R, unitId: string, day: Day): string[] => r.by("loomShifts", "date", day).filter((x) => x.unitId === unitId).map((x) => x.shift);
/** The last day with every shift's picks entered, or the last with any. */
export function lastPickDay(r: R, unitId: string, today: Day): Day {
  const need = r.get("units", unitId)?.shifts.length ?? 3;
  let any = "";
  for (let k = 0; k < 40; k++) {
    const d = addDays(today, -k);
    const n = shiftsDone(r, unitId, d).length;
    if (n >= need) return d;
    if (n && !any) any = d;
  }
  return any || today;
}
