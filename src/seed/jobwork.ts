import type { Day } from "@/engine/dates";
import { milli, mulDiv, type Milli } from "@/engine/num";
import { execute, type AppDb, type Ctx } from "@/domain/core";
import { balanceAt } from "@/domain/inventory/packages";
import { billJob, closeJob, createJob, receiveJob, returnJob, sendJob, takeIn, workJob } from "@/domain/jobwork/commands";
import { placeFor } from "@/domain/org/places";
import { oldestFirst } from "@/domain/production/post";
import { metreGrams } from "@/domain/production/weight";
import type { Item, JobOrder } from "@/domain/schema";
import { TENANT } from "./setup";

/*
 * Job work, on a timetable: a job weaver who weaves fine poplin for an order and gives it back with a shortage,
 * a second weaving job still at their shed, and a customer's yarn knitted here and returned. Each step runs on its
 * own day and is skipped when it is already done.
 */
export interface JobOptions {
  auto: boolean;
  /** On the demo morning, only what happened before this time. */
  upTo?: string;
}
const at = (userId: string, day: Day, time: string): Ctx => ({ tenantId: TENANT, userId, today: day, now: `${day}T${time}` });
const item = (db: AppDb, code: string): Item => db.all("items").find((i) => i.code === code)!;
const party = (db: AppDb, code: string): string => db.all("parties").find((p) => p.code === code)!.id;
const job = (db: AppDb, ref: string): JobOrder | undefined => db.all("jobOrders").find((j) => j.partyRef === ref);
const moved = (db: AppDb, j: JobOrder, kind: string, date: Day): boolean => db.by("jobMoves", "job", j.id).some((m) => m.kind === kind && m.date === date);
/** Metres of cloth that weigh a given weight. */
const metresOf = (cloth: Item, kg: Milli): Milli => Math.round((kg * 1000) / metreGrams(cloth));

const FINE = "PWW/JW/26/118";
const POPLIN = "PWW/JW/26/131";
const KNIT = "SBP/PO/1187";

/** Sends one item for a weaving job from the oldest free lot that has enough. */
function send(db: AppDb, j: JobOrder, day: Day, code: string, kg: number, vehicle: string): void {
  const it = item(db, code);
  const from = placeFor(db, j.unitId, "yarn");
  const lot = oldestFirst(db, it.id, from.id, j.orderId).find((x) => x.free >= milli(kg));
  if (!lot) return;
  execute(db, sendJob, { jobId: j.id, date: day, itemId: it.id, fromId: from.id, lotId: lot.lotId, qty: milli(kg), pkgIds: [], vehicle, note: "" }, at("user_stores", day, "11:00"));
}
/** What a job worker used: given kilos of each item sent, or all that is left at their place. */
function usedAt(db: AppDb, j: JobOrder, want: Record<string, number | "all">): { itemId: string; lotId: string; qty: Milli }[] {
  const place = db.by("locations", "unit", j.unitId).find((l) => l.kind === "party" && l.partyId === j.partyId);
  if (!place) return [];
  const sent = db.by("jobMoves", "job", j.id).filter((m) => m.kind === "send");
  return Object.entries(want).flatMap(([code, kg]) => {
    const it = item(db, code);
    const m = sent.find((s) => s.itemId === it.id);
    if (!m) return [];
    const there = balanceAt(db, { itemId: it.id, lotId: m.lotId, locationId: place.id });
    const qty = kg === "all" ? there : Math.min(there, milli(kg));
    return qty > 0 ? [{ itemId: it.id, lotId: m.lotId, qty }] : [];
  });
}
function receive(db: AppDb, j: JobOrder, day: Day, want: Record<string, number | "all">, keepBp: number, lot: string, ref: string): void {
  const used = usedAt(db, j, want);
  if (!used.length) return;
  const cloth = item(db, "G-POP60").id === j.getItemId ? item(db, "G-POP60") : item(db, "G-POP40");
  const kgIn = used.reduce((a, u) => a + u.qty, 0);
  const qty = metresOf(cloth, mulDiv(kgIn, keepBp, 10_000));
  const kg = Math.round((qty * metreGrams(cloth)) / 1000);
  execute(db, receiveJob, { jobId: j.id, date: day, used, lot, qty, kg, pieces: Math.ceil(qty / milli(120)), partyRef: ref, note: "" }, at("user_weave", day, "15:00"));
}

