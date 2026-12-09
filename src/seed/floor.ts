import { diffDays, shiftMoment, weekday, type Day } from "@/engine/dates";
import { milli, type Milli } from "@/engine/num";
import { DomainError, execute, type AppDb, type Ctx } from "@/domain/core";
import { sendTransfer } from "@/domain/inventory/commands";
import { pkgsAt } from "@/domain/inventory/packages";
import { findPlace } from "@/domain/org/places";
import { machineSpec } from "@/domain/production/machine";
import { freeHere, oldestFirst } from "@/domain/production/post";
import { rollsWaiting } from "@/domain/production/queries";
import { closeSpinLot, openSpinLot, packCones, postLaydown, postSpinShift, postSpinWaste, recordLabTest } from "@/domain/spinning/commands";
import { SPIN_STAGES } from "@/domain/spinning/calc";
import { doffLooms, gaitLoom, inspectGrey, planLoom, postLoomShift, postSize, postWarp } from "@/domain/weaving/commands";
import { beamRows } from "@/domain/weaving/queries";
import { clothOf, endsOf, metresOf, warpQty, weftIn } from "@/domain/weaving/calc";
import { doffKnit, inspectKnit, moveKnitRun, saveKnitRun } from "@/domain/knitting/commands";
import { couldMake } from "@/domain/knitting/queries";
import { closeBreakdown, closeCheck, floorIssue, logStop, punch, raiseCheck, reportBreakdown, startStop, takeBreakdown } from "@/domain/floor/commands";
import type { Dept } from "@/config/modules";
import type { Item, LoomRun, LoomShiftLine, Pkg, SpinLot } from "@/domain/schema";
import { hash, rng } from "./random";

/** The floor began recording bale by bale and loom by loom on this day; the days before it are the daily reports. */
export const FLOOR_FROM: Day = "2026-11-25";
const PREP_FROM: Day = "2026-11-20";
/** Knit rolls carry labels from this day. */
const KNIT_LABELS_FROM: Day = "2026-12-02";

export interface FloorOptions {
  auto: boolean;
  /** A knitting shift that took its rolls off but has not filed its daily report. */
  unreported?: string;
}
interface Floor {
  db: AppDb;
  day: Day;
  unreported?: string;
  step: (f: () => void) => void;
  as: (userId: string, time: string) => Ctx;
  r: () => number;
}
const SHIFTS = ["A", "B", "C"] as const;
const ENDS: Record<string, string> = { A: "14:05", B: "22:05", C: "23:52" };
const item = (f: Pick<Floor, "db">, code: string): Item => f.db.all("items").find((i) => i.code === code)!;
const itemId = (f: Pick<Floor, "db">, code: string): string => item(f, code).id;
const machineId = (f: Pick<Floor, "db">, code: string): string => f.db.all("machines").find((m) => m.code === code)!.id;
const reasonId = (f: Pick<Floor, "db">, code: string): string => f.db.all("stopReasons").find((m) => m.code === code)!.id;
const kgs = (q: Milli): Milli => Math.round(q / 1000) * 1000;
const pad = (n: number, w = 2): string => String(n).padStart(w, "0");

/* ---------- spinning ---------- */
interface Mixing {
  code: string;
  shares: [string, number][];
  bales: number;
  real: number;
  waste: [string, string, number][];
}
const MIXINGS: Mixing[] = [
  { code: "MX-FINE", shares: [["CT-MCU5", 0.6], ["CT-S6", 0.4]], bales: 40, real: 0.745, waste: [["W-COMB", "COMB", 0.56], ["W-FLAT", "CARD", 0.2], ["W-DROP", "BLOW", 0.19]] },
  { code: "MX-HOS", shares: [["CT-S6", 0.75], ["CT-J34", 0.25]], bales: 48, real: 0.76, waste: [["W-COMB", "COMB", 0.54], ["W-FLAT", "CARD", 0.21], ["W-DROP", "BLOW", 0.2]] },
  { code: "MX-CARD", shares: [["CT-S6", 0.6], ["CT-J34", 0.4]], bales: 24, real: 0.86, waste: [["W-FLAT", "CARD", 0.46], ["W-DROP", "BLOW", 0.46]] },
  { code: "MX-ORG", shares: [["FB-ORG", 1]], bales: 20, real: 0.76, waste: [["W-COMB", "COMB", 0.54], ["W-FLAT", "CARD", 0.21], ["W-DROP", "BLOW", 0.2]] },
];
/** Kilograms a frame gives in a day at full speed, and the frames on it. */
const SPUN: Record<string, { mix: string; perDay: number; frames: number[]; lot: string; bags?: boolean }> = {
  "Y-60CW": { mix: "MX-FINE", perDay: 206, frames: [1, 2, 3, 4], lot: "26N061" },
  "Y-60CF": { mix: "MX-FINE", perDay: 210, frames: [5, 6], lot: "26N062" },
  "Y-40CW": { mix: "MX-FINE", perDay: 396, frames: [8, 9, 10, 11, 12, 13], lot: "26N041" },
  "Y-40CF": { mix: "MX-FINE", perDay: 416, frames: [14, 15], lot: "26N042" },
  "Y-30KH": { mix: "MX-HOS", perDay: 684, frames: [16, 17, 18], lot: "26N131", bags: true },
  "Y-20KH": { mix: "MX-HOS", perDay: 1020, frames: [19], lot: "26N120", bags: true },
  "Y-16CD": { mix: "MX-CARD", perDay: 1200, frames: [20], lot: "26N016" },
  "Y-30OR": { mix: "MX-ORG", perDay: 684, frames: [21], lot: "26N133", bags: true },
};
const runningLot = (f: Floor, code: string): SpinLot | undefined => f.db.by("spinLots", "status", "running").find((l) => l.itemId === itemId(f, code));

