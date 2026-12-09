import { Db } from "@/engine/db";
import { addDays, rangeDays } from "@/engine/dates";
import { milli, rupees } from "@/engine/num";
import { TABLES, type Schema } from "@/domain/schema";
import { execute, type AppDb, type Ctx } from "@/domain/core";
import { decideApproval } from "@/domain/approvals";
import { saveMaster } from "@/domain/masters/commands";
import "@/domain/all";
import { postOpening } from "@/domain/org/opening";
import { lockPeriod, readNotices } from "@/domain/org/commands";
import { bootstrap, ENT_APP, ENT_FAB, GO_LIVE, TENANT, TODAY } from "./setup";
import { seedMasters, seedParties } from "./masters";
import { runDay } from "./generate";
import { makeKit, seedDesigns, seedOrders, seedSamples, seedTechPacks, type Events } from "./orders";
import { seedCotton, seedCounts, seedOrderBuying, seedPackages } from "./stock";
import { floorDay, floorMorning } from "./floor";
import { finishDay, finishMorning } from "./finish";
import { supplyDay } from "./supply";
import { planDay, seedTemplates } from "./plan";
import { jobDay } from "./jobwork";

export const ctxFor = (userId: string, day: string, time = "10:00"): Ctx => ({ tenantId: TENANT, userId, today: day, now: `${day}T${time}` });

const L = 100_000;

