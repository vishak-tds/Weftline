import { beforeEach, describe, expect, it } from "vitest";
import { addDays } from "@/engine/dates";
import { milli } from "@/engine/num";
import { execute, type AppDb } from "@/domain/core";
import { accountByKey, balance } from "@/domain/ledgers/gl";
import { onHand } from "@/domain/ledgers/stock";
import { findPkg, pkgsAt, stageOf, traceGraph } from "@/domain/inventory/packages";
import { sendTransfer, receiveTransfer } from "@/domain/inventory/commands";
import { closeSpinLot, openSpinLot, packCones, postLaydown, postSpinShift, postSpinWaste, recordLabTest, undoSpinning } from "@/domain/spinning/commands";
import { fibreOf, planBales } from "@/domain/spinning/calc";
import { realisation } from "@/domain/spinning/queries";
import { doffLooms, dropPlan, fellBeam, gaitLoom, inspectGrey, planLoom, postLoomShift, postSize, postWarp, undoWeaving } from "@/domain/weaving/commands";
import { beamRows, loomRow } from "@/domain/weaving/queries";
import { clothOf, endsOf, warpQty } from "@/domain/weaving/calc";
import { readLoom } from "@/domain/weaving/live";
import { doffKnit, inspectKnit, moveKnitRun, saveKnitRun, setKnitMachines, undoKnitting } from "@/domain/knitting/commands";
import { programmeRow } from "@/domain/knitting/queries";
import { closeBreakdown, closeCheck, endStop, floorIssue, logStop, punch, raiseCheck, reportBreakdown, startStop, takeBreakdown } from "@/domain/floor/commands";
import { rollsWaiting } from "@/domain/production/queries";
import { kgIn, kgOut, kgWaste } from "@/domain/production/post";
import { machineSpec } from "@/domain/production/machine";
import { clockInShift, shiftAt } from "@/domain/production/shift";
import type { LoomRun, WarpSet } from "@/domain/schema";
import { buildWorld, ctxFor } from "./world";
import { checkBooks } from "./check";
import { NOW, TENANT, TODAY } from "./setup";

let db: AppDb;
/** The same company before it began recording on the floor, so every step here is the first. */
beforeEach(() => {
  db = buildWorld({ floor: false });
});
const as = (userId: string, time = "10:34") => ctxFor(userId, TODAY, time);
const item = (code: string) => db.all("items").find((i) => i.code === code)!;
const machine = (code: string) => db.all("machines").find((m) => m.code === code)!;
const process = (code: string) => db.all("processes").find((p) => p.code === code)!;
const reason = (code: string) => db.all("stopReasons").find((p) => p.code === code)!;
const defect = (code: string) => db.all("defects").find((p) => p.code === code)!;
const lotOf = (code: string) => db.by("stockBals", "item", item(code).id).find((b) => b.qty > 0)!;
const fails = (f: () => unknown, message: string) => {
  const before = JSON.stringify(db.dump());
  expect(f).toThrow(message);
  expect(JSON.stringify(db.dump())).toBe(before);
};
const spin = as("user_spin");
const weave = as("user_weave");
const knit = as("user_knit");
const base = { date: TODAY, shift: "A", note: "" };

/** Bales of a variety that have labels, as one line of a laydown. */
function bales(code: string, n: number) {
  const it = item(code);
  const pool = db.by("pkgs", "open", "loc_spn_bale").filter((k) => k.itemId === it.id && k.kind === "bale");
  const lotId = pool[0]!.lotId;
  const pick = pool.filter((k) => k.lotId === lotId).slice(0, n);
  expect(pick).toHaveLength(n);
  return { itemId: it.id, lotId, bales: n, qty: pick.reduce((a, k) => a + k.qty, 0), pkgIds: pick.map((k) => k.id) };
}
function laydown(n = 20) {
  return execute(db, postLaydown, { ...base, unitId: "unit_spn", mixItemId: item("MX-FINE").id, lines: [bales("CT-S6", n)], note: "Only S-6 today" }, spin).out;
}
function yarnLot(code = "26M001", yarn = "Y-40CW", mix = "MX-FINE") {
  return execute(db, openSpinLot, { date: TODAY, unitId: "unit_spn", itemId: item(yarn).id, mixItemId: item(mix).id, code, orderId: "", note: "" }, spin).out;
}
const pack = (spinLotId: string, count = 30, each = 60) => execute(db, packCones, { ...base, spinLotId, cones: (count * each) / 2, coneItemId: item("P-CONE").id, packs: [{ kind: "bag", count, each: milli(each) }], hardWaste: milli(4) }, spin).out;