function layDown(f: Floor): void {
  const floor = findPlace(f.db, "unit_spn", "floor")!;
  const godown = findPlace(f.db, "unit_spn", "bale")!;
  for (const m of MIXINGS) {
    const mix = item(f, m.code);
    const need = Object.values(SPUN).filter((s) => s.mix === m.code).reduce((a, s) => a + s.perDay * s.frames.length * 0.91, 0) / m.real;
    if (freeHere(f.db, mix.id, floor.id) > milli(need * 1.15)) continue;
    const lines: { itemId: string; lotId: string; bales: number; qty: Milli; pkgIds: string[] }[] = [];
    let short = 0;
    for (const [code, share] of m.shares) {
      const it = item(f, code);
      let want = Math.round(m.bales * share) + short;
      short = 0;
      const lots = oldestFirst(f.db, it.id, godown.id);
      const labelled = lots.map((l) => ({ ...l, pkgs: pkgsAt(f.db, { itemId: it.id, lotId: l.lotId, locationId: godown.id }) })).filter((l) => l.pkgs.length > 0);
      const loose = lots.filter((l) => !labelled.some((x) => x.lotId === l.lotId) && l.free > milli(170 * 4));
      // Half comes from the older, unlabelled lots while they last.
      const fromLoose = loose.length ? Math.min(Math.round(want * (labelled.length ? 0.5 : 1)), Math.floor(loose[0]!.free / milli(170))) : 0;
      if (fromLoose > 0) lines.push({ itemId: it.id, lotId: loose[0]!.lotId, bales: fromLoose, qty: milli(170 * fromLoose), pkgIds: [] });
      want -= fromLoose;
      for (const [n, l] of labelled.slice(0, 2).entries()) {
        const k = l.pkgs.slice(0, n === 0 && labelled.length > 1 ? Math.ceil(want / 2) : want);
        if (k.length === 0) continue;
        lines.push({ itemId: it.id, lotId: l.lotId, bales: k.length, qty: k.reduce((a, p) => a + p.qty, 0), pkgIds: k.map((p) => p.id) });
        want -= k.length;
      }
      short = Math.max(0, want);
    }
    if (short > 0 && lines[0] && lines[0].pkgIds.length === 0) {
      lines[0].bales += short;
      lines[0].qty += milli(170 * short);
    }
    f.step(() => execute(f.db, postLaydown, { date: f.day, shift: "A", unitId: "unit_spn", mixItemId: mix.id, lines, note: m.shares.some(([c]) => !lines.some((l) => l.itemId === itemId(f, c))) ? "Second fibre not yet received, first fibre used in its place" : "" }, f.as("user_spin", "07:20")));
  }
}
function openLots(f: Floor): void {
  const orders: Record<string, string> = { "Y-30KH": "PK-2609-18", "Y-20KH": "PK-2610-07" };
  for (const [code, s] of Object.entries(SPUN)) {
    const order = f.db.all("salesOrders").find((o) => o.buyerPo === orders[code] && o.status === "confirmed");
    execute(f.db, openSpinLot, { date: f.day, unitId: "unit_spn", itemId: itemId(f, code), mixItemId: itemId(f, s.mix), code: s.lot, orderId: order?.id ?? "", note: "" }, f.as("user_spin", "09:40"));
  }
}
function spinDay(f: Floor): void {
  const { db, day } = f;
  if (day === "2026-11-30") {
    const old = runningLot(f, "Y-40CW");
    if (old) execute(db, closeSpinLot, { id: old.id, date: day }, f.as("user_spin", "06:40"));
    execute(db, openSpinLot, { date: day, unitId: "unit_spn", itemId: itemId(f, "Y-40CW"), mixItemId: itemId(f, "MX-FINE"), code: "26N043", orderId: "", note: "New ring travellers from this lot" }, f.as("user_spin", "06:45"));
  }
  layDown(f);
  const made = new Map<string, Milli>();
  const process = (code: string) => db.by("processes", "dept", "spinning").find((p) => p.code === code);
  const unitMachines = db.by("machines", "unit", "unit_spn").filter((m) => m.active);
  for (const shift of SHIFTS) {
    const report = db.by("dailyReports", "deptDate", `spinning|${day}`).find((d) => d.shift === shift);
    if (!report) continue;
    const r = rng(hash(`ring|${day}|${shift}`));
    const raw = Object.entries(SPUN).flatMap(([code, s]) =>
      s.frames.flatMap((n) => {
        const m = unitMachines.find((x) => x.code === `RF-${pad(n)}`);
        if (!m || m.status !== "running") return [];
        const eff = report.effBp / 100 + (r() - 0.5) * 5 + (n === 5 ? -5 : 0);
        return [{ code, m, eff, kg: (s.perDay / 3) * (eff / 100) }];
      }),
    );
    const scale = report.qty / 1000 / raw.reduce((a, x) => a + x.kg, 0);
    const k = Math.min(1.08, Math.max(0.92, scale));
    const lines = raw.map((x) => {
      const kg = milli(Math.round(x.kg * k * 10) / 10);
      made.set(x.code, (made.get(x.code) ?? 0) + kg);
      const fine = x.code.includes("60") ? 1.4 : 1;
      return { machineId: x.m.id, spinLotId: runningLot(f, x.code)?.id ?? "", kg, effBp: Math.min(9900, Math.round(x.eff * 100 * Math.sqrt(k))), doffs: x.code.includes("60") ? 2 : x.code.includes("40") ? 3 : 5, breaks: Math.round((x.m.code === "RF-05" ? 420 : 170 + r() * 90) * fine) };
    });
    const total = lines.reduce((a, l) => a + l.kg, 0);
    const at = f.as("user_floor_spn", ENDS[shift]!);
    const share: Record<string, number> = { BLOW: 1.3, CARD: 1.24, DRAW1: 1.22, COMB: 0.9, DRAW2: 1.03, SPEED: 1.015, CONE: 0.988 };
    for (const s of SPIN_STAGES) {
      const p = process(s.code);
      if (!p) continue;
      if (s.code === "RING") {
        f.step(() => execute(db, postSpinShift, { date: day, shift, unitId: "unit_spn", processId: p.id, lines }, at));
        continue;
      }
      let ms = unitMachines.filter((m) => m.type === s.type && m.status === "running");
      if (s.type === "Draw frame") ms = ms.filter((m) => (s.code === "DRAW1" ? Number(m.code.slice(3)) <= 4 : Number(m.code.slice(3)) > 4));
      const w = ms.map(() => 0.94 + r() * 0.12);
      const sum = w.reduce((a, b) => a + b, 0);
      f.step(() => execute(db, postSpinShift, { date: day, shift, unitId: "unit_spn", processId: p.id, lines: ms.map((m, n) => ({ machineId: m.id, spinLotId: "", kg: Math.round((total * share[s.code]! * w[n]!) / sum / 100) * 100, effBp: Math.round(8600 + r() * 900), doffs: 0, breaks: s.code === "CONE" ? 0 : Math.round(r() * 12) })) }, at));
    }
  }
  if (made.size === 0) return;
  // Cones are packed once a day, in the second shift.
  const pack = f.as("user_floor_spn", "21:20");
  const packed = new Map<string, Milli>();
  for (const [code, s] of Object.entries(SPUN)) {
    const lot = runningLot(f, code);
    const kg = kgs((made.get(code) ?? 0) * 0.988);
    if (!lot || kg < milli(50)) continue;
    const bags = Math.floor(kg / milli(50));
    const packs = s.bags ? [{ kind: "bag" as const, count: bags, each: milli(50) }] : [...(kg >= milli(500) ? [{ kind: "pallet" as const, count: Math.floor(kg / milli(500)), each: milli(500) }] : []), ...(kg % milli(500) ? [{ kind: "pallet" as const, count: 1, each: kg % milli(500) }] : [])];
    const qty = packs.reduce((a, p) => a + p.count * p.each, 0);
    const hardWaste = Math.round((qty * 0.007) / 100) * 100;
    const cones = Math.round(qty / 1000 / 2.1);
    const stock = freeHere(db, itemId(f, "P-CONE"), "loc_spn_stores");
    f.step(() => {
      execute(db, packCones, { date: day, shift: "B", spinLotId: lot.id, cones, coneItemId: stock >= milli(cones) ? itemId(f, "P-CONE") : "", packs, hardWaste, note: "" }, pack);
      packed.set(s.mix, (packed.get(s.mix) ?? 0) + qty);
    });
  }
  for (const m of MIXINGS) {
    const yarn = packed.get(m.code) ?? 0;
    if (!yarn) continue;
    const r = rng(hash(`waste|${day}|${m.code}`));
    const total = yarn / (m.real + (r() - 0.5) * 0.012) - yarn * 1.007;
    const lines = m.waste.map(([w, p, share]) => ({ itemId: itemId(f, w), processId: process(p)?.id ?? "", qty: Math.round((total * share * (0.97 + r() * 0.06)) / 100) * 100 }));
    const lossQty = Math.max(0, Math.round((total - lines.reduce((a, l) => a + l.qty, 0)) / 100) * 100);
    f.step(() => execute(db, postSpinWaste, { date: day, shift: "B", unitId: "unit_spn", mixItemId: itemId(f, m.code), lines, lossQty, note: "" }, f.as("user_floor_spn", "21:45")));
  }
  labTests(f);
  if (diffDays(day, FLOOR_FROM) % 2 === 1) sendYarn(f);
}
function labTests(f: Floor): void {
  const r = rng(hash(`lab|${f.day}`));
  const h = (v: number): number => Math.round(v * 100);
  const codes = Object.keys(SPUN);
  const n = diffDays(f.day, FLOOR_FROM);
  for (const code of [codes[(n * 3) % 8]!, codes[(n * 3 + 1) % 8]!, codes[(n * 3 + 2) % 8]!]) {
    const lot = runningLot(f, code);
    if (!lot) continue;
    const y = item(f, code);
    const ne = Number(y.attrs.ne);
    const bad = f.day === "2026-12-01" && code === "Y-60CF";
    f.step(() => execute(f.db, recordLabTest, { date: f.day, unitId: "unit_spn", stage: "yarn", spinLotId: lot.id, machineId: "", values: { ne: h(ne * (1 + (r() - 0.5) * 0.018 + (bad ? 0.031 : 0))), cvCount: h(1.2 + r() * 0.5 + (bad ? 1.1 : 0)), csp: h(Math.round(Number(y.attrs.csp) * (1 + r() * 0.035 - (bad ? 0.04 : 0.004)))), u: h(9.4 + r() * 1.5 + ne / 120), thin: h(Math.round(r() * 3)), thick: h(Math.round(8 + r() * 22)), neps: h(Math.round(20 + r() * 50)), hair: h(3.6 + r() * 1.8) }, note: bad ? "Frame RF-05 drafting weights to be checked" : "" }, f.as("user_spin", "11:10")));
  }
  for (const [stage, machine, hank, u] of [["sliver", `DF-0${5 + (n % 4)}`, 0.12, 2.6], ["roving", `SF-0${1 + (n % 5)}`, 1.1, 3.6]] as const)
    f.step(() => execute(f.db, recordLabTest, { date: f.day, unitId: "unit_spn", stage, spinLotId: "", machineId: machineId(f, machine), values: { hank: h(hank * (1 + (r() - 0.5) * 0.02)) || 12, cvCount: h(0.9 + r() * 0.8), u: h(u + r() * 0.7) }, note: "" }, f.as("user_spin", "11:25")));
}
/** Yarn goes to weaving and knitting every second day; what is spun for a customer stays. */
function sendYarn(f: Floor): void {
  const { db, day } = f;
  const from = "loc_spn_yarn";
  const groups: Record<string, { itemId: string; lotId: string; qty: Milli; pkgIds: string[] }[]> = { loc_wvg_yarn: [], loc_knt_yarn: [] };
  for (const [code] of Object.entries(SPUN)) {
    const it = item(f, code);
    for (const l of oldestFirst(db, it.id, from)) {
      const pkgs = pkgsAt(db, { itemId: it.id, lotId: l.lotId, locationId: from });
      const whole: Pkg[] = [];
      let sum = 0;
      for (const k of pkgs) if (sum + k.qty <= l.free) {
        whole.push(k);
        sum += k.qty;
      }
      if (whole.length) groups[it.attrs.use === "Knitting" ? "loc_knt_yarn" : "loc_wvg_yarn"]!.push({ itemId: it.id, lotId: l.lotId, qty: sum, pkgIds: whole.map((k) => k.id) });
    }
  }
  for (const [toId, lines] of Object.entries(groups)) if (lines.length) f.step(() => execute(db, sendTransfer, { date: day, fromId: from, toId, vehicle: toId === "loc_wvg_yarn" ? "TN39 CB 2206" : "TN39 CB 7140", note: "", lines }, f.as("user_spin", "16:10")));
}

