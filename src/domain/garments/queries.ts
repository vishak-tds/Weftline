import { addDays, shiftMoment, type Day, type Moment } from "@/engine/dates";
import { MILLI, ratioBp, type BasisPoints } from "@/engine/num";
import type { R } from "../core";
import { findPlace } from "../org/places";
import { posted, productionsIn } from "../production/queries";
import { lineQty } from "../sales/queries";
import type { Item, Lay, LineDay, LinePlan, Machine, Pkg, SalesOrder, Shade } from "../schema";
import { BUNDLE_STAGES, bundleStage, HOURS, hourTarget, pcsOf, rejOf, styleSmv, techPackOf, type BundleStage } from "./commands";

export function laysOf(r: R, unitId: string): Lay[] {
  return r
    .all("lays")
    .filter((l) => l.unitId === unitId)
    .sort((a, b) => (a.date === b.date ? (a.number < b.number ? 1 : -1) : a.date < b.date ? 1 : -1));
}

/** Bundles on the floor of a unit: cut, on lines, sewn and checked. */
export function floorBundles(r: R, unitId: string): Pkg[] {
  const floor = findPlace(r, unitId, "floor");
  if (!floor) return [];
  return r.by("pkgs", "open", floor.id).filter((k) => k.kind === "bundle");
}
export interface BundleColumn {
  stage: BundleStage;
  bundles: Pkg[];
  pcs: number;
}
export function bundleBoard(rows: Pkg[]): BundleColumn[] {
  return BUNDLE_STAGES.map((stage) => {
    const bundles = rows.filter((k) => bundleStage(k) === stage);
    return { stage, bundles, pcs: bundles.reduce((a, k) => a + pcsOf(k), 0) };
  });
}

/** How far an order has got, piece by piece. */
export interface OrderProgress {
  order: SalesOrder;
  ordered: number;
  cut: number;
  line: number;
  sewn: number;
  checked: number;
  packed: number;
  rejected: number;
}
export function orderProgress(r: R, order: SalesOrder): OrderProgress {
  const ordered = Math.round(order.lines.reduce((a, l) => a + lineQty(l), 0) / MILLI);
  const lots = r.all("lots").filter((l) => l.attrs.order === order.number && l.attrs.lay);
  const bundles = lots.flatMap((l) => r.by("pkgs", "lot", l.id).filter((k) => k.kind === "bundle"));
  const at = (s: BundleStage | "packed") => bundles.filter((k) => bundleStage(k) === s).reduce((a, k) => a + pcsOf(k), 0);
  const cut = r.all("lays").filter((l) => l.orderId === order.id && l.status === "cut").reduce((a, l) => a + l.pcs, 0);
  const packed = posted(r.by("productions", "order", order.id).filter((p) => p.kind === "pack")).reduce((a, p) => a + p.outputs.reduce((s, o) => s + o.qty, 0), 0) / MILLI;
  return { order, ordered, cut, line: at("line"), sewn: at("sewn") + at("checked"), checked: at("checked"), packed: Math.round(packed), rejected: bundles.reduce((a, k) => a + rejOf(k), 0) };
}
/** Garment orders with work in the factory. */
export function ordersOnFloor(r: R, unitId: string): OrderProgress[] {
  const ids = new Set([...r.all("lays").filter((l) => l.unitId === unitId && l.status !== "cancelled").map((l) => l.orderId), ...r.all("linePlans").filter((p) => p.unitId === unitId && p.status === "running").map((p) => p.orderId)]);
  return [...ids]
    .map((id) => r.get("salesOrders", id))
    .filter((o): o is SalesOrder => !!o && o.status === "confirmed")
    .map((o) => orderProgress(r, o))
    .sort((a, b) => (a.order.shipDate < b.order.shipDate ? -1 : 1));
}

/* ---------- lines ---------- */
export interface LineRow {
  line: Machine;
  plan?: LinePlan;
  day?: LineDay;
  made: number;
  target: number;
  effBp: BasisPoints;
  /** Faults found for every hundred pieces checked, in hundredths. */
  dhu: number;
  smv: number;
}
/** Hours of the shift already over: all of them for a past day, those whose hour has ended today. */
export const hoursOver = (date: Day, now?: Moment): number => (now && now.slice(0, 10) === date ? HOURS.filter((h) => shiftMoment(`${date}T${h}`, 60) <= now).length : now && now.slice(0, 10) < date ? 0 : HOURS.length);
/** Each sewing line on a day: what it makes, against its target, and how well. */
export function lineRows(r: R, unitId: string, date: Day, now?: Moment): LineRow[] {
  // The target so far covers the hours the floor has entered: a line that missed an hour the others entered
  // shows behind, but hours nobody has entered yet do not count against anyone.
  const entered = (d: { hours: number[] }) => d.hours.reduce((a, x, n) => (x > 0 ? n + 1 : a), 0);
  const floorHours = Math.min(hoursOver(date, now), Math.max(0, ...r.by("lineDays", "date", date).filter((d) => d.unitId === unitId).map(entered)));
  return r
    .by("machines", "unit", unitId)
    .filter((m) => m.active && m.dept === "garments")
    .sort((a, b) => (a.code < b.code ? -1 : 1))
    .map((line) => {
      const plan = r.by("linePlans", "line", line.id).find((p) => p.status === "running");
      const day = r.by("lineDays", "date", date).find((d) => d.lineId === line.id);
      const smv = styleSmv(techPackOf(r, day?.itemId ?? plan?.itemId ?? ""));
      const made = (day?.hours ?? []).reduce((a, x) => a + x, 0);
      const hoursIn = day ? Math.max(floorHours, entered(day)) : 0;
      const target = (day?.target ?? 0) * hoursIn;
      const minutes = (day?.operators ?? plan?.operators ?? 0) * 60 * hoursIn;
      const defects = (day?.defects ?? []).reduce((a, x) => a + x, 0);
      return { line, plan, day, made, target, effBp: minutes ? ratioBp(made * smv, minutes * MILLI) : 0, dhu: made ? Math.round((defects * 10_000) / made) : 0, smv };
    });
}
/** Pieces a line makes in an hour at its target, worked out from the style. */
export const planTarget = (r: R, p: LinePlan): number => hourTarget(p.operators, styleSmv(techPackOf(r, p.itemId)), p.targetEffBp);

