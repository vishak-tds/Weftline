import { beforeEach, describe, expect, it } from "vitest";
import { addDays, shiftMoment } from "@/engine/dates";
import { MILLI, milli, type Milli } from "@/engine/num";
import { execute, type AppDb } from "@/domain/core";
import { pkgsAt, stageOf, traceGraph } from "@/domain/inventory/packages";
import { reservedAt } from "@/domain/inventory/queries";
import { onHand } from "@/domain/ledgers/stock";
import { kgIn, kgOut, kgWaste, oldestFirst } from "@/domain/production/post";
import { placeFor } from "@/domain/org/places";
import { shiftFromFloor } from "@/domain/floor/queries";
import { sizesOf } from "@/domain/sales/queries";
import { checkShade, clothKg, finishBatch, inspectFinished, isColourStep, nextStep, planBatch, recipeNeed, recordStage, standardOf, startBatch, stepsOf, weighOut } from "@/domain/processing/commands";
import { balanceLine, checkBundles, cutLay, hourTarget, issueBundles, layCloth, packCartons, planLay, sewBundles } from "@/domain/garments/commands";
import { aqlPlan, decideHold, placeHold, recordAql } from "@/domain/quality/commands";
import type { Moment } from "@/engine/dates";
import { buildWorld, ctxFor } from "./world";
import { finishDay, finishMorning } from "./finish";
import { checkBooks } from "./check";
import { NOW, TODAY } from "./setup";

/* ---------- calculators, worked by hand ---------- */
describe("sampling, recipes and lines", () => {
  it("draws the sample ISO 2859-1 gives at general level II, following the arrows", () => {
    expect(aqlPlan(3200, 250)).toEqual({ code: "K", sample: 125, ac: 7, re: 8 });
    expect(aqlPlan(3201, 250)).toEqual({ code: "L", sample: 200, ac: 10, re: 11 });
    expect(aqlPlan(1000, 400)).toEqual({ code: "J", sample: 80, ac: 7, re: 8 });
    // An up arrow means the plan above it, sample size included
    expect(aqlPlan(40, 250)).toEqual({ code: "D", sample: 5, ac: 0, re: 1 });
    expect(aqlPlan(20, 400)).toEqual({ code: "C", sample: 3, ac: 0, re: 1 });
    // A down arrow, and a lot smaller than its sample is looked at in full
    expect(aqlPlan(5, 400)).toEqual({ code: "A", sample: 3, ac: 0, re: 1 });
    expect(aqlPlan(2, 250)).toEqual({ code: "A", sample: 2, ac: 0, re: 1 });
    expect(aqlPlan(200_000, 250)).toEqual({ code: "P", sample: 500, ac: 21, re: 22 });
    expect(aqlPlan(40_000, 400)).toEqual({ code: "N", sample: 315, ac: 21, re: 22 });
  });
  it("weighs a recipe on the cloth and on the liquor", () => {
    // Exhaust: 400 kg at 2.5% on weight of fabric, bulk at 96% of the lab: 400 x 0.025 x 0.96 = 9.6 kg
    expect(recipeNeed({ lines: [{ itemId: "d", unit: "owf", amount: 2500 }], liquor: 600, bulkBp: 9600 }, milli(400))).toEqual([{ itemId: "d", qty: milli(9.6) }]);
    // Pad: 1000 kg at 70% pick-up is 700 litres; at 28 g a litre that is 19.6 kg
    expect(recipeNeed({ lines: [{ itemId: "d", unit: "gpl", amount: 28_000 }], liquor: 70, bulkBp: 10_000 }, milli(1000))).toEqual([{ itemId: "d", qty: milli(19.6) }]);
  });
  it("weighs cloth from its length, width and weight per square metre", () => {
    // 1000 m of 147 cm cloth is 1470 square metres; at 120 g that is 176.4 kg
    expect(clothKg(milli(1000), 120, 14_700)).toBe(milli(176.4));
  });
  it("spreads a line's people by the work in each operation", () => {
    const ops = [{ id: "a", smv: 500 }, { id: "b", smv: 1000 }, { id: "c", smv: 1500 }];
    expect(balanceLine(ops, 12)).toEqual([{ opId: "a", operators: 2 }, { opId: "b", operators: 4 }, { opId: "c", operators: 6 }]);
    // Every operation needs someone, even on a short line
    expect(balanceLine(ops, 2).map((x) => x.operators)).toEqual([1, 1, 1]);
    // 30 people, 15 minutes a piece, at 60%: 30 x 60 / 15 x 0.6 = 72 an hour
    expect(hourTarget(30, milli(15), 6000)).toBe(72);
    expect(hourTarget(30, 0, 6000)).toBe(0);
  });
});

