import { addDays, dayOf, diffDays, shiftMoment, weekday, type Day, type Moment } from "@/engine/dates";
import { MILLI, milli, type Milli } from "@/engine/num";
import { DomainError, execute, type AppDb, type Ctx } from "@/domain/core";
import { packLoose, receiveTransfer, releaseStock, sendTransfer } from "@/domain/inventory/commands";
import { pkgsAt } from "@/domain/inventory/packages";
import { placeFor } from "@/domain/org/places";
import { freeHere, oldestFirst } from "@/domain/production/post";
import { metreGrams } from "@/domain/production/weight";
import { approveRecipe, checkShade, clothKg, finishBatch, greyOf, inspectFinished, MAX_LOSS_BP, planBatch, recipeNeed, recordEtp, recordStage, routeFor, saveRecipe, shadeDe, standardOf, startBatch, weighOut } from "@/domain/processing/commands";
import { checkBundles, cutLay, HOURS, issueBundles, layCloth, packCartons, pcsOf, planLay, saveLinePlan, sewBundles, logHour } from "@/domain/garments/commands";
import { answerComplaint, answerNcr, closeComplaint, decideHold, linkComplaint, logComplaint, placeHold, raiseNcr, recordAql, recordCheck, recordFabricTest, saveCertificate, saveQcPlan, startNcr, verifyNcr } from "@/domain/quality/commands";
import type { Item, Pkg, ProcBatch, QcPlan } from "@/domain/schema";
import { FLOOR_FROM } from "./floor";
import { hash, rng } from "./random";

/*
 * Processing, garments and quality, recorded batch by batch and bundle by bundle from the days the floors
 * began recording in detail. Everything runs from a timetable, so the seed and "Advance a day" give the
 * same story: each day runs only what falls on that day, and anything already done is left alone.
 */

const PREP_FROM: Day = "2026-11-20";
/** The first batches and lays; their goods are ready by the day the floors begin recording. */
const FIRST: Day = "2026-11-23";
/** The sky batch for the export shirt order, from grey rolls woven that week. */
const GOLDEN_DAY: Day = "2026-11-28";
const GOLDEN_GREY_NOTE = "Grey for BW-27-10442, sky shade";
const GOLDEN_FIN_NOTE = "Sky fabric for BW-27-10442, to be cut on line 1";
const KNIT_NOTE = "Knit grey for dyeing";

export interface FinishOptions {
  auto: boolean;
}
interface Kit {
  db: AppDb;
  day: Day;
  auto: boolean;
  step: (f: () => void) => void;
  at: (userId: string, m: Moment) => Ctx;
}
interface Ev {
  at: Moment;
  run: () => void;
}

const item = (k: Pick<Kit, "db">, code: string): Item => {
  const x = k.db.all("items").find((i) => i.code === code);
  if (!x) throw new Error(`No item ${code}`);
  return x;
};
const shadeId = (k: Pick<Kit, "db">, code: string): string => k.db.all("shades").find((s) => s.code === code)!.id;
const machineId = (k: Pick<Kit, "db">, code: string): string => (code ? k.db.all("machines").find((m) => m.code === code)!.id : "");
const orderOf = (k: Pick<Kit, "db">, po: string) => k.db.all("salesOrders").find((o) => o.buyerPo === po)!;
const defectId = (k: Pick<Kit, "db">, code: string): string => k.db.all("defects").find((d) => d.code === code)!.id;
const lotId = (k: Pick<Kit, "db">, code: string): string | undefined => k.db.all("lots").find((l) => l.code === code)?.id;
/** The shift a moment falls in. The night shift belongs to the day it began. */
function shiftAt(m: Moment): { date: Day; shift: string } {
  const h = +m.slice(11, 13);
  const d = dayOf(m);
  if (h < 6) return { date: addDays(d, -1), shift: "C" };
  return { date: d, shift: h < 14 ? "A" : h < 22 ? "B" : "C" };
}

/* ======================= processing ======================= */

interface Spec {
  key: string;
  item: string;
  shade: string;
  order: string;
  machine: string;
  start: Moment;
  /** Grey to take, in the grey's own unit. */
  qty: number;
  lot: string;
  roll: number;
  /** Finished length or weight for each unit of grey. */
  yields: number;
  story?: "add" | "strip" | "shrink";
  golden?: boolean;
  planAt?: Moment;
}
const W1_SHADES = ["SH-322", "SH-301", "SH-702"];
/** What the process house dyes each day: two woven batches and one knit batch. */
function specsFor(day: Day): Spec[] {
  if (day < FIRST) return [];
  const n = diffDays(day, FIRST);
  const out: Spec[] = [];
  out.push({ key: `W1|${day}`, item: "F-POP40-RD", shade: W1_SHADES[n % 3]!, order: "SS/PO/2291", machine: "CPB-01", start: `${day}T06:30`, qty: 2300 + (n % 4) * 150, lot: "GP40-298", roll: 150, yields: 0.97, story: day === "2026-12-01" ? "strip" : undefined });
  if (day === GOLDEN_DAY) out.push({ key: "GOLD", item: "F-POP40-RD", shade: "SH-301", order: "BW-27-10442", machine: "CPB-02", start: `${day}T10:30`, qty: 0, lot: "", roll: 150, yields: 0.97, golden: true, planAt: "2026-11-26T18:45" });
  else if (n % 3 === 0) out.push({ key: `W2|${day}`, item: "F-TWL16-VD", shade: "SH-702", order: "HR-448233", machine: "JG-01", start: `${day}T15:30`, qty: 1000, lot: "GT16-160", roll: 100, yields: 0.95, story: n === 0 ? "shrink" : undefined });
  else if (n % 3 === 1) out.push({ key: `W2|${day}`, item: "F-CAM60-RP", shade: Math.floor(n / 3) % 2 ? "SH-331" : "SH-402", order: "VF-0922", machine: "RP-01", start: `${day}T15:30`, qty: 2000, lot: "GC60-204", roll: 125, yields: 0.86 });
  else out.push({ key: `W2|${day}`, item: "F-POP40-RD", shade: "SH-702", order: "SS/PO/2291", machine: "CPB-02", start: `${day}T15:30`, qty: 2400, lot: "GP40-298", roll: 150, yields: 0.97 });
  if (n % 2 === 0) out.push({ key: `K1|${day}`, item: "F-SJ160-RD", shade: "SH-901", order: "DT-1240", machine: n % 4 === 2 ? "SJ-03" : "SJ-01", start: `${day}T09:00`, qty: n % 4 === 2 ? 280 : 420, lot: "KS160-512", roll: 30, yields: 0.91, story: day === "2026-11-27" ? "add" : undefined });
  else out.push({ key: `K1|${day}`, item: "F-PQ220-RD", shade: "SH-212", order: "BW-27-10398", machine: "SJ-02", start: `${day}T09:00`, qty: 420, lot: "KP220-209", roll: 30, yields: 0.91 });
  return out;
}

/** Minutes each step takes on the floor. */
function minutesFor(code: string, knit: boolean, machine: string): number {
  if (code === "DYEC") return machine.startsWith("JG") ? 420 : 780; // a jigger runs the dye through; cold pad batches overnight
  const m: Record<string, number> = { SING: 60, DESZ: 180, SCBL: knit ? 180 : 240, MERC: 180, PRINT: 300, DYES: 480, WASH: knit ? 120 : 180, STEN: 150, SANF: 120, COMP: 90 };
  return m[code] ?? 120;
}
function machineFor(code: string, knit: boolean, s: Spec, n: number): string {
  if (code === "SING" || code === "DESZ") return "SG-01";
  if (code === "SCBL" || code === "WASH") return knit ? s.machine : "BL-01";
  if (code === "MERC") return "MR-01";
  if (code === "STEN") return n % 2 ? "ST-02" : "ST-01";
  if (code === "SANF") return "SF-PRC";
  if (code === "COMP") return "";
  return s.machine;
}

const batchOf = (k: Kit, s: Spec): ProcBatch | undefined => k.db.by("procBatches", "date", dayOf(planMoment(s))).find((b) => b.planStart === s.start && b.machineId === machineId(k, s.machine) && b.status !== "cancelled");
const planMoment = (s: Spec): Moment => s.planAt ?? (s.start < `${addDays(FIRST, -2)}T11:00` ? s.start : `${addDays(dayOf(s.start), -2)}T11:00`);
const recipeFor = (k: Kit, itemId: string, shade: string) => k.db.by("recipes", "shade", shadeId(k, shade)).find((r) => r.itemId === itemId && r.status === "approved");