/** Warp yarn on beams, from the yarn store. */
function beams(over: { lotId?: string; metres?: number; n?: number } = {}): WarpSet {
  const sort = item("G-POP40");
  const set = execute(db, postWarp, { ...base, unitId: "unit_wvg", itemId: sort.id, yarnId: item("Y-40CW").id, lotId: over.lotId ?? "", machineId: machine("WP-01").id, ends: endsOf(sort), metres: milli(over.metres ?? 3000), waste: milli(2), orderId: "" }, weave).out;
  return execute(db, postSize, { setId: set.id, date: TODAY, shift: "A", machineId: machine("SZ-01").id, beams: over.n ?? 2, size: [{ itemId: item("S-STARCH").id, qty: milli(30) }, { itemId: item("S-PVA").id, qty: milli(10) }], waste: milli(1), note: "" }, weave).out;
}
function weftOnFloor(code = "Y-40CF", kg = 800) {
  const b = db.by("stockBals", "location", "loc_wvg_yarn").find((x) => x.itemId === item(code).id && x.qty >= milli(kg))!;
  return execute(db, floorIssue, { date: TODAY, fromId: "loc_wvg_yarn", toId: "loc_wvg_wip", vehicle: "", note: "", lines: [{ itemId: b.itemId, lotId: b.lotId, qty: milli(kg), pkgIds: [] }] }, as("user_floor_wvg")).out;
}
function running(set: WarpSet, loom = "L-001", at = 0): LoomRun {
  const run = execute(db, planLoom, { unitId: "unit_wvg", loomId: machine(loom).id, beamId: set.beams[at]!, weftId: item("Y-40CF").id }, weave).out;
  return execute(db, gaitLoom, { id: run.id, at: `${TODAY}T07:00` }, weave).out;
}
const doff = (runId: string, metres: number, last = false) => execute(db, doffLooms, { ...base, unitId: "unit_wvg", lines: [{ runId, metres: milli(metres), last }], waste: 0 }, weave).out;

