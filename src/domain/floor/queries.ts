import { addDays, diffDays, fmtDayShort, shiftMoment, type Day } from "@/engine/dates";
import { fmtQu, ratioBp, type BasisPoints, type Milli } from "@/engine/num";
import { DEPT_INFO, type Dept } from "@/config/modules";
import type { R } from "../core";
import type { Alert } from "../daily";
import type { Machine, Production, Punch, Unit } from "../schema";
import { rejOf } from "../garments/commands";
import { lineRows } from "../garments/queries";
import { couldMake, programmeRow, programmeRows, yarnNeeds, type ProgrammeRow } from "../knitting/queries";
import { batchesOf } from "../processing/queries";
import { OPEN_MAX_MIN, SHIFT_START, minutesBetween } from "../production/shift";
import { inspectionsIn, openBreakdowns, openChecks, openStops, rollsWaiting } from "../production/queries";
import { isLoom, loomRows, runningOut } from "../weaving/queries";

const RANK = { bad: 0, warn: 1, info: 2 } as const;
const FLOORS: Dept[] = ["spinning", "weaving", "knitting"];
/** A stop longer than this with no breakdown behind it is called out. */
export const LONG_STOP_MIN = 120;

const hours = (min: number): string => {
  if (min < 60) return `${min} min`;
  if (min < 24 * 60) return `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ""}`;
  const h = Math.floor(min / 60) % 24;
  return `${Math.floor(min / 1440)} d${h ? ` ${h} h` : ""}`;
};
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What on the spinning, weaving and knitting floors needs someone now, worst first. */
export function floorAlerts(r: R, tenantId: string, today: Day, now: string): Alert[] {
  const out: Alert[] = [];
  const code = (id: string) => r.get("machines", id)?.code ?? "";
  for (const b of openBreakdowns(r)) {
    if (b.tenantId !== tenantId) continue;
    const since = minutesBetween(b.openedAt, now);
    const taken = b.status === "working";
    out.push({
      id: `bd.${b.id}`,
      tone: b.urgent || (!taken && since > 60) ? "bad" : "warn",
      dept: b.dept,
      title: `${code(b.machineId)} broken down${b.urgent ? ", urgent" : ""}`,
      detail: taken ? `Being repaired, down ${hours(since)}. ${b.what}` : `Not taken up yet, reported ${hours(since)} ago. ${b.what}`,
      href: `/make/breakdowns?id=${b.id}`,
    });
  }
  for (const dept of FLOORS) {
    const name = DEPT_INFO[dept].name;
    const long = openStops(r, dept).filter((s) => s.tenantId === tenantId && !s.breakdownId && minutesBetween(s.from, now) > LONG_STOP_MIN);
    if (long.length) {
      out.push({
        id: `stop.${dept}`,
        tone: "warn",
        dept,
        title: `${plural(long.length, "machine")} standing over ${LONG_STOP_MIN / 60} hours`,
        detail: `${name}: ${long.slice(0, 4).map((s) => `${code(s.machineId)}, ${r.get("stopReasons", s.reasonId)?.name.toLowerCase() ?? ""}`).join("; ")}`,
        href: "/make/stops",
      });
    }
    const checks = openChecks(r).filter((c) => c.tenantId === tenantId && c.dept === dept);
    if (checks.length) {
      const oldest = checks.reduce((a, c) => (c.at < a ? c.at : a), checks[0]!.at);
      const old = diffDays(today, oldest.slice(0, 10));
      out.push({ id: `qc.${dept}`, tone: old >= 2 ? "warn" : "info", dept, title: `${plural(checks.length, "quality note")} from the ${name.toLowerCase()} floor`, detail: old ? `Oldest sent ${plural(old, "day")} ago` : "Sent today", href: "/make/checks" });
    }
  }
  for (const unit of r.all("units").filter((u) => u.tenantId === tenantId && (u.dept === "weaving" || u.dept === "knitting"))) {
    const dept = unit.dept as Dept;
    const waiting = rollsWaiting(r, unit.id).filter((w) => !w.held);
    if (waiting.length) {
      const old = diffDays(today, waiting[0]!.madeOn);
      if (old >= 1) out.push({ id: `wait.${unit.id}`, tone: old >= 3 ? "warn" : "info", dept, title: `${plural(waiting.length, "roll")} waiting to be inspected`, detail: `${unit.name}. Oldest made ${plural(old, "day")} ago.`, href: `/${dept}/inspection` });
    }
    if (dept === "weaving") {
      for (const x of runningOut(loomRows(r, unit.id, today), 1)) {
        out.push({ id: `beam.${x.loom.id}`, tone: "warn", dept, title: `${x.loom.code}: beam runs out ${x.days! < 0.5 ? "this shift" : "within a day"}`, detail: `${fmtQu(x.left, "m")} left of ${x.sort?.name ?? "the sort"}, no beam planned next`, href: `/weaving/looms?id=${x.loom.id}` });
      }
    }
    if (dept === "knitting") {
      const rows = programmeRows(r, tenantId, today).filter((p) => p.run.unitId === unit.id);
      for (const p of rows.filter((x) => x.late && (x.run.status === "running" || x.run.status === "planned"))) {
        out.push({ id: `kp.${p.run.id}`, tone: p.run.dueOn < today ? "bad" : "warn", dept, title: `${p.run.number} will finish late`, detail: p.run.dueOn < today ? `Was due ${plural(diffDays(today, p.run.dueOn), "day")} ago` : `Due ${fmtDayShort(p.run.dueOn)}; at this pace it ends ${fmtDayShort(p.finishOn)}`, href: `/knitting/programmes?id=${p.run.id}` });
      }
      const short = yarnNeeds(r, unit.id, rows).filter((y) => y.short > 0);
      if (short.length) out.push({ id: `yarn.${unit.id}`, tone: "warn", dept, title: short.length === 1 ? `${short[0]!.item.name} short for knitting` : `${short.length} yarns short for knitting`, detail: `${short.map((y) => `${y.item.name}, ${fmtQu(y.short, "kg")}`).join("; ")} more than the floor and store hold`, href: "/knitting/yarn" });
    }
  }
  return out.sort((a, z) => RANK[a.tone] - RANK[z.tone]);
}