/* ---------- weaving ---------- */
interface Sort {
  code: string;
  looms: [number, number];
  warp: string;
  weft: string;
  beams: number;
  metres: number;
  doff: number;
  order?: string;
}
const SORTS: Sort[] = [
  { code: "G-POP40", looms: [1, 40], warp: "Y-40CW", weft: "Y-40CF", beams: 8, metres: 2000, doff: 600 },
  { code: "G-POP60", looms: [41, 60], warp: "Y-60CW", weft: "Y-60CF", beams: 6, metres: 1800, doff: 600, order: "SS/PO/2340" },
  { code: "G-CAM60", looms: [61, 72], warp: "Y-60CW", weft: "Y-60CF", beams: 6, metres: 2000, doff: 600, order: "VF-0922" },
  { code: "G-OXF40", looms: [73, 84], warp: "Y-40CW", weft: "Y-20OE", beams: 6, metres: 2200, doff: 700, order: "SS/PO/2412" },
  { code: "G-TWL16", looms: [85, 96], warp: "Y-16CD", weft: "Y-20OE", beams: 4, metres: 1800, doff: 600, order: "DT-1188" },
  { code: "G-SAT60", looms: [97, 112], warp: "Y-60CW", weft: "Y-60CF", beams: 4, metres: 1100, doff: 350 },
  { code: "G-DOB80", looms: [113, 120], warp: "Y-2-80", weft: "Y-40CF", beams: 4, metres: 1400, doff: 450, order: "SS/PO/2388" },
];
const loomCode = (n: number): string => `L-${pad(n, 3)}`;
const loomsOf = (s: Sort): number[] => Array.from({ length: s.looms[1] - s.looms[0] + 1 }, (_, n) => s.looms[0] + n);
const sortOfLoom = (n: number): Sort => SORTS.find((s) => n >= s.looms[0] && n <= s.looms[1])!;
/** Cloth a loom gives in a day at 88%. */
const rate = (f: Floor, s: Sort): number => {
  const spec = machineSpec(f.db.all("machines").find((m) => m.code === loomCode(s.looms[0]))!);
  return (spec.rpm * 1440 * 0.88 * 0.0254) / Number(item(f, s.code).attrs.ppi);
};
/** The order a set is made for, while it still needs cloth. */
function orderFor(f: Floor, s: Sort): string {
  const o = f.db.all("salesOrders").find((x) => x.buyerPo === s.order && x.status === "confirmed");
  if (!o) return "";
  const sort = item(f, s.code);
  const line = o.lines.reduce((a, l) => a + l.cells.reduce((b, c) => b + c.qty, 0), 0);
  const planned = f.db.by("warpSets", "order", o.id).filter((w) => w.status !== "cancelled").reduce((a, w) => a + clothOf(sort, w.kg), 0);
  return planned < line * 1.06 ? o.id : "";
}
function makeSet(f: Floor, s: Sort, beams: number, metres: number, n: number): boolean {
  const { db, day } = f;
  const sort = item(f, s.code);
  const yarn = item(f, s.warp);
  const ends = endsOf(sort);
  const length = milli(beams * metres);
  const kg = warpQty(ends, length, yarn);
  const orderId = orderFor(f, s);
  const waste = Math.round((kg * 0.004) / 100) * 100;
  if (freeHere(db, yarn.id, "loc_wvg_yarn", orderId) < kg + waste) return false;
  // Yarn from the group's own spinning goes on the warp first; older yarn fills in when there is not enough of it.
  const spun = new Set(db.all("spinLots").map((x) => x.lotId));
  const lotId = oldestFirst(db, yarn.id, "loc_wvg_yarn", orderId).find((x) => spun.has(x.lotId) && x.free >= kg + waste)?.lotId ?? "";
  let ok = false;
  f.step(() => {
    const set = execute(db, postWarp, { date: day, shift: "A", unitId: "unit_wvg", itemId: sort.id, yarnId: yarn.id, lotId, machineId: machineId(f, n % 3 === 2 || s.code === "G-DOB80" ? "WP-02" : "WP-01"), ends, metres: length, waste, orderId, note: "" }, f.as("user_floor_wvg", `${pad(8 + (n % 5))}:15`)).out;
    const two = Number(yarn.attrs.ply) > 1;
    const size = two
      ? []
      : ([["S-STARCH", 0.078], ["S-PVA", 0.026]] as const).flatMap(([c, share]) => {
          const q = Math.min(Math.round((kg * share * (0.96 + f.r() * 0.08)) / 100) * 100, freeHere(db, itemId(f, c), "loc_wvg_stores"));
          return q > 0 ? [{ itemId: itemId(f, c), qty: q }] : [];
        });
    execute(db, postSize, { setId: set.id, date: day, shift: "B", machineId: size.length ? machineId(f, "SZ-01") : "", beams, size, waste: two ? 0 : Math.round((kg * 0.002) / 100) * 100, note: two ? "Two-ply warp, beamed without size" : "" }, f.as("user_floor_wvg", `${pad(15 + (n % 5))}:30`));
    ok = true;
  });
  return ok;
}
function prepBeams(f: Floor): void {
  const n = diffDays(f.day, PREP_FROM);
  // A shed at work has beams at every stage, so the first sets are of different lengths.
  SORTS.forEach((s, at) => {
    const looms = loomsOf(s).length;
    const sets = Math.ceil(looms / s.beams);
    for (let k = 0; k < sets; k++) if ((k + at) % 4 === n) makeSet(f, s, Math.min(s.beams, looms - k * s.beams), Math.round((s.metres * (0.28 + (0.72 * (k + 0.5)) / sets)) / 10) * 10, k);
    if (n === 4 && s.code !== "G-TWL16") makeSet(f, s, s.beams, s.metres, at);
  });
}
function gaitAll(f: Floor): void {
  for (const s of SORTS) {
    const ready = beamRows(f.db, "unit_wvg").filter((b) => b.state === "store" && b.sort?.code === s.code);
    let k = 0;
    for (const n of loomsOf(s)) {
      const m = f.db.get("machines", machineId(f, loomCode(n)))!;
      const beam = ready[k];
      if (m.status === "maintenance" || !beam) continue;
      k++;
      const run = execute(f.db, planLoom, { unitId: "unit_wvg", loomId: m.id, beamId: beam.beam.id, weftId: itemId(f, s.weft) }, f.as("user_floor_wvg", "09:00")).out;
      execute(f.db, gaitLoom, { id: run.id, at: `${f.day}T${pad(10 + (n % 11))}:${pad((n * 7) % 60)}` }, f.as("user_floor_wvg", "23:00"));
    }
  }
}
function issueWeft(f: Floor, share = 1): void {
  const { day } = f;
  const need = new Map<string, Milli>();
  for (const s of SORTS) {
    need.set(s.weft, (need.get(s.weft) ?? 0) + weftIn(item(f, s.code), milli(rate(f, s) * loomsOf(s).length)) * 1.2);
  }
  // Weft is counted off when cloth is doffed, so the cloth still on the looms is part of what the floor holds.
  for (const run of f.db.by("loomRuns", "status", "running")) {
    const code = f.db.get("items", run.weftId)!.code;
    need.set(code, (need.get(code) ?? 0) + weftIn(f.db.get("items", run.itemId)!, run.woven - run.doffed) * 1.03);
  }
  issueTo(f, need, "loc_wvg_yarn", "loc_wvg_wip", share, f.as("user_floor_wvg", "06:30"), day);
}
/** Tops the floor up to what is needed and a little more, in whole pallets where there are labels. */
function issueTo(f: Floor, need: Map<string, Milli>, fromId: string, toId: string, share: number, ctx: Ctx, day: Day): void {
  const { db } = f;
  const lines: { itemId: string; lotId: string; qty: Milli; pkgIds: string[] }[] = [];
  for (const [code, q] of need) {
    const it = item(f, code);
    let want = Math.round(q * share) - freeHere(db, it.id, toId);
    for (const l of oldestFirst(db, it.id, fromId)) {
      if (want <= 0) break;
      const pkgs: string[] = [];
      let sum = 0;
      for (const k of pkgsAt(db, { itemId: it.id, lotId: l.lotId, locationId: fromId })) {
        if (sum >= want || sum + k.qty > l.free) break;
        pkgs.push(k.id);
        sum += k.qty;
      }
      const labelled = pkgsAt(db, { itemId: it.id, lotId: l.lotId, locationId: fromId }).reduce((a, k) => a + k.qty, 0);
      const loose = Math.max(0, Math.min(want - sum, l.free - labelled));
      const qty = sum + (loose > 0 ? Math.min(l.free - labelled, Math.ceil(loose / milli(20)) * milli(20)) : 0);
      if (qty > 0) {
        lines.push({ itemId: it.id, lotId: l.lotId, qty, pkgIds: pkgs });
        want -= qty;
      }
    }
  }
  if (lines.length) f.step(() => execute(db, floorIssue, { date: day, fromId, toId, vehicle: "", note: "", lines }, ctx));
}
const WEAVING_FAULTS: [string, number][] = [["WEA:BRP", 24], ["WEA:DBP", 11], ["WEA:MSE", 13], ["WEA:FLT", 11], ["WEA:STM", 22], ["WEA:REE", 9], ["WEA:OIL", 10]];
const KNIT_FAULTS: [string, number][] = [["KNI:NDL", 26], ["KNI:HOL", 24], ["KNI:DRP", 24], ["KNI:BAR", 26]];
function faults(f: Floor, seed: string, metres: number, mean: number, table: [string, number][]): { defectId: string; at: Milli; size: number }[] {
  const r = rng(hash(seed));
  const n = Math.max(0, Math.round(mean * (0.45 + r() * 1.1)));
  const total = table.reduce((a, [, w]) => a + w, 0);
  const out = Array.from({ length: n }, () => {
    let at = r() * total;
    const code = table.find(([, w]) => (at -= w) < 0) ?? table[0]!;
    return { defectId: f.db.all("defects").find((d) => d.code === code[0].slice(4))!.id, at: Math.floor(r() * Math.max(0, metres - 1) * 10) * 100, size: Math.round(18 + Math.pow(r(), 2.4) * 420) };
  });
  return out.sort((a, b) => a.at - b.at);
}
function inspectRolls(f: Floor, shift: string, limit: number): void {
  const { db, day } = f;
  const queue = rollsWaiting(db, "unit_wvg").filter((w) => !w.held).slice(0, limit);
  if (!queue.length) return;
  const ago = diffDays("2026-12-03", day);
  const rolls = queue.map((w) => {
    const sort = db.get("items", w.pkg.itemId)!;
    const loom = db.get("machines", w.machineId)?.code ?? "";
    const r = rng(hash(`insp|${w.pkg.code}`));
    const weak = loom === "L-052" || loom === "L-058" ? 3.4 : rng(hash(loom))() > 0.92 ? 2 : 1;
    const story = sort.code === "G-POP60" && ago >= 1 && ago <= 4 ? 1.45 : 1;
    // A metre or two is lost at the cut ends; a short end-of-beam roll loses less.
    const metres = w.pkg.qty / 1000 - Math.min(Math.round(r() * 2), Math.floor(w.pkg.qty / 20_000));
    const widthIn = Number(sort.attrs.widthIn) - Math.round(r() * 4) / 4;
    return { pkgId: w.pkg.id, qty: milli(metres), widthIn, faults: faults(f, `f|${w.pkg.code}`, metres, (metres / 600) * (Number(sort.attrs.widthIn) / 63) * 22 * weak * story, WEAVING_FAULTS), hold: r() < 0.008, note: "" };
  });
  f.step(() => execute(db, inspectGrey, { date: day, shift, rolls }, f.as("user_floor_wvg2", ENDS[shift]!)));
}
function weaveDay(f: Floor): void {
  const { db, day } = f;
  // Sets are warped when the beams in store and on order would not last two days.
  let sets = 0;
  const pace = new Map(SORTS.map((s) => [s.code, rate(f, s)]));
  const runs = () => db.by("loomRuns", "status", "running");
  const cover = (s: Sort) => {
    const rows = beamRows(db, "unit_wvg").filter((b) => b.sort?.code === s.code);
    const live = loomsOf(s).length * pace.get(s.code)!;
    return rows.filter((b) => b.state !== "running").reduce((a, b) => a + b.metres / 1000, 0) / live;
  };
  for (const s of [...SORTS].sort((a, b) => cover(a) - cover(b))) {
    while (sets < 6 && cover(s) < 1.7 && makeSet(f, s, s.beams, s.metres, sets)) sets++;
  }
  issueWeft(f);
  const spin = rng(hash(`loom|${day}`));
  const ago = diffDays("2026-12-03", day);
  for (const shift of SHIFTS) {
    const report = db.by("dailyReports", "deptDate", `weaving|${day}`).find((d) => d.shift === shift);
    if (!report) continue;
    inspectRolls(f, shift, 26);
    const at = f.as("user_floor_wvg", ENDS[shift]!);
    // Empty looms take the next beam before the shift's picks are counted.
    for (let n = 1; n <= 120; n++) {
      const m = db.get("machines", machineId(f, loomCode(n)))!;
      if (m.status !== "running" || db.by("loomRuns", "loom", m.id).some((x) => x.status === "running")) continue;
      let next = db.by("loomRuns", "loom", m.id).find((x) => x.status === "planned");
      const s = sortOfLoom(n);
      if (!next) {
        const beam = beamRows(db, "unit_wvg").find((b) => b.state === "store" && b.sort?.code === s.code);
        if (!beam) continue;
        f.step(() => (next = execute(db, planLoom, { unitId: "unit_wvg", loomId: m.id, beamId: beam.beam.id, weftId: itemId(f, s.weft) }, at).out));
      }
      const run = next;
      if (run) f.step(() => execute(db, gaitLoom, { id: run.id, at: `${day}T${{ A: "06", B: "14", C: "22" }[shift]}:${pad(10 + (n % 45))}` }, at));
    }
    const raw = runs().flatMap((run) => {
      const m = db.get("machines", run.loomId)!;
      if (m.status !== "running") return [];
      const sort = db.get("items", run.itemId)!;
      const beam = db.get("pkgs", run.beamId)!;
      const n = Number(m.code.slice(2));
      const bias = (rng(hash(m.code))() - 0.5) * 5 - (n === 52 || n === 58 ? 7 : 0);
      const poor = sort.code === "G-POP60" && ago >= 1 && ago <= 4 ? 2.5 : 0;
      const eff = Math.min(96, Math.max(62, report.effBp / 100 + bias - poor + (spin() - 0.5) * 5));
      return [{ run, m, sort, beam, eff, poor, picks: machineSpec(m).rpm * 480 * (eff / 100) }];
    });
    const total = raw.reduce((a, x) => a + metresOf(x.sort, x.picks), 0);
    const k = total ? Math.min(1.05, Math.max(0.95, report.qty / total)) : 1;
    const lines: Omit<LoomShiftLine, "metres">[] = raw.map((x) => {
      const onLoom = x.run.woven - x.run.doffed;
      const leftM = Math.max(0, clothOf(x.sort, x.beam.status === "open" ? x.beam.qty : 0) - onLoom);
      const perM = Number(x.sort.attrs.ppi) / 0.0254;
      const picks = Math.round(Math.min(x.picks * k, (leftM / 1000) * perM) / 100) * 100;
      const eff = Math.round((picks / (machineSpec(x.m).rpm * 480)) * 10_000);
      return { loomId: x.m.id, runId: x.run.id, picks, effBp: Math.min(9900, eff), warp: Math.round((x.poor ? 6 : 2.4) * (0.5 + spin()) + (x.eff < 82 ? 3 : 0)), weft: Math.round(3.2 * (0.5 + spin())), lost: Math.min(480, Math.max(0, Math.round(480 * (1 - eff / 10_000)))) };
    });
    if (lines.length) f.step(() => execute(db, postLoomShift, { date: day, shift, unitId: "unit_wvg", lines }, at));
    const doffs = runs().flatMap((run: LoomRun) => {
      const beam = db.get("pkgs", run.beamId)!;
      const sort = db.get("items", run.itemId)!;
      const s = SORTS.find((x) => x.code === sort.code);
      if (!s || db.get("machines", run.loomId)!.status !== "running") return [];
      const onLoom = run.woven - run.doffed;
      const whole = beam.status === "open" ? clothOf(sort, beam.qty) : 0;
      const last = whole - onLoom < milli(12);
      if (!last && onLoom < milli(s.doff)) return [];
      const metres = last ? Math.max(milli(1), Math.min(onLoom, whole) - milli(2 + (hash(run.id) % 5))) : milli(s.doff);
      return [{ runId: run.id, metres: Math.round(metres / 1000) * 1000, last }];
    });
    if (doffs.length) f.step(() => execute(db, doffLooms, { date: day, shift, unitId: "unit_wvg", lines: doffs, waste: milli(Math.round(doffs.length * 0.4 * 10) / 10), note: "" }, at));
  }
  // The next beam is named a day before it is needed; a loom that stands empty comes first.
  const store = beamRows(db, "unit_wvg").filter((b) => b.state === "store");
  const wants = Array.from({ length: 120 }, (_, n) => n + 1).flatMap((n) => {
    const loom = db.get("machines", machineId(f, loomCode(n)))!;
    const all = db.by("loomRuns", "loom", loom.id);
    if (loom.status !== "running" || all.some((x) => x.status === "planned")) return [];
    const s = sortOfLoom(n);
    const run = all.find((x) => x.status === "running");
    const beam = run && db.get("pkgs", run.beamId);
    const left = run && beam ? clothOf(item(f, s.code), beam.status === "open" ? beam.qty : 0) - (run.woven - run.doffed) : 0;
    return left > milli(pace.get(s.code)! * 0.9) ? [] : [{ loom, s, left }];
  });
  for (const w of wants.sort((a, b) => a.left - b.left)) {
    const at = store.findIndex((b) => b.sort?.code === w.s.code);
    if (at < 0) continue;
    const [b] = store.splice(at, 1);
    f.step(() => execute(db, planLoom, { unitId: "unit_wvg", loomId: w.loom.id, beamId: b!.beam.id, weftId: itemId(f, w.s.weft) }, f.as("user_floor_wvg", "23:55")));
  }
}