describe("bale to inspected roll", () => {
  it("carries one lot of cotton through cones, beams and cloth, with the trace and the books right", () => {
    const l = laydown();
    const bale = db.get("pkgs", db.get("productions", l.productionId)!.inputs[0]!.draws[0]!.pkgId)!;
    expect(bale.status).toBe("used");
    expect(l.bales).toBe(20);
    expect(l.fibre.staple).toBeGreaterThan(2700);
    const lot = yarnLot();
    const made = pack(lot.id);
    expect(kgIn(made)).toBe(kgOut(made) + kgWaste(made));
    expect(onHand(db, lot.itemId, (b) => b.lotId === lot.lotId).qty).toBe(milli(1800));
    // Cotton at about ₹163 becomes yarn at fibre plus making cost plus the cone.
    const rate = made.outputs[0]!.value / 1800 / 100;
    expect(rate).toBeGreaterThan(163 + 70);
    expect(rate).toBeLessThan(163 + 100 + 12);

    const bags = made.outputs[0]!.pieces.map((p) => p.pkgId);
    const sent = execute(db, sendTransfer, { date: TODAY, fromId: "loc_spn_yarn", toId: "loc_wvg_yarn", vehicle: "TN 39 AB 1", note: "", lines: [{ itemId: lot.itemId, lotId: lot.lotId, qty: milli(1800), pkgIds: bags }] }, spin).out;
    execute(db, receiveTransfer, { id: sent.id, date: TODAY, received: [milli(1800)], note: "" }, weave);
    const set = beams({ lotId: lot.lotId, metres: 3000 });
    expect(set.status).toBe("ready");
    expect(set.beams).toHaveLength(2);
    expect(set.pickupBp).toBeGreaterThan(0);
    expect(set.kg).toBe(warpQty(endsOf(item("G-POP40")), milli(3000), item("Y-40CW")));
    expect(db.get("pkgs", set.pkgId)!.status).toBe("used");
    weftOnFloor();
    const run = running(set);
    execute(db, postLoomShift, { date: TODAY, shift: "A", unitId: "unit_wvg", lines: [{ loomId: run.loomId, runId: run.id, picks: 360_000, effBp: 8900, warp: 4, weft: 6, lost: 40 }] }, weave);
    expect(db.get("loomRuns", run.id)!.woven).toBe(milli(127));
    const d = doff(run.id, 600);
    expect(db.get("loomRuns", run.id)!).toMatchObject({ doffed: milli(600), woven: milli(600) });
    const roll = db.get("pkgs", d.outputs[0]!.pieces[0]!.pkgId)!;
    expect(roll).toMatchObject({ kind: "roll", locationId: "loc_wvg_qc", qty: milli(600) });

    // Four point: 2 + 3 + 4 + 4 = 13 points on 600 m of 63 in cloth, which is 1.13 per 100 square yards.
    const mark = (code: string, at: number, size: number) => ({ defectId: defect(code).id, at: milli(at), size });
    const [check] = execute(db, inspectGrey, { date: TODAY, shift: "A", rolls: [{ pkgId: roll.id, qty: milli(598), widthIn: 63, faults: [mark("BRP", 20, 120), mark("MSE", 150, 200), mark("FLT", 320, 260), mark("OIL", 500, 300)], hold: false, note: "" }] }, weave).out;
    expect(check).toMatchObject({ points: 13, grade: "A", machineId: run.loomId, runId: run.id });
    expect(check!.score).toBe(Math.round(((13 * 3600) / (63 * (598 / 0.9144))) * 100));
    expect(db.get("pkgs", roll.id)).toMatchObject({ locationId: "loc_wvg_grey", qty: milli(598) });
    expect(rollsWaiting(db, "unit_wvg")).toHaveLength(0);

    const g = traceGraph(db, roll.id);
    const stages = new Set(g.pkgs.map((k) => stageOf(db, k)));
    expect([...stages].sort()).toEqual(["Bales", "Beams", "Grey rolls", "Laydowns", "Yarn"]);
    expect(g.pkgs.map((k) => k.code)).toContain(bale.code);
    checkBooks(db);
  });

  it("keeps weight in equal to goods, waste and loss, and values each part once", () => {
    laydown();
    const wip = () => balance(db, accountByKey(db, TENANT, "inv.wip").id);
    const before = wip();
    const p = execute(db, postSpinWaste, { ...base, unitId: "unit_spn", mixItemId: item("MX-FINE").id, lines: [{ itemId: item("W-COMB").id, processId: process("COMB").id, qty: milli(120) }, { itemId: item("W-DROP").id, processId: process("CARD").id, qty: milli(60) }], lossQty: milli(20) }, spin).out;
    expect(kgIn(p)).toBe(milli(200));
    expect(p.waste[0]!.value).toBe(120 * 108 * 100);
    expect(before - wip()).toBe(p.inputs[0]!.value);
    expect(p.lossValue).toBe(p.inputs[0]!.value - p.waste.reduce((a, w) => a + w.value, 0));
    const lot = yarnLot();
    pack(lot.id);
    const y = realisation(db, TODAY, TODAY, item("MX-FINE").id);
    expect(y.packed).toBe(milli(1800));
    expect(y.realisationBp).toBe(Math.round((1800 / (1800 + 4 + 180 + 20)) * 10_000));
    checkBooks(db);
  });
});