/** A person's clock-ins and clock-outs that can still be open, newest first. The first is "in" while they are clocked in. */
export const recentPunches = (r: R, userId: string, now: string): Punch[] =>
  r
    .by("punches", "user", userId)
    .filter((p) => p.at <= now && minutesBetween(p.at, now) <= OPEN_MAX_MIN)
    .sort((a, b) => (a.at < b.at ? 1 : -1));

export interface OrderFloor {
  sets: { made: number; metres: Milli };
  looms: { now: Machine[]; planned: number; woven: Milli; left: Milli };
  programmes: ProgrammeRow[];
  /** First-quality share of the cloth and fabric inspected for the order. */
  inspected: { qty: Milli; firstBp: BasisPoints };
  last?: Production;
}
/** What the floors have done and are doing for one sales order. */
export function orderOnFloor(r: R, orderId: string, today: Day): OrderFloor {
  const sets = r.by("warpSets", "order", orderId).filter((s) => s.status !== "cancelled");
  const runs = r.by("loomRuns", "order", orderId).filter((x) => x.status !== "dropped");
  const running = runs.filter((x) => x.status === "running");
  const made = r.by("productions", "order", orderId).filter((p) => p.status === "posted");
  const runIds = new Set([...runs.map((x) => x.id), ...r.by("knitRuns", "order", orderId).map((x) => x.id)]);
  let qty = 0;
  let first = 0;
  for (const dept of ["weaving", "knitting"] as const) {
    for (const i of inspectionsIn(r, dept, addDays(today, -120), today)) {
      if (!runIds.has(i.runId)) continue;
      qty += i.qty;
      if (i.grade === "A") first += i.qty;
    }
  }
  return {
    sets: { made: sets.length, metres: sets.reduce((a, s) => a + s.metres, 0) },
    looms: {
      now: running.map((x) => r.get("machines", x.loomId)).filter((m): m is Machine => !!m),
      planned: runs.filter((x) => x.status === "planned").length,
      woven: runs.reduce((a, x) => a + x.woven, 0),
      left: running.reduce((a, x) => a + Math.max(0, x.metres - x.woven), 0),
    },
    programmes: r
      .by("knitRuns", "order", orderId)
      .filter((x) => x.status !== "cancelled")
      .map((x) => programmeRow(r, x, today)),
    inspected: { qty, firstBp: ratioBp(first, qty) },
    last: made.sort((a, b) => (a.date < b.date ? 1 : -1))[0],
  };
}