/* ---------- the seeded world ---------- */
let db: AppDb;
beforeEach(() => {
  db = buildWorld();
});
const as = (userId: string, time = "23:59") => ctxFor(userId, TODAY, time);
const item = (code: string) => db.all("items").find((i) => i.code === code)!;
const machine = (code: string) => db.all("machines").find((m) => m.code === code)!;
const fails = (f: () => unknown, message: string) => {
  const before = JSON.stringify(db.dump());
  expect(f).toThrow(message);
  expect(JSON.stringify(db.dump())).toBe(before);
};
const prc = as("user_process");
const floorPrc = as("user_floor_prc");
const gmt = as("user_garment");
const qa = as("user_quality");

describe("the seeded story", () => {
  it("traces a sky carton back through bundles, finished cloth and the dye batch to the grey rolls and beams", () => {
    const sky = db.by("pkgs", "kind", "carton").filter((k) => k.attrs.order === "SO/26-27/00010" && k.attrs.shade === "SH-301");
    expect(sky.length).toBe(6);
    const stages = new Set(traceGraph(db, sky[0]!.id).pkgs.map((k) => stageOf(db, k)));
    for (const s of ["Cartons", "Cut bundles", "Finished rolls", "Dye batches", "Grey rolls", "Beams"] as const) expect(stages).toContain(s);
  });
  it("runs the same day again without changing anything", () => {
    const before = JSON.stringify(db.dump());
    finishDay(db, addDays(TODAY, -1), { auto: false });
    finishMorning(db, TODAY);
    expect(JSON.stringify(db.dump())).toBe(before);
  });
  it("fills the shift report from the process house and the sewing floor", () => {
    const day = addDays(TODAY, -1);
    const dyed = ["A", "B", "C"].map((s) => shiftFromFloor(db, db.get("units", "unit_prc")!, day, s, NOW)).filter((x) => !!x);
    expect(dyed.reduce((a, x) => a + x.qty, 0)).toBeGreaterThan(0);
    expect(dyed.flatMap((x) => x.from).join(" ")).toMatch(/batch/);
    const sewn = shiftFromFloor(db, db.get("units", "unit_gmt")!, day, db.get("units", "unit_gmt")!.shifts[0]!, NOW)!;
    expect(sewn.qty).toBeGreaterThan(0);
    expect(sewn.effBp).toBeGreaterThan(3000);
    expect(sewn.from.join(" ")).toMatch(/hourly output/);
  });
});

