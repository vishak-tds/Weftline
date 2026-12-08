import { addDays, type Day } from "@/engine/dates";
import { ratioBp, type BasisPoints, type Milli } from "@/engine/num";
import type { Dept } from "@/config/modules";
import type { R } from "../core";
import type { Breakdown, FloorCheck, Inspection, Pkg, ProdKind, Production, Stop } from "../schema";
import { findPlace } from "../org/places";
import { kgIn, kgOut, kgWaste } from "./post";

/** Entries of a department between two days, newest first. */
export function productionsIn(r: R, dept: Dept, from: Day, to: Day, kind?: ProdKind): Production[] {
  const out: Production[] = [];
  for (let d = to; d >= from; d = addDays(d, -1)) for (const p of [...r.by("productions", "date", `${dept}|${d}`)].reverse()) if (!kind || p.kind === kind) out.push(p);
  return out;
}
export const posted = (rows: readonly Production[]): Production[] => rows.filter((p) => p.status === "posted");

export interface Weigh {
  in: Milli;
  out: Milli;
  waste: Milli;
  loss: Milli;
  wasteBp: BasisPoints;
}
export function weigh(rows: Production[]): Weigh {
  const sum = (f: (p: Production) => number): number => rows.reduce((a, p) => a + f(p), 0);
  const went = sum(kgIn);
  const waste = sum(kgWaste);
  const loss = sum((p) => p.lossQty);
  return { in: went, out: sum(kgOut), waste, loss, wasteBp: ratioBp(waste + loss, went) };
}

/** Whether an entry can still be taken back: nothing it made has moved on. */
export const canUndo = (r: R, p: Production): boolean =>
  p.status === "posted" &&
  p.kind !== "fell" &&
  p.outputs.every((o) =>
    o.pieces.every((x) => {
      const k = r.get("pkgs", x.pkgId);
      return k?.status === "open" && k.qty === x.qty && k.locationId === o.locationId;
    }),
  );

/* ---------- stops ---------- */
export const openStops = (r: R, dept: Dept): Stop[] => [...r.by("stops", "open", dept)].sort((a, b) => (a.from < b.from ? -1 : 1));
export function stopsIn(r: R, dept: Dept, from: Day, to: Day): Stop[] {
  const out: Stop[] = [];
  for (let d = to; d >= from; d = addDays(d, -1)) out.push(...[...r.by("stops", "date", `${dept}|${d}`)].sort((a, b) => (a.from < b.from ? 1 : -1)));
  return out;
}
export interface StopLoss {
  reasonId: string;
  name: string;
  count: number;
  minutes: number;
  shareBp: BasisPoints;
}
export function stopLoss(r: R, rows: Stop[]): StopLoss[] {
  const m = new Map<string, { count: number; minutes: number }>();
  for (const s of rows) {
    const g = m.get(s.reasonId) ?? { count: 0, minutes: 0 };
    m.set(s.reasonId, { count: g.count + 1, minutes: g.minutes + s.minutes });
  }
  const total = [...m.values()].reduce((a, x) => a + x.minutes, 0);
  return [...m].map(([reasonId, x]) => ({ reasonId, name: r.get("stopReasons", reasonId)?.name ?? "", ...x, shareBp: ratioBp(x.minutes, total) })).sort((a, b) => b.minutes - a.minutes);
}
export const openBreakdowns = (r: R): Breakdown[] => [...r.by("breakdowns", "status", "open"), ...r.by("breakdowns", "status", "working")].sort((a, b) => (a.openedAt < b.openedAt ? -1 : 1));
export const openChecks = (r: R): FloorCheck[] => [...r.by("floorChecks", "status", "open")];

/* ---------- inspection ---------- */
export interface Waiting {
  pkg: Pkg;
  machineId: string;
  runId: string;
  madeOn: Day;
  held: boolean;
}
/** Rolls that still have to be looked at, oldest first; rolls on hold come last. */
export function rollsWaiting(r: R, unitId: string): Waiting[] {
  const qc = findPlace(r, unitId, "qc");
  if (!qc) return [];
  return r
    .by("pkgs", "open", qc.id)
    .filter((k) => k.kind === "roll")
    .map((pkg) => {
      const p = r.get("productions", pkg.madeIn ?? "");
      const piece = p?.outputs.flatMap((o) => o.pieces).find((x) => x.pkgId === pkg.id);
      return { pkg, machineId: piece?.machineId ?? "", runId: piece?.runId ?? "", madeOn: p?.date ?? "", held: pkg.attrs.grade === "hold" };
    })
    .sort((a, b) => (a.held !== b.held ? (a.held ? 1 : -1) : a.madeOn === b.madeOn ? (a.pkg.code < b.pkg.code ? -1 : 1) : a.madeOn < b.madeOn ? -1 : 1));
}
export function inspectionsIn(r: R, dept: Dept, from: Day, to: Day): Inspection[] {
  const out: Inspection[] = [];
  for (let d = to; d >= from; d = addDays(d, -1)) out.push(...[...r.by("inspections", "date", `${dept}|${d}`)].reverse());
  return out;
}
export interface GradeSplit {
  grade: Inspection["grade"];
  rolls: number;
  qty: Milli;
  shareBp: BasisPoints;
}
export function gradeSplit(rows: Inspection[]): GradeSplit[] {
  const total = rows.reduce((a, x) => a + x.qty, 0);
  return (["A", "B", "C", "hold"] as const).map((grade) => {
    const g = rows.filter((x) => x.grade === grade);
    const qty = g.reduce((a, x) => a + x.qty, 0);
    return { grade, rolls: g.length, qty, shareBp: ratioBp(qty, total) };
  });
}
/** The latest check of a package. */
export const lastInspection = (r: R, pkgId: string): Inspection | undefined => r.by("inspections", "pkg", pkgId).at(-1);