/** A colour reading a set distance (CMC, hundredths) from the standard. */
function reading(std: [number, number, number], target: number, seed: string): [number, number, number] {
  const r = rng(hash(seed));
  const dir = [r() - 0.5, (r() - 0.5) * 2, (r() - 0.5) * 2];
  const norm = Math.hypot(dir[0]!, dir[1]!, dir[2]!) || 1;
  const at = (s: number): [number, number, number] => [Math.max(0, Math.min(10_000, Math.round(std[0] + (dir[0]! / norm) * s))), Math.round(std[1] + (dir[1]! / norm) * s), Math.round(std[2] + (dir[2]! / norm) * s)];
  let lo = 0;
  let hi = 3000;
  for (let i = 0; i < 32; i++) {
    const mid = (lo + hi) / 2;
    if (shadeDe(std, at(mid)) < target) lo = mid;
    else hi = mid;
  }
  return at(lo);
}
/** Splits a length or weight into rolls of about one size; a short last piece joins the roll before it. */
function rollsOf(total: Milli, size: number, seed: string): Milli[] {
  const r = rng(hash(seed));
  const out: Milli[] = [];
  let left = total;
  while (left > 0) {
    const want = Math.round((milli(size) * (0.92 + r() * 0.16)) / 100) * 100;
    if (left - want < milli(size) * 0.4) {
      out.push(left);
      break;
    }
    out.push(want);
    left -= want;
  }
  return out;
}
const PRC_FAULTS: [string, number][] = [["CRM", 40], ["BOW", 22], ["DYS", 18], ["SHV", 10]];
function prcFaults(k: Kit, seed: string, metres: number, mean: number, print: boolean): { defectId: string; at: Milli; size: number }[] {
  const r = rng(hash(seed));
  const table = print ? [...PRC_FAULTS, ["PRM", 16] as [string, number]] : PRC_FAULTS;
  const n = Math.max(0, Math.round(mean * (0.3 + r() * 1.4)));
  const total = table.reduce((a, [, w]) => a + w, 0);
  return Array.from({ length: n }, () => {
    let pick = r() * total;
    const code = table.find(([, w]) => (pick -= w) < 0) ?? table[0]!;
    return { defectId: defectId(k, code[0]), at: Math.floor(r() * Math.max(0, metres * 0.95 - 1) * 10) * 100, size: Math.round(15 + Math.pow(r(), 2.6) * 300) };
  }).sort((a, b) => a.at - b.at);
}

/** The steps of a batch, in time, from its start. Each one looks at the batch first, so running a step twice does nothing. */
function batchEvents(k: Kit, s: Spec): Ev[] {
  const { db } = k;
  const fin = item(k, s.item);
  const knit = fin.uom === "kg";
  const route = routeFor(db, fin);
  const steps = route.processIds.map((p) => db.get("processes", p)!).filter((p) => p.code !== "FINSP");
  const sid = s.shade ? shadeId(k, s.shade) : "";
  const get = () => batchOf(k, s);
  const evs: Ev[] = [];
  const plan = planMoment(s);
  evs.push({
    at: plan,
    run: () => {
      if (get()) return;
      const recipe = recipeFor(k, fin.id, s.shade);
      greyOf(db, fin);
      // The sky batch is planned for the grey already on its way from the weaving shed.
      const qty = s.golden ? (db.all("transfers").find((x) => x.note === GOLDEN_GREY_NOTE)?.lines.reduce((a, l) => a + l.qty, 0) ?? 0) : milli(s.qty);
      if (!qty || (s.shade && !recipe)) return;
      const hours = Math.ceil(steps.reduce((a, p) => a + minutesFor(p.code, knit, s.machine), 0) / 60) + 2;
      k.step(() => execute(db, planBatch, { id: "", date: dayOf(plan), unitId: "unit_prc", itemId: fin.id, shadeId: sid, orderId: orderOf(k, s.order).id, recipeId: recipe?.id ?? "", machineId: machineId(k, s.machine), qty, planStart: s.start, planHours: Math.min(72, hours), note: s.golden ? "Sky for the export shirts, matched to the approved lab dip" : "" }, k.at("user_process", plan)));
    },
  });
  evs.push({
    at: s.start,
    run: () => {
      const b = get();
      if (!b || b.status !== "planned") return;
      const store = placeFor(db, "unit_prc", "grey").id;
      let grey: { lotId: string; qty: Milli; pkgIds: string[] }[];
      if (s.golden) grey = goldenGrey(k);
      else {
        const lot = lotId(k, s.lot);
        const want = b.qty;
        const free = oldestFirst(db, b.greyId, store, b.orderId).find((x) => x.lotId === lot)?.free ?? 0;
        if (!lot || free < want) return;
        grey = [{ lotId: lot, qty: want, pkgIds: [] }];
      }
      if (!grey.length) return;
      k.step(() => execute(db, startBatch, { id: b.id, date: dayOf(s.start), grey, note: "" }, k.at("user_process", s.start)));
    },
  });
  let t = s.start;
  steps.forEach((p, n) => {
    const colour = ["DYEC", "DYES", "PRINT"].includes(p.code);
    if (colour && sid) {
      const w = shiftMoment(t, 15);
      evs.push({
        at: w,
        run: () => {
          const b = get();
          if (!b || b.status !== "running" || b.doses.some((d) => !d.add)) return;
          const recipe = db.get("recipes", b.recipeId);
          if (!recipe) return;
          const lines = recipeNeed(recipe, b.kg).filter((l) => l.qty > 0);
          const dyes = placeFor(db, "unit_prc", "dyes").id;
          if (lines.some((l) => freeHere(db, l.itemId, dyes) < l.qty)) return;
          k.step(() => execute(db, weighOut, { id: b.id, at: w, add: false, lines }, k.at("user_process", w)));
        },
      });
      t = shiftMoment(t, 25);
    }
    t = shiftMoment(t, minutesFor(p.code, knit, s.machine));
    const at = t;
    evs.push({
      at,
      run: () => {
        const b = get();
        if (!b || b.status !== "running" || b.stages.length !== n || b.stages.length >= steps.length) return;
        if (colour && b.shadeId && !b.doses.some((d) => !d.add)) return;
        if (steps.slice(0, n).some((x) => x.code === "WASH") && b.shadeId && b.checks.at(-1)?.result !== "pass" && ["STEN", "SANF", "COMP"].includes(p.code)) return;
        k.step(() => execute(db, recordStage, { id: b.id, processId: p.id, machineId: machineId(k, machineFor(p.code, knit, s, n + diffDays(dayOf(s.start), FIRST))), at, note: "" }, k.at("user_floor_prc", at)));
      },
    });
    // The lab reads the shade after the wash-off, before the cloth goes to the stenter.
    if (p.code === "WASH" && sid) {
      const check = (target: number, result: "" | "add" | "strip", idx: number, m: Moment, note: string) =>
        evs.push({
          at: m,
          run: () => {
            const b = get();
            if (!b || b.status !== "running" || b.checks.length !== idx || b.checks.at(-1)?.result === "pass") return;
            const std = standardOf(db, b);
            if (!std) return;
            k.step(() => execute(db, checkShade, { id: b.id, at: m, lab: reading(std, target, `${s.key}|${idx}`), result, note }, k.at("user_process", m)));
          },
        });
      const r = rng(hash(`shade|${s.key}`));
      if (s.story === "add") {
        check(170 + Math.round(r() * 50), "add", 0, shiftMoment(t, 30), "Lighter and greener than the standard");
        const w = shiftMoment(t, 55);
        evs.push({
          at: w,
          run: () => {
            const b = get();
            if (!b || b.status !== "running" || b.checks.at(-1)?.result !== "add" || b.doses.some((d) => d.add)) return;
            k.step(() => execute(db, weighOut, { id: b.id, at: w, add: true, lines: [{ itemId: item(k, "D-RB222").id, qty: Math.round(b.kg * 0.0035) }, { itemId: item(k, "D-RR195").id, qty: Math.round(b.kg * 0.0012) }] }, k.at("user_process", w)));
          },
        });
        check(55 + Math.round(r() * 25), "", 1, shiftMoment(t, 200), "Top-up taken in");
        t = shiftMoment(t, 220);
      } else if (s.story === "strip") {
        check(360 + Math.round(r() * 90), "strip", 0, shiftMoment(t, 30), "Uneven and much too dark: strip and dye again");
      } else {
        check(35 + Math.round(r() * 50), "", 0, shiftMoment(t, 30), "");
        t = shiftMoment(t, 45);
      }
    }
  });
  if (s.story === "strip") return evs;
  const done = shiftMoment(t, 30);
  evs.push({
    at: done,
    run: () => {
      const b = get();
      if (!b || b.status !== "running" || b.stages.length !== steps.length) return;
      if (b.shadeId && b.checks.at(-1)?.result !== "pass") return;
      const r = rng(hash(`finish|${s.key}`));
      const gsm = Number(fin.attrs.gsm) + (s.item === "F-CAM60-RP" ? -4 : Math.round((r() - 0.5) * 4));
      const widthCm = Math.round(Number(fin.attrs.widthCm) * 100 + (r() - 0.5) * 160);
      let total = knit ? Math.round((b.kg * s.yields) / 100) * 100 : Math.round((b.qty * s.yields) / 100) * 100;
      if (!knit) {
        // Keep the weight the cloth lost within what the batch can lose.
        const max = Math.floor((b.kg * 1e7 * 0.995) / (gsm * widthCm) / 100) * 100;
        const min = Math.ceil((b.kg * ((10_000 - MAX_LOSS_BP) / 10_000) * 1e7 * 1.01) / (gsm * widthCm) / 100) * 100;
        total = Math.max(min, Math.min(max, total));
        if (clothKg(total, gsm, widthCm) > b.kg) return;
      }
      const std = (key: string) => Math.round(Number(fin.attrs[key] ?? 0) * 100);
      const shrinkL = s.story === "shrink" ? -520 : std("shrinkWarp") + Math.round((r() - 0.5) * 80);
      const shrinkW = std("shrinkWeft") + Math.round((r() - 0.5) * 80);
      const { date, shift } = shiftAt(done);
      k.step(() => execute(db, finishBatch, { id: b.id, date, shift, rolls: rollsOf(total, s.roll, `rolls|${s.key}`), widthCm, gsm, shrinkL, shrinkW, note: s.story === "shrink" ? "Length shrinkage high after washing, rolls kept for the lab" : "" }, k.at("user_floor_prc", done)));
    },
  });
  const look = shiftMoment(done, 540);
  evs.push({
    at: look,
    run: () => {
      const b = get();
      if (!b || b.status !== "done") return;
      const qc = placeFor(db, "unit_prc", "qc").id;
      const rolls = pkgsAt(db, { itemId: b.itemId, lotId: b.lotId, locationId: qc }).filter((x) => x.attrs.grade === undefined);
      if (!rolls.length) return;
      const widthIn = Math.round(((b.finish?.widthCm ?? 14_800) / 100 / 2.54) * 10) / 10;
      const gsm = b.finish?.gsm ?? 120;
      const { date, shift } = shiftAt(look);
      k.step(() =>
        execute(
          db,
          inspectFinished,
          {
            date,
            shift,
            rolls: rolls.map((x) => {
              const metres = knit ? (x.qty / MILLI) * (1000 / (gsm * (widthIn * 2.54) / 100)) : x.qty / MILLI;
              return { pkgId: x.id, qty: x.qty, widthIn, faults: prcFaults(k, `pf|${x.code}`, metres, knit ? 1.1 : (metres / 100) * 0.7, s.item === "F-CAM60-RP"), hold: s.story === "shrink", note: s.story === "shrink" ? "Held: shrinkage over the buyer's 3%" : "" };
            }),
          },
          k.at("user_process", look),
        ),
      );
    },
  });
  if (s.golden) {
    const send = "2026-11-30T10:00" as Moment;
    evs.push({
      at: send,
      run: () => {
        const b = get();
        if (!b || b.status !== "done" || db.all("transfers").some((x) => x.note === GOLDEN_FIN_NOTE)) return;
        const store = placeFor(db, "unit_prc", "finished").id;
        const rolls = pkgsAt(db, { itemId: b.itemId, lotId: b.lotId, locationId: store });
        if (!rolls.length) return;
        // The rolls were kept for the order at the process house; the garment factory cuts them for the same order.
        for (const v of db.by("reservations", "order", b.orderId)) if (v.status === "active" && v.lotId === b.lotId && v.locationId === store) k.step(() => execute(db, releaseStock, { id: v.id }, k.at("user_process", send)));
        const qty = rolls.reduce((a, x) => a + x.qty, 0);
        k.step(() => execute(db, sendTransfer, { date: dayOf(send), fromId: store, toId: placeFor(db, "unit_gmt", "finished").id, vehicle: "GJ01 TX 2208", note: GOLDEN_FIN_NOTE, lines: [{ itemId: b.itemId, lotId: b.lotId, qty, pkgIds: rolls.map((x) => x.id) }] }, k.at("user_process", shiftMoment(send, 5))));
      },
    });
  }
  return evs;
}
/** The woven rolls sent for the sky batch, as they lie at the process house. */
function goldenGrey(k: Kit): { lotId: string; qty: Milli; pkgIds: string[] }[] {
  const t = k.db.all("transfers").find((x) => x.note === GOLDEN_GREY_NOTE && x.status === "received");
  if (!t) return [];
  const store = placeFor(k.db, "unit_prc", "grey").id;
  return t.lines
    .map((l) => {
      const ks = (l.pkgIds ?? []).map((id) => k.db.get("pkgs", id)!).filter((x) => x.status === "open" && x.locationId === store);
      return { lotId: l.lotId, qty: ks.reduce((a, x) => a + x.qty, 0), pkgIds: ks.map((x) => x.id) };
    })
    .filter((g) => g.qty > 0);
}