describe("spinning", () => {
  it("refuses a laydown outside its limits unless it says why, and bales that are not there", () => {
    const line = bales("CT-S6", 4);
    const dch = { itemId: item("CT-DCH32").id, lotId: lotOf("CT-DCH32").lotId, bales: 4, qty: milli(680), pkgIds: [] };
    fails(() => execute(db, postLaydown, { ...base, unitId: "unit_spn", mixItemId: item("MX-FINE").id, lines: [dch] }, spin), "Outside the mixing's limits");
    fails(() => execute(db, postLaydown, { ...base, unitId: "unit_spn", mixItemId: item("MX-FINE").id, lines: [{ ...line, qty: line.qty - 1 }] }, spin), "does not match the bales");
    fails(() => execute(db, postLaydown, { ...base, unitId: "unit_spn", mixItemId: item("Y-40CW").id, lines: [line] }, spin), "Choose a mixing");
    fails(() => execute(db, postLaydown, { ...base, unitId: "unit_spn", mixItemId: item("MX-FINE").id, lines: [line] }, weave), "role does not allow");
    fails(() => execute(db, postLaydown, { ...base, date: addDays(TODAY, 1), unitId: "unit_spn", mixItemId: item("MX-FINE").id, lines: [line], note: "x" }, spin), "in the future");
    fails(() => execute(db, postLaydown, { ...base, date: "2026-10-12", unitId: "unit_spn", mixItemId: item("MX-FINE").id, lines: [line], note: "x" }, spin), "locked");
  });
  it("plans a laydown near the target micronaire, using every lot", () => {
    const at = db.by("pkgs", "open", "loc_spn_bale").filter((k) => k.kind === "bale" && k.itemId === item("CT-S6").id);
    const pool = at.map((k) => ({ itemId: k.itemId, lotId: k.lotId, pkgId: k.id, qty: k.qty, fibre: fibreOf(db, k.itemId, k.lotId, k) }));
    const got = planBales(pool, [{ itemId: item("CT-S6").id, bales: 24 }], 410);
    expect(got).toHaveLength(24);
    expect(new Set(got.map((c) => c.pkgId)).size).toBe(24);
    const kg = got.reduce((a, c) => a + c.qty, 0);
    const mic = got.reduce((a, c) => a + c.fibre.mic * c.qty, 0) / kg;
    expect(Math.abs(mic - 410)).toBeLessThan(25);
  });
  it("packs only what is in process, and only into an open lot", () => {
    const lot = yarnLot();
    fails(() => pack(lot.id), "is in process");
    laydown();
    pack(lot.id);
    execute(db, closeSpinLot, { id: lot.id, date: TODAY }, spin);
    fails(() => pack(lot.id), "closed");
    fails(() => yarnLot("26m001"), "already exists");
  });
  it("takes a laydown back, but not once its fibre is used", () => {
    const l = laydown();
    const stock = onHand(db, item("CT-S6").id).qty;
    const bale = db.get("productions", l.productionId)!.inputs[0]!.draws[0]!.pkgId;
    execute(db, undoSpinning, { id: l.productionId, reason: "Wrong mixing" }, spin);
    expect(onHand(db, item("CT-S6").id).qty).toBe(stock + l.qty);
    expect(db.get("pkgs", bale)!.status).toBe("open");
    expect(db.get("laydowns", l.id)).toBeUndefined();
    checkBooks(db);
    const again = laydown();
    pack(yarnLot().id);
    fails(() => execute(db, undoSpinning, { id: again.productionId, reason: "Wrong mixing" }, spin), "moved on");
    const cones = db.by("productions", "kind", "cone").at(-1)!;
    execute(db, undoSpinning, { id: cones.id, reason: "Wrong lot" }, spin);
    expect(onHand(db, item("Y-40CW").id, (b) => b.lotId === cones.outputs[0]!.lotId).qty).toBe(0);
    execute(db, undoSpinning, { id: again.productionId, reason: "Wrong mixing" }, spin);
    checkBooks(db);
  });
  it("records each shift once, machine by machine", () => {
    const line = (code: string, kg: number) => ({ machineId: machine(code).id, spinLotId: "", kg: milli(kg), effBp: 9100, doffs: 4, breaks: 60 });
    const put = (lines: ReturnType<typeof line>[], processId = process("RING").id) => execute(db, postSpinShift, { date: TODAY, shift: "A", unitId: "unit_spn", processId, lines }, as("user_floor_spn")).out;
    const first = put([line("RF-01", 140)]);
    const second = put([line("RF-01", 142), line("RF-02", 138)]);
    expect(second.id).toBe(first.id);
    expect(second.lines).toHaveLength(2);
    fails(() => put([line("CD-01", 100)]), "does not do");
    fails(() => put([line("RF-01", 1), line("RF-01", 1)]), "entered twice");
  });
  it("judges a yarn test against the count", () => {
    const lot = yarnLot();
    const test = (values: Record<string, number>) => execute(db, recordLabTest, { date: TODAY, unitId: "unit_spn", stage: "yarn", spinLotId: lot.id, machineId: "", values, note: "" }, spin).out.result;
    expect(test({ ne: 4010, csp: 315_000, u: 1040 })).toBe("ok");
    expect(test({ ne: 4080, csp: 315_000 })).toBe("watch");
    expect(test({ ne: 4150 })).toBe("out");
    fails(() => test({}), "at least one reading");
  });
});