type Step = { day: Day; time: string; run: (db: AppDb, day: Day) => void };
const STEPS: Step[] = [
  /* Fine poplin woven outside for the grey order, back with a shortage, billed and closed. */
  {
    day: "2026-10-12",
    time: "10:00",
    run: (db, day) => {
      if (job(db, FINE)) return;
      const g = item(db, "G-POP60");
      const order = db.all("salesOrders").find((o) => o.status === "confirmed" && o.lines.some((l) => l.itemId === g.id));
      execute(db, createJob, { date: day, way: "out", unitId: "unit_wvg", partyId: party(db, "J-PADMAW"), process: "Weaving", sendItemId: item(db, "Y-60CW").id, getItemId: g.id, qty: milli(1480), rate: 728, lossBp: 300, dueOn: "2026-11-20", orderId: order?.id ?? "", partyRef: FINE, note: "Overflow weaving for the fine poplin order: 104 picks at 7 paise." }, at("user_weave", day, "10:00"));
    },
  },
  {
    day: "2026-10-14",
    time: "11:00",
    run: (db, day) => {
      const j = job(db, FINE);
      if (!j || moved(db, j, "send", day)) return;
      send(db, j, day, "Y-60CW", 900, "TN 39 BC 2217");
      send(db, j, day, "Y-60CF", 580, "TN 39 BC 2217");
    },
  },
  { day: "2026-11-02", time: "15:00", run: (db, day) => { const j = job(db, FINE); if (j && !moved(db, j, "receive", day)) receive(db, j, day, { "Y-60CW": 450, "Y-60CF": 290 }, 9_760, "PWW-60-1102", "PWW/DC/26/541"); } },
  { day: "2026-11-18", time: "15:00", run: (db, day) => { const j = job(db, FINE); if (j && !moved(db, j, "receive", day)) receive(db, j, day, { "Y-60CW": "all", "Y-60CF": "all" }, 9_590, "PWW-60-1118", "PWW/DC/26/587"); } },
  {
    day: "2026-11-21",
    time: "12:00",
    run: (db, day) => {
      const j = job(db, FINE);
      if (!j || db.by("jobBills", "job", j.id).length) return;
      const moves = db.by("jobMoves", "job", j.id).filter((m) => m.kind === "receive");
      execute(db, billJob, { jobId: j.id, date: day, moveIds: moves.map((m) => m.id), recovery: moves.reduce((a, m) => a + m.shortValue, 0), partyRef: "PWW/B/26/233" }, at("user_cfo", day, "12:00"));
    },
  },
  { day: "2026-11-22", time: "10:00", run: (db, day) => { const j = job(db, FINE); if (j && j.status === "open") execute(db, closeJob, { jobId: j.id, cancel: false }, at("user_weave", day, "10:00")); } },

  /* A second weaving job, half back, the rest still at the job worker's shed. */
  {
    day: "2026-11-08",
    time: "10:30",
    run: (db, day) => {
      if (job(db, POPLIN)) return;
      execute(db, createJob, { date: day, way: "out", unitId: "unit_wvg", partyId: party(db, "J-PADMAW"), process: "Weaving", sendItemId: item(db, "Y-40CW").id, getItemId: item(db, "G-POP40").id, qty: milli(1160), rate: 576, lossBp: 300, dueOn: "2026-12-20", orderId: "", partyRef: POPLIN, note: "Poplin for stock while the air-jets run the fine counts: 72 picks at 8 paise." }, at("user_weave", day, "10:30"));
    },
  },
  {
    day: "2026-11-10",
    time: "11:00",
    run: (db, day) => {
      const j = job(db, POPLIN);
      if (!j || moved(db, j, "send", day)) return;
      send(db, j, day, "Y-40CW", 700, "TN 39 BC 2217");
      send(db, j, day, "Y-40CF", 460, "TN 39 BC 2217");
    },
  },
  { day: "2026-11-29", time: "15:00", run: (db, day) => { const j = job(db, POPLIN); if (j && !moved(db, j, "receive", day)) receive(db, j, day, { "Y-40CW": 300, "Y-40CF": 200 }, 9_760, "PWW-40-1129", "PWW/DC/26/612"); } },

  /* A customer's yarn knitted here and sent back, and their next lot waiting. */
  {
    day: "2026-11-04",
    time: "10:00",
    run: (db, day) => {
      if (job(db, KNIT)) return;
      execute(db, createJob, { date: day, way: "in", unitId: "unit_knt", partyId: party(db, "J-SUNBLE"), process: "Knitting", sendItemId: item(db, "Y-30KH").id, getItemId: item(db, "K-SJ160").id, qty: milli(3400), rate: 1400, lossBp: 200, dueOn: "2026-12-12", orderId: "", partyRef: KNIT, note: "Single jersey 160 from their 30s combed yarn." }, at("user_knit", day, "10:00"));
    },
  },
  { day: "2026-11-05", time: "12:00", run: (db, day) => { const j = job(db, KNIT); if (j && !moved(db, j, "take", day)) execute(db, takeIn, { jobId: j.id, date: day, lot: "SB-30K-118", qty: milli(2400), pieces: 48, partyRef: "SBP/DC/0442", vehicle: "TN 33 AK 4471", note: "" }, at("user_knit", day, "12:00")); } },
  { day: "2026-11-07", time: "14:00", run: (db, day) => knitWork(db, day, "A", 1180, "SBJ-1107", 59) },
  { day: "2026-11-12", time: "22:00", run: (db, day) => knitWork(db, day, "B", 1170, "SBJ-1112", 58) },
  { day: "2026-11-14", time: "16:00", run: (db, day) => knitReturn(db, day, "SBJ-1107") },
  { day: "2026-11-26", time: "16:00", run: (db, day) => knitReturn(db, day, "SBJ-1112") },
  {
    day: "2026-11-27",
    time: "12:30",
    run: (db, day) => {
      const j = job(db, KNIT);
      if (!j || db.by("jobBills", "job", j.id).length) return;
      const moves = db.by("jobMoves", "job", j.id).filter((m) => m.kind === "return");
      // Six kilos of their yarn lost beyond the 2% allowed, made good at their yarn price.
      const short = db.by("jobMoves", "job", j.id).reduce((a, m) => a + m.shortKg, 0);
      execute(db, billJob, { jobId: j.id, date: day, moveIds: moves.map((m) => m.id), recovery: mulDiv(short, 27_000, 1000), partyRef: "" }, at("user_cfo", day, "12:30"));
    },
  },
  { day: "2026-12-01", time: "11:30", run: (db, day) => { const j = job(db, KNIT); if (j && !moved(db, j, "take", day)) execute(db, takeIn, { jobId: j.id, date: day, lot: "SB-30K-131", qty: milli(1000), pieces: 20, partyRef: "SBP/DC/0468", vehicle: "TN 33 AK 4471", note: "" }, at("user_knit", day, "11:30")); } },
];