/** Grey arriving from the group's own weaving and knitting units. */
function greyMoves(k: Kit): Ev[] {
  const { db } = k;
  const evs: Ev[] = [];
  const receive = (note: string, m: Moment, user: string) =>
    evs.push({
      at: m,
      run: () => {
        const t = db.all("transfers").find((x) => x.note === note && x.status === "sent");
        if (t) k.step(() => execute(db, receiveTransfer, { id: t.id, date: dayOf(m), received: t.lines.map((l) => l.qty), note: "" }, k.at(user, m)));
      },
    });
  // Knit grey for black tees and charcoal polos goes to the process house before the first batches.
  evs.push({
    at: "2026-11-21T16:00",
    run: () => {
      if (db.all("transfers").some((x) => x.note === KNIT_NOTE)) return;
      const from = placeFor(db, "unit_knt", "grey").id;
      const sj = item(k, "K-SJ160");
      const pq = item(k, "K-PQ220");
      const sjLot = lotId(k, "KS160-512")!;
      const pqLot = lotId(k, "KP220-209")!;
      // Loose stock goes; the labelled rolls stay for the knitting unit's own deliveries.
      const lines = [
        { itemId: sj.id, lotId: sjLot, qty: milli(3000), pkgIds: [] as string[] },
        { itemId: pq.id, lotId: pqLot, qty: milli(2600), pkgIds: [] as string[] },
      ].filter((l) => freeHere(db, l.itemId, from) >= l.qty);
      if (lines.length) k.step(() => execute(db, sendTransfer, { date: "2026-11-21", fromId: from, toId: placeFor(db, "unit_prc", "grey").id, vehicle: "TN39 BD 6120", note: KNIT_NOTE, lines }, k.at("user_knit", "2026-11-21T16:00")));
    },
  });
  receive(KNIT_NOTE, "2026-11-23T08:15", "user_process");
  // Grade A rolls woven that week go to the process house for the sky shade of the export shirts.
  evs.push({
    at: "2026-11-26T18:30",
    run: () => {
      if (db.all("transfers").some((x) => x.note === GOLDEN_GREY_NOTE)) return;
      const from = placeFor(db, "unit_wvg", "grey").id;
      const grey = item(k, "G-POP40");
      const rolls = db
        .by("inspections", "date", "weaving|2026-11-26")
        .filter((x) => x.itemId === grey.id && x.grade === "A")
        .map((x) => db.get("pkgs", x.pkgId)!)
        .filter((x) => x.status === "open" && x.locationId === from)
        .slice(0, 5);
      if (!rolls.length) return;
      const byLot = new Map<string, Pkg[]>();
      for (const x of rolls) byLot.set(x.lotId, [...(byLot.get(x.lotId) ?? []), x]);
      const lines = [...byLot].map(([lot, ks]) => ({ itemId: grey.id, lotId: lot, qty: ks.reduce((a, x) => a + x.qty, 0), pkgIds: ks.map((x) => x.id) }));
      k.step(() => execute(db, sendTransfer, { date: "2026-11-26", fromId: from, toId: placeFor(db, "unit_prc", "grey").id, vehicle: "TN37 CK 4471", note: GOLDEN_GREY_NOTE, lines }, k.at("user_weave", "2026-11-26T18:30")));
    },
  });
  receive(GOLDEN_GREY_NOTE, "2026-11-28T09:40", "user_process");
  return evs;
}

/** Recipes worked out in the lab and released for bulk before the first batches. */
function recipes(k: Kit): void {
  const { db } = k;
  const smp = (orderPo: string, shade: string) => db.all("samples").find((s) => s.type === "labdip" && s.status === "approved" && s.shadeId === shadeId(k, shade) && (!orderPo || s.orderId === orderOf(k, orderPo).id))?.id ?? "";
  type Line = { itemId: string; unit: "gpl" | "owf"; amount: number };
  const g = (code: string, amount: number): Line => ({ itemId: item(k, code).id, unit: "gpl", amount });
  const o = (code: string, amount: number): Line => ({ itemId: item(k, code).id, unit: "owf", amount });
  const pad = [g("C-SODA", 20_000), g("C-WET", 2000)];
  const bath = [g("C-GLAUB", 60_000), g("C-SODA", 20_000), g("C-SEQ", 1000)];
  const rows: { item: string; shade: string; sample: string; method: "pad" | "exhaust" | "print"; liquor: number; bulk: number; lines: Line[]; note: string; approve?: boolean }[] = [
    { item: "F-POP40-RD", shade: "SH-301", sample: smp("BW-27-10442", "SH-301"), method: "pad", liquor: 70, bulk: 9600, lines: [g("D-RB19", 12_500), g("D-RB222", 3200), g("D-RR195", 400), ...pad], note: "Matched to the buyer's approved lab dip, second option" },
    { item: "F-POP40-RD", shade: "SH-322", sample: smp("BW-27-10442", "SH-322"), method: "pad", liquor: 70, bulk: 9800, lines: [g("D-RB222", 28_000), g("D-RR195", 6000), g("D-RO122", 2500), ...pad], note: "" },
    { item: "F-POP40-RD", shade: "SH-702", sample: "", method: "pad", liquor: 70, bulk: 10_000, lines: [g("D-RO122", 9000), g("D-RB19", 2200), g("D-RR195", 1200), ...pad], note: "Matched to the shade card" },
    { item: "F-TWL16-VD", shade: "SH-702", sample: "", method: "pad", liquor: 75, bulk: 10_200, lines: [g("D-RO122", 11_000), g("D-RB19", 2800), g("D-RR195", 1500), g("C-SODA", 22_000), g("C-WET", 2000)], note: "Heavier twill takes more dye than poplin" },
    { item: "F-CAM60-RP", shade: "SH-402", sample: "", method: "print", liquor: 80, bulk: 10_000, lines: [g("D-RR195", 18_000), g("D-RO122", 3000), g("C-SODA", 25_000)], note: "Print paste per kg of cloth" },
    { item: "F-CAM60-RP", shade: "SH-331", sample: "", method: "print", liquor: 80, bulk: 10_000, lines: [g("D-RB19", 12_000), g("D-RY145", 4000), g("C-SODA", 25_000)], note: "Print paste per kg of cloth" },
    { item: "F-SJ160-RD", shade: "SH-901", sample: smp("", "SH-901"), method: "exhaust", liquor: 800, bulk: 10_000, lines: [o("D-RB222", 4500), o("D-RR195", 1400), o("D-RO122", 1000), ...bath], note: "Black built from navy, red and orange" },
    { item: "F-PQ220-RD", shade: "SH-212", sample: "", method: "exhaust", liquor: 800, bulk: 10_000, lines: [o("D-RB222", 1800), o("D-RR195", 600), o("D-RO122", 500), ...bath], note: "" },
    { item: "F-POP60-RD", shade: "SH-805", sample: "", method: "pad", liquor: 70, bulk: 10_000, lines: [g("D-RR195", 3000), g("D-RB222", 2600), ...pad], note: "Lab trial for the next season, not yet released", approve: false },
  ];
  const at = k.at("user_process", "2026-11-20T15:00");
  for (const x of rows) {
    const it = item(k, x.item);
    const rc = execute(db, saveRecipe, { id: "", date: "2026-11-20", shadeId: shadeId(k, x.shade), itemId: it.id, sampleId: x.sample, method: x.method, liquor: x.liquor, lines: x.lines, bulkBp: x.bulk, note: x.note }, at).out;
    if (x.approve !== false) execute(db, approveRecipe, { id: rc.id }, at);
    // The navy was first released lighter; bulk came out flat, so the lab raised the red and released it again.
    if (x.shade === "SH-322") {
      const v2 = execute(db, saveRecipe, { id: rc.id, date: "2026-11-20", shadeId: rc.shadeId, itemId: it.id, sampleId: x.sample, method: x.method, liquor: x.liquor, lines: [g("D-RB222", 30_000), g("D-RR195", 6000), g("D-RO122", 2500), ...pad], bulkBp: x.bulk, note: "Blue raised after the first bulk came out flat" }, k.at("user_process", "2026-11-20T17:30")).out;
      execute(db, approveRecipe, { id: v2.id }, k.at("user_process", "2026-11-20T17:30"));
    }
  }
}

