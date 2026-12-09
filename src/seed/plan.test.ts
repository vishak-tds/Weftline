import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { addDays, diffDays } from "@/engine/dates";
import { MILLI, mulDiv, perUnit, wholeUp } from "@/engine/num";
import { execute, type AppDb } from "@/domain/core";
import { accountByKey, balance } from "@/domain/ledgers/gl";
import { OWN } from "@/domain/ledgers/stock";
import { placeFor } from "@/domain/org/places";
import { oldestFirst } from "@/domain/production/post";
import { explode, flatten, makerOf, nextLevel } from "@/domain/textile/bom";
import * as calc from "@/domain/textile/calc";
import { materialPlan } from "@/domain/planning/mrp";
import { loadOf, weeklyLoad } from "@/domain/planning/capacity";
import { planFor, plansOf } from "@/domain/planning/tna";
import { planOrder, replanTask } from "@/domain/planning/commands";
import { billJob, closeJob, createJob, receiveJob, returnJob, sendJob, takeIn, workJob } from "@/domain/jobwork/commands";
import { itc04Period, itc04Rows, jobView, jobsOf, partyStock, previousPeriod } from "@/domain/jobwork/queries";
import { costLines, totalOf } from "@/domain/costing/calc";
import { makingTotal, orderCost, profitsOf, stockValuation } from "@/domain/costing/queries";
import { DEPT_KINDS } from "@/domain/planning/tna";
import { planAlerts } from "@/domain/planning/alerts";
import { SCREENS, AREAS } from "@/config/screens";
import { hasIcon } from "@/ui/icon";
import { buildWorld, ctxFor } from "./world";
import { planDay } from "./plan";
import { jobDay } from "./jobwork";
import { checkBooks } from "./check";
import { TENANT, TODAY } from "./setup";

const at = (userId: string, time = "11:30") => ctxFor(userId, TODAY, time);
const itemOf = (db: AppDb, code: string) => db.all("items").find((i) => i.code === code && i.tenantId === TENANT)!;
const partyOf = (db: AppDb, code: string) => db.all("parties").find((p) => p.code === code && p.tenantId === TENANT)!;
const orderOf = (db: AppDb, number: string) => db.all("salesOrders").find((o) => o.number === number)!;
const fails = (db: AppDb, f: () => unknown, message: string | RegExp) => {
  const before = JSON.stringify(db.dump());
  expect(f).toThrow(message);
  expect(JSON.stringify(db.dump())).toBe(before);
};

/* ---------- worked by hand ---------- */
describe("cost sheets, worked by hand", () => {
  it("costs a kilo of yarn", () => {
    // Cotton ₹160 at 85% realisation is ₹188.24; power 3.5 units at ₹7.50 is ₹26.25; less ₹6 of waste sold.
    const lines = costLines("yarn", { cottonRate: 16_000, realisationBp: 8_500, wasteCredit: 600, units: 3_500, unitRate: 750, wages: 1_200, stores: 400, packing: 300, overhead: 600 });
    expect(lines.find((l) => l.label === "Cotton")!.amount).toBe(18_824);
    expect(lines.find((l) => l.label === "Power")!.amount).toBe(2_625);
    expect(totalOf(lines)).toBe(23_349);
  });
  it("costs a metre of grey cloth", () => {
    // 60.5 g of warp and 45 g of weft, each plus 4% waste; 104 picks at 15 paise; ₹2.50 sizing and ₹3 overheads.
    const lines = costLines("fabric", { warpGpm: 60_500, weftGpm: 45_000, warpRate: 38_000, weftRate: 36_000, wasteBp: 400, ppi: 104, pickRate: 1_500, sizing: 250, processLossBp: 0, process: 0, overhead: 300 });
    expect(lines.map((l) => l.amount)).toEqual([2_391, 1_685, 1_560, 250, 300]);
    expect(totalOf(lines)).toBe(6_186);
  });
  it("costs a shirt, with the charges on the price", () => {
    // 1.68 m plus 3% is 1.730 m at ₹136; 23.8 minutes at ₹2.12 and 60% efficiency is ₹84.10.
    const x = { consumption: 1_680, fabricRate: 13_600, wastageBp: 300, trims: 2_307, smv: 2_380, cpm: 212, effBp: 6_000, washing: 0, packing: 600, overheadBp: 600, commissionBp: 250, financeBp: 150 };
    const lines = costLines("garment", x, 71_243);
    expect(lines.find((l) => l.label === "Fabric")!.amount).toBe(23_528);
    expect(lines.find((l) => l.label === "Cut and make")!.amount).toBe(8_410);
    expect(lines.find((l) => l.label === "Overheads")!.amount).toBe(2_091);
    expect(totalOf(lines)).toBe(39_786);
  });
  it("rounds counted goods up to whole ones and names units in a sentence", () => {
    expect(wholeUp(11_469_280, "pcs")).toBe(11_470_000);
    expect(wholeUp(1_500, "kg")).toBe(1_500);
    expect(wholeUp(3_000, "cone")).toBe(3_000);
    expect([perUnit("pcs"), perUnit("m"), perUnit("kg"), perUnit()]).toEqual(["a piece", "a metre", "a kg", "a unit"]);
  });
  it("gives the half-year an ITC-04 covers and its due date", () => {
    expect(itc04Period("2026-12-03")).toMatchObject({ from: "2026-10-01", to: "2027-03-31", due: "2027-04-25" });
    expect(itc04Period("2026-05-10")).toMatchObject({ from: "2026-04-01", to: "2026-09-30", due: "2026-10-25" });
    expect(previousPeriod("2026-12-03")).toMatchObject({ from: "2026-04-01", to: "2026-09-30" });
    expect(itc04Period("2027-02-01").from).toBe("2026-10-01");
  });
});

