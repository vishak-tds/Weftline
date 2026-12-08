import { addDays, type Day } from "@/engine/dates";
import { percentOf, ratioBp, type BasisPoints, type Milli } from "@/engine/num";
import type { R } from "../core";
import { findPlace } from "../org/places";
import { machineSpec, type MachineSpec } from "../production/machine";
import { freeHere } from "../production/post";
import { posted, productionsIn } from "../production/queries";
import { knitKgPerHour, needleCount } from "../textile/calc";
import { countOf } from "../weaving/calc";
import type { Item, KnitRun, Machine, Production, SalesOrder, Stop } from "../schema";

const made = (p: Production): Milli => p.outputs.reduce((a, o) => a + o.qty, 0);
export const knitDoffs = (r: R, runId: string): Production[] => posted(r.by("productions", "ref", runId)).filter((p) => p.kind === "knit");

/* ---------- programmes ---------- */
export interface ProgrammeRow {
  run: KnitRun;
  item?: Item;
  order?: SalesOrder;
  machines: Machine[];
  done: Milli;
  rolls: number;
  waste: Milli;
  doneBp: BasisPoints;
  /** Kilograms a day over the last three days it ran. */
  perDay: Milli;
  finishOn: Day;
  late: boolean;
}
export function programmeRow(r: R, run: KnitRun, today: Day): ProgrammeRow {
  const doffs = knitDoffs(r, run.id);
  const done = doffs.reduce((a, p) => a + made(p), 0);
  const byDay = new Map<Day, number>();
  for (const p of doffs) byDay.set(p.date, (byDay.get(p.date) ?? 0) + made(p));
  const last = [...byDay].filter(([d]) => d < today).sort((a, b) => (a[0] < b[0] ? 1 : -1)).slice(0, 3);
  const perDay = last.length ? Math.round(last.reduce((a, [, q]) => a + q, 0) / last.length) : 0;
  const left = Math.max(0, run.qty - done);
  const finishOn = run.status === "running" && perDay > 0 ? addDays(today, Math.ceil(left / perDay)) : "";
  const open = run.status === "running" || run.status === "planned";
  return {
    run,
    item: r.get("items", run.itemId),
    order: r.get("salesOrders", run.orderId),
    machines: run.machineIds.flatMap((id) => r.get("machines", id) ?? []),
    done,
    rolls: doffs.reduce((a, p) => a + p.outputs.reduce((b, o) => b + o.pieces.length, 0), 0),
    waste: doffs.reduce((a, p) => a + p.waste.reduce((b, w) => b + w.qty, 0), 0),
    doneBp: ratioBp(done, run.qty),
    perDay,
    finishOn,
    late: open && (finishOn ? finishOn > run.dueOn : today > run.dueOn),
  };
}
export function programmeRows(r: R, tenantId: string, today: Day): ProgrammeRow[] {
  const rank = { running: 0, planned: 1, done: 2, cancelled: 3 };
  return r
    .all("knitRuns")
    .filter((x) => x.tenantId === tenantId)
    .sort((a, b) => rank[a.status] - rank[b.status] || (a.dueOn === b.dueOn ? (a.number < b.number ? -1 : 1) : a.dueOn < b.dueOn ? -1 : 1))
    .map((x) => programmeRow(r, x, today));
}