describe("weaving", () => {
  it("will not warp with the wrong count, or plan a beam twice or on a narrow loom", () => {
    const sort = item("G-POP40");
    fails(() => execute(db, postWarp, { ...base, unitId: "unit_wvg", itemId: sort.id, yarnId: item("Y-60CW").id, lotId: "", machineId: machine("WP-01").id, ends: 8316, metres: milli(3000), waste: 0, orderId: "" }, weave), "needs 40s warp");
    const set = beams();
    const run = running(set);
    fails(() => execute(db, planLoom, { unitId: "unit_wvg", loomId: machine("L-002").id, beamId: run.beamId, weftId: item("Y-40CF").id }, weave), "is on L-001");
    fails(() => execute(db, planLoom, { unitId: "unit_wvg", loomId: machine("L-002").id, beamId: set.beams[1]!, weftId: item("Y-20OE").id }, weave), "needs 40s weft");
    const next = execute(db, planLoom, { unitId: "unit_wvg", loomId: machine("L-001").id, beamId: set.beams[1]!, weftId: item("Y-40CF").id }, weave).out;
    fails(() => execute(db, gaitLoom, { id: next.id, at: `${TODAY}T08:00` }, weave), "off L-001 first");
    expect(execute(db, dropPlan, { id: next.id }, weave).out.status).toBe("dropped");
    expect(beamRows(db, "unit_wvg").map((b) => b.state).sort()).toEqual(["running", "store"]);
    expect(machineSpec(machine("L-001"))).toMatchObject({ rpm: 800, widthCm: 190 });
  });
  it("stops at the end of the beam, and wastes only what is left", () => {
    const set = beams();
    weftOnFloor("Y-40CF", 1200);
    const run = running(set);
    const sort = item("G-POP40");
    const whole = clothOf(sort, db.get("pkgs", run.beamId)!.qty) / 1000;
    fails(() => doff(run.id, whole * 1.05), "left");
    fails(() => doff(run.id, whole - 200, true), "more than 60 m");
    doff(run.id, whole - 20, true);
    expect(db.get("loomRuns", run.id)!.status).toBe("done");
    expect(db.get("pkgs", run.beamId)!.status).toBe("used");
    const fell = db.by("productions", "kind", "fell").at(-1)!;
    expect(fell.waste[0]!.qty).toBe(kgIn(fell));
    checkBooks(db);
  });
  it("sends a part beam back to store and gaits it on another loom", () => {
    const set = beams();
    weftOnFloor();
    const run = running(set);
    doff(run.id, 400);
    execute(db, fellBeam, { id: run.id, date: TODAY, shift: "A", keep: true }, weave);
    const again = running(set, "L-003");
    expect(again.beamId).toBe(run.beamId);
    expect(again.metres).toBeLessThan(run.metres);
    expect(loomRow(db, machine("L-003")).left).toBe(again.metres);
  });
  it("needs weft in the shed", () => {
    const run = running(beams());
    fails(() => doff(run.id, 600), "Not enough free 40s combed weft");
  });
  it("takes a doff back until its roll is inspected", () => {
    weftOnFloor();
    const run = running(beams());
    const d = doff(run.id, 600);
    execute(db, undoWeaving, { id: d.id, reason: "Wrong loom" }, weave);
    expect(db.get("loomRuns", run.id)!.doffed).toBe(0);
    expect(rollsWaiting(db, "unit_wvg")).toHaveLength(0);
    checkBooks(db);
    const e = doff(run.id, 600);
    execute(db, inspectGrey, { date: TODAY, shift: "A", rolls: [{ pkgId: e.outputs[0]!.pieces[0]!.pkgId, qty: milli(600), widthIn: 63, faults: [], hold: false, note: "" }] }, weave);
    fails(() => execute(db, undoWeaving, { id: e.id, reason: "Wrong loom" }, weave), "moved on");
  });
  it("holds a roll back, then passes it", () => {
    weftOnFloor();
    const run = running(beams());
    const pkgId = doff(run.id, 600).outputs[0]!.pieces[0]!.pkgId;
    const look = (hold: boolean, qty = 600) => execute(db, inspectGrey, { date: TODAY, shift: "A", rolls: [{ pkgId, qty: milli(qty), widthIn: 63, faults: [], hold, note: "" }] }, weave).out[0]!;
    expect(look(true).grade).toBe("hold");
    expect(rollsWaiting(db, "unit_wvg")[0]!.held).toBe(true);
    fails(() => look(false, 500), "over 10%");
    expect(look(false).grade).toBe("A");
    fails(() => look(false), "not waiting");
    checkBooks(db);
  });
  it("shows the same loom reading for the same second", () => {
    const row = loomRow(db, machine("L-001"));
    expect(readLoom(row, 100).state).toBe("idle");
    running(beams());
    const on = loomRow(db, machine("L-001"));
    expect(readLoom(on, 4000)).toEqual(readLoom(on, 4000));
    const seen = new Set(Array.from({ length: 400 }, (_, n) => readLoom(on, n * 20).state));
    expect(seen.has("running")).toBe(true);
    expect(seen.has("warp") || seen.has("weft")).toBe(true);
    expect(readLoom(loomRow(db, machine("L-014")), 100).state).toBe("maintenance");
  });
});