/* ---------- the seeded world, read only ---------- */
describe("planning on the seeded world", () => {
  let db: AppDb;
  beforeAll(() => {
    db = buildWorld();
  });
  it("explodes cloth to yarn by the warp and weft weights", () => {
    const grey = itemOf(db, "G-POP60");
    const n = (k: string) => Number(grey.attrs[k] ?? 0);
    const s = { warpNe: n("warpNe"), weftNe: n("weftNe"), epi: n("epi"), ppi: n("ppi"), widthIn: n("widthIn"), warpCrimp: n("warpCrimp"), weftCrimp: n("weftCrimp") };
    const need = nextLevel(db, TENANT, grey, 1_000 * MILLI);
    expect(need.map((x) => db.get("items", x.itemId)!.code)).toEqual(["Y-60CW", "Y-60CF"]);
    // 1,000 m at the grams a metre the weave works out to, plus 4% waste.
    expect(need[0]!.qty).toBe(Math.round(Math.round(1_000 * MILLI * calc.warpGramsPerMetre(s) / 1000) * 1.04));
    expect(need[1]!.qty).toBe(Math.round(Math.round(1_000 * MILLI * calc.weftGramsPerMetre(s) / 1000) * 1.04));
    const tree = flatten(explode(db, TENANT, grey, 1_000 * MILLI));
    expect(tree.map((t) => db.get("items", t.itemId)!.kind)).toEqual(expect.arrayContaining(["grey", "yarn", "mixing", "cotton"]));
    for (const t of tree) expect(t.maker).toBe(makerOf(db.get("items", t.itemId)!));
  });
  it("nets every need against stock, open orders and making, in whole pieces", () => {
    const rows = materialPlan(db, TENANT, TODAY);
    expect(rows.length).toBeGreaterThan(5);
    expect(rows.some((r) => r.toBuy > 0)).toBe(true);
    for (const r of rows) {
      expect(r.fromStock + r.onOrder + r.toMake + r.toBuy, r.item.code).toBe(r.gross);
      expect(r.maker ? r.toBuy + r.onOrder : r.toMake, r.item.code).toBe(0);
      expect(r.orders.reduce((a, o) => a + o.qty, 0), r.item.code).toBe(r.toMake + r.toBuy);
      if (["pcs", "cone", "doz", "set", "box"].includes(r.item.uom)) for (const q of [r.gross, r.toBuy, r.toMake, r.onOrder]) expect(q % MILLI, r.item.code).toBe(0);
    }
  });
  it("loads no department with more than the material plan says is left to make", () => {
    const views = undefined;
    const mrp = materialPlan(db, TENANT, TODAY);
    const { depts, cap } = weeklyLoad(db, TENANT, TODAY, 52, views, mrp);
    for (const [dept, weeks] of Object.entries(depts) as [keyof typeof depts, (typeof depts)[keyof typeof depts]][]) {
      const loaded = weeks.reduce((a, w) => a + w.load, 0);
      const left = mrp.filter((r) => r.maker === dept).reduce((a, r) => a + loadOf(dept, r.item, r.toMake), 0);
      // Each day's share is rounded, so allow a unit for each stage day.
      expect(loaded, dept).toBeLessThanOrEqual(left + 400 * MILLI);
      for (const w of weeks) expect(w.load).toBeGreaterThanOrEqual(0);
    }
    expect(cap.weaving.perDay).toBeGreaterThan(0);
    expect(cap.garments.perDay).toBeGreaterThan(0);
  });
  it("ticks off material the order took from stock when it was planned", () => {
    const covered = plansOf(db, TENANT).flatMap((p) => p.tasks.filter((t) => t.note === "Covered from stock when planned.").map((t) => ({ p, t })));
    expect(covered.length).toBeGreaterThan(0);
    const dept = { yarn: ["spinning"], grey: ["weaving", "knitting"], fabric: ["processing"] } as Record<string, string[]>;
    for (const { p, t } of covered) expect(p.stages.some((s) => dept[t.event]?.includes(s.dept)), t.event).toBe(false);
  });
  it("tells the two replanned stories", () => {
    const three = planFor(db, orderOf(db, "SO/26-27/00003").id)!;
    expect(three.replans.length).toBe(3);
    const nine = planFor(db, orderOf(db, "SO/26-27/00009").id)!;
    const moved = nine.replans.at(-1)!;
    expect(diffDays(moved.now, moved.was)).toBe(7);
    const ship = nine.tasks.find((t) => t.event === "ship")!;
    expect(ship.planned > orderOf(db, "SO/26-27/00009").shipDate).toBe(true);
  });
  it("runs a planning day and a job work day again without changing anything", () => {
    const before = JSON.stringify(db.dump());
    planDay(db, TODAY);
    planDay(db, "2026-12-01");
    jobDay(db, TODAY, { auto: true, upTo: "10:30" });
    jobDay(db, "2026-11-02", { auto: true });
    jobDay(db, "2026-11-21", { auto: true });
    expect(JSON.stringify(db.dump())).toBe(before);
  });
});