describe("grey roll to dyed lot", () => {
  it("plans, starts, dyes, checks the shade, finishes and inspects a batch, with the weight and the trace right", () => {
    const fin = item("F-POP40-RD");
    const recipe = db.all("recipes").find((x) => x.itemId === fin.id && x.status === "approved" && db.get("shades", x.shadeId)?.code === "SH-702")!;
    const plan = execute(db, planBatch, { id: "", date: TODAY, unitId: "unit_prc", itemId: fin.id, shadeId: recipe.shadeId, orderId: "so_3", recipeId: recipe.id, machineId: machine("CPB-02").id, qty: milli(1000), planStart: `${TODAY}T11:00`, planHours: 30, note: "" }, prc).out;
    expect(plan.status).toBe("planned");
    const b = () => db.get("procBatches", plan.id)!;
    const lot = oldestFirst(db, plan.greyId, placeFor(db, "unit_prc", "grey").id, "so_3").find((x) => x.free >= milli(1000))!;
    execute(db, startBatch, { id: plan.id, date: TODAY, grey: [{ lotId: lot.lotId, qty: milli(1000), pkgIds: [] }], note: "" }, prc);
    expect(b()).toMatchObject({ status: "running", qty: milli(1000) });

    const gsm = Number(fin.attrs.gsm);
    const widthCm = Math.round(Number(fin.attrs.widthCm) * 100);
    const metres = Math.floor((b().kg * 0.95 * 1e7) / (gsm * widthCm) / 1000) * 1000;
    const half = Math.round(metres / 2000) * 1000;
    const finish = { id: plan.id, date: TODAY, shift: "B", rolls: [half, metres - half], widthCm, gsm, shrinkL: -200, shrinkW: -150, note: "" };
    fails(() => execute(db, finishBatch, finish, floorPrc), "is not done yet");

    let t = `${TODAY}T11:00` as Moment;
    for (const pid of stepsOf(db, b())) {
      t = shiftMoment(t, 10);
      const code = db.get("processes", pid)!.code;
      if (isColourStep(db, pid)) {
        fails(() => execute(db, recordStage, { id: plan.id, processId: pid, machineId: "", at: t, note: "" }, floorPrc), "Weigh out the recipe");
        fails(() => execute(db, checkShade, { id: plan.id, at: t, lab: standardOf(db, b())!, result: "", note: "" }, prc), "after dyeing or printing");
        const lines = recipeNeed(recipe, b().kg).filter((l) => l.qty > 0);
        fails(() => execute(db, weighOut, { id: plan.id, at: t, add: true, lines }, prc), "A top-up follows a shade check");
        execute(db, weighOut, { id: plan.id, at: t, add: false, lines }, prc);
        fails(() => execute(db, weighOut, { id: plan.id, at: t, add: false, lines }, prc), "has been weighed out");
      }
      if (code === "STEN") fails(() => execute(db, recordStage, { id: plan.id, processId: pid, machineId: "", at: t, note: "" }, floorPrc), "Pass the shade check");
      if (code === "STEN") {
        execute(db, checkShade, { id: plan.id, at: t, lab: standardOf(db, b())!, result: "", note: "" }, prc);
        expect(b().checks.at(-1)).toMatchObject({ de: 0, result: "pass" });
      }
      execute(db, recordStage, { id: plan.id, processId: pid, machineId: "", at: t, note: "" }, floorPrc);
    }
    expect(nextStep(db, b())).toBeUndefined();

    fails(() => execute(db, finishBatch, { ...finish, gsm: gsm * 2 }, floorPrc), "check the weight or width");
    fails(() => execute(db, finishBatch, { ...finish, rolls: [milli(100)] }, floorPrc), "of the weight lost");
    const done = execute(db, finishBatch, finish, floorPrc).out;
    const p = db.get("productions", done.productionId)!;
    expect(kgOut(p)).toBe(clothKg(metres, gsm, widthCm));
    expect(kgIn(p)).toBe(kgOut(p) + kgWaste(p) + p.lossQty);
    // Dyes and chemicals add cost, not weight
    expect(p.inputs.filter((x) => x.extra).length).toBe(recipe.lines.length);
    const rolls = p.outputs[0]!.pieces.map((x) => db.get("pkgs", x.pkgId)!);
    expect(rolls.map((k) => k.attrs.band)).toEqual(["5-5-5", "5-5-5"]);
    expect(rolls.map((k) => k.locationId)).toEqual([placeFor(db, "unit_prc", "qc").id, placeFor(db, "unit_prc", "qc").id]);

    const looked = execute(db, inspectFinished, { date: TODAY, shift: "B", rolls: rolls.map((k) => ({ pkgId: k.id, qty: k.qty, widthIn: 58, faults: [], hold: false, note: "" })) }, prc).out;
    expect(looked.map((x) => x.grade)).toEqual(["A", "A"]);
    const store = placeFor(db, "unit_prc", "finished").id;
    expect(rolls.map((k) => db.get("pkgs", k.id)!.locationId)).toEqual([store, store]);
    // Kept for the order it was dyed for
    expect(reservedAt(db, fin.id, { lotId: done.lotId, locationId: store })).toBe(metres);
    const stages = new Set(traceGraph(db, rolls[0]!.id).pkgs.map((k) => stageOf(db, k)));
    expect(stages).toContain("Dye batches");
    checkBooks(db);
  });
  it("keeps a batch that must be stripped off the stenter until the redye passes", () => {
    const b = db.all("procBatches").find((x) => x.status === "running" && x.checks.at(-1)?.result === "strip")!;
    const next = nextStep(db, b)!;
    expect(db.get("processes", next)!.code).toBe("STEN");
    fails(() => execute(db, recordStage, { id: b.id, processId: next, machineId: "", at: NOW, note: "" }, floorPrc), "Pass the shade check");
    execute(db, weighOut, { id: b.id, at: NOW, add: true, lines: [{ itemId: item("D-RB222").id, qty: Math.round(b.kg * 0.002) }] }, prc);
    execute(db, checkShade, { id: b.id, at: NOW, lab: standardOf(db, b)!, result: "", note: "Stripped and dyed again" }, prc);
    execute(db, recordStage, { id: b.id, processId: next, machineId: "", at: NOW, note: "" }, floorPrc);
    expect(db.get("procBatches", b.id)!.stages.length).toBe(b.stages.length + 1);
  });
});

