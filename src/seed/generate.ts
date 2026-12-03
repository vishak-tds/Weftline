import { addDays, rangeDays, weekday, type Day } from "@/engine/dates";
import { milli } from "@/engine/num";
import { DEPTS, type Dept } from "@/config/modules";
import { execute, type AppDb, type Ctx } from "@/domain/core";
import { EFF_FLOOR, postDailyReport } from "@/domain/daily";

/** Small seeded generator: the same seed always gives the same mill. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const hash = (s: string): number => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
};

interface Plan {
  unitId: string;
  userId: string;
  shifts: string[];
  installed: number;
  /** Output per machine per shift at 100% efficiency. */
  perMachine: number;
  eff: number;
  reject: number;
  waste: number;
  kwh: number;
  people: number;
  stops: [string, number][];
}

const PLAN: Record<Dept, Plan> = {
  spinning: { unitId: "unit_spn", userId: "user_spin", shifts: ["A", "B", "C"], installed: 21, perMachine: 142, eff: 91.5, reject: 0.9, waste: 1.4, kwh: 3.85, people: 96, stops: [["SPI-END", 34], ["SPI-DOFF", 26], ["SPI-LAP", 12], ["SPI-RVG", 10], ["SPI-MEC", 12], ["SPI-PWR", 6]] },
  weaving: { unitId: "unit_wvg", userId: "user_weave", shifts: ["A", "B", "C"], installed: 120, perMachine: 118, eff: 89.6, reject: 1.7, waste: 0.8, kwh: 0.42, people: 88, stops: [["WEA-WRP", 32], ["WEA-WFT", 24], ["WEA-BMC", 20], ["WEA-NOB", 8], ["WEA-MEC", 12], ["WEA-PWR", 4]] },
  knitting: { unitId: "unit_knt", userId: "user_knit", shifts: ["A", "B", "C"], installed: 28, perMachine: 92, eff: 83.4, reject: 1.9, waste: 0.9, kwh: 0.62, people: 34, stops: [["KNI-YRN", 36], ["KNI-NDL", 22], ["KNI-QLT", 24], ["KNI-NOY", 12], ["KNI-PWR", 6]] },
  processing: { unitId: "unit_prc", userId: "user_process", shifts: ["A", "B", "C"], installed: 14, perMachine: 2420, eff: 79.2, reject: 2.8, waste: 0.6, kwh: 0.26, people: 92, stops: [["PRO-SHD", 28], ["PRO-NOF", 18], ["PRO-STM", 14], ["PRO-CLN", 26], ["PRO-MEC", 14]] },
  garments: { unitId: "unit_gmt", userId: "user_garment", shifts: ["G"], installed: 18, perMachine: 600, eff: 61.5, reject: 2.1, waste: 1.1, kwh: 0.36, people: 640, stops: [["GAR-FED", 26], ["GAR-STY", 24], ["GAR-ABS", 22], ["GAR-MEC", 10], ["GAR-QLT", 18]] },
};

/** Diwali 2026 falls on 8 November; the mills close around it. */
const CLOSED: Record<string, Dept[]> = {
  "2026-08-15": ["garments"],
  "2026-10-02": ["garments"],
  "2026-11-07": ["garments", "processing"],
  "2026-11-08": [...DEPTS],
  "2026-11-09": [...DEPTS],
};

/** Deliberate stories for the demo: what is going wrong just before "today". */
function story(dept: Dept, day: Day, today: Day): { eff: number; reject: number; lean: string } {
  const ago = Math.round((Date.parse(today) - Date.parse(day)) / 86_400_000);
  if (dept === "weaving" && ago >= 1 && ago <= 4) return { eff: -1.3 * (5 - ago), reject: 0.25, lean: "WEA-WRP" };
  if (dept === "processing" && ago >= 1 && ago <= 2) return { eff: -1.2, reject: 1.9, lean: "PRO-SHD" };
  if (dept === "garments" && ago >= 1 && ago <= 6) return { eff: 1.4, reject: -0.2, lean: "" };
  return { eff: 0, reject: 0, lean: "" };
}