describe("job work and costing on the seeded world", () => {
  let db: AppDb;
  beforeAll(() => {
    db = buildWorld();
  });
  const job = (number: string) => jobView(db, db.all("jobOrders").find((j) => j.number === number)!, TODAY);
  it("closes the fine poplin round trip with the shortage recovered on the bill", () => {
    const v = job("JWO/26-27/0001");
    expect(v.state).toBe("closed");
    expect(v.left).toBe(0);
    expect(v.shortKg).toBeGreaterThan(0);
    expect(v.bills).toHaveLength(1);
    expect(v.bills[0]!.recovery).toBe(v.shortValue);
    expect(v.bills[0]!.net).toBe(v.charges - v.shortValue);
  });
  it("keeps yarn at the job worker in our books and a party's goods out of them", () => {
    const stock = partyStock(db, TENANT, TODAY);
    const out = stock.filter((s) => s.way === "out");
    expect(out.reduce((a, s) => a + s.qty, 0)).toBe(job("JWO/26-27/0003").left);
    for (const s of out) expect(s.value).toBeGreaterThan(0);
    for (const s of stock.filter((x) => x.way === "in")) expect(s.value).toBe(0);
    for (const b of db.all("stockBals")) if (b.ownerId !== OWN) expect(b.value).toBe(0);
    expect(jobsOf(db, TENANT, TODAY).find((j) => j.job.number === "JWO/26-27/0002")!.left).toBe(1_000 * MILLI);
  });
  it("reads ITC-04 from the challans, each return tied to the challan it went out on", () => {
    const p = itc04Period(TODAY);
    const rows = itc04Rows(db, TENANT, p.from, p.to);
    const sent = rows.filter((r) => r.table === "4");
    const back = rows.filter((r) => r.table === "5A");
    expect(sent.length).toBe(db.all("jobMoves").filter((m) => m.kind === "send" && m.date >= p.from && m.date <= p.to).length);
    for (const r of back) {
      const first = sent.find((s) => s.challan === r.original);
      expect(first, r.original).toBeDefined();
      expect(back.filter((b) => b.original === r.original).reduce((a, b) => a + b.qty, 0)).toBeLessThanOrEqual(first!.qty);
    }
    // Parties' goods taken in for work are not ours to report.
    expect(rows.some((r) => r.party?.code === "J-SUNBLE")).toBe(false);
  });
  it("adds up every order's cost both ways, and ties making and finished goods to the ledgers", () => {
    const orders = db.all("salesOrders").filter((o) => o.status === "confirmed");
    let checked = 0;
    for (const o of orders) {
      const c = orderCost(db, o);
      if (!c.prods.length) continue;
      checked++;
      expect(c.material + makingTotal(c), o.number).toBe(c.finished + c.wip + c.waste + c.loss);
      // Every rupee of making is a credit on the entries' vouchers: absorbed for our own floors, goods received not invoiced for job work.
      const keys = new Set([accountByKey(db, TENANT, "exp.absorbed").id, accountByKey(db, TENANT, "grni").id]);
      const credited = c.prods.flatMap((p) => db.by("vouchers", "ref", `production|${p.id}`)).flatMap((v) => v.lines).filter((l) => keys.has(l.accountId)).reduce((a, l) => a + l.cr - l.dr, 0);
      expect(credited, o.number).toBe(makingTotal(c));
      // The finished goods are worth what the stock ledger says they came in at.
      const sold = new Set(o.lines.map((l) => l.itemId));
      const intoStock = c.prods
        .filter((p) => p.outputs.some((x) => sold.has(x.itemId)))
        .flatMap((p) => db.by("stockMoves", "doc", `production|${p.id}`).filter((m) => m.qty > 0 && sold.has(m.itemId) && DEPT_KINDS[makerOf(db.get("items", m.itemId)!) || "garments"].includes(p.kind)))
        .reduce((a, m) => a + m.value, 0);
      expect(intoStock, o.number).toBe(c.finished);
      expect(c.finishedMaking).toBeLessThanOrEqual(c.finished);
    }
    expect(checked).toBeGreaterThan(5);
  });
  it("estimates profit from the floor cost and keeps the plan beside it", () => {
    const all = profitsOf(db, TENANT);
    expect(all.length).toBeGreaterThan(10);
    for (const p of all) {
      const rest = Math.max(p.cost.wip, mulDiv(Math.max(0, p.qty - p.cost.finishedQty), p.planFloorUnit, 1000));
      expect(p.profit, p.order.number).toBe(p.sales - p.cost.finished - p.cost.loss - rest - p.overheads - p.commission);
      expect(p.planProfit, p.order.number).toBe(p.sales - p.planCost - p.commission);
      expect(p.overheads, p.order.number).toBeGreaterThanOrEqual(0);
    }
  });
  it("values stock at exactly what the books hold, party goods counted apart", () => {
    const v = stockValuation(db, TENANT);
    for (const r of v.rows) expect(r.value, r.account).toBe(r.books);
    expect(v.party.items).toBeGreaterThan(0);
  });
});