/** Factory figures for a run of days. */
export interface GarmentOutput {
  cut: number;
  packed: number;
  cartons: number;
  rejected: number;
}
export function garmentOutput(r: R, from: Day, to: Day, unitId?: string): GarmentOutput {
  const rows = posted(productionsIn(r, "garments", from, to)).filter((p) => !unitId || p.unitId === unitId);
  const sum = (kind: "cut" | "pack") => rows.filter((p) => p.kind === kind).reduce((a, p) => a + p.outputs.reduce((s, o) => s + o.qty, 0), 0) / MILLI;
  const packs = rows.filter((p) => p.kind === "pack");
  const rejected = packs.reduce((a, p) => a + p.inputs.filter((x) => !x.extra).reduce((s, x) => s + x.qty, 0) / MILLI - p.outputs.reduce((s, o) => s + o.qty, 0) / MILLI, 0);
  return { cut: Math.round(sum("cut")), packed: Math.round(sum("pack")), cartons: packs.reduce((a, p) => a + p.outputs.reduce((s, o) => s + o.pieces.length, 0), 0), rejected: Math.round(rejected) };
}
export function packedByDay(r: R, unitId: string, to: Day, days: number): { day: Day; packed: number; sewn: number }[] {
  const out: { day: Day; packed: number; sewn: number }[] = [];
  for (let n = days - 1; n >= 0; n--) {
    const day = addDays(to, -n);
    const sewn = r.by("lineDays", "date", day).filter((d) => d.unitId === unitId).reduce((a, d) => a + d.hours.reduce((s, x) => s + x, 0), 0);
    out.push({ day, packed: garmentOutput(r, day, day, unitId).packed, sewn });
  }
  return out;
}
/** Cartons packed in a unit, newest first. */
export function cartonsOf(r: R, unitId: string): Pkg[] {
  const ids = new Set(r.by("locations", "unit", unitId).map((l) => l.id));
  return r
    .by("pkgs", "kind", "carton")
    .filter((k) => ids.has(k.locationId))
    .sort((a, b) => (a.code < b.code ? 1 : -1));
}

/** A lay with what the screens show next to it. */
export interface LayRow {
  lay: Lay;
  order?: SalesOrder;
  item?: Item;
  fabric?: Item;
  shade?: Shade;
  bundles: number;
}
export function layRows(r: R, unitId: string): LayRow[] {
  return laysOf(r, unitId).map((lay) => {
    const p = lay.productionId ? r.get("productions", lay.productionId) : undefined;
    return { lay, order: r.get("salesOrders", lay.orderId), item: r.get("items", lay.itemId), fabric: r.get("items", lay.fabricId), shade: lay.shadeId ? r.get("shades", lay.shadeId) : undefined, bundles: p ? p.outputs.reduce((a, o) => a + o.pieces.length, 0) : 0 };
  });
}
/** Garment orders still open, with their styles. */
export function garmentOrders(r: R, tenantId: string): SalesOrder[] {
  return r
    .all("salesOrders")
    .filter((o) => o.tenantId === tenantId && o.status === "confirmed" && o.lines.some((l) => r.get("items", l.itemId)?.kind === "garment"))
    .sort((a, b) => (a.shipDate < b.shipDate ? -1 : 1));
}
/** Faults found at checking over a run of days, most first. */
export function checkFaults(r: R, unitId: string, from: Day, to: Day): { code: string; name: string; pcs: number }[] {
  const ids = new Set(r.by("locations", "unit", unitId).map((l) => l.id));
  const m = new Map<string, number>();
  for (const k of r.by("pkgs", "kind", "bundle")) {
    const at = String(k.attrs.checked ?? "").slice(0, 10);
    if (!at || at < from || at > to || !k.attrs.defect || !ids.has(k.locationId)) continue;
    const n = rejOf(k) + Number(k.attrs.rework ?? 0);
    if (n) m.set(String(k.attrs.defect), (m.get(String(k.attrs.defect)) ?? 0) + n);
  }
  const defects = r.all("defects").filter((d) => d.dept === "garments");
  return [...m.entries()].map(([code, pcs]) => ({ code, name: defects.find((d) => d.code === code)?.name ?? code, pcs })).sort((a, b) => b.pcs - a.pcs);
}