function etp(k: Kit): Ev[] {
  if (k.day < FLOOR_FROM) return [];
  const m = `${k.day}T18:10` as Moment;
  return [
    {
      at: m,
      run: () => {
        if (k.db.by("etpLogs", "date", k.day).some((x) => x.unitId === "unit_prc")) return;
        const r = rng(hash(`etp|${k.day}`));
        const vary = (v: number, s = 0.08) => Math.round(v * (1 - s + r() * s * 2));
        const water = vary(1040);
        const bad = k.day === "2026-11-30";
        k.step(() =>
          execute(
            k.db,
            recordEtp,
            {
              date: k.day,
              unitId: "unit_prc",
              waterKl: milli(water),
              effluentKl: milli(Math.round(water * 0.86)),
              recycledKl: milli(Math.round(water * 0.34)),
              sludgeKg: milli(vary(1850)),
              inlet: { ph: vary(1040, 0.04), tss: vary(62_000), bod: vary(38_000), cod: vary(145_000), tds: vary(620_000), colour: vary(120_000) },
              outlet: { ph: vary(760, 0.03), tss: vary(5200), bod: vary(1800), cod: bad ? 26_800 : vary(14_500), tds: vary(210_000), colour: vary(6500) },
              note: bad ? "Sludge carried over from the clarifier; polymer dose raised" : "",
            },
            k.at("user_process", m),
          ),
        );
      },
    },
  ];
}

/* ======================= garments ======================= */

interface LineSpec {
  line: string;
  order: string;
  style: string;
  shade: string;
  lot: string;
  ratio: [string, number][];
  plies: number;
  bundle: number;
  mode: "solid" | "ratio";
  per: number;
  operators: number;
}
const SHIRT: [string, number][] = [["38", 1], ["39", 1], ["40", 2], ["41", 2], ["42", 1], ["44", 1]];
const ALPHA8: [string, number][] = [["XS", 1], ["S", 1], ["M", 2], ["L", 2], ["XL", 1], ["XXL", 1]];
const LINES: LineSpec[] = [
  { line: "LN-01", order: "BW-27-10442", style: "ST-1042", shade: "SH-322", lot: "FP40-2188", ratio: SHIRT, plies: 68, bundle: 30, mode: "solid", per: 20, operators: 42 },
  { line: "LN-02", order: "BW-27-10442", style: "ST-1042", shade: "SH-322", lot: "FP40-2188", ratio: SHIRT, plies: 50, bundle: 30, mode: "solid", per: 20, operators: 40 },
  { line: "LN-03", order: "HR-448120", style: "ST-1058", shade: "SH-101", lot: "FO40-0910", ratio: ALPHA8, plies: 63, bundle: 30, mode: "solid", per: 20, operators: 42 },
  { line: "LN-09", order: "NV26-3307", style: "ST-2011", shade: "SH-101", lot: "FSJ-0902", ratio: [["XS", 1], ["S", 2], ["M", 2], ["L", 2], ["XL", 1], ["XXL", 1]], plies: 110, bundle: 60, mode: "ratio", per: 40, operators: 30 },
  { line: "LN-12", order: "BW-27-10398", style: "ST-2024", shade: "SH-322", lot: "FPQ-0449", ratio: [["XS", 1], ["S", 2], ["M", 2], ["L", 2], ["XL", 2], ["XXL", 1]], plies: 60, bundle: 40, mode: "solid", per: 24, operators: 30 },
];
const LABELS: [string, number, number][] = [["FP40-2188", 100, 200], ["FO40-0910", 100, 120], ["FSJ-0902", 25, 160], ["FPQ-0449", 25, 80]];
const GARMENT_FAULTS: [string, number][] = [["SKP", 30], ["PUC", 28], ["OPN", 10], ["MES", 12], ["SPT", 20]];
/** How the hours of a shift share the day's output: a slow first hour and a dip after lunch. */
const HOUR_SHARE = [0.104, 0.128, 0.134, 0.13, 0.116, 0.13, 0.131, 0.127];

/** Cloth on the marker for one ply, in metres of the fabric. */
function markerFor(k: Kit, style: Item, fabric: Item, perPly: number): Milli {
  const use = Number(style.attrs.consumption);
  const metres = fabric.uom === "m" ? use : use / (metreGrams(fabric) / 1000);
  return Math.round((perPly * metres * 0.955 * 1000) / 10) * 10;
}
const layLine = (note: string): string => note.match(/LN-\d\d/)?.[0] ?? "";
const bundlesOn = (k: Kit, stage: string): Pkg[] => k.db.by("pkgs", "open", placeFor(k.db, "unit_gmt", "floor").id).filter((x) => x.kind === "bundle" && (x.attrs.stage ?? "cut") === stage);
const lineOfBundle = (k: Kit, x: Pkg): string => String(x.attrs.line ?? "") || layLine(k.db.all("lays").find((l) => l.number === x.attrs.lay)?.note ?? "");
/** Pieces cut so far for an order, style and shade, and what the order asks for. */
function cutSoFar(k: Kit, s: LineSpec): { cut: number; ordered: number } {
  const o = orderOf(k, s.order);
  const style = item(k, s.style);
  const sid = shadeId(k, s.shade);
  const cut = k.db.by("lays", "order", o.id).filter((l) => l.itemId === style.id && l.shadeId === sid && l.status !== "cancelled").reduce((a, l) => a + l.pcs, 0);
  const ordered = o.lines.filter((l) => l.itemId === style.id).flatMap((l) => l.cells).filter((c) => c.shadeId === sid).reduce((a, c) => a + c.qty / MILLI, 0);
  return { cut, ordered };
}
function layFor(k: Kit, s: LineSpec, m: Moment, rollIds: string[] | undefined, note: string, plies = s.plies): void {
  const { db } = k;
  const style = item(k, s.style);
  const fabric = item(k, String(style.attrs.fabricCode));
  const per = s.ratio.reduce((a, [, n]) => a + n, 0);
  const markerM = markerFor(k, style, fabric, per);
  const need = layCloth(fabric, markerM, plies);
  let ids = rollIds;
  if (!ids) {
    const lot = lotId(k, s.lot);
    if (!lot) return;
    const rolls = pkgsAt(db, { itemId: fabric.id, lotId: lot, locationId: placeFor(db, "unit_gmt", "finished").id }).sort((a, b) => a.qty - b.qty || (a.code < b.code ? -1 : 1));
    ids = [];
    let have = 0;
    for (const x of rolls) {
      if (have >= need) break;
      ids.push(x.id);
      have += x.qty;
    }
    if (have < need) return;
  }
  const r = rng(hash(`lay|${s.line}|${m}`));
  const lay = execute(db, planLay, { id: "", date: dayOf(m), unitId: "unit_gmt", orderId: orderOf(k, s.order).id, itemId: style.id, shadeId: shadeId(k, s.shade), rollIds: ids, markerM, markerEffBp: 8400 + Math.round(r() * 400), plies, ratio: s.ratio.map(([size, n]) => ({ size, n })), bundleSize: s.bundle, note }, k.at("user_garment", m)).out;
  execute(db, cutLay, { id: lay.id, date: dayOf(m), shift: "G", note: "" }, k.at("user_garment", shiftMoment(m, 20)));
}
function packGroup(k: Kit, rows: Pkg[], m: Moment): void {
  const { db } = k;
  const groups = new Map<string, Pkg[]>();
  for (const x of rows) {
    const key = `${db.get("lots", x.lotId)?.attrs.order}|${x.itemId}|${x.attrs.shade ?? ""}`;
    groups.set(key, [...(groups.get(key) ?? []), x]);
  }
  for (const [key, ks] of groups) {
    const number = key.split("|")[0]!;
    const order = db.all("salesOrders").find((o) => o.number === number);
    const s = LINES.find((l) => item(k, l.style).id === ks[0]!.itemId);
    if (!order || !s) continue;
    k.step(() => execute(db, packCartons, { date: dayOf(m), shift: "G", unitId: "unit_gmt", orderId: order.id, pkgIds: ks.map((x) => x.id), mode: s.mode, perCarton: s.per, ratio: s.mode === "ratio" ? s.ratio.map(([size, n]) => ({ size, n })) : [], note: "" }, k.at("user_garment", m)));
  }
}
/** Rejects and rework found when a bundle is checked; the tee line had a run of puckering at the end of November. */
function checkRows(k: Kit, ks: Pkg[], day: Day): { pkgId: string; rej: number; rework: number; defectId: string }[] {
  return ks.map((x) => {
    const r = rng(hash(`chk|${x.code}`));
    const bad = lineOfBundle(k, x) === "LN-09" && day >= "2026-11-27" && day <= "2026-11-30";
    const rej = r() < (bad ? 0.5 : 0.22) ? (r() < 0.2 ? 2 : 1) : 0;
    const rework = r() < (bad ? 0.7 : 0.3) ? 1 + Math.floor(r() * (bad ? 4 : 2)) : 0;
    const total = GARMENT_FAULTS.reduce((a, [, w]) => a + w, 0);
    let pick = r() * total;
    const code = bad && r() < 0.7 ? "PUC" : (GARMENT_FAULTS.find(([, w]) => (pick -= w) < 0) ?? GARMENT_FAULTS[0]!)[0];
    const n = Math.min(pcsOf(x), rej + rework);
    return { pkgId: x.id, rej: Math.min(rej, n), rework: n - Math.min(rej, n), defectId: n ? defectId(k, code) : "" };
  });
}

