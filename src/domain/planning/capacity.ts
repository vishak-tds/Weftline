import { addDays, diffDays, weekday, type Day } from "@/engine/dates";
import { fmtInt, type Milli } from "@/engine/num";
import { DEPTS, DEPT_INFO, type Dept } from "@/config/modules";
import type { R } from "../core";
import { metreGrams } from "../production/weight";
import type { Item } from "../schema";
import type { MrpRow } from "./mrp";
import { planView, plansOf, type PlanView } from "./tna";

/**
 * Each department's load is counted in the unit of its daily report, so load and capacity compare. Garments are
 * counted in standard minutes, because a shirt takes three times a T-shirt's sewing.
 */
export const LOAD_UNIT: Record<Dept, string> = { spinning: DEPT_INFO.spinning.uom, weaving: DEPT_INFO.weaving.uom, knitting: DEPT_INFO.knitting.uom, processing: DEPT_INFO.processing.uom, garments: "min" };
export const LOAD_UNIT_NAME: Record<string, string> = { kg: "kg", m: "metres", min: "standard minutes" };
export const CAPACITY_RULE: Record<Dept, string> = {
  spinning: "The target on the spinning daily reports, averaged over the last four weeks.",
  weaving: "The target on the weaving daily reports, averaged over the last four weeks.",
  knitting: "The target on the knitting daily reports, averaged over the last four weeks.",
  processing: "The target on the process house daily reports, averaged over the last four weeks. Knit cloth is turned into metres.",
  garments: "The target pieces on the garment daily reports, times the average standard minutes of what was packed, over the last four weeks.",
};
const DAYS = 28;
/** A load or capacity in its department's unit, to the nearest whole one. */
export const fmtLoad = (dept: Dept, q: Milli): string => `${fmtInt(Math.round(q / 1000))} ${LOAD_UNIT[dept]}`;

/** Goods in a department's unit: knit cloth counted by the kilo becomes metres for the process house. */
export function loadOf(dept: Dept, item: Item | undefined, qty: Milli): Milli {
  if (!item || qty <= 0) return 0;
  if (dept === "garments") return Math.round(qty * Number(item.attrs.smv ?? 0));
  if (dept === "processing" && item.uom === "kg") {
    const g = metreGrams(item);
    return g > 0 ? Math.round((qty * 1000) / g) : 0;
  }
  return qty;
}

export const weekStart = (d: Day): Day => addDays(d, -((weekday(d) + 6) % 7));

export interface Capacity {
  /** The floor's planned output for a day: the targets on its daily reports. */
  perDay: Milli;
  /** What it really made in a day, on the same reports. */
  madePerDay: Milli;
}
/** What each department can do in a day: the average target on its daily reports over the last four weeks. */
export function deptCapacity(r: R, tenantId: string, today: Day): Record<Dept, Capacity> {
  const out = {} as Record<Dept, Capacity>;
  // Standard minutes in a packed piece, on average, so pieces on the daily report become minutes.
  let pcs = 0;
  let mins = 0;
  for (let d = 1; d <= DAYS; d++)
    for (const p of r.by("productions", "date", `garments|${addDays(today, -d)}`)) {
      if (p.tenantId !== tenantId || p.status !== "posted" || p.kind !== "pack") continue;
      for (const x of p.outputs) {
        pcs += x.qty;
        mins += loadOf("garments", r.get("items", x.itemId), x.qty);
      }
    }
  const smv = pcs > 0 ? mins / pcs : 0;
  for (const dept of DEPTS) {
    let target = 0;
    let made = 0;
    for (let d = 1; d <= DAYS; d++)
      for (const x of r.by("dailyReports", "deptDate", `${dept}|${addDays(today, -d)}`)) {
        if (x.tenantId !== tenantId) continue;
        if (dept === "garments") {
          target += Math.round(x.target * smv);
          made += Math.round(x.qty * smv);
        } else {
          target += x.target;
          made += x.qty;
        }
      }
    out[dept] = { perDay: Math.round(target / DAYS), madePerDay: Math.round(made / DAYS) };
  }
  return out;
}

export interface WeekLoad {
  start: Day;
  load: Milli;
  cap: Milli;
  /** Who makes up the load. */
  orders: { orderId: string; number: string; load: Milli }[];
}
/**
 * Work still to do on every active plan, spread evenly over each stage's days, by department and week. With the
 * material plan, a stage carries only what is left to make after free stock, so load and the material plan agree.
 */
export function weeklyLoad(r: R, tenantId: string, today: Day, weeks: number, views?: PlanView[], mrp?: MrpRow[]): { start: Day; cap: Record<Dept, Capacity>; depts: Record<Dept, WeekLoad[]> } {
  const start = weekStart(today);
  const cap = deptCapacity(r, tenantId, today);
  const depts = {} as Record<Dept, WeekLoad[]>;
  for (const d of DEPTS) depts[d] = Array.from({ length: weeks }, (_, w) => ({ start: addDays(start, 7 * w), load: 0, cap: cap[d].perDay * 7, orders: [] }));
  const vs = views ?? plansOf(r, tenantId).flatMap((p) => planView(r, p, today) ?? []);
  const net = new Map<string, Milli>();
  for (const row of mrp ?? []) if (row.maker) for (const o of row.orders) net.set(`${o.orderId}|${row.item.id}`, (net.get(`${o.orderId}|${row.item.id}`) ?? 0) + o.qty);
  for (const v of vs) {
    for (const s of v.stages) {
      const left = Math.min(Math.max(0, s.s.qty - s.made), mrp ? (net.get(`${v.order.id}|${s.s.itemId}`) ?? 0) : Infinity);
      if (left <= 0 || s.state === "done") continue;
      const load = loadOf(s.s.dept, s.item, left);
      const from = s.s.start > today ? s.s.start : today;
      const to = s.s.end > from ? s.s.end : from;
      const days = diffDays(to, from) + 1;
      for (let k = 0; k < days; k++) {
        const w = Math.floor(diffDays(addDays(from, k), start) / 7);
        if (w < 0 || w >= weeks) continue;
        const share = Math.round(load / days);
        const bucket = depts[s.s.dept][w]!;
        bucket.load += share;
        const o = bucket.orders.find((x) => x.orderId === v.order.id);
        if (o) o.load += share;
        else bucket.orders.push({ orderId: v.order.id, number: v.order.number, load: share });
      }
    }
  }
  for (const d of DEPTS) for (const b of depts[d]) b.orders.sort((a, c) => c.load - a.load);
  return { start, cap, depts };
}