/* ---------- knitting ---------- */
const PROGRAMMES: { item: string; yarn: string; qty: number; machines: number[]; order?: string; due: Day; from: Day; gsm: number; loop: number; planned?: boolean; note?: string }[] = [
  { item: "K-SJ160", yarn: "Y-30KH", qty: 18_400, machines: [1, 2, 3, 4, 5, 6, 7, 8], order: "BW-27-10517", due: "2026-12-06", from: FLOOR_FROM, gsm: 160, loop: 2.8 },
  { item: "K-SJ160", yarn: "Y-30KH", qty: 6_300, machines: [9, 10, 11, 12], order: "NV26-3307", due: "2026-12-01", from: FLOOR_FROM, gsm: 160, loop: 2.8 },
  { item: "K-SJO160", yarn: "Y-30OR", qty: 6_400, machines: [13, 14, 15], due: "2026-12-05", from: FLOOR_FROM, gsm: 160, loop: 2.8 },
  { item: "K-PQ220", yarn: "Y-20KH", qty: 9_800, machines: [16, 17, 18], order: "BW-27-10398", due: "2026-12-04", from: FLOOR_FROM, gsm: 220, loop: 2.95 },
  { item: "K-IL200", yarn: "Y-30KH", qty: 4_200, machines: [19, 21, 22], due: "2026-12-04", from: FLOOR_FROM, gsm: 200, loop: 2.7, note: "KM-20 joins when its cylinder is back" },
  { item: "K-RB210", yarn: "Y-30KH", qty: 3_900, machines: [23, 24], due: "2026-12-05", from: FLOOR_FROM, gsm: 210, loop: 2.75 },
  { item: "K-FL280", yarn: "Y-20KH", qty: 8_600, machines: [25, 26, 27, 28], order: "NV26-3391", due: "2026-12-07", from: FLOOR_FROM, gsm: 280, loop: 3.1 },
  { item: "K-SJ160", yarn: "Y-30KH", qty: 7_000, machines: [9, 10, 11, 12], order: "DT-1240", due: "2026-12-09", from: "2026-12-02", gsm: 160, loop: 2.8 },
  { item: "K-PQ220", yarn: "Y-20KH", qty: 6_200, machines: [], order: "NV26-3455", due: "2026-12-14", from: "2026-12-01", gsm: 220, loop: 2.95, planned: true, note: "After the Brightwater pique" },
  { item: "K-SJ160", yarn: "Y-30KH", qty: 5_000, machines: [], due: "2026-12-16", from: "2026-12-02", gsm: 160, loop: 2.8, planned: true, note: "For stock" },
];
function programmes(f: Floor): void {
  const done = f.day === "2026-12-02" ? f.db.by("knitRuns", "status", "running").filter((x) => x.itemId === itemId(f, "K-SJ160") && x.dueOn === "2026-12-01") : [];
  for (const x of done) execute(f.db, moveKnitRun, { id: x.id, to: "done" }, f.as("user_knit", "06:20"));
  for (const p of PROGRAMMES) {
    if (p.from !== f.day) continue;
    const order = f.db.all("salesOrders").find((o) => o.buyerPo === p.order && o.status === "confirmed");
    const run = execute(f.db, saveKnitRun, { id: "", date: f.day, unitId: "unit_knt", itemId: itemId(f, p.item), orderId: order?.id ?? "", qty: milli(p.qty), rollKg: milli(24), loopMm: p.loop, gsm: p.gsm, yarns: [{ itemId: itemId(f, p.yarn), shareBp: 10_000 }], machineIds: p.machines.map((n) => machineId(f, `KM-${pad(n)}`)), dueOn: p.due, note: p.note ?? "" }, f.as("user_knit", "06:30")).out;
    if (!p.planned) execute(f.db, moveKnitRun, { id: run.id, to: "running" }, f.as("user_knit", "06:40"));
  }
}
function knitDay(f: Floor): void {
  const { db, day } = f;
  const runs = [...db.by("knitRuns", "status", "running")].sort((a, b) => (a.number < b.number ? -1 : 1));
  const plan = runs.map((x) => ({ x, yarn: db.get("items", x.yarns[0]!.itemId)!, ms: x.machineIds.map((id) => db.get("machines", id)!).filter((m) => m.status === "running") }));
  const need = new Map<string, Milli>();
  for (const p of plan) for (const y of p.x.yarns) {
    const code = db.get("items", y.itemId)!.code;
    need.set(code, (need.get(code) ?? 0) + p.ms.reduce((a, m) => a + couldMake(m, p.x, p.yarn) * 0.84, 0));
  }
  issueTo(f, need, "loc_knt_yarn", "loc_knt_wip", 1.35, f.as("user_floor_knt", "06:25"), day);
  for (const shift of SHIFTS) {
    const reports = db.by("dailyReports", "deptDate", `knitting|${day}`);
    // An unreported shift still knits: it runs at the pace of the shift before, and its report is drafted from these rolls.
    const report = reports.find((d) => d.shift === shift) ?? (f.unreported === shift ? reports.at(-1) : undefined);
    if (!report) continue;
    const r = rng(hash(`knit|${day}|${shift}`));
    if (day >= KNIT_LABELS_FROM) inspectKnits(f, shift);
    const raw = plan.map((p) => ({ ...p, kg: p.ms.map((m) => (couldMake(m, p.x, p.yarn) / 3) * (report.effBp / 10_000) * (0.95 + r() * 0.1)) }));
    const total = raw.reduce((a, p) => a + p.kg.reduce((b, c) => b + c, 0), 0);
    const k = total ? Math.min(1.12, Math.max(0.88, report.qty / total)) : 1;
    for (const p of raw) {
      const lines = p.ms.map((m, n) => ({ machineId: m.id, kg: Math.round((p.kg[n]! * k) / 100) * 100 })).filter((l) => l.kg > 0).map((l) => ({ ...l, rolls: Math.max(1, Math.round(l.kg / p.x.rollKg)) }));
      const kg = lines.reduce((a, l) => a + l.kg, 0);
      if (lines.length) f.step(() => execute(db, doffKnit, { date: day, shift, runId: p.x.id, lines, waste: Math.round((kg * (0.007 + r() * 0.005)) / 100) * 100, labels: day >= KNIT_LABELS_FROM, note: "" }, f.as("user_floor_knt", ENDS[shift]!)));
    }
  }
}
function inspectKnits(f: Floor, shift: string): void {
  const { db, day } = f;
  const rolls = rollsWaiting(db, "unit_knt").filter((w) => !w.held).slice(0, 78).map((w) => {
    const it = db.get("items", w.pkg.itemId)!;
    const r = rng(hash(`kn|${w.pkg.code}`));
    const metres = (w.pkg.qty / 1000) * 1000 / (Number(it.attrs.gsmKnit) * Number(it.attrs.widthIn) * 0.0254);
    return { pkgId: w.pkg.id, qty: w.pkg.qty, widthIn: Number(it.attrs.widthIn), faults: faults(f, `k|${w.pkg.code}`, metres, 2.6, KNIT_FAULTS), hold: r() < 0.01, note: "" };
  });
  if (rolls.length) f.step(() => execute(db, inspectKnit, { date: day, shift, rolls }, f.as("user_floor_knt", ENDS[shift]!)));
}