describe("dyed lot to carton", () => {
  it("lays, cuts, sews, checks and packs, with the weight and the trace right", () => {
    const style = item("ST-1042");
    const fab = item("F-POP40-RD");
    const store = placeFor(db, "unit_gmt", "finished").id;
    const lotId = db.all("lots").find((l) => l.code === "FP40-2188")!.id;
    const rolls = pkgsAt(db, { itemId: fab.id, lotId, locationId: store }).slice(0, 2);
    const [s1, s2] = sizesOf(db, style).slice(2, 4) as [string, string];
    const lay = execute(db, planLay, { id: "", date: TODAY, unitId: "unit_gmt", orderId: "so_10", itemId: style.id, shadeId: db.all("shades").find((s) => s.code === "SH-322")!.id, rollIds: rolls.map((k) => k.id), markerM: milli(4.5), markerEffBp: 8200, plies: 30, ratio: [{ size: s1, n: 1 }, { size: s2, n: 2 }], bundleSize: 20, note: "" }, gmt).out;
    expect(lay).toMatchObject({ pcs: 90, fabricQty: layCloth(fab, milli(4.5), 30) });
    expect(lay.fabricQty).toBe(30 * (milli(4.5) + 40));

    const cut = execute(db, cutLay, { id: lay.id, date: TODAY, shift: "G", note: "" }, gmt).out;
    const p = db.get("productions", cut.productionId)!;
    expect(kgIn(p)).toBe(kgOut(p) + kgWaste(p));
    const bundles = p.outputs[0]!.pieces.map((x) => db.get("pkgs", x.pkgId)!);
    // 30 of the first size in 20 and 10; 60 of the second in three 20s
    expect(bundles.map((k) => [k.attrs.size, k.qty / MILLI])).toEqual([[s1, 20], [s1, 10], [s2, 20], [s2, 20], [s2, 20]]);
    expect(db.get("pkgs", rolls[0]!.id)!.status).toBe("used");
    expect(db.get("pkgs", rolls[1]!.id)!.qty).toBe(rolls[0]!.qty + rolls[1]!.qty - lay.fabricQty);
    const ids = bundles.map((k) => k.id);

    fails(() => execute(db, sewBundles, { at: `${TODAY}T11:00`, pkgIds: ids }, gmt), "cut, waiting");
    execute(db, issueBundles, { at: `${TODAY}T11:00`, pkgIds: ids, lineId: machine("LN-01").id }, gmt);
    fails(() => execute(db, sewBundles, { at: `${TODAY}T10:50`, pkgIds: ids }, gmt), "after that time");
    execute(db, sewBundles, { at: `${TODAY}T15:00`, pkgIds: ids }, gmt);
    const puc = db.by("defects", "dept", "garments").find((d) => d.code === "PUC")!;
    fails(() => execute(db, checkBundles, { at: `${TODAY}T15:30`, rows: ids.map((pkgId, n) => ({ pkgId, rej: n === 0 ? 1 : 0, rework: 0, defectId: "" })) }, gmt), "Say what was wrong");
    execute(db, checkBundles, { at: `${TODAY}T15:30`, rows: ids.map((pkgId, n) => ({ pkgId, rej: n === 0 ? 1 : 0, rework: 0, defectId: n === 0 ? puc.id : "" })) }, gmt);

    const other = db.by("pkgs", "kind", "bundle").find((k) => k.status === "open" && k.attrs.stage === "checked" && k.itemId !== style.id)!;
    const pack = { date: TODAY, shift: "G", unitId: "unit_gmt", orderId: "so_10", mode: "solid" as const, perCarton: 30, ratio: [], note: "" };
    fails(() => execute(db, packCartons, { ...pack, pkgIds: [...ids, other.id] }, gmt), "Pack one style at a time");
    const packed = execute(db, packCartons, { ...pack, pkgIds: ids }, gmt).out;
    // 29 good of the first size in one carton, 60 of the second in two
    expect(packed.outputs[0]!.pieces.map((x) => x.qty / MILLI)).toEqual([29, 30, 30]);
    expect(kgIn(packed)).toBe(kgOut(packed) + kgWaste(packed));
    expect(ids.every((id) => db.get("pkgs", id)!.status !== "open")).toBe(true);
    const carton = packed.outputs[0]!.pieces[0]!.pkgId;
    const stages = new Set(traceGraph(db, carton).pkgs.map((k) => stageOf(db, k)));
    expect([...stages].sort()).toEqual(["Cartons", "Cut bundles", "Finished rolls"]);
    checkBooks(db);
  });
  it("will not lay rolls of two shade bands together", () => {
    const style = item("ST-1042");
    const fab = item("F-POP40-RD");
    const store = placeFor(db, "unit_gmt", "finished").id;
    const plain = pkgsAt(db, { itemId: fab.id, lotId: db.all("lots").find((l) => l.code === "FP40-2188")!.id, locationId: store })[0]!;
    const sky = db.by("pkgs", "open", store).find((k) => k.kind === "roll" && k.attrs.band && k.itemId === fab.id)!;
    fails(() => execute(db, planLay, { id: "", date: TODAY, unitId: "unit_gmt", orderId: "so_10", itemId: style.id, shadeId: "", rollIds: [plain.id, sky.id], markerM: milli(4.5), markerEffBp: 8200, plies: 10, ratio: [{ size: sizesOf(db, style)[2]!, n: 1 }], bundleSize: 20, note: "" }, gmt), "different shade bands");
  });
});