function knitWork(db: AppDb, day: Day, shift: string, kg: number, lot: string, rolls: number): void {
  const j = job(db, KNIT);
  if (!j || moved(db, j, "work", day)) return;
  const yarnLot = db.all("lots").find((l) => l.code === "SB-30K-118")!;
  execute(db, workJob, { jobId: j.id, date: day, shift, used: [{ lotId: yarnLot.id, qty: milli(1200) }], lot, qty: milli(kg), kg: milli(kg), pieces: rolls, note: "" }, at("user_knit", day, shift === "A" ? "14:00" : "22:00"));
}
function knitReturn(db: AppDb, day: Day, lot: string): void {
  const j = job(db, KNIT);
  if (!j || moved(db, j, "return", day)) return;
  const l = db.all("lots").find((x) => x.code === lot);
  if (!l) return;
  const qty = balanceAt(db, { itemId: j.getItemId, lotId: l.id, locationId: placeFor(db, j.unitId, "grey").id, ownerId: j.partyId });
  if (qty > 0) execute(db, returnJob, { jobId: j.id, date: day, lotId: l.id, qty, pkgIds: [], vehicle: "TN 33 AK 4471", note: "" }, at("user_knit", day, "16:00"));
}

/** Runs the job work that falls on a day. */
export function jobDay(db: AppDb, day: Day, opts: JobOptions): void {
  void opts.auto;
  for (const s of STEPS) if (s.day === day && (!opts.upTo || s.time <= opts.upTo)) s.run(db, day);
}
