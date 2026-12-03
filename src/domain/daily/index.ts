import { z } from "zod";
import { ratioBp, type BasisPoints, type Milli } from "@/engine/num";
import { addDays, diffDays, fmtDay, type Day } from "@/engine/dates";
import { DEPTS, DEPT_INFO, type Dept } from "@/config/modules";
import { must, checkPeriod, command, newId, nextNumber, notify, requireUnit, rule, zDay, zInt, zNonNeg, type R } from "../core";
import type { DailyReport } from "../schema";

/** Efficiency below this is called out; one value per department, in basis points. */
export const EFF_FLOOR: Record<Dept, BasisPoints> = { spinning: 8800, weaving: 8600, knitting: 8000, processing: 7600, garments: 5800 };
/** Reject share of output that raises a warning. */
export const REJECT_CEILING: Record<Dept, BasisPoints> = { spinning: 150, weaving: 260, knitting: 280, processing: 420, garments: 300 };

export const postDailyReport = command({
  name: "daily.post",
  module: "daily",
  action: "create",
  input: z.object({
    unitId: z.string().min(1, "Choose a unit."),
    date: zDay,
    shift: z.string().min(1, "Choose a shift."),
    qty: zNonNeg,
    target: zInt.positive("Enter the target."),
    reject: zNonNeg,
    waste: zNonNeg,
    running: zNonNeg,
    installed: zInt.positive("Enter installed machines."),
    effBp: zNonNeg.max(12_000, "Efficiency looks too high."),
    stops: z.array(z.object({ reasonId: z.string(), minutes: zInt.positive("Enter minutes.") })),
    powerKwh: zNonNeg,
    manpower: zNonNeg,
    remark: z.string(),
  }),
  run: (tx, i, ctx): DailyReport => {
    requireUnit(tx, ctx, i.unitId);
    const unit = must(tx, "units", i.unitId);
    rule(unit.dept !== "office", "Daily reports are for production units.", "unitId");
    rule(unit.shifts.includes(i.shift), `${unit.name} does not run shift ${i.shift}.`, "shift");
    rule(i.date <= ctx.today, "The date cannot be in the future.", "date");
    rule(i.reject <= i.qty, "Rejects cannot be more than output.", "reject");
    rule(i.running <= i.installed, "Running machines cannot exceed installed machines.", "running");
    checkPeriod(tx, unit.entityId, i.date);
    const dup = tx.by("dailyReports", "deptDate", `${unit.dept}|${i.date}`).find((d) => d.unitId === i.unitId && d.shift === i.shift);
    rule(!dup, `${unit.name} already reported shift ${i.shift} on ${fmtDay(i.date)} (${dup?.number}).`, "shift");
    for (const s of i.stops) {
      const reason = must(tx, "stopReasons", s.reasonId);
      rule(reason.dept === unit.dept, `${reason.name} is not a ${DEPT_INFO[unit.dept].name} stop reason.`);
    }
    const row: DailyReport = {
      ...i,
      id: newId(tx, "dpr"),
      tenantId: ctx.tenantId,
      entityId: unit.entityId,
      dept: unit.dept,
      number: nextNumber(tx, ctx, "dpr", unit.entityId, i.date),
      by: ctx.userId,
    };
    tx.insert("dailyReports", row);
    if (i.effBp < EFF_FLOOR[unit.dept] - 400) {
      notify(tx, ctx, {
        roleId: "role_md",
        tone: "warn",
        title: `${DEPT_INFO[unit.dept].name} efficiency ${(i.effBp / 100).toFixed(1)}%`,
        body: `Shift ${i.shift}, ${fmtDay(i.date)}. Floor is ${(EFF_FLOOR[unit.dept] / 100).toFixed(0)}%.`,
        href: `/daily?dept=${unit.dept}`,
      });
    }
    return row;
  },
  summary: (_i, o) => `Daily report ${o.number} for ${DEPT_INFO[o.dept].name}, shift ${o.shift}`,
  ref: (_i, o) => o.id,
});

export const cancelDailyReport = command({
  name: "daily.cancel",
  module: "daily",
  action: "cancel",
  input: z.object({ id: z.string(), reason: z.string().trim().min(3, "Say why it is being cancelled.") }),
  run: (tx, i, ctx) => {
    const d = must(tx, "dailyReports", i.id);
    requireUnit(tx, ctx, d.unitId);
    checkPeriod(tx, d.entityId, d.date);
    tx.remove("dailyReports", i.id);
    return d;
  },
  summary: (i, o) => `Cancelled daily report ${o.number}: ${i.reason}`,
  ref: (i) => i.id,
});

/* ---------- queries ---------- */
export interface DeptDay {
  dept: Dept;
  date: Day;
  shifts: number;
  qty: Milli;
  target: Milli;
  reject: Milli;
  waste: Milli;
  running: number;
  installed: number;
  effBp: BasisPoints;
  rejectBp: BasisPoints;
  stopMinutes: number;
  powerKwh: Milli;
  manpower: number;
}

export function summarise(dept: Dept, date: Day, rows: DailyReport[]): DeptDay {
  const sum = (f: (d: DailyReport) => number): number => rows.reduce((a, d) => a + f(d), 0);
  const qty = sum((d) => d.qty);
  const runHours = sum((d) => d.running);
  return {
    dept,
    date,
    shifts: rows.length,
    qty,
    target: sum((d) => d.target),
    reject: sum((d) => d.reject),
    waste: sum((d) => d.waste),
    running: rows.length ? Math.round(runHours / rows.length) : 0,
    installed: rows[0]?.installed ?? 0,
    // Weighted by machines running, so a half-empty shift does not drag the figure.
    effBp: runHours ? Math.round(sum((d) => d.effBp * d.running) / runHours) : 0,
    rejectBp: ratioBp(sum((d) => d.reject), qty),
    stopMinutes: sum((d) => d.stops.reduce((a, s) => a + s.minutes, 0)),
    powerKwh: sum((d) => d.powerKwh),
    manpower: sum((d) => d.manpower),
  };
}