describe("knitting", () => {
  const programme = (over: Record<string, unknown> = {}) => execute(db, saveKnitRun, { id: "", date: TODAY, unitId: "unit_knt", itemId: item("K-SJ160").id, orderId: "", qty: milli(2000), rollKg: milli(24), loopMm: 2.8, gsm: 160, yarns: [{ itemId: item("Y-30KH").id, shareBp: 10_000 }], machineIds: [machine("KM-01").id, machine("KM-02").id], dueOn: addDays(TODAY, 6), note: "", ...over }, knit).out;
  const issue = (kg = 1000) => {
    const b = db.by("stockBals", "location", "loc_knt_yarn").find((x) => x.itemId === item("Y-30KH").id && x.qty >= milli(kg))!;
    execute(db, floorIssue, { date: TODAY, fromId: "loc_knt_yarn", toId: "loc_knt_wip", vehicle: "", note: "", lines: [{ itemId: b.itemId, lotId: b.lotId, qty: milli(kg), pkgIds: [] }] }, as("user_floor_knt"));
  };
  const roll = (runId: string, kg = 240, labels = true) => execute(db, doffKnit, { ...base, runId, lines: [{ machineId: machine("KM-01").id, rolls: 10, kg: milli(kg) }], waste: milli(3), labels }, as("user_floor_knt")).out;
  it("knits rolls from a programme and inspects them by weight", () => {
    const x = programme();
    fails(() => roll(x.id), "is not running");
    execute(db, moveKnitRun, { id: x.id, to: "running" }, knit);
    fails(() => roll(x.id), "knitting floor");
    issue();
    const p = roll(x.id);
    expect(p.outputs[0]!.pieces).toHaveLength(10);
    expect(kgIn(p)).toBe(milli(243));
    const pkgId = p.outputs[0]!.pieces[0]!.pkgId;
    const [c] = execute(db, inspectKnit, { date: TODAY, shift: "A", rolls: [{ pkgId, qty: milli(24), widthIn: 72, faults: [{ defectId: defect("HOL").id, at: milli(10), size: 10 }], hold: false, note: "" }] }, knit).out;
    // 24 kg of 160 gsm, 72 in wide, is 82 m.
    expect(Math.round(c!.metres / 1000)).toBe(82);
    expect(c!.machineId).toBe(machine("KM-01").id);
    expect(programmeRow(db, db.get("knitRuns", x.id)!, TODAY)).toMatchObject({ done: milli(240), rolls: 10, doneBp: 1200 });
    const loose = roll(x.id, 240, false);
    expect(loose.outputs[0]).toMatchObject({ locationId: "loc_knt_grey", pieces: [] });
    execute(db, undoKnitting, { id: loose.id, reason: "Weighed twice" }, knit);
    checkBooks(db);
  });
  it("keeps one machine on one running programme", () => {
    const a = programme();
    execute(db, moveKnitRun, { id: a.id, to: "running" }, knit);
    fails(() => programme(), "KM-01 is on");
    const b = programme({ machineIds: [machine("KM-03").id] });
    fails(() => execute(db, setKnitMachines, { id: b.id, machineIds: [machine("KM-02").id] }, knit), "KM-02 is on");
    execute(db, moveKnitRun, { id: a.id, to: "done" }, knit);
    expect(execute(db, setKnitMachines, { id: b.id, machineIds: [machine("KM-02").id] }, knit).out.machineIds).toHaveLength(1);
    fails(() => programme({ machineIds: [], yarns: [{ itemId: item("Y-30KH").id, shareBp: 9000 }] }), "add up to 100%");
  });
});