describe("quality", () => {
  it("holds goods kept for an order, then gives the order its claim back on release", () => {
    const fin = item("F-POP40-RD");
    const store = placeFor(db, "unit_prc", "finished");
    const hold = placeFor(db, "unit_prc", "hold").id;
    const bal = db.by("stockBals", "item", fin.id).find((x) => x.locationId === store.id && x.qty > 0 && reservedAt(db, fin.id, { lotId: x.lotId, locationId: store.id }) === x.qty)!;
    const at = { itemId: fin.id, lotId: bal.lotId, locationId: store.id };
    const rolls = pkgsAt(db, at).slice(0, 2);
    const qty: Milli = rolls.reduce((a, k) => a + k.qty, 0);
    const kept = reservedAt(db, fin.id, at);
    const h = execute(db, placeHold, { date: TODAY, itemId: fin.id, lotId: bal.lotId, fromId: store.id, qty, pkgIds: rolls.map((k) => k.id), reason: "Shade bars seen on the table", ncrId: "" }, qa).out;
    expect(h.claims.reduce((a, c) => a + c.qty, 0)).toBe(qty);
    expect(reservedAt(db, fin.id, at)).toBe(kept - qty);
    expect(rolls.map((k) => db.get("pkgs", k.id)!.locationId)).toEqual([hold, hold]);
    expect(onHand(db, fin.id, (x) => x.lotId === bal.lotId && x.locationId === hold).qty).toBe(qty);
    fails(() => execute(db, placeHold, { date: TODAY, itemId: fin.id, lotId: bal.lotId, fromId: hold, qty, pkgIds: [], reason: "Again", ncrId: "" }, qa), "already on hold");
    execute(db, decideHold, { id: h.id, date: TODAY, release: true, decision: "Bars within the buyer's limit after a second look" }, qa);
    expect(reservedAt(db, fin.id, at)).toBe(kept);
    expect(rolls.map((k) => db.get("pkgs", k.id)!.locationId)).toEqual([store.id, store.id]);
    checkBooks(db);
  });
  it("sends rejected goods to the waste yard, and the order does not get them back", () => {
    const grey = item("G-POP40");
    const store = placeFor(db, "unit_prc", "grey");
    const lot = oldestFirst(db, grey.id, store.id).find((x) => x.free > milli(500))!;
    const was = onHand(db, grey.id, (x) => x.lotId === lot.lotId && x.locationId === store.id).qty;
    const h = execute(db, placeHold, { date: TODAY, itemId: grey.id, lotId: lot.lotId, fromId: store.id, qty: milli(200), pkgIds: [], reason: "Oil stains along one selvedge", ncrId: "" }, qa).out;
    expect(h.claims).toEqual([]);
    fails(() => execute(db, decideHold, { id: h.id, date: addDays(TODAY, -1), release: false, decision: "Sold as seconds" }, qa), "cannot come before the hold");
    execute(db, decideHold, { id: h.id, date: TODAY, release: false, decision: "Sold as seconds" }, qa);
    expect(onHand(db, grey.id, (x) => x.lotId === lot.lotId && x.locationId === store.id).qty).toBe(was - milli(200));
    expect(onHand(db, grey.id, (x) => x.lotId === lot.lotId && x.locationId === placeFor(db, "unit_prc", "waste").id).qty).toBe(milli(200));
    checkBooks(db);
  });
  it("passes or fails a final inspection on the accept numbers", () => {
    const style = item("ST-1042");
    const major = db.by("defects", "dept", "garments").find((d) => d.code === "PUC")!;
    const base = { date: TODAY, unitId: "unit_gmt", orderId: "so_10", itemId: style.id, shadeId: "", lotQty: 3000, cartons: 100, aqlMajor: 250 as const, aqlMinor: 400 as const, pkgIds: [], inspector: "Third-party inspector", note: "" };
    // 3000 pieces: code K, 125 drawn; major 2.5 accepts 7, minor 4.0 accepts 10
    const ok = execute(db, recordAql, { ...base, found: [{ defectId: major.id, level: "major", count: 7 }, { defectId: major.id, level: "minor", count: 10 }] }, qa).out;
    expect(ok).toMatchObject({ code: "K", sample: 125, result: "pass" });
    const bad = execute(db, recordAql, { ...base, found: [{ defectId: major.id, level: "major", count: 8 }] }, qa).out;
    expect(bad.result).toBe("fail");
    const critical = execute(db, recordAql, { ...base, found: [{ defectId: major.id, level: "critical", count: 1 }] }, qa).out;
    expect(critical.result).toBe("fail");
  });
});