export const deptDay = (r: R, dept: Dept, date: Day): DeptDay => summarise(dept, date, r.by("dailyReports", "deptDate", `${dept}|${date}`));

export function deptSeries(r: R, dept: Dept, to: Day, days: number): DeptDay[] {
  const out: DeptDay[] = [];
  for (let k = days - 1; k >= 0; k--) out.push(deptDay(r, dept, addDays(to, -k)));
  return out;
}

/** The latest day, on or before `to`, on which every shift of the department reported. */
export function lastFullDay(r: R, dept: Dept, to: Day): Day {
  const unit = r.by("units", "dept", dept)[0];
  const need = unit?.shifts.length ?? 1;
  for (let k = 0; k < 14; k++) {
    const d = addDays(to, -k);
    if (r.by("dailyReports", "deptDate", `${dept}|${d}`).length >= need) return d;
  }
  return to;
}

export interface StopTotal {
  reasonId: string;
  name: string;
  minutes: number;
  shareBp: BasisPoints;
}
export function stopTotals(r: R, dept: Dept, from: Day, to: Day): StopTotal[] {
  const m = new Map<string, number>();
  for (let d = from; d <= to; d = addDays(d, 1)) {
    for (const rep of r.by("dailyReports", "deptDate", `${dept}|${d}`)) for (const s of rep.stops) m.set(s.reasonId, (m.get(s.reasonId) ?? 0) + s.minutes);
  }
  const total = [...m.values()].reduce((a, b) => a + b, 0);
  return [...m.entries()]
    .map(([reasonId, minutes]) => ({ reasonId, name: r.get("stopReasons", reasonId)?.name ?? "Unknown", minutes, shareBp: ratioBp(minutes, total) }))
    .sort((a, b) => b.minutes - a.minutes);
}

export interface Alert {
  id: string;
  tone: "bad" | "warn" | "info";
  title: string;
  detail: string;
  href: string;
  dept: Dept | "group";
}

/** Everything on the production side that needs someone's attention today. */
export function productionAlerts(r: R, today: Day): Alert[] {
  const out: Alert[] = [];
  for (const dept of DEPTS) {
    const name = DEPT_INFO[dept].name;
    const last = lastFullDay(r, dept, today);
    const d = deptDay(r, dept, last);
    if (d.shifts === 0) continue;
    if (d.effBp < EFF_FLOOR[dept]) {
      out.push({
        id: `eff-${dept}`,
        tone: d.effBp < EFF_FLOOR[dept] - 300 ? "bad" : "warn",
        title: `${name} efficiency ${(d.effBp / 100).toFixed(1)}%`,
        detail: `Floor is ${(EFF_FLOOR[dept] / 100).toFixed(0)}%. ${topStop(r, dept, last)}`,
        href: `/daily?dept=${dept}`,
        dept,
      });
    }
    if (d.rejectBp > REJECT_CEILING[dept]) {
      out.push({
        id: `rej-${dept}`,
        tone: "bad",
        title: `${name} rejects ${(d.rejectBp / 100).toFixed(2)}%`,
        detail: `Ceiling is ${(REJECT_CEILING[dept] / 100).toFixed(2)}%.`,
        href: `/daily?dept=${dept}`,
        dept,
      });
    }
    if (d.qty < (d.target * 94) / 100) {
      out.push({
        id: `tgt-${dept}`,
        tone: "warn",
        title: `${name} ${(ratioBp(d.qty, d.target) / 100).toFixed(1)}% of target`,
        detail: `Short by ${Math.round((d.target - d.qty) / 1000).toLocaleString("en-IN")} ${DEPT_INFO[dept].uom}.`,
        href: `/daily?dept=${dept}`,
        dept,
      });
    }
    const unit = r.by("units", "dept", dept)[0];
    const yesterday = addDays(today, -1);
    const reported = r.by("dailyReports", "deptDate", `${dept}|${yesterday}`).length;
    if (unit && reported > 0 && reported < unit.shifts.length) {
      out.push({
        id: `miss-${dept}`,
        tone: "info",
        title: `${name} report missing`,
        detail: `${unit.shifts.length - reported} shift${unit.shifts.length - reported > 1 ? "s" : ""} not reported for yesterday.`,
        href: `/daily?dept=${dept}`,
        dept,
      });
    }
  }
  const down = r.all("machines").filter((m) => m.active && m.status === "maintenance");
  if (down.length) {
    out.push({
      id: "mc-down",
      tone: "info",
      title: `${down.length} machines in maintenance`,
      detail: down
        .slice(0, 3)
        .map((m) => m.code)
        .join(", "),
      href: "/masters/machines",
      dept: "group",
    });
  }
  const rank = { bad: 0, warn: 1, info: 2 };
  return out.sort((a, b) => rank[a.tone] - rank[b.tone]);
}

function topStop(r: R, dept: Dept, day: Day): string {
  const s = stopTotals(r, dept, day, day)[0];
  return s ? `Most time lost: ${s.name.toLowerCase()}.` : "";
}

export const daysSince = (a: Day, b: Day): number => diffDays(a, b);