/* ---------- machines ---------- */
export interface KnitMachineRow {
  machine: Machine;
  spec: MachineSpec;
  needles: number;
  run?: KnitRun;
  item?: Item;
  stop?: Stop;
  /** Made on the day. */
  kg: Milli;
  /** What it could make in a day at full speed. */
  could: Milli;
  effBp: BasisPoints;
}
/** A machine's output in a day at full speed, in thousandths of a kg. */
export function couldMake(machine: Machine, run?: Pick<KnitRun, "loopMm">, yarn?: Item): Milli {
  const s = machineSpec(machine);
  if (!run || !yarn || !s.rpm || !s.feeders) return 0;
  return Math.round(knitKgPerHour(s.rpm, s.feeders, needleCount(s.dia, s.gauge), run.loopMm, countOf(yarn), 100) * 24 * 1000);
}
/** What each machine made on a day. */
export function machineDay(r: R, day: Day): Map<string, Milli> {
  const out = new Map<string, Milli>();
  for (const p of posted(productionsIn(r, "knitting", day, day, "knit"))) for (const [id, qty] of Object.entries(p.split ?? {})) out.set(id, (out.get(id) ?? 0) + qty);
  return out;
}
export function machineRows(r: R, unitId: string, day: Day): KnitMachineRow[] {
  const done = machineDay(r, day);
  const running = r.by("knitRuns", "status", "running");
  return r
    .by("machines", "unit", unitId)
    .filter((m) => m.active && m.dept === "knitting")
    .map((machine) => {
      const run = running.find((x) => x.machineIds.includes(machine.id));
      const spec = machineSpec(machine);
      const kg = done.get(machine.id) ?? 0;
      const could = couldMake(machine, run, r.get("items", run?.yarns[0]?.itemId ?? ""));
      return { machine, spec, needles: needleCount(spec.dia, spec.gauge), run, item: r.get("items", run?.itemId ?? ""), stop: r.by("stops", "machine", machine.id).find((s) => !s.to), kg, could, effBp: ratioBp(kg, could) };
    });
}
/** The last day on which every shift took rolls off, so machine figures cover a whole day. */
export function lastKnitDay(r: R, today: Day): Day {
  const need = r.by("units", "dept", "knitting")[0]?.shifts.length ?? 1;
  let any: Day = "";
  for (let k = 1; k < 40; k++) {
    const d = addDays(today, -k);
    const shifts = new Set(r.by("productions", "date", `knitting|${d}`).filter((p) => p.kind === "knit" && p.status === "posted").map((p) => p.shift));
    if (shifts.size >= need) return d;
    if (shifts.size && !any) any = d;
  }
  return any || today;
}

/* ---------- yarn ---------- */
export interface YarnNeed {
  item: Item;
  /** Still to be knitted on running programmes. */
  need: Milli;
  planned: Milli;
  floor: Milli;
  store: Milli;
  short: Milli;
}
export function yarnNeeds(r: R, unitId: string, rows: ProgrammeRow[]): YarnNeed[] {
  const floor = findPlace(r, unitId, "floor");
  const store = findPlace(r, unitId, "yarn");
  const m = new Map<string, { need: Milli; planned: Milli }>();
  for (const x of rows) {
    if (x.run.status !== "running" && x.run.status !== "planned") continue;
    const left = Math.max(0, x.run.qty - x.done);
    for (const y of x.run.yarns) {
      const g = m.get(y.itemId) ?? { need: 0, planned: 0 };
      const q = percentOf(left, y.shareBp);
      m.set(y.itemId, x.run.status === "running" ? { ...g, need: g.need + q } : { ...g, planned: g.planned + q });
    }
  }
  return [...m]
    .map(([id, g]) => {
      const f = floor ? freeHere(r, id, floor.id) : 0;
      const s = store ? freeHere(r, id, store.id) : 0;
      return { item: r.get("items", id)!, ...g, floor: f, store: s, short: Math.max(0, g.need + g.planned - f - s) };
    })
    .sort((a, b) => b.need - a.need);
}
export interface YarnUse {
  itemId: string;
  name: string;
  used: Milli;
  made: Milli;
  waste: Milli;
  wasteBp: BasisPoints;
}
/** Yarn taken against cloth made, and the waste, between two days. */
export function yarnUse(r: R, from: Day, to: Day): YarnUse[] {
  const m = new Map<string, { used: Milli; made: Milli }>();
  for (const p of posted(productionsIn(r, "knitting", from, to, "knit"))) {
    const total = p.inputs.reduce((a, x) => a + x.qty, 0);
    const cloth = p.outputs.reduce((a, o) => a + o.kg, 0);
    for (const x of p.inputs) {
      const g = m.get(x.itemId) ?? { used: 0, made: 0 };
      m.set(x.itemId, { used: g.used + x.qty, made: g.made + Math.round((cloth * x.qty) / total) });
    }
  }
  return [...m].map(([itemId, g]) => ({ itemId, name: r.get("items", itemId)?.name ?? "", ...g, waste: g.used - g.made, wasteBp: ratioBp(g.used - g.made, g.used) })).sort((a, b) => b.used - a.used);
}