function reasonId(db: AppDb, code: string): string {
  const hit = db.all("stopReasons").find((r) => r.code === code);
  if (!hit) throw new Error(`No stop reason ${code}`);
  return hit.id;
}

export interface DayOptions {
  /** The day the stories count back from. */
  today: Day;
  skip?: (dept: Dept, shift: string) => boolean;
}

/** Posts one day of reports for every unit, as each unit's own manager. */
export function runDay(db: AppDb, day: Day, opts: DayOptions): number {
  let posted = 0;
  const tenantId = db.all("tenants")[0]!.id;
  for (const dept of DEPTS) {
    const p = PLAN[dept];
    if (CLOSED[day]?.includes(dept)) continue;
    if (dept === "garments" && weekday(day) === 0) continue;
    for (const shift of p.shifts) {
      if (opts.skip?.(dept, shift)) continue;
      const exists = db.by("dailyReports", "deptDate", `${dept}|${day}`).some((d) => d.shift === shift);
      if (exists) continue;
      const r = rng(hash(`${dept}|${day}|${shift}`));
      const tale = story(dept, day, opts.today);
      const wave = Math.sin((Date.parse(day) / 86_400_000 + hash(dept)) / 9) * 1.1;
      const night = shift === "C" ? -0.9 : 0;
      const eff = Math.min(98, Math.max(40, p.eff + wave + night + tale.eff + (r() - 0.5) * 3));
      const down = r() < 0.25 ? 2 : r() < 0.6 ? 1 : 0;
      const running = p.installed - Math.min(down, p.installed - 1);
      const qty = Math.round(running * p.perMachine * (eff / 100));
      const target = Math.round(p.installed * p.perMachine * ((EFF_FLOOR[dept] / 10000) * 1.005));
      const rejectPct = Math.max(0.2, p.reject + tale.reject + (r() - 0.5) * 0.7);
      const lost = running * 480 * (1 - eff / 100);
      const weights = p.stops.map(([code, w]) => ({ code, w: w * (0.7 + r() * 0.6) * (code === tale.lean ? 2.1 : 1) }));
      const sum = weights.reduce((a, b) => a + b.w, 0);
      const stops = weights.map((x) => ({ reasonId: reasonId(db, x.code), minutes: Math.round((lost * x.w) / sum) })).filter((s) => s.minutes > 0);
      const hour = shift === "A" || shift === "G" ? "14:20" : shift === "B" ? "22:15" : "23:50";
      const ctx: Ctx = { tenantId, userId: p.userId, today: day, now: `${day}T${hour}` };
      execute(
        db,
        postDailyReport,
        {
          unitId: p.unitId,
          date: day,
          shift,
          qty: milli(qty),
          target: milli(target),
          reject: milli(Math.round((qty * rejectPct) / 100)),
          waste: milli(Math.round((qty * p.waste * (0.8 + r() * 0.4)) / 100)),
          running,
          installed: p.installed,
          effBp: Math.round(eff * 100),
          stops,
          powerKwh: milli(Math.round(qty * p.kwh * (0.95 + r() * 0.1))),
          manpower: Math.round(p.people * (0.93 + r() * 0.07)),
          remark: "",
        },
        ctx,
      );
      posted++;
    }
  }
  return posted;
}

export function runRange(db: AppDb, from: Day, to: Day, opts: DayOptions): void {
  for (const d of rangeDays(from, to)) {
    const last = d === to;
    runDay(db, d, { ...opts, skip: last ? opts.skip : undefined });
  }
}

/** Closes the demo day: fills in anything unreported, then moves the clock to the next morning. */
export function advanceDay(db: AppDb): { from: Day; to: Day; posted: number } {
  const today = db.get("settings", "demo.today")!.value;
  const next = addDays(today, 1);
  const posted = runDay(db, today, { today: next });
  db.tx((tx) => {
    tx.put("settings", { id: "demo.today", value: next });
    tx.put("settings", { id: "demo.now", value: `${next}T10:34` });
  });
  return { from: today, to: next, posted };
}