/* ---------- commands ---------- */
describe("a job-work round trip, through commands", () => {
  let db: AppDb;
  beforeEach(() => {
    db = buildWorld();
  });
  it("sends yarn out, takes cloth back short, books the bill with the recovery and closes", () => {
    const weave = at("user_weave");
    const cfo = at("user_cfo", "12:00");
    const warp = itemOf(db, "Y-40CW");
    const store = placeFor(db, "unit_wvg", "yarn");
    const lot = oldestFirst(db, warp.id, store.id, "").find((l) => l.free >= 100 * MILLI)!;
    expect(lot).toBeDefined();
    const yarnAcc = accountByKey(db, TENANT, "inv.yarn").id;
    const grniAcc = accountByKey(db, TENANT, "grni").id;
    const yarnBefore = balance(db, yarnAcc);
    const grniBefore = balance(db, grniAcc);
    const j = execute(db, createJob, { date: TODAY, way: "out", unitId: "unit_wvg", partyId: partyOf(db, "J-PADMAW").id, process: "Weaving", sendItemId: warp.id, getItemId: itemOf(db, "G-POP40").id, qty: 100 * MILLI, rate: 600, lossBp: 300, dueOn: addDays(TODAY, 14), orderId: "", partyRef: "", note: "" }, weave).out;
    fails(db, () => execute(db, sendJob, { jobId: j.id, date: TODAY, itemId: warp.id, fromId: store.id, lotId: lot.lotId, qty: lot.free + MILLI, pkgIds: [], vehicle: "", note: "" }, weave), /Not enough|held for other orders/);
    execute(db, sendJob, { jobId: j.id, date: TODAY, itemId: warp.id, fromId: store.id, lotId: lot.lotId, qty: 100 * MILLI, pkgIds: [], vehicle: "TN 39 AB 1234", note: "" }, weave);
    // Sent goods stay ours, at the same value, only somewhere else.
    expect(balance(db, yarnAcc)).toBe(yarnBefore);
    expect(jobView(db, db.get("jobOrders", j.id)!, TODAY).left).toBe(100 * MILLI);
    const used = [{ itemId: warp.id, lotId: lot.lotId, qty: 100 * MILLI }];
    fails(db, () => execute(db, receiveJob, { jobId: j.id, date: TODAY, used, lot: "T-1", qty: 900 * MILLI, kg: 101 * MILLI, pieces: 9, partyRef: "", note: "" }, weave), "More came back than was used");
    execute(db, receiveJob, { jobId: j.id, date: TODAY, used, lot: "T-1", qty: 900 * MILLI, kg: 95 * MILLI, pieces: 9, partyRef: "PWW/DC/1", note: "" }, weave);
    const v = jobView(db, db.get("jobOrders", j.id)!, TODAY);
    // 5 kg lost against 3 kg allowed: 2 kg short, at our cost.
    expect(v.shortKg).toBe(2 * MILLI);
    expect(v.shortValue).toBeGreaterThan(0);
    expect(v.charges).toBe(900 * 600);
    expect(balance(db, grniAcc)).toBe(grniBefore - v.charges);
    fails(db, () => execute(db, closeJob, { jobId: j.id, cancel: false }, weave), "not billed yet");
    fails(db, () => execute(db, billJob, { jobId: j.id, date: TODAY, moveIds: v.unbilled.map((m) => m.id), recovery: v.shortValue, partyRef: "" }, cfo), "bill number");
    const bill = execute(db, billJob, { jobId: j.id, date: TODAY, moveIds: v.unbilled.map((m) => m.id), recovery: v.shortValue, partyRef: "PWW/B/1" }, cfo).out;
    expect(bill.net).toBe(v.charges - v.shortValue);
    expect(balance(db, grniAcc)).toBe(grniBefore);
    execute(db, closeJob, { jobId: j.id, cancel: false }, weave);
    expect(db.get("jobOrders", j.id)!.status).toBe("closed");
    checkBooks(db);
  });
  it("counts a party's goods in, works and returns them without ever valuing them", () => {
    const knit = at("user_knit");
    const yarnAcc = accountByKey(db, TENANT, "inv.yarn").id;
    const before = balance(db, yarnAcc);
    const party = partyOf(db, "J-SUNBLE");
    const j = execute(db, createJob, { date: TODAY, way: "in", unitId: "unit_knt", partyId: party.id, process: "Knitting", sendItemId: itemOf(db, "Y-30KH").id, getItemId: itemOf(db, "K-SJ160").id, qty: 200 * MILLI, rate: 1_400, lossBp: 200, dueOn: addDays(TODAY, 10), orderId: "", partyRef: "", note: "" }, knit).out;
    execute(db, takeIn, { jobId: j.id, date: TODAY, lot: "SB-T-1", qty: 200 * MILLI, pieces: 4, partyRef: "SB/1", vehicle: "", note: "" }, knit);
    const theirs = db.all("stockBals").filter((b) => b.ownerId === party.id && b.qty > 0);
    expect(theirs.length).toBeGreaterThan(0);
    for (const b of theirs) expect(b.value).toBe(0);
    expect(balance(db, yarnAcc)).toBe(before);
    const lotId = db.all("lots").find((l) => l.code === "SB-T-1")!.id;
    execute(db, workJob, { jobId: j.id, date: TODAY, shift: "A", used: [{ lotId, qty: 200 * MILLI }], lot: "SB-K-1", qty: 196 * MILLI, kg: 196 * MILLI, pieces: 10, note: "" }, knit);
    const made = db.all("lots").find((l) => l.code === "SB-K-1")!.id;
    expect(db.all("stockBals").filter((b) => b.lotId === made).every((b) => b.ownerId === party.id && b.value === 0)).toBe(true);
    execute(db, returnJob, { jobId: j.id, date: TODAY, lotId: made, qty: 196 * MILLI, pkgIds: [], vehicle: "", note: "" }, knit);
    expect(jobView(db, db.get("jobOrders", j.id)!, TODAY).returned).toBe(196 * MILLI);
    expect(stockValuation(db, TENANT).rows.every((r) => r.value === r.books)).toBe(true);
    checkBooks(db);
  });
});