/** A shift's figures as the floor entered them, to start a daily report from. */
export interface FloorShift {
  qty: Milli;
  reject: Milli;
  waste: Milli;
  running: number;
  installed: number;
  /** Left out where the floor entries cannot give it. */
  effBp?: BasisPoints;
  stops: { reasonId: string; minutes: number }[];
  /** What the figures came from, in plain words. */
  from: string[];
}
/** Adds up the entries made on the floor for one unit's shift. Undefined when nothing was entered. */
export function shiftFromFloor(r: R, unit: Unit, date: Day, shift: string, now: string): FloorShift | undefined {
  const dept = unit.dept as Dept;
  const machines = r.by("machines", "unit", unit.id).filter((m) => m.active && m.dept === dept);
  const made = r.by("productions", "date", `${dept}|${date}`).filter((p) => p.unitId === unit.id && p.shift === shift && p.status === "posted");
  let waste = made.reduce((a, p) => a + p.waste.reduce((b, w) => b + w.qty, 0), 0);
  const checked = r.by("inspections", "date", `${dept}|${date}`).filter((i) => i.unitId === unit.id && i.shift === shift);
  const reject = checked.filter((i) => i.grade === "C").reduce((a, i) => a + i.qty, 0);
  const from: string[] = [];
  let qty = 0;
  let reject2 = 0;
  let running = 0;
  let effBp: number | undefined = 0;
  let installed = machines.length;
  if (dept === "spinning") {
    const ring = r.by("processes", "dept", "spinning").find((p) => p.code === "RING");
    const lines = r.by("spinShifts", "date", date).filter((s) => s.unitId === unit.id && s.shift === shift && s.processId === ring?.id).flatMap((s) => s.lines);
    installed = machines.filter((m) => m.type === "Ring frame").length;
    qty = lines.reduce((a, l) => a + l.kg, 0);
    running = lines.filter((l) => l.kg > 0).length;
    effBp = running ? Math.round(lines.filter((l) => l.kg > 0).reduce((a, l) => a + l.effBp, 0) / running) : 0;
    if (lines.length) from.push(`ring frame entry for ${plural(lines.length, "frame")}`);
  } else if (dept === "weaving") {
    const lines = r.by("loomShifts", "date", date).filter((s) => s.unitId === unit.id && s.shift === shift).flatMap((s) => s.lines);
    const ran = lines.filter((l) => l.picks > 0);
    installed = machines.filter(isLoom).length;
    qty = ran.reduce((a, l) => a + l.metres, 0);
    running = ran.length;
    effBp = running ? Math.round(ran.reduce((a, l) => a + l.effBp, 0) / running) : 0;
    if (lines.length) from.push(`picks for ${plural(ran.length, "loom")}`);
  } else if (dept === "knitting") {
    const knit = made.filter((p) => p.kind === "knit");
    const byMachine = new Map<string, Milli>();
    const runOf = new Map<string, string>();
    for (const p of knit) {
      for (const [id, q] of Object.entries(p.split ?? {})) {
        byMachine.set(id, (byMachine.get(id) ?? 0) + q);
        runOf.set(id, p.refId);
      }
    }
    let could = 0;
    for (const [id, runId] of runOf) {
      const m = r.get("machines", id);
      const run = r.get("knitRuns", runId);
      if (m && run) could += Math.round(couldMake(m, run, r.get("items", run.yarns[0]?.itemId ?? "")) / Math.max(1, unit.shifts.length));
    }
    qty = knit.reduce((a, p) => a + p.outputs.reduce((b, o) => b + o.qty, 0), 0);
    running = [...byMachine.values()].filter((q) => q > 0).length;
    effBp = could ? ratioBp([...byMachine.values()].reduce((a, q) => a + q, 0), could) : 0;
    if (knit.length) from.push(`${plural(knit.length, "roll entry", "roll entries")}`);
  } else if (dept === "processing") {
    // Metres finished; knit batches finish in kilograms and are named but not added in.
    const dyed = made.filter((p) => p.kind === "dye");
    let kg = 0;
    for (const o of dyed.flatMap((p) => p.outputs)) {
      if (r.get("items", o.itemId)?.uom === "m") qty += o.qty;
      else kg += o.qty;
    }
    const start = `${date}T${SHIFT_START[shift] ?? "06:00"}`;
    const end = shiftMoment(start, 8 * 60);
    const used = new Set(batchesOf(r, unit.id).flatMap((b) => b.stages.filter((x) => x.machineId && x.at >= start && x.at < end).map((x) => x.machineId)));
    running = used.size;
    effBp = undefined;
    if (dyed.length) from.push(`${plural(dyed.length, "batch", "batches")} finished${kg ? `, with ${fmtQu(kg, "kg")} of knit left out of the metres` : ""}`);
    if (used.size) from.push(`steps on ${plural(used.size, "machine")}`);
  } else if (dept === "garments") {
    // Pieces packed this shift. Sewing lines work one shift, so their hours count in the first.
    const packed = made.filter((p) => p.kind === "pack");
    qty = packed.reduce((a, p) => a + p.outputs.reduce((b, o) => b + o.qty, 0), 0);
    waste = 0;
    effBp = undefined;
    if (packed.length) from.push(`${plural(packed.length, "packing entry", "packing entries")}`);
    if (shift === unit.shifts[0]) {
      const lines = lineRows(r, unit.id, date, now).filter((l) => l.day && l.made > 0);
      installed = machines.length;
      running = lines.length;
      const smvMade = lines.reduce((a, l) => a + l.made * l.smv, 0);
      const minutes = lines.reduce((a, l) => a + (l.effBp ? (l.made * l.smv) / l.effBp : 0), 0);
      if (minutes) effBp = Math.round(smvMade / minutes);
      const ids = new Set(r.by("locations", "unit", unit.id).map((l) => l.id));
      reject2 = r.by("pkgs", "kind", "bundle").filter((k) => ids.has(k.locationId) && String(k.attrs.checked ?? "").slice(0, 10) === date).reduce((a, k) => a + rejOf(k), 0) * 1000;
      if (lines.length) from.push(`hourly output for ${plural(lines.length, "line")}`);
    }
  }
  const end = shiftMoment(`${date}T${SHIFT_START[shift] ?? "06:00"}`, 8 * 60);
  const lost = new Map<string, number>();
  for (const s of r.by("stops", "date", `${dept}|${date}`)) {
    if (s.unitId !== unit.id || s.shift !== shift) continue;
    const minutes = s.to ? s.minutes : Math.max(0, minutesBetween(s.from, now < end ? now : end));
    lost.set(s.reasonId, (lost.get(s.reasonId) ?? 0) + minutes);
  }
  if (lost.size) from.push(`${plural(lost.size, "stop reason")}`);
  if (checked.length) from.push(`${plural(checked.length, "roll")} inspected`);
  if (!qty && !lost.size && !running) return undefined;
  return { qty, reject: reject + reject2, waste, running, installed, effBp, stops: [...lost].map(([reasonId, minutes]) => ({ reasonId, minutes })).sort((a, b) => b.minutes - a.minutes), from };
}