/* ---------- stops and people ---------- */
const STOPS: [Dept, string, string, number, number][] = [
  ["weaving", "WEA-MEC", "L", 30, 130],
  ["weaving", "WEA-MEC", "L", 25, 90],
  ["weaving", "WEA-BMC", "L", 35, 75],
  ["weaving", "WEA-BMC", "L", 30, 80],
  ["weaving", "WEA-WRP", "L", 12, 40],
  ["weaving", "WEA-PWR", "L", 10, 25],
  ["spinning", "SPI-LAP", "RF", 15, 45],
  ["spinning", "SPI-MEC", "RF", 25, 140],
  ["spinning", "SPI-DOFF", "RF", 10, 25],
  ["knitting", "KNI-NDL", "KM", 20, 70],
  ["knitting", "KNI-QLT", "KM", 60, 150],
];
const SUPERVISOR: Record<string, string> = { spinning: "user_floor_spn", weaving: "user_floor_wvg", knitting: "user_floor_knt" };
function stopsDay(f: Floor): void {
  const r = rng(hash(`stops|${f.day}`));
  STOPS.forEach(([dept, reason, kind, lo, hi]) => {
    const ms = f.db.by("machines", "dept", dept).filter((m) => m.code.startsWith(`${kind}-`) && m.status === "running");
    const m = ms[Math.floor(r() * ms.length)];
    const from = `${f.day}T${pad(6 + Math.floor(r() * 14))}:${pad(Math.floor(r() * 60))}`;
    const minutes = Math.round(lo + r() * (hi - lo));
    if (m) f.step(() => execute(f.db, logStop, { machineId: m.id, reasonId: reasonId(f, reason), from, minutes, note: "" }, f.as(SUPERVISOR[dept]!, "23:40")));
  });
}
const SHIFT_OF: Record<string, [string, string, string]> = { user_floor_spn: ["unit_spn", "06:00", "14:00"], user_floor_wvg: ["unit_wvg", "06:00", "14:00"], user_floor_wvg2: ["unit_wvg", "06:00", "14:00"], user_floor_knt: ["unit_knt", "06:00", "14:00"] };
function punches(f: Floor, only?: "in"): void {
  if (weekday(f.day) === 0) return;
  const r = rng(hash(`punch|${f.day}`));
  for (const [userId, [unitId, from, to]] of Object.entries(SHIFT_OF)) {
    const gate = f.db.get("units", unitId)?.site;
    if (!gate) continue;
    const go = (kind: "in" | "out", at: string) => f.step(() => execute(f.db, punch, { unitId, kind, at, how: "location", lat: gate.lat + (r() - 0.5) * 0.001, lng: gate.lng + (r() - 0.5) * 0.001, accuracy: 18, note: "" }, f.as(userId, at.slice(11))));
    go("in", shiftMoment(`${f.day}T${from}`, Math.round((r() - 0.75) * 24)));
    if (!only) go("out", shiftMoment(`${f.day}T${to}`, Math.round(r() * 22)));
  }
}