function garmentEvents(k: Kit): Ev[] {
  const { db, day } = k;
  if (day < FIRST || weekday(day) === 0) return [];
  const evs: Ev[] = [];
  const m = (t: string): Moment => `${day}T${t}`;
  if (day === FIRST) {
    evs.push({
      at: m("07:30"),
      run: () => {
        const store = placeFor(db, "unit_gmt", "finished").id;
        for (const [code, each, count] of LABELS) {
          const lot = db.all("lots").find((l) => l.code === code);
          if (!lot || pkgsAt(db, { itemId: lot.itemId, lotId: lot.id, locationId: store }).length) continue;
          k.step(() => execute(db, packLoose, { itemId: lot.itemId, lotId: lot.id, locationId: store, kind: "roll", each: milli(each), count }, k.at("user_garment", m("07:30"))));
        }
      },
    });
    evs.push({
      at: m("07:45"),
      run: () => {
        for (const s of LINES) {
          const line = machineId(k, s.line);
          if (db.by("linePlans", "line", line).some((p) => p.status === "running")) continue;
          k.step(() => execute(db, saveLinePlan, { unitId: "unit_gmt", lineId: line, orderId: orderOf(k, s.order).id, itemId: item(k, s.style).id, startedOn: day, operators: s.operators, targetEffBp: 6000 }, k.at("user_garment", m("07:45"))));
        }
      },
    });
  }
  // Cutting: one lay a line a day while the order still needs pieces of that colour.
  evs.push({
    at: m("08:30"),
    run: () => {
      for (const s of LINES) {
        if (db.all("lays").some((l) => l.date === day && layLine(l.note) === s.line && l.shadeId === shadeId(k, s.shade))) continue;
        const { cut, ordered } = cutSoFar(k, s);
        if (cut >= ordered * 1.03) continue;
        k.step(() => layFor(k, s, m("08:30"), undefined, `For ${s.line}`));
      }
    },
  });
  // Bundles cut on an earlier day go to their line in the morning.
  evs.push({
    at: m("09:00"),
    run: () => {
      const byLine = new Map<string, Pkg[]>();
      for (const x of bundlesOn(k, "cut")) {
        const lay = db.all("lays").find((l) => l.number === x.attrs.lay);
        if (!lay || lay.date >= day) continue;
        const line = layLine(lay.note);
        if (line) byLine.set(line, [...(byLine.get(line) ?? []), x]);
      }
      for (const [line, ks] of byLine) k.step(() => execute(db, issueBundles, { at: m("09:00"), pkgIds: ks.map((x) => x.id), lineId: machineId(k, line) }, k.at("user_floor_gmt", m("09:00"))));
    },
  });
  // Yesterday's sewn bundles are checked at the end of the line in the morning, and packed in the afternoon.
  evs.push({
    at: m("10:00"),
    run: () => {
      const ks = bundlesOn(k, "sewn").filter((x) => String(x.attrs.sewn ?? "") < m("00:00"));
      if (ks.length) k.step(() => execute(db, checkBundles, { at: m("10:00"), rows: checkRows(k, ks, day) }, k.at("user_floor_gmt", m("10:00"))));
    },
  });
  evs.push({ at: m("15:00"), run: () => packGroup(k, bundlesOn(k, "checked").filter((x) => String(x.attrs.checked ?? "") <= m("15:00")), m("15:00")) });
  evs.push({
    at: m("17:00"),
    run: () => {
      const ks = bundlesOn(k, "line").filter((x) => String(x.attrs.issued ?? "") <= m("17:00"));
      if (ks.length) k.step(() => execute(db, sewBundles, { at: m("17:00"), pkgIds: ks.map((x) => x.id) }, k.at("user_floor_gmt", m("17:00"))));
    },
  });
  // The hourly board: what each line sews, hour by hour, adds up to the bundles it was given that day.
  // The supervisor enters an hour as it ends, so the hour in progress is not on the board yet.
  if (day >= FLOOR_FROM)
    HOURS.forEach((h, n) => {
      const at = shiftMoment(m(h), 58);
      evs.push({
        at,
        run: () => {
          for (const s of LINES) {
            const line = machineId(k, s.line);
            if (!db.by("linePlans", "line", line).some((p) => p.status === "running")) continue;
            const given = bundlesGiven(k, s.line, day, at);
            if (!given) continue;
            const r = rng(hash(`hour|${s.line}|${day}|${n}`));
            const full = Math.round(given * HOUR_SHARE[n]! * (0.94 + r() * 0.12));
            const pcs = full;
            const bad = s.line === "LN-09" && day >= "2026-11-27" && day <= "2026-11-30";
            const defects = Math.round(pcs * ((bad ? 0.06 : 0.025) + r() * 0.02));
            const operators = n === 0 ? s.operators - Math.floor(r() * 3) : undefined;
            const had = db.by("lineDays", "line", line).find((d) => d.date === day);
            if (had && had.hours[n] === pcs && had.defects[n] === defects) continue;
            k.step(() => execute(db, logHour, { date: day, lineId: line, hour: n, pcs, defects, ...(operators ? { operators } : {}) }, k.at("user_floor_gmt", at)));
          }
        },
      });
    });
  // The sky fabric arrives, is cut, and the first bundles go straight to line 1 so the buyer sees packed cartons.
  if (day === "2026-12-02") {
    evs.push({
      at: m("08:40"),
      run: () => {
        const t = db.all("transfers").find((x) => x.note === GOLDEN_FIN_NOTE && x.status === "sent");
        if (t) k.step(() => execute(db, receiveTransfer, { id: t.id, date: day, received: t.lines.map((l) => l.qty), note: "" }, k.at("user_garment", m("08:40"))));
      },
    });
    evs.push({
      at: m("09:30"),
      run: () => {
        const t = db.all("transfers").find((x) => x.note === GOLDEN_FIN_NOTE && x.status === "received");
        if (!t || db.all("lays").some((l) => l.note.includes("sky"))) return;
        const store = placeFor(db, "unit_gmt", "finished").id;
        const rolls = t.lines.flatMap((l) => l.pkgIds ?? []).map((id) => db.get("pkgs", id)!).filter((x) => x.status === "open" && x.locationId === store);
        const s: LineSpec = { ...LINES[0]!, shade: "SH-301" };
        const style = item(k, s.style);
        const fabric = item(k, String(style.attrs.fabricCode));
        const need = layCloth(fabric, markerFor(k, style, fabric, 8), 64);
        const ids: string[] = [];
        let have = 0;
        for (const x of rolls) {
          if (have >= need) break;
          ids.push(x.id);
          have += x.qty;
        }
        if (have >= need) k.step(() => layFor(k, s, m("09:30"), ids, "For LN-01, first sky lay", 64));
      },
    });
    evs.push({
      at: m("11:00"),
      run: () => {
        const lay = db.all("lays").find((l) => l.note.includes("first sky lay") && l.status === "cut");
        if (!lay) return;
        const ks = bundlesOn(k, "cut").filter((x) => x.attrs.lay === lay.number && (x.attrs.size === "40" || x.attrs.size === "41")).slice(0, 4);
        if (ks.length) k.step(() => execute(db, issueBundles, { at: m("11:00"), pkgIds: ks.map((x) => x.id), lineId: machineId(k, "LN-01") }, k.at("user_floor_gmt", m("11:00"))));
      },
    });
  }
  if (day === "2026-12-03")
    evs.push({
      at: m("10:20"),
      run: () => {
        const lay = db.all("lays").find((l) => l.note.includes("first sky lay"));
        const ks = bundlesOn(k, "checked").filter((x) => lay && x.attrs.lay === lay.number);
        if (ks.length) packGroup(k, ks, m("10:20"));
      },
    });
  return evs;
}
/** Pieces given to a line on a day, from the bundles it took. */
/** Pieces a line had been given on a day by a moment; work handed over later counts from then on. */
function bundlesGiven(k: Kit, line: string, day: Day, by: Moment): number {
  return k.db
    .by("pkgs", "kind", "bundle")
    .filter((x) => x.attrs.line === line && String(x.attrs.issued ?? "").startsWith(day) && String(x.attrs.issued) <= by)
    .reduce((a, x) => a + pcsOf(x), 0);
}