describe("floor", () => {
  const floor = as("user_floor_wvg");
  it("stops and starts a machine, and keeps one open stoppage for each", () => {
    const go = () => execute(db, startStop, { machineId: machine("L-009").id, reasonId: reason("WEA-WRP").id, from: `${TODAY}T09:50`, note: "" }, floor).out;
    const s = go();
    expect(machine("L-009").status).toBe("stopped");
    fails(go, "already stopped");
    fails(() => execute(db, startStop, { machineId: machine("L-010").id, reasonId: reason("SPI-END").id, from: `${TODAY}T09:50`, note: "" }, floor), "not a reason for this department");
    fails(() => execute(db, startStop, { machineId: machine("L-010").id, reasonId: reason("WEA-WRP").id, from: `${TODAY}T23:50`, note: "" }, floor), "not come yet");
    fails(() => execute(db, startStop, { machineId: machine("RF-01").id, reasonId: reason("SPI-END").id, from: `${TODAY}T09:50`, note: "" }, floor), "do not have access");
    const e = execute(db, endStop, { id: s.id, minutes: 25 }, floor).out;
    expect(e).toMatchObject({ to: `${TODAY}T10:15`, minutes: 25 });
    expect(machine("L-009").status).toBe("running");
    const past = execute(db, logStop, { machineId: machine("L-009").id, reasonId: reason("WEA-PWR").id, from: `${addDays(TODAY, -1)}T23:40`, minutes: 40, note: "" }, floor).out;
    expect(past).toMatchObject({ date: addDays(TODAY, -1), shift: "C", to: `${TODAY}T00:20` });
  });
  it("takes a breakdown from report to repair", () => {
    const b = execute(db, reportBreakdown, { machineId: machine("L-020").id, what: "Main motor tripping", urgent: true, stopped: true, photo: "", at: `${TODAY}T08:10` }, floor).out;
    expect(machine("L-020").status).toBe("stopped");
    const stop = db.by("stops", "machine", machine("L-020").id).find((s) => !s.to)!;
    expect(stop.breakdownId).toBe(b.id);
    expect(db.all("notices").some((n) => n.roleId === "role_maint" && n.href.endsWith(b.id))).toBe(true);
    fails(() => execute(db, endStop, { id: stop.id, minutes: 5 }, floor), "still open");
    const fitter = as("user_maint");
    execute(db, takeBreakdown, { id: b.id, at: `${TODAY}T08:25` }, fitter);
    expect(machine("L-020").status).toBe("maintenance");
    execute(db, closeBreakdown, { id: b.id, action: "Overload relay replaced", minutes: 95 }, fitter);
    expect(machine("L-020").status).toBe("running");
    expect(db.get("stops", stop.id)).toMatchObject({ minutes: 95, to: `${TODAY}T09:45` });
  });
  it("raises a quality note with a picture", () => {
    const c = execute(db, raiseCheck, { machineId: machine("L-020").id, pkgId: "", unitId: "unit_wvg", defectId: defect("OIL").id, what: "Oil drops near the take-up roller", photo: "data:image/jpeg;base64,AAAA" }, floor).out;
    expect(c).toMatchObject({ shift: "A", status: "open" });
    fails(() => execute(db, raiseCheck, { machineId: "", pkgId: "", unitId: "unit_wvg", defectId: "", what: "Too big", photo: "x".repeat(100_000) }, floor), "too large");
    expect(execute(db, closeCheck, { id: c.id, action: "Seal changed" }, as("user_quality")).out.status).toBe("closed");
  });
  it("clocks in at the gate, and asks why when it is elsewhere", () => {
    const gate = db.get("units", "unit_wvg")!.site!;
    const at = (kind: "in" | "out", over: Record<string, unknown> = {}) => execute(db, punch, { unitId: "unit_wvg", kind, at: NOW, how: "location", lat: gate.lat, lng: gate.lng, accuracy: 12, note: "", ...over }, floor).out;
    for (const p of db.by("punches", "user", "user_floor_wvg")) expect(p).toBeUndefined();
    fails(() => at("out"), "Clock in first");
    fails(() => at("in", { lat: gate.lat + 0.02 }), "outside the gate");
    expect(at("in")).toMatchObject({ inside: true, distance: 0, shift: "A" });
    fails(() => at("in"), "already clocked in");
    expect(at("out", { lat: gate.lat + 0.02, note: "Yarn store visit" })).toMatchObject({ inside: false });
  });
  it("keeps a night shift's clock-in and clock-out on the day it began", () => {
    const gate = db.get("units", "unit_knt")!.site!;
    const knitter = as("user_floor_knt");
    const go = (kind: "in" | "out", at: string) => execute(db, punch, { unitId: "unit_knt", kind, at, how: "location", lat: gate.lat, lng: gate.lng, accuracy: 12, note: "" }, knitter).out;
    expect(go("in", "2026-12-02T21:40")).toMatchObject({ date: "2026-12-02", shift: "C" });
    expect(go("out", "2026-12-03T06:12")).toMatchObject({ date: "2026-12-02", shift: "C" });
    expect(go("in", `${TODAY}T09:50`)).toMatchObject({ date: TODAY, shift: "A" });
  });
  it("keeps issues inside one unit", () => {
    const b = db.by("stockBals", "location", "loc_wvg_yarn")[0]!;
    fails(() => execute(db, floorIssue, { date: TODAY, fromId: "loc_wvg_yarn", toId: "loc_knt_wip", vehicle: "", note: "", lines: [{ itemId: b.itemId, lotId: b.lotId, qty: 1000, pkgIds: [] }] }, floor), "inside one unit");
  });
  it("knows which shift a moment belongs to", () => {
    const three = ["A", "B", "C"];
    expect(shiftAt("2026-12-03T05:59", three)).toEqual({ date: "2026-12-02", shift: "C" });
    expect(shiftAt("2026-12-03T06:00", three)).toEqual({ date: "2026-12-03", shift: "A" });
    expect(shiftAt("2026-12-03T14:00", three)).toEqual({ date: "2026-12-03", shift: "B" });
    expect(shiftAt("2026-12-03T22:00", three)).toEqual({ date: "2026-12-03", shift: "C" });
    expect(shiftAt("2026-12-03T22:00", ["G"])).toEqual({ date: "2026-12-03", shift: "G" });
  });
  it("puts an early clock-in on the shift about to start", () => {
    const three = ["A", "B", "C"];
    expect(clockInShift("2026-12-03T05:20", three)).toEqual({ date: "2026-12-03", shift: "A" });
    expect(clockInShift("2026-12-03T04:59", three)).toEqual({ date: "2026-12-02", shift: "C" });
    expect(clockInShift("2026-12-03T13:15", three)).toEqual({ date: "2026-12-03", shift: "B" });
    expect(clockInShift("2026-12-03T21:30", three)).toEqual({ date: "2026-12-03", shift: "C" });
    expect(clockInShift("2026-12-03T10:00", three)).toEqual({ date: "2026-12-03", shift: "A" });
  });
});

it("finds labels by their printed code", () => {
  const l = laydown();
  const k = db.get("pkgs", db.get("productions", l.productionId)!.outputs[0]!.pieces[0]!.pkgId)!;
  expect(findPkg(db, TENANT, k.code.toLowerCase())?.id).toBe(k.id);
  expect(pkgsAt(db, { itemId: k.itemId, lotId: k.lotId, locationId: "loc_spn_wip" })).toHaveLength(1);
  expect(lotOf("MX-FINE").qty).toBe(l.qty);
});