/** Builds the whole demo world from nothing, using the commands the screens use. */
export function buildWorld(opts: { floor?: boolean } = {}): AppDb {
  const floor = opts.floor ?? true;
  const db = new Db<Schema>(TABLES);
  bootstrap(db);
  const admin = ctxFor("user_admin", GO_LIVE);
  const id = seedMasters(db, admin);
  seedParties(db, admin, id);
  for (const a of db.by("approvals", "status", "pending")) {
    const by = a.roleId === "role_md" ? "user_md" : "user_cfo";
    execute(db, decideApproval, { id: a.id, approve: true, note: "" }, ctxFor(by, GO_LIVE, "16:00"));
  }
  for (const u of db.all("users")) {
    const ids = db.all("notices").filter((n) => n.roleId === u.roleId).map((n) => n.id);
    if (u.active && ids.length) execute(db, readNotices, { ids }, ctxFor(u.id, GO_LIVE, "17:00"));
  }

  /** Splits a control account by party, in crore. */
  const split = (account: string, side: "dr" | "cr", rows: [string, number][]) => rows.map(([code, cr]) => ({ account, partyId: id(code), dr: side === "dr" ? rupees(cr * 100 * L) : 0, cr: side === "cr" ? rupees(cr * 100 * L) : 0 }));
  const line = (code: string, locationId: string, lot: string, qty: number, rate: number) => ({ itemId: id(code), locationId, lot, qty: milli(qty), value: rupees(qty * rate) });
  execute(
    db,
    postOpening,
    {
      entityId: ENT_FAB,
      date: GO_LIVE,
      stock: [
        line("CT-S6", "loc_spn_bale", "S6-2607", 262_000, 162),
        line("CT-MCU5", "loc_spn_bale", "M5-2606", 118_000, 186),
        line("CT-DCH32", "loc_spn_bale", "D32-2605", 34_000, 264),
        line("FB-ORG", "loc_spn_bale", "ORG-2607", 46_000, 196),
        line("FB-MOD", "loc_spn_bale", "MOD-2606", 12_000, 232),
        line("Y-40CW", "loc_wvg_yarn", "26H041", 24_600, 312),
        line("Y-40CF", "loc_wvg_yarn", "26H038", 18_200, 300),
        line("Y-60CW", "loc_wvg_yarn", "26H029", 17_200, 386),
        line("Y-60CF", "loc_wvg_yarn", "26H031", 10_600, 370),
        line("Y-16CD", "loc_wvg_yarn", "26H017", 16_400, 228),
        line("Y-20OE", "loc_wvg_yarn", "26H019", 15_400, 200),
        line("Y-2-80", "loc_wvg_yarn", "26H022", 4_200, 540),
        line("Y-30KH", "loc_knt_yarn", "26H044", 36_000, 274),
        line("Y-20KH", "loc_knt_yarn", "26H043", 22_000, 258),
        line("Y-30OR", "loc_knt_yarn", "26H046", 5_200, 306),
        line("G-POP40", "loc_wvg_grey", "GP40-311", 284_000, 64.5),
        line("G-POP60", "loc_wvg_grey", "GP60-118", 146_000, 86),
        line("G-CAM60", "loc_wvg_grey", "GC60-204", 92_000, 60.5),
        line("G-OXF40", "loc_wvg_grey", "GO40-087", 74_000, 72),
        line("G-TWL16", "loc_wvg_grey", "GT16-160", 88_000, 96),
        line("G-SAT60", "loc_wvg_grey", "GS60-033", 31_000, 164),
        line("K-SJ160", "loc_knt_grey", "KS160-512", 14_200, 318),
        line("K-PQ220", "loc_knt_grey", "KP220-209", 8_400, 308),
        line("K-FL280", "loc_knt_grey", "KF280-071", 5_600, 342),
        line("G-POP40", "loc_prc_grey", "GP40-298", 120_000, 66),
        line("F-POP40-RD", "loc_prc_fin", "FP40-2210", 168_000, 115),
        line("F-POP40-BL", "loc_prc_fin", "FP40-2204", 96_000, 100),
        line("F-POP60-RD", "loc_prc_fin", "FP60-1140", 84_000, 145),
        line("F-CAM60-RP", "loc_prc_fin", "FC60-0820", 62_000, 129),
        line("F-TWL16-VD", "loc_prc_fin", "FT16-0611", 48_000, 174),
        line("F-SAT60-BL", "loc_prc_fin", "FS60-0302", 22_000, 241),
        line("F-SJ160-RD", "loc_prc_fin", "FSJ-0918", 9_600, 459),
        line("F-PQ220-RD", "loc_prc_fin", "FPQ-0455", 5_800, 453),
        line("D-RB222", "loc_prc_dye", "RB-4471", 640, 600),
        line("D-RR195", "loc_prc_dye", "RR-3920", 720, 452),
        line("D-RY145", "loc_prc_dye", "RY-2814", 810, 414),
        line("D-RBK5", "loc_prc_dye", "BK-5512", 1_450, 334),
        line("D-RB19", "loc_prc_dye", "RB19-118", 380, 766),
        line("D-VB1", "loc_prc_dye", "VB-0077", 900, 552),
        line("C-NAOH", "loc_prc_dye", "NA-611", 22_000, 45),
        line("C-H2O2", "loc_prc_dye", "HP-602", 14_500, 37),
        line("C-SODA", "loc_prc_dye", "SA-588", 26_000, 33),
        line("C-GLAUB", "loc_prc_dye", "GS-590", 41_000, 13.5),
        line("C-SOFT", "loc_prc_dye", "SF-210", 6_800, 164),
        line("C-WET", "loc_prc_dye", "WT-140", 5_100, 90),
        line("S-STARCH", "loc_wvg_stores", "MS-090", 18_500, 57),
        line("S-PVA", "loc_wvg_stores", "PV-044", 6_200, 170),
        line("SP-TRV", "loc_spn_stores", "SP-01", 180_000, 0.6),
        line("SP-TAPE", "loc_spn_stores", "SP-02", 1_150, 63),
        line("SP-HEALD", "loc_wvg_stores", "SP-03", 96_000, 1.1),
        line("SP-REED", "loc_wvg_stores", "SP-04", 46, 4_150),
        line("SP-NOZ", "loc_wvg_stores", "SP-05", 380, 850),
        line("P-CONE", "loc_spn_stores", "PC-11", 164_000, 4.1),
      ],
      balances: [
        { account: "fa.plant", dr: rupees(412_00 * L), cr: 0 },
        { account: "fa.building", dr: rupees(96_00 * L), cr: 0 },
        { account: "fa.other", dr: rupees(7_40 * L), cr: 0 },
        { account: "fa.depr", dr: 0, cr: rupees(148_60 * L) },
        ...split("debtors", "dr", [["C-SAHYA", 14.6], ["C-VARUNA", 7.8], ["C-PEARLK", 5.4], ["C-KALINK", 7.6], ["C-HALDEN", 4], ["C-NORDVA", 3.6], ["C-BRIGHT", 6.4], ["C-MAISON", 3.2], ["C-DUNEST", 3.2], ["J-SUNBLE", 2.4]]),
        { account: "incentives", dr: rupees(3_85 * L), cr: 0 },
        { account: "bank.main", dr: rupees(9_46 * L), cr: 0 },
        { account: "bank.fx", dr: rupees(2_18 * L), cr: 0 },
        { account: "cash", dr: rupees(6.4 * L), cr: 0 },
        { account: "gst.input", dr: rupees(4_92 * L), cr: 0 },
        { account: "intercompany", dr: rupees(11_60 * L), cr: 0 },
        ...split("creditors", "cr", [["S-GINLEY", 14.2], ["S-KAPASV", 8.6], ["S-WHITEF", 3.1], ["S-ALPINF", 2.4], ["S-CHROMA", 4.1], ["S-SOLVEN", 3.35], ["S-REEDCO", 1.2], ["J-PADMAW", 2.2], ["J-SUNBLE", 1.4], ["T-KOVAIR", 1.2]]),
        { account: "loan.term", dr: 0, cr: rupees(186_00 * L) },
        { account: "loan.cc", dr: 0, cr: rupees(52_30 * L) },
        { account: "wages.payable", dr: 0, cr: rupees(3_12 * L) },
        { account: "equity.capital", dr: 0, cr: rupees(60_00 * L) },
      ],
    },
    admin,
  );
  execute(
    db,
    postOpening,
    {
      entityId: ENT_APP,
      date: GO_LIVE,
      stock: [
        line("F-POP40-RD", "loc_gmt_fab", "FP40-2188", 64_000, 121),
        line("F-OXF40-RD", "loc_gmt_fab", "FO40-0910", 28_000, 139),
        line("F-SJ160-RD", "loc_gmt_fab", "FSJ-0902", 7_200, 472),
        line("F-PQ220-RD", "loc_gmt_fab", "FPQ-0449", 4_600, 466),
        line("T-BTN18", "loc_gmt_trim", "BT-301", 840_000, 0.41),
        line("T-THR120", "loc_gmt_trim", "TH-120", 3_400, 116),
        line("T-LBLM", "loc_gmt_trim", "LB-090", 210_000, 0.83),
        line("T-LBLC", "loc_gmt_trim", "LC-088", 240_000, 0.31),
        line("T-ZIP7", "loc_gmt_trim", "ZP-019", 38_000, 6.2),
        line("P-CTN5", "loc_gmt_trim", "CT-210", 9_200, 66),
        line("P-POLY", "loc_gmt_trim", "PL-310", 260_000, 1.85),
        line("ST-1042", "loc_gmt_pack", "PK-1042-07", 24_600, 498),
        line("ST-1058", "loc_gmt_pack", "PK-1058-07", 11_400, 571),
        line("ST-2011", "loc_gmt_pack", "PK-2011-07", 38_200, 231),
        line("ST-2024", "loc_gmt_pack", "PK-2024-07", 16_800, 354),
        line("ST-3007", "loc_gmt_pack", "PK-3007-07", 7_900, 630),
      ],
      balances: [
        { account: "fa.plant", dr: rupees(38_50 * L), cr: 0 },
        { account: "fa.depr", dr: 0, cr: rupees(9_80 * L) },
        ...split("debtors", "dr", [["C-HALDEN", 8.4], ["C-NORDVA", 6.9], ["C-BRIGHT", 10.2], ["C-MAISON", 5.6], ["C-DUNEST", 1.6], ["C-VARUNA", 1.4]]),
        { account: "incentives", dr: rupees(2_64 * L), cr: 0 },
        { account: "bank.main", dr: rupees(3_22 * L), cr: 0 },
        { account: "bank.fx", dr: rupees(4_75 * L), cr: 0 },
        { account: "cash", dr: rupees(2.1 * L), cr: 0 },
        { account: "gst.input", dr: rupees(1_86 * L), cr: 0 },
        ...split("creditors", "cr", [["S-BUTTON", 3.2], ["S-CARTON", 2.1], ["J-THREAD", 1.3], ["J-CLEARW", 1.55], ["T-PORTWY", 0.8]]),
        { account: "intercompany", dr: 0, cr: rupees(11_60 * L) },
        { account: "loan.pc", dr: 0, cr: rupees(22_40 * L) },
        { account: "wages.payable", dr: 0, cr: rupees(2_48 * L) },
        { account: "equity.capital", dr: 0, cr: rupees(15_00 * L) },
      ],
    },
    admin,
  );

  // What people did, by day. Orders, buying and stock all run through the commands the screens use.
  const events: Events = new Map();
  const kit = makeKit(db, id, events);
  seedDesigns(kit);
  seedPackages(kit);
  const orders = seedOrders(kit);
  seedTechPacks(kit);
  seedSamples(kit, orders);
  seedCotton(kit);
  seedOrderBuying(kit, orders);
  seedCounts(kit);
  seedTemplates(db, GO_LIVE);

  // 121 days of production. Yesterday's last knitting shift has not been reported yet.
  const yesterday = addDays(TODAY, -1);
  for (const day of rangeDays(addDays(GO_LIVE, 2), yesterday)) {
    for (const f of events.get(day) ?? []) f(day);
    planDay(db, day);
    jobDay(db, day, { auto: true });
    if (day >= addDays(GO_LIVE, 3)) runDay(db, day, { today: TODAY, skip: day === yesterday ? (dept, shift) => dept === "knitting" && shift === "C" : undefined });
    if (floor) floorDay(db, day, { auto: true, unreported: day === yesterday ? "C" : undefined });
    if (floor) finishDay(db, day, { auto: true });
    supplyDay(db, day, { auto: true });
  }
  for (const f of events.get(TODAY) ?? []) f(TODAY);
  planDay(db, TODAY);
  jobDay(db, TODAY, { auto: true, upTo: "10:30" });
  if (floor) floorMorning(db, TODAY);
  if (floor) finishMorning(db, TODAY);

  // Two parties waiting for a decision, so the approvals inbox has real work in it.
  const party = (userId: string, time: string, values: Record<string, unknown>) =>
    execute(db, saveMaster, { master: "parties", id: "", values: { gstin: "", pan: "", email: "", ...values } }, ctxFor(userId, yesterday, time));
  party("user_merch", "15:40", {
    code: "C-TERRAN", name: "Terranova Kids BV", kinds: ["customer"], city: "Rotterdam", state: "South Holland", stateCode: "96", country: "Netherlands",
    currency: "EUR", contact: "Sanne de Wit", payTermId: id("LC60"), creditLimit: rupees(640 * L),
  });
  party("user_purchase", "17:05", {
    code: "S-INDIGO", name: "Neelgiri Natural Dyes", kinds: ["supplier"], city: "Puducherry", state: "Puducherry", stateCode: "34", country: "India",
    currency: "INR", contact: "Arul Das", payTermId: id("N30"), creditLimit: 0,
  });

  // Everyone has seen what came in before this morning.
  for (const u of db.all("users")) {
    const ids = db.all("notices").filter((n) => n.roleId === u.roleId && n.at < `${yesterday}T12:00` && !n.approvalId && !n.readBy.includes(u.id)).map((n) => n.id);
    if (u.active && ids.length) execute(db, readNotices, { ids }, ctxFor(u.id, TODAY, "08:30"));
  }

  const cfo = ctxFor("user_cfo", TODAY, "09:10");
  for (const entityId of [ENT_FAB, ENT_APP]) for (const month of ["2026-08", "2026-09", "2026-10"]) execute(db, lockPeriod, { entityId, month }, cfo);
  return db;
}