/* ======================= quality ======================= */

const PLANS: { code: string; name: string; stage: QcPlan["stage"]; dept: string; itemKind: string; about: string; active?: boolean; checks: QcPlan["checks"] }[] = [
  {
    code: "QP-DYE",
    name: "Dyes and chemicals received",
    stage: "incoming",
    dept: "processing",
    itemKind: "dye",
    about: "Every lot of dye is checked against the supplier's standard before it is used in bulk.",
    checks: [
      { name: "Strength against standard", method: "Dye strength, spectrophotometer", unit: "%", min: 9700, max: 10_300, every: "Every lot" },
      { name: "Shade against standard", method: "CMC 2:1", unit: "ΔE", max: 100, every: "Every lot" },
      { name: "Moisture", method: "Oven dry", unit: "%", max: 500, every: "Every lot" },
    ],
  },
  {
    code: "QP-TRM",
    name: "Trims received",
    stage: "incoming",
    dept: "garments",
    itemKind: "trim",
    about: "Buttons, labels and thread are matched to the approved trim card.",
    checks: [
      { name: "Button size", method: "Vernier", unit: "mm", min: 1120, max: 1160, every: "5 per carton" },
      { name: "Button pull strength", method: "Pull tester", unit: "N", min: 9000, every: "5 per carton" },
      { name: "Shade against the trim card", method: "Grey scale", unit: "grade", min: 400, every: "Every lot" },
    ],
  },
  {
    code: "QP-BAT",
    name: "Finished batch, before inspection",
    stage: "process",
    dept: "processing",
    itemKind: "finished",
    about: "The cloth is checked as it comes off the last machine, before the rolls go to 4-point inspection.",
    checks: [
      { name: "pH of the cloth", method: "ISO 3071", unit: "pH", min: 600, max: 750, every: "Every batch" },
      { name: "Shade against the standard", method: "CMC 2:1", unit: "ΔE", max: 100, every: "Every batch" },
      { name: "Residual moisture", method: "Meter", unit: "%", max: 800, every: "Every batch" },
    ],
  },
  {
    code: "QP-INL",
    name: "Inline check on the sewing line",
    stage: "process",
    dept: "garments",
    itemKind: "garment",
    about: "A roving checker takes 20 pieces from a line twice a day.",
    checks: [
      { name: "Stitches per inch", method: "Count over one inch", unit: "SPI", min: 1100, max: 1300, every: "Twice a shift" },
      { name: "Measurement off the spec", method: "Tape, worst point", unit: "cm", max: 100, every: "Twice a shift" },
      { name: "Faulty pieces in 20", method: "Visual", unit: "pcs", max: 200, every: "Twice a shift" },
    ],
  },
  {
    code: "QP-YRN",
    name: "Yarn received at weaving",
    stage: "incoming",
    dept: "weaving",
    itemKind: "yarn",
    about: "Count and strength of every yarn lot, own or bought.",
    checks: [
      { name: "Count", method: "Wrap reel", unit: "Ne", min: 3920, max: 4080, every: "Every lot" },
      { name: "Count CV", method: "Wrap reel, 20 leas", unit: "%", max: 200, every: "Every lot" },
      { name: "Strength", method: "Single yarn, RKM", unit: "RKM", min: 1600, every: "Every lot" },
    ],
  },
  {
    code: "QP-FAB-OLD",
    name: "Fabric received (old form)",
    stage: "incoming",
    dept: "garments",
    itemKind: "finished",
    about: "Replaced by the 4-point inspection at the process house.",
    active: false,
    checks: [{ name: "Width", method: "Tape", unit: "cm", min: 14_500, every: "Every roll" }],
  },
];
const planId = (k: Kit, code: string): string => k.db.all("qcPlans").find((p) => p.code === code)!.id;

function qualitySetUp(k: Kit): void {
  const { db } = k;
  const at = k.at("user_quality", "2026-11-20T11:00");
  for (const p of PLANS) execute(db, saveQcPlan, { id: "", code: p.code, name: p.name, stage: p.stage, dept: p.dept, itemKind: p.itemKind, checks: p.checks, about: p.about, active: p.active ?? true }, at);
  const site = (standard: string, issuer: string, number: string, scope: string, units: string[], from: Day, to: Day, note = "") => execute(db, saveCertificate, { id: "", kind: "site", standard, issuer, number, scope, unitIds: units, orderId: "", lotIds: [], validFrom: from, validTo: to, note }, at);
  site("ISO 9001:2015", "Meridian Assurance Services", "MAS-QMS-24-0817", "Spinning, weaving, knitting, processing and garments", ["unit_spn", "unit_wvg", "unit_knt", "unit_prc", "unit_gmt"], "2024-03-12", "2027-03-11");
  site("OEKO-TEX STANDARD 100", "Tessera Textile Certification", "TTC-S100-25-2291", "Yarn, grey and dyed cloth, class I", ["unit_spn", "unit_wvg", "unit_knt", "unit_prc"], "2025-12-18", "2026-12-17", "Renewal audit booked for 10 December");
  site("GOTS", "Tessera Textile Certification", "TTC-GOTS-25-0419", "Organic cotton yarn", ["unit_spn"], "2025-11-28", "2026-11-27", "Renewal audit done 19 November; new certificate awaited");
  site("WRAP", "Northfield Social Audits", "NSA-WRAP-26-0133", "Garment factory, social compliance", ["unit_gmt"], "2026-04-02", "2027-04-01");
  site("ZDHC wastewater", "Meridian Assurance Services", "MAS-ZDHC-26-0048", "Effluent plant, foundational level", ["unit_prc"], "2026-06-20", "2027-06-19");
  execute(db, saveCertificate, { id: "", kind: "product", standard: "OEKO-TEX shipment certificate", issuer: "Tessera Textile Certification", number: "TTC-SC-26-11871", scope: "Dyed pique polos, navy and charcoal", unitIds: [], orderId: orderOf(k, "BW-27-10398").id, lotIds: [], validFrom: "2026-11-18", validTo: "2027-02-28", note: "" }, at);

  // An older complaint, settled before the demo period.
  const hr = orderOf(k, "HR-448120");
  const c1 = execute(db, logComplaint, { date: "2026-10-14", partyId: hr.partyId, orderId: "", itemId: item(k, "ST-1058").id, category: "measurement", what: "Chest 1.5 cm over on size L in the last season's shipment", qty: 120, severity: "minor", claim: 48_000, currency: "USD" }, k.at("user_quality", "2026-10-14T12:00")).out;
  execute(db, answerComplaint, { id: c1.id, ncrId: "", answer: "Pattern grading for L checked and corrected; size set re-approved by your technician on 18 October." }, k.at("user_quality", "2026-10-20T16:00"));
  execute(db, closeComplaint, { id: c1.id, date: "2026-10-31", settled: 30_000 }, k.at("user_quality", "2026-10-31T11:00"));
}