/* ---------- a few things that happened ---------- */
const svg = (body: string): string => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 160 120'><rect width='160' height='120' fill='#e9e2d4'/><path d='M0 8h160M0 24h160M0 40h160M0 56h160M0 72h160M0 88h160M0 104h160' stroke='#d9cfbb' stroke-width='3'/>${body}</svg>`)}`;
const OIL = svg("<ellipse cx='96' cy='52' rx='15' ry='9' fill='#5a4a38' opacity='.7'/><circle cx='118' cy='74' r='4' fill='#5a4a38' opacity='.6'/>");
const BAR = svg("<path d='M0 46h160v9H0z' fill='#b9a98b' opacity='.8'/>");
function events(f: Floor): void {
  const { db, day } = f;
  const broken = (code: string, at: string, what: string, urgent: boolean, by: string, stopped = true) => execute(db, reportBreakdown, { machineId: machineId(f, code), what, urgent, stopped, photo: "", at: `${day}T${at}` }, f.as(by, "23:30")).out;
  const fix = (id: string, took: string, action: string, minutes: number) => {
    execute(db, takeBreakdown, { id, at: `${day}T${took}` }, f.as("user_maint", "23:40"));
    execute(db, closeBreakdown, { id, action, minutes }, f.as("user_maint", "23:45"));
  };
  if (day === "2026-11-26") fix(broken("RF-12", "09:20", "Drafting zone vibration on the left side", false, "user_floor_spn").id, "09:45", "Top arm pressure reset, two cots changed", 150);
  if (day === "2026-11-28") fix(broken("L-033", "16:05", "Weft feeder not winding", false, "user_floor_wvg").id, "16:20", "Feeder sensor cleaned and set", 55);
  if (day === "2026-11-30") fix(broken("KM-07", "11:15", "Cylinder needle bed heating", true, "user_floor_knt").id, "11:25", "Oil pump filter cleaned, 14 needles changed", 190);
  if (day === "2026-12-01") execute(db, takeBreakdown, { id: broken("KM-20", "15:10", "Cylinder scored, needles breaking in one sector", true, "user_floor_knt").id, at: `${day}T15:40` }, f.as("user_maint", "23:40"));
  if (day === "2026-12-02") {
    execute(db, takeBreakdown, { id: broken("RF-07", "13:35", "Main motor bearing noise, frame tripped twice", true, "user_floor_spn").id, at: `${day}T14:05` }, f.as("user_maint", "23:40"));
    const note = (u: string, unitId: string, machine: string, what: string, defect: string, photo: string, time: string) => execute(db, raiseCheck, { machineId: machineId(f, machine), pkgId: "", unitId, defectId: db.all("defects").find((d) => d.code === defect)!.id, what, photo }, f.as(u, time)).out;
    note("user_floor_wvg2", "unit_wvg", "L-058", "Oil drops on cloth near the take-up roller", "OIL", OIL, "15:20");
    note("user_floor_knt", "unit_knt", "KM-16", "Bar across the width every 40 cm", "BAR", BAR, "11:50");
    const c = note("user_floor_wvg2", "unit_wvg", "L-052", "Starting marks after every weft stop", "STM", "", "09:05");
    execute(db, closeCheck, { id: c.id, action: "Reversing motion set, five metres checked clear" }, f.as("user_floor_wvg", "12:40"));
  }
}
/** What has happened so far on the morning the demo opens. */
function thisMorning(f: Floor): void {
  const { db, day } = f;
  const at = (t: string) => `${day}T${t}`;
  punches(f, "in");
  execute(db, reportBreakdown, { machineId: machineId(f, "L-041"), what: "Main nozzle pressure dropping, loom stops on weft", urgent: true, stopped: true, photo: "", at: at("08:20") }, f.as("user_floor_wvg", "08:22"));
  const stop = (code: string, reason: string, from: string, note: string, by: string) => execute(db, startStop, { machineId: machineId(f, code), reasonId: reasonId(f, reason), from, note }, f.as(by, "10:20"));
  stop("L-014", "WEA-MEC", "2026-12-01T14:00", "Yearly overhaul", "user_floor_wvg");
  stop("L-077", "WEA-MEC", "2026-12-02T09:30", "Heald frame levelling", "user_floor_wvg");
  stop("CD-11", "SPI-MEC", "2026-12-02T18:15", "Flat grinding", "user_floor_spn");
  stop("L-063", "WEA-WRP", at("10:18"), "Second break in an hour", "user_floor_wvg");
  stop("KM-05", "KNI-NDL", at("09:55"), "", "user_floor_knt");
  // Most beams that ran out in the night are replaced early in the morning; two are still waiting.
  const waiting = db.by("loomRuns", "status", "planned").filter((x) => db.get("machines", x.loomId)!.status === "running" && !db.by("loomRuns", "loom", x.loomId).some((y) => y.status === "running"));
  waiting.slice(0, Math.max(0, waiting.length - 2)).forEach((x, n) => execute(db, gaitLoom, { id: x.id, at: at(`0${6 + Math.floor(n / 2)}:${n % 2 ? "50" : "15"}`) }, f.as("user_floor_wvg", "10:15")));
  // A loom whose beam has run out with nothing to follow it.
  const empty = Array.from({ length: 120 }, (_, n) => loomCode(n + 1)).find((c) => {
    const m = db.get("machines", machineId(f, c))!;
    return m.status === "running" && !db.by("loomRuns", "loom", m.id).some((x) => x.status === "running" || x.status === "planned");
  });
  if (empty) stop(empty, "WEA-NOB", at("06:10"), "No beam ready for this cloth", "user_floor_wvg");
  execute(db, raiseCheck, { machineId: machineId(f, "RF-05"), pkgId: "", unitId: "unit_spn", defectId: db.all("defects").find((d) => d.code === "CV")!.id, what: "Count running fine on the left side, weights to be checked", photo: "" }, f.as("user_floor_spn", "09:30"));
}