describe("replanning, through commands", () => {
  let db: AppDb;
  beforeEach(() => {
    db = buildWorld();
  });
  it("passes a delay down the line, keeps the first plan, and asks why", () => {
    const merch = at("user_merch");
    const plan = planFor(db, orderOf(db, "SO/26-27/00022").id)!;
    const task = plan.tasks.find((t) => !t.done && t.event !== "confirm" && plan.tasks.some((x) => !x.done && x.planned > t.planned))!;
    expect(task).toBeDefined();
    fails(db, () => execute(db, replanTask, { planId: plan.id, taskId: task.id, date: addDays(task.planned, 5), carry: true, reason: "" }, merch), "why it moves");
    execute(db, replanTask, { planId: plan.id, taskId: task.id, date: addDays(task.planned, 5), carry: true, reason: "Lab dip resubmitted." }, merch);
    const after = db.get("orderPlans", plan.id)!;
    for (const t of plan.tasks) {
      const now = after.tasks.find((x) => x.id === t.id)!;
      if (t.id === task.id || (!t.done && t.event !== "confirm" && t.planned > task.planned)) expect(now.planned, t.name).toBe(addDays(t.planned, 5));
      else expect(now.planned, t.name).toBe(t.planned);
      expect(now.original).toBe(t.original);
    }
    expect(after.replans.at(-1)).toMatchObject({ was: task.planned, now: addDays(task.planned, 5), reason: "Lab dip resubmitted." });
    fails(db, () => execute(db, planOrder, { orderId: plan.orderId, templateId: plan.templateId }, merch), "already has a plan");
  });
});

describe("plan alerts", () => {
  it("flags the late order first, and only for people who may see planning or job work", () => {
    const db = buildWorld();
    const all = planAlerts(db, TENANT, TODAY, { planning: true, jobwork: true });
    const so9 = db.all("salesOrders").find((o) => o.tenantId === TENANT && o.number.endsWith("00009"))!;
    expect(all[0]?.tone).toBe("bad");
    expect(all.some((a) => a.tone === "bad" && a.title.startsWith(so9.number) && /after its ship date/.test(a.title))).toBe(true);
    expect(new Set(all.map((a) => a.id)).size).toBe(all.length);
    for (const a of all) expect(a.href).toMatch(/^\/(planning|jobwork)\//);
    expect(planAlerts(db, TENANT, TODAY, { planning: false, jobwork: false })).toEqual([]);
    expect(planAlerts(db, TENANT, TODAY, { planning: false, jobwork: true }).every((a) => a.href.startsWith("/jobwork/"))).toBe(true);
  });
});

describe("navigation", () => {
  it("has an icon for every area and screen", () => {
    for (const a of AREAS) expect(hasIcon(a.icon), a.id).toBe(true);
    for (const s of SCREENS) expect(hasIcon(s.icon), s.id).toBe(true);
  });
});