function qualityEvents(k: Kit): Ev[] {
  const { db, day } = k;
  if (day < PREP_FROM) return [];
  const evs: Ev[] = [];
  const m = (t: string): Moment => `${day}T${t}`;
  const q = (t: string) => k.at("user_quality", m(t));
  if (day === PREP_FROM) evs.push({ at: m("11:00"), run: () => qualitySetUp(k) });
  if (day < FLOOR_FROM) return evs;

  // Goods received yesterday are checked this morning.
  evs.push({
    at: m("10:15"),
    run: () => {
      const y = addDays(day, -1);
      const grns = db.all("grns").filter((g) => g.date === y && g.status === "posted" && (g.unitId === "unit_prc" || g.unitId === "unit_gmt"));
      for (const g of grns) {
        const line = g.lines.find((l) => ["dye", "trim"].includes(db.get("items", l.itemId)?.kind ?? ""));
        if (!line || db.all("qcChecks").some((c) => c.refId === g.id)) continue;
        const kind = db.get("items", line.itemId)!.kind;
        const r = rng(hash(`in|${g.id}`));
        const readings = kind === "dye" ? [9850 + Math.round(r() * 300), 30 + Math.round(r() * 50), 180 + Math.round(r() * 200)] : [1130 + Math.round(r() * 20), 10_400 + Math.round(r() * 1500), 450];
        k.step(() => execute(db, recordCheck, { date: day, stage: "incoming", unitId: g.unitId, planId: planId(k, kind === "dye" ? "QP-DYE" : "QP-TRM"), refType: "grn", refId: g.id, itemId: line.itemId, lotId: line.lotId, sample: kind === "dye" ? 3 : 20, readings, note: "" }, q("10:15")));
      }
    },
  });
  // The evening round checks every batch finished since the last round, last night's late ones included.
  evs.push({
    at: m("21:30"),
    run: () => {
      for (const b of db.by("procBatches", "status", "done")) {
        const p = db.get("productions", b.productionId);
        const last = b.stages.at(-1)?.at ?? "";
        if (!p || last >= m("21:00") || dayOf(last) < addDays(day, -1) || db.all("qcChecks").some((c) => c.refId === b.id)) continue;
        const r = rng(hash(`bat|${b.id}`));
        const fail = day === "2026-11-29" && p.date === day && db.get("machines", b.machineId)?.code === "CPB-01";
        const de = b.checks.at(-1)?.de ?? 0;
        k.step(() => execute(db, recordCheck, { date: day, stage: "process", unitId: "unit_prc", planId: planId(k, "QP-BAT"), refType: "batch", refId: b.id, itemId: b.itemId, lotId: b.lotId, sample: 3, readings: [fail ? 820 : 640 + Math.round(r() * 80), de, 550 + Math.round(r() * 150)], note: fail ? "Alkali left in the cloth; neutralised and re-washed" : "" }, k.at("user_process", m("21:30"))));
      }
    },
  });
  // A roving checker on two lines a day.
  if (weekday(day) !== 0)
    evs.push({
      at: m("12:10"),
      run: () => {
        const lines = diffDays(day, FLOOR_FROM) % 2 ? ["LN-01", "LN-09"] : ["LN-03", "LN-12"];
        for (const code of lines) {
          const s = LINES.find((l) => l.line === code)!;
          const line = machineId(k, code);
          if (db.all("qcChecks").some((c) => c.refId === line && c.date === day)) continue;
          const r = rng(hash(`inl|${code}|${day}`));
          const bad = code === "LN-09" && day === "2026-11-28";
          k.step(() => execute(db, recordCheck, { date: day, stage: "process", unitId: "unit_gmt", planId: planId(k, "QP-INL"), refType: "line", refId: line, itemId: item(k, s.style).id, lotId: "", sample: 20, readings: [1150 + Math.round(r() * 100), 20 + Math.round(r() * 60), bad ? 400 : Math.round(r() * 2) * 100], note: bad ? "Puckering on the side seams from one operator; tension reset" : "" }, q("12:10")));
        }
      },
    });
  // The lab tests the cloth of a finished batch most days; the sky batch also goes to an outside lab for the buyer.
  evs.push({
    at: m("16:20"),
    run: () => {
      if (db.all("fabricTests").some((t) => t.date === day && t.unitId === "unit_prc")) return;
      const y = addDays(day, -1);
      const done = db
        .by("procBatches", "status", "done")
        .filter((b) => db.get("productions", b.productionId)?.date === y && !db.all("fabricTests").some((t) => t.batchId === b.id))
        .sort((a, b) => (a.number < b.number ? -1 : 1));
      const isBlack = (x: ProcBatch) => db.get("shades", x.shadeId)?.code === "SH-901";
      const b = done.find((x) => x.orderId === orderOf(k, "BW-27-10442").id) ?? (day === "2026-11-29" ? done.find(isBlack) : undefined) ?? done[diffDays(day, FLOOR_FROM) % Math.max(1, done.length)];
      if (!b) return;
      const golden = b.orderId === orderOf(k, "BW-27-10442").id;
      const knit = db.get("items", b.itemId)?.uom === "kg";
      const wetFail = knit && isBlack(b) && day === "2026-11-29";
      const fin = b.finish!;
      const it = db.get("items", b.itemId)!;
      // The buyer allows half a point beyond the cloth's own standard shrinkage, and never less than 3% for woven.
      const limit = knit ? -600 : Math.min(-300, Math.round(Number(it.attrs.shrinkWarp ?? -3) * 100) - 50);
      const results = [
        { test: "Colour fastness to washing", method: "ISO 105-C06", value: "4-5", need: "4", ok: true },
        { test: "Colour fastness to rubbing, dry", method: "ISO 105-X12", value: "4-5", need: "4", ok: true },
        { test: "Colour fastness to rubbing, wet", method: "ISO 105-X12", value: wetFail ? "2-3" : knit ? "3" : "3-4", need: "3", ok: !wetFail },
        { test: "Dimensional change after washing, length", method: "ISO 6330 / ISO 5077", value: `${(fin.shrinkL / 100).toFixed(1)}%`, need: `within ${(limit / 100).toFixed(1).replace("-", "−")}%`, ok: fin.shrinkL >= limit },
        { test: "Mass per unit area", method: "ISO 3801", value: `${fin.gsm} g/m²`, need: `${it.attrs.gsm} ± 5%`, ok: Math.abs(fin.gsm - Number(it.attrs.gsm)) * 20 <= Number(it.attrs.gsm) },
        ...(golden ? [{ test: "pH of the water extract", method: "ISO 3071", value: "6.6", need: "4.0 to 7.5", ok: true }] : []),
      ];
      k.step(() => execute(db, recordFabricTest, { date: day, unitId: "unit_prc", itemId: b.itemId, lotId: b.lotId, batchId: b.id, orderId: b.orderId, results, lab: golden ? "Kalinda Textile Testing Laboratory" : "Process house lab", note: wetFail ? "Wet rubbing low; soaping and fixing to be raised on the next black batch" : "" }, q("16:20")));
    },
  });
  // Final inspections of packed cartons.
  const aql = (po: string, style: string, shade: string, found: [string, "critical" | "major" | "minor", number][], inspector: string, note: string) =>
    evs.push({
      at: m("16:40"),
      run: () => {
        const o = orderOf(k, po);
        const it = item(k, style);
        if (db.all("aqls").some((a) => a.orderId === o.id && a.date === day)) return;
        const cartons = db.by("pkgs", "kind", "carton").filter((x) => x.itemId === it.id && x.attrs.order === o.number && x.attrs.shade === shade && x.status === "open");
        const lot = cartons.reduce((a, x) => a + pcsOf(x), 0);
        if (lot < 200) return;
        const opened = cartons.filter((_, n) => n % Math.max(1, Math.floor(cartons.length / 6)) === 0).slice(0, 6);
        k.step(() => execute(db, recordAql, { date: day, unitId: "unit_gmt", orderId: o.id, itemId: it.id, shadeId: shadeId(k, shade), lotQty: lot, cartons: cartons.length, aqlMajor: 250, aqlMinor: 400, found: found.map(([code, level, count]) => ({ defectId: defectId(k, code), level, count })), pkgIds: opened.map((x) => x.id), inspector, note }, q("16:40")));
      },
    });
  if (day === "2026-11-30") aql("NV26-3307", "ST-2011", "SH-101", [["PUC", "major", 9], ["SKP", "major", 3], ["SPT", "minor", 6]], "Imran Sheikh", "Puckering on side seams across sizes; lot to be re-checked piece by piece");
  if (day === "2026-12-01") aql("BW-27-10398", "ST-2024", "SH-322", [["SKP", "major", 2], ["SPT", "minor", 4]], "Buyer QA, with Imran Sheikh", "");
  if (day === "2026-12-02") {
    aql("NV26-3307", "ST-2011", "SH-101", [["PUC", "major", 3], ["SPT", "minor", 5]], "Imran Sheikh", "Re-check after rework");
    aql("HR-448120", "ST-1058", "SH-101", [["MES", "major", 2], ["SPT", "minor", 3]], "Imran Sheikh", "");
  }

  // Non-conformances, holds and complaints that happened in these days.
  const ncr = (what: string) => db.all("ncrs").find((x) => x.what === what);
  const once = (at: string, f: () => void) => evs.push({ at: m(at), run: () => k.step(f) });
  if (day === "2026-11-25") {
    const what = "Length shrinkage 5.2% on a twill batch against the buyer's 3%";
    once("10:45", () => {
      if (ncr(what)) return;
      const b = db.all("procBatches").find((x) => x.finish?.shrinkL === -520);
      execute(db, raiseNcr, { date: day, unitId: "unit_prc", source: "inspection", refId: b?.id ?? "", what, qty: b ? `${b.grey[0] ? Math.round(b.qty / MILLI) : 0} m` : "", severity: "major", containment: "All rolls of the batch held at inspection", ownerId: "user_process", dueOn: "2026-12-03" }, q("10:45"));
    });
    once("11:00", () => {
      const b = db.all("procBatches").find((x) => x.finish?.shrinkL === -520);
      if (!b || db.all("holds").some((h) => h.lotId === b.lotId)) return;
      const qc = placeFor(db, "unit_prc", "qc").id;
      const rolls = pkgsAt(db, { itemId: b.itemId, lotId: b.lotId, locationId: qc });
      if (!rolls.length) return;
      execute(db, placeHold, { date: day, itemId: b.itemId, lotId: b.lotId, fromId: qc, qty: rolls.reduce((a, x) => a + x.qty, 0), pkgIds: rolls.map((x) => x.id), reason: "Shrinkage over the buyer's limit; waiting for a re-finish trial", ncrId: ncr(what)?.id ?? "" }, q("11:00"));
    });
  }
  if (day === "2026-11-26") {
    once("09:20", () => {
      const x = ncr("Length shrinkage 5.2% on a twill batch against the buyer's 3%");
      if (x?.status === "open") execute(db, startNcr, { id: x.id }, k.at("user_process", m("09:20")));
    });
    // A dye lot comes in weak: checked, held, re-tested and let go.
    const what = "Reactive Red 195 lot weaker than the standard";
    once("11:30", () => {
      if (ncr(what)) return;
      const red = item(k, "D-RR195");
      const dyes = placeFor(db, "unit_prc", "dyes").id;
      const lots = db.by("stockBals", "item", red.id).filter((b) => b.locationId === dyes && b.qty > 0).sort((a, b) => b.qty - a.qty);
      const lot = lots[0];
      if (!lot) return;
      execute(db, recordCheck, { date: day, stage: "incoming", unitId: "unit_prc", planId: planId(k, "QP-DYE"), refType: "lot", refId: lot.lotId, itemId: red.id, lotId: lot.lotId, sample: 3, readings: [9400, 85, 320], note: "Strength 94% against the standard" }, q("11:30"));
      const n = execute(db, raiseNcr, { date: day, unitId: "unit_prc", source: "supplier", refId: lot.lotId, what, qty: "", severity: "minor", containment: "Lot held in the dye store", ownerId: "user_process", dueOn: "2026-11-30" }, q("11:35")).out;
      const free = freeHere(db, red.id, dyes);
      execute(db, placeHold, { date: day, itemId: red.id, lotId: lot.lotId, fromId: dyes, qty: Math.min(lot.qty, free, milli(40)), pkgIds: [], reason: "Strength 94% against the standard", ncrId: n.id }, q("11:40"));
    });
  }
  if (day === "2026-11-27") {
    const what = "Reactive Red 195 lot weaker than the standard";
    once("15:00", () => {
      const h = db.all("holds").find((x) => x.reason.startsWith("Strength 94%") && x.status === "held");
      if (h) execute(db, decideHold, { id: h.id, date: day, release: true, decision: "Re-tested at 99%: the first test used an old standard. Released for use." }, q("15:00"));
      const x = ncr(what);
      if (x && x.status !== "verify" && x.status !== "closed") execute(db, answerNcr, { id: x.id, containment: "Lot held", cause: "The lab compared against a standard solution older than its shelf life", correction: "Lot re-tested against a fresh standard and released", corrective: "Standard solutions labelled with the day they are made and thrown after 30 days", preventive: "" }, k.at("user_process", m("15:20")));
    });
    // Knit grey with holes is held at the process house and sent to the waste yard.
    once("14:00", () => {
      if (db.all("holds").some((x) => x.reason.startsWith("Holes"))) return;
      const pq = item(k, "K-PQ220");
      const lot = lotId(k, "KP220-209");
      const store = placeFor(db, "unit_prc", "grey").id;
      if (!lot || freeHere(db, pq.id, store) < milli(260)) return;
      execute(db, placeHold, { date: day, itemId: pq.id, lotId: lot, fromId: store, qty: milli(260), pkgIds: [], reason: "Holes every 30 cm across the width; knitting asked to check the machine", ncrId: "" }, q("14:00"));
    });
  }
  if (day === "2026-11-28") {
    once("11:10", () => {
      const h = db.all("holds").find((x) => x.reason.startsWith("Holes") && x.status === "held");
      if (h) execute(db, decideHold, { id: h.id, date: day, release: false, decision: "Not fit to dye. Sold as seconds; knitting replaced the weight from the next programme." }, q("11:10"));
    });
    const what = "Puckering on the side seams of the tees on line 9";
    once("12:30", () => {
      if (ncr(what)) return;
      const n = execute(db, raiseNcr, { date: day, unitId: "unit_gmt", source: "floor", refId: machineId(k, "LN-09"), what, qty: "4 of 20 checked", severity: "minor", containment: "Bundles from the morning re-checked at the end of the line", ownerId: "user_garment", dueOn: "2026-12-05" }, q("12:30")).out;
      execute(db, answerNcr, { id: n.id, containment: "Bundles re-checked", cause: "Differential feed set too low on two overlock machines after a needle change", correction: "Feed reset; 46 pieces reworked", corrective: "Feed setting written on each machine and checked at every needle change", preventive: "Mechanic signs the setting card after any repair" }, k.at("user_garment", m("17:10")));
    });
  }
  if (day === "2026-11-30") {
    once("11:00", () => {
      const x = ncr("Reactive Red 195 lot weaker than the standard");
      if (x?.status === "verify") execute(db, verifyNcr, { id: x.id, date: day, effective: true, note: "" }, q("11:00"));
    });
    const what = "Final inspection of the white tees for NV26-3307 failed on puckering";
    once("17:10", () => {
      if (ncr(what) || !db.all("aqls").some((a) => a.date === day && a.result === "fail")) return;
      const a = db.all("aqls").find((x) => x.date === day && x.result === "fail")!;
      const n = execute(db, raiseNcr, { date: day, unitId: "unit_gmt", source: "inspection", refId: a.id, what, qty: `${a.lotQty} pcs`, severity: "major", containment: "Lot held in packing; every carton to be opened and checked", ownerId: "user_garment", dueOn: "2026-12-02" }, q("17:10")).out;
      execute(db, startNcr, { id: n.id }, k.at("user_garment", m("17:40")));
    });
  }
  if (day === FLOOR_FROM) {
    // The tee buyer reports crushed cartons on the size-set shipment.
    once("16:00", () => {
      if (db.all("complaints").some((c) => c.category === "packing")) return;
      const o = orderOf(k, "NV26-3307");
      const c = execute(db, logComplaint, { date: day, partyId: o.partyId, orderId: o.id, itemId: item(k, "ST-2011").id, category: "packing", what: "Carton corners crushed on the size-set shipment", qty: 0, severity: "minor", claim: 0, currency: "USD" }, q("16:00")).out;
      execute(db, answerComplaint, { id: c.id, ncrId: "", answer: "Bulk cartons move to 5-ply board with corner pads from this order; a photo of the new carton is attached to the mail." }, q("17:30"));
    });
  }
  if (day === "2026-12-01") {
    once("15:30", () => {
      if (db.all("complaints").some((c) => c.category === "shade")) return;
      const o = orderOf(k, "BW-27-10442");
      execute(db, logComplaint, { date: day, partyId: o.partyId, orderId: o.id, itemId: item(k, "ST-1042").id, category: "shade", what: "Pre-production shirts in sky look darker than the approved lab dip under shop light", qty: 0, severity: "major", claim: 0, currency: "USD" }, q("15:30"));
    });
  }
  if (day === "2026-12-02") {
    const what = "Buyer says the sky pre-production shirts are darker than the lab dip";
    once("10:30", () => {
      if (ncr(what)) return;
      const c = db.all("complaints").find((x) => x.category === "shade" && x.status === "open");
      const n = execute(db, raiseNcr, { date: day, unitId: "unit_prc", source: "complaint", refId: c?.id ?? "", what, qty: "", severity: "major", containment: "Bulk sky rolls compared with the lab dip in the light box before cutting", ownerId: "user_process", dueOn: "2026-12-09" }, q("10:30")).out;
      if (c) execute(db, linkComplaint, { id: c.id, ncrId: n.id }, q("10:40"));
    });
    once("15:45", () => {
      if (db.all("complaints").some((c) => c.category === "fabric")) return;
      const o = orderOf(k, "SS/PO/2291");
      execute(db, logComplaint, { date: day, partyId: o.partyId, orderId: o.id, itemId: item(k, "F-POP40-RD").id, category: "fabric", what: "Bowing up to 3% on two rolls of navy in the last delivery", qty: 0, severity: "major", claim: 0, currency: "INR" }, q("15:45"));
    });
  }
  return evs;
}