function makeFloor(db: AppDb, day: Day, opts: FloorOptions): Floor {
  const tenantId = db.all("tenants")[0]!.id;
  return {
    db,
    day,
    unreported: opts.unreported,
    // In the live demo someone may have locked a month or used the yarn; that step is skipped and the day goes on.
    step: (f) => {
      try {
        f();
      } catch (e) {
        if (opts.auto || !(e instanceof DomainError)) throw e;
      }
    },
    as: (userId, time) => ({ tenantId, userId, today: day, now: `${day}T${time}` }),
    r: rng(hash(`floor|${day}`)),
  };
}
/** One day on the floors: the seed and "Advance a day" both run it. */
export function floorDay(db: AppDb, day: Day, opts: FloorOptions): void {
  const f = makeFloor(db, day, opts);
  if (day < PREP_FROM) return;
  if (day < FLOOR_FROM) {
    prepBeams(f);
    if (day === "2026-11-23") layDown(f);
    if (day === "2026-11-24") {
      layDown(f);
      openLots(f);
      gaitAll(f);
    }
    return;
  }
  spinDay(f);
  weaveDay(f);
  if (opts.auto) programmes(f);
  knitDay(f);
  stopsDay(f);
  punches(f);
  if (opts.auto) events(f);
}
export function floorMorning(db: AppDb, day: Day): void {
  thisMorning(makeFloor(db, day, { auto: true }));
}