/* ======================= the day ======================= */

function makeKit(db: AppDb, day: Day, auto: boolean): Kit {
  const tenantId = db.all("tenants")[0]!.id;
  return {
    db,
    day,
    auto,
    // In the live demo someone may have used the cloth or locked a month; that step is skipped and the day goes on.
    step: (f) => {
      try {
        f();
      } catch (e) {
        if (auto || !(e instanceof DomainError)) throw e;
      }
    },
    at: (userId, m) => ({ tenantId, userId, today: dayOf(m) > day ? dayOf(m) : day, now: m }),
  };
}
function runUntil(k: Kit, until: Moment): void {
  const { day } = k;
  if (day < PREP_FROM) return;
  if (day === PREP_FROM) recipes(k);
  const specs = [-3, -2, -1, 0, 1, 2].flatMap((n) => specsFor(addDays(day, n)));
  const from = `${day}T00:00`;
  const evs = [...greyMoves(k), ...specs.flatMap((s) => batchEvents(k, s)), ...etp(k), ...garmentEvents(k), ...qualityEvents(k)]
    .filter((e) => e.at >= from && e.at <= until && dayOf(e.at) === day)
    .map((e, n) => ({ ...e, n }))
    .sort((a, b) => (a.at === b.at ? a.n - b.n : a.at < b.at ? -1 : 1));
  for (const e of evs) e.run();
}

/** One day of processing, garments and quality: the seed and "Advance a day" both run it. */
export function finishDay(db: AppDb, day: Day, opts: FinishOptions): void {
  runUntil(makeKit(db, day, opts.auto), `${day}T23:59`);
}
/** What has happened so far on the morning the demo opens. */
export function finishMorning(db: AppDb, day: Day): void {
  runUntil(makeKit(db, day, true), `${day}T10:30`);
}
