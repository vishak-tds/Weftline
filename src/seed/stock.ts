import { addDays, type Day } from "@/engine/dates";
import { milli, rupees } from "@/engine/num";
import { execute } from "@/domain/core";
import { decideApproval } from "@/domain/approvals";
import { importPkgs, packLoose, raiseGatePass, reserveStock, returnGatePass, saveCount, sendTransfer, startCount, submitCount } from "@/domain/inventory/commands";
import { callOff, raiseIndent, raisePo, raiseRfq, saveContract } from "@/domain/procurement/commands";
import type { SalesOrder } from "@/domain/schema";
import type { Kit } from "./orders";
import { arrive } from "./supply";
import { TODAY } from "./setup";

type Attrs = Record<string, string | number>;

/* ---------- cotton ---------- */
export function seedCotton(k: Kit): void {
  const { db, id, on, as } = k;
  const contract = (
    day: Day, supplier: string, item: string, station: string, bales: number, candy: number,
    spec: { staple: number; micMin: number; micMax: number; strength: number; trash: number; moisture: number },
    deliveries: [string, number][], term: string, calls: [Day, number, number][], waits = false,
  ) => {
    let cid = "";
    on(day, (d) => {
      cid = execute(
        db,
        saveContract,
        { unitId: "unit_spn", partyId: id(supplier), itemId: id(item), station, cropYear: "2025-26", bales, qty: milli(bales * 170), candyRate: rupees(candy), spec, deliveries: deliveries.map(([month, n]) => ({ month, bales: n })), payTermId: id(term) },
        as("user_purchase", d, "10:15"),
      ).out.id;
      if (waits) return;
      for (const a of db.by("approvals", "doc", `contract|${cid}`)) execute(db, decideApproval, { id: a.id, approve: true, note: "" }, as("user_md", d, "17:30"));
    });
    for (const [d, n, lead] of calls) on(d, (x) => execute(db, callOff, { contractId: cid, bales: n, dueOn: addDays(x, lead), freight: rupees(n * 165) }, as("user_purchase", x, "10:40")));
  };
  const s6 = { staple: 28.5, micMin: 3.8, micMax: 4.5, strength: 28, trash: 3.5, moisture: 8.5 };
  contract("2026-08-10", "S-GINLEY", "CT-S6", "Rajkot", 1_200, 57_600, s6, [["2026-09", 300], ["2026-10", 400], ["2026-11", 300], ["2026-12", 200]], "N15", [["2026-09-01", 100, 6], ["2026-09-10", 100, 6], ["2026-09-21", 100, 6], ["2026-10-01", 100, 6], ["2026-10-12", 100, 6], ["2026-10-20", 100, 6], ["2026-10-29", 100, 6], ["2026-11-11", 100, 6], ["2026-11-20", 100, 6], ["2026-12-02", 100, 2]]);
  contract("2026-09-02", "S-KAPASV", "CT-MCU5", "Guntur", 500, 66_800, { staple: 31.5, micMin: 3.4, micMax: 4, strength: 30, trash: 3.2, moisture: 8.5 }, [["2026-09", 100], ["2026-10", 200], ["2026-11", 200]], "ADV", [["2026-09-12", 100, 8], ["2026-10-08", 100, 8], ["2026-11-06", 100, 8]]);
  contract("2026-10-08", "S-WHITEF", "FB-ORG", "Indore", 300, 70_400, { staple: 28.5, micMin: 3.7, micMax: 4.4, strength: 28, trash: 3.4, moisture: 8.5 }, [["2026-10", 100], ["2026-11", 100], ["2026-12", 100]], "N15", [["2026-10-16", 100, 7], ["2026-11-17", 100, 7]]);
  contract("2026-11-10", "S-KAPASV", "CT-J34", "Bathinda", 400, 54_200, { staple: 26.5, micMin: 4, micMax: 4.8, strength: 26, trash: 4.2, moisture: 8.5 }, [["2026-11", 100], ["2026-12", 200], ["2027-01", 100]], "ADV", [["2026-11-18", 100, 10], ["2026-11-30", 100, 9]]);
  contract("2026-12-01", "S-GINLEY", "CT-DCH32", "Rajkot", 200, 95_200, { staple: 34.5, micMin: 3, micMax: 3.6, strength: 33, trash: 3.4, moisture: 8.5 }, [["2026-12", 100], ["2027-01", 100]], "N15", [], true);
}

/* ---------- buying against orders ---------- */
export function seedOrderBuying(k: Kit, orders: Map<string, () => SalesOrder>): void {
  const { db, id, on, as } = k;
  const trims = (day: Day, po: string, pcs: number, needBy: Day, buyOn?: Day) => {
    let ind = "";
    const rows: [string, number][] = [["T-BTN18", 11.2], ["T-FUSE", 0.188], ["T-LBLM", 1.02], ["T-LBLC", 1.02], ["T-TAG", 1.02], ["P-POLY", 1.02], ["P-CTN5", 0.051]];
    on(day, (d) => {
      ind = execute(db, raiseIndent, { unitId: "unit_gmt", orderId: orders.get(po)!().id, needBy, reason: `Trims and packing for ${po}`, lines: rows.map(([c, n]) => ({ itemId: id(c), qty: Math.ceil((pcs * n) / 10) * 10_000, note: "" })) }, as("user_garment", d, "10:05")).out.id;
    });
    if (!buyOn) return;
    on(buyOn, (d) => {
      const doc = db.get("indents", ind)!;
      const buy = (supplier: string, codes: string[], lead: number) =>
        execute(
          db,
          raisePo,
          { unitId: "unit_gmt", partyId: id(supplier), payTermId: id("N30"), dueOn: addDays(d, lead), freight: 0, orderId: orders.get(po)!().id, note: "", lines: doc.lines.filter((l) => codes.includes(db.get("items", l.itemId)!.code)).map((l) => ({ itemId: l.itemId, qty: l.qty, rate: db.get("items", l.itemId)!.stdRate, indentId: ind, indentLineId: l.id })) },
          as("user_purchase", d, "11:50"),
        );
      buy("S-BUTTON", ["T-BTN18", "T-LBLM", "T-LBLC"], 18);
      buy("S-ZARIVA", ["T-FUSE", "T-TAG"], 12);
      buy("S-CARTON", ["P-POLY", "P-CTN5"], 24);
    });
  };
  trims("2026-10-02", "BW-27-10442", 24_000, "2026-11-20", "2026-10-05");
  trims("2026-11-16", "HR-448301", 18_000, "2026-12-18", "2026-11-19");
  trims("2026-12-01", "BW-27-10588", 20_400, "2027-01-08");

  // Three offers are in and nobody has been chosen yet.
  on("2026-11-28", (d) =>
    execute(
      db,
      raiseRfq,
      { unitId: "unit_prc", replyBy: "2026-12-01", supplierIds: ["S-CHROMA", "S-SOLVEN", "S-VARNIK"].map(id), lines: [["D-RB222", 350], ["D-RR195", 300], ["D-RBK5", 600], ["D-RO122", 120]].map(([c, n]) => ({ itemId: id(String(c)), qty: milli(Number(n)), indentId: "", indentLineId: "" })) },
      as("user_purchase", d, "12:40"),
    ),
  );

  const hold = (day: Day, po: string, item: string, lot: string, locationId: string, qty: number) =>
    on(day, (d) => execute(db, reserveStock, { orderId: orders.get(po)!().id, itemId: id(item), lotId: lotOf(k, item, lot), locationId, qty: milli(qty) }, as("user_stores", d, "16:30")));
  hold("2026-10-27", "BW-27-10442", "F-POP40-RD", "FP40-2188", "loc_gmt_fab", 38_000);
  hold("2026-11-17", "HR-448301", "F-POP40-RD", "FP40-2188", "loc_gmt_fab", 22_000);
  hold("2026-09-01", "SS/PO/2291", "G-POP40", "GP40-298", "loc_prc_grey", 49_400);
  hold("2026-09-07", "KH-7714", "F-SAT60-BL", "FS60-0302", "loc_prc_fin", 18_000);
  hold("2026-09-21", "BW-27-10398", "F-PQ220-RD", "FPQ-0449", "loc_gmt_fab", 4_200);
  hold("2026-10-12", "SS/PO/2340", "Y-60CW", "26H029", "loc_wvg_yarn", 4_800);
}
const lotOf = (k: Kit, item: string, code: string): string => k.db.by("lots", "item", k.id(item)).find((l) => l.code === code)!.id;

/* ---------- counts and gate passes ---------- */
export function seedCounts(k: Kit): void {
  const { db, id, on, as } = k;
  /** `off` is the counted difference in whole units per item code. */
  const count = (day: Day, locationId: string, off: Record<string, number>, reason: string, stop?: "counting") =>
    on(day, (d) => {
      const c = execute(db, startCount, { date: d, locationId }, as("user_stores", d, "09:05")).out;
      const seen = new Set<string>();
      const lines = c.lines.map((l, n) => {
        const code = db.get("items", l.itemId)!.code;
        const diff = seen.has(code) ? 0 : (off[code] ?? 0);
        seen.add(code);
        const skip = stop === "counting" && n >= Math.ceil(c.lines.length * 0.6);
        return { itemId: l.itemId, lotId: l.lotId, counted: skip ? null : Math.max(0, l.book + milli(diff)), reason: diff && !skip ? reason : "" };
      });
      execute(db, saveCount, { id: c.id, lines }, as("user_stores", d, "12:50"));
      if (!stop) execute(db, submitCount, { id: c.id }, as("user_stores", d, "13:20"));
    });
  count("2026-08-31", "loc_gmt_trim", { "T-BTN18": -420, "T-LBLC": -160, "P-POLY": -90 }, "Loose pieces not returned from lines");
  count("2026-09-30", "loc_prc_dye", { "C-GLAUB": -60, "C-SODA": -35 }, "Spillage and moisture loss");
  count("2026-10-31", "loc_wvg_stores", { "SP-HEALD": -300, "SP-NOZ": 1 }, "Issue slip not entered");
  count("2026-12-02", "loc_gmt_trim", { "T-BTN18": -24_000, "T-ZIP7": -320, "P-CTN5": -140, "T-THR120": 6 }, "Found short on the rack, line loans suspected");
  count("2026-12-02", "loc_prc_dye", { "D-RBK5": -8, "C-NAOH": -110 }, "Weighed short", "counting");

  const pass = (day: Day, unitId: string, party: string, purpose: string, backBy: string, lines: { what: string; uom: string; qty: number }[], back?: Day) => {
    let gid = "";
    on(day, (d) => {
      gid = execute(db, raiseGatePass, { date: d, unitId, partyId: id(party), returnable: backBy !== "", purpose, backBy, vehicle: "TN39 BX 1184", lines: lines.map((l) => ({ ...l, qty: milli(l.qty) })) }, as("user_stores", d, "15:15")).out.id;
    });
    if (back) on(back, (d) => execute(db, returnGatePass, { id: gid, back: lines.map((l) => milli(l.qty)) }, as("user_stores", d, "11:10")));
  };
  pass("2026-10-15", "unit_spn", "S-LOOMFT", "Worn spindle tapes for scrap", "", [{ what: "Spindle tapes, worn", uom: "kg", qty: 42 }]);
  pass("2026-11-12", "unit_wvg", "S-REEDCO", "Reeds for resetting", "2026-11-26", [{ what: "Stainless reed 132", uom: "pcs", qty: 3 }]);
  pass("2026-11-20", "unit_prc", "S-SOLVEN", "Empty carboys to be refilled", "2026-11-30", [{ what: "Carboy, 50 l, empty", uom: "pcs", qty: 12 }], "2026-11-28");
  pass("2026-11-25", "unit_gmt", "J-THREAD", "Panels for embroidery trial", "2026-12-08", [{ what: "Front panel, navy poplin", uom: "pcs", qty: 60 }, { what: "Artwork card", uom: "pcs", qty: 2 }]);
  pass("2026-12-01", "unit_knt", "S-LOOMFT", "Yarn feeder motor for repair", "2026-12-11", [{ what: "Positive feeder motor", uom: "pcs", qty: 1 }]);

  // On the road today: twelve rolls from knitting to the process house.
  on("2026-12-02", (d) => {
    const lotId = lotOf(k, "K-SJ160", "KS160-512");
    const pkgIds = db.by("pkgs", "lot", lotId).filter((p) => p.locationId === "loc_knt_grey" && p.status === "open").slice(0, 12).map((p) => p.id);
    execute(db, sendTransfer, { date: d, fromId: "loc_knt_grey", toId: "loc_prc_grey", vehicle: "TN39 CQ 7725", note: "For soft flow 2", lines: [{ itemId: id("K-SJ160"), lotId, qty: milli(12 * 22), pkgIds }] }, as("user_knit", d, "17:10"));
  });

  // On the gate this morning: a cotton truck to weigh in and receive.
  on(TODAY, (d) => {
    const po = db.by("purchaseOrders", "status", "open").filter((p) => p.contractId && p.date === "2026-12-02")[0]!;
    arrive(db, po, d, "08:50");
  });
}

/* ---------- labels, and one carton that can be traced to its bales ---------- */
export function seedPackages(k: Kit): void {
  const { db, id, on, as } = k;
  on("2026-08-05", (d) => {
    const rows: Parameters<typeof importPkgs.run>[1]["rows"] = [];
    const add = (code: string, kind: "bale" | "bag" | "beam" | "roll" | "batch" | "bundle" | "carton", item: string, lot: string, locationId: string, qty: number, madeOn: Day, attrs: Attrs, from: [string, number][] = [], status: "open" | "used" = "used") =>
      rows.push({ code, kind, itemId: id(item), lot, locationId, qty: milli(qty), status, madeOn, attrs, from: from.map(([c, q]) => ({ code: c, qty: milli(q) })) });
    const BALES: [string, number, number, number, number][] = [["901", 169, 29.2, 4.1, 29.4], ["902", 171, 28.9, 4.2, 28.8], ["903", 168, 29.4, 4.0, 29.9], ["904", 172, 29.1, 4.1, 29.1], ["905", 170, 28.8, 4.3, 28.6], ["906", 167, 29.3, 4.0, 29.6]];
    for (const [n, w, staple, mic, strength] of BALES) add(`BL000${n}`, "bale", "CT-S6", "S6-2604", "loc_spn_bale", w, "2026-05-28", { staple, mic, strength, station: "Rajkot", supplier: "Ginleaf Cotton Traders" });
    const b = (i: number) => `BL000${901 + i}`;
    for (let n = 0; n < 4; n++) add(`BG00${4401 + n}`, "bag", "Y-40CW", "26F118", "loc_spn_yarn", 48, "2026-06-09", { cones: 24, csp: 3080 + n * 12, uster: "9.8 U%", frame: `RF-0${3 + n}` }, [[b(n), 22], [b((n + 1) % 6), 20], [b((n + 2) % 6), 18]]);
    for (let n = 0; n < 2; n++) add(`BG00${4421 + n}`, "bag", "Y-40CF", "26F120", "loc_spn_yarn", 50, "2026-06-10", { cones: 24, csp: 2930 + n * 8, uster: "10.1 U%", frame: `RF-1${n}` }, [[b(3 + n), 30], [b(n ? 0 : 5), 32]]);
    add("BM000612", "beam", "Y-40CW", "WB-0612", "loc_wvg_wip", 94, "2026-06-16", { ends: 8316, metres: 1400, sizing: "SZ-01", pickup: "11.2%" }, [["BG004401", 47], ["BG004402", 47]]);
    add("BM000613", "beam", "Y-40CW", "WB-0613", "loc_wvg_wip", 94, "2026-06-16", { ends: 8316, metres: 1400, sizing: "SZ-01", pickup: "11.5%" }, [["BG004403", 47], ["BG004404", 47]]);
    for (let n = 0; n < 4; n++) add(`RL00${7710 + n}`, "roll", "G-POP40", "GP40-276", "loc_wvg_grey", 118 + n, "2026-06-24", { loom: `L-0${21 + n * 7}`, points: 9 + n * 2, weaver: "Team B" }, [[n < 2 ? "BM000612" : "BM000613", 12.6], [n % 2 ? "BG004422" : "BG004421", 7.4]]);
    add("BT000118", "batch", "F-POP40-RD", "DB-2607-118", "loc_prc_wip", 238, "2026-07-03", { shade: "SH-322 Navy", deltaE: 0.62, machine: "CPB-01", recipe: "RB222 12 g/l, RR195 1.4 g/l" }, [["RL007710", 118], ["RL007711", 119]]);
    add("BT000119", "batch", "F-POP40-RD", "DB-2607-119", "loc_prc_wip", 241, "2026-07-03", { shade: "SH-301 Sky", deltaE: 0.48, machine: "CPB-02", recipe: "RB222 2 g/l" }, [["RL007712", 120], ["RL007713", 121]]);
    for (let n = 0; n < 4; n++) add(`RL00${8130 + n}`, "roll", "F-POP40-RD", "FP40-2188", "loc_gmt_fab", 115 + n, "2026-07-08", { gsm: 122, shrinkWarp: "-2.2%", shrinkWeft: "-1.8%", group: n < 2 ? "Navy A" : "Sky A" }, [[n < 2 ? "BT000118" : "BT000119", 116 + n]]);
    const SIZES = ["39", "40", "41", "42"];
    for (let n = 0; n < 8; n++) add(`BN00${2231 + n}`, "bundle", "ST-1042", "PK-1042-07", "loc_gmt_wip", 30, "2026-07-14", { size: SIZES[n % 4]!, shade: n < 4 ? "Navy" : "Sky", lay: n < 4 ? "L-0714-A" : "L-0714-B", line: "LN-03" }, [[`RL00${8130 + Math.floor(n / 2)}`, 48.6]]);
    for (let n = 0; n < 6; n++) add(`CN00${5101 + n}`, "carton", "ST-1042", "PK-1042-07", "loc_gmt_pack", 20, "2026-07-21", { shade: n < 3 ? "Navy" : "Sky", sizes: "39 to 42", buyer: "Brightwater Outfitters Inc.", weight: "8.4 kg" }, [[`BN00${2231 + n}`, 12], [`BN00${2231 + ((n + 1) % 4) + (n < 3 ? 0 : 4)}`, 8]].reduce((m, [c, q]) => (m.some(([x]) => x === c) ? m : [...m, [c as string, q as number] as [string, number]]), [] as [string, number][]), "open");
    execute(db, importPkgs, { rows }, as("user_stores", d, "10:00"));

    const label = (userId: string, item: string, lot: string, locationId: string, kind: "bag" | "roll" | "carton", each: number, count: number) =>
      execute(db, packLoose, { itemId: id(item), lotId: lotOf(k, item, lot), locationId, kind, each: milli(each), count }, as(userId, d, "14:00"));
    label("user_weave", "Y-40CW", "26H041", "loc_wvg_yarn", "bag", 50, 40);
    label("user_weave", "Y-60CW", "26H029", "loc_wvg_yarn", "bag", 50, 24);
    label("user_stores", "F-POP40-RD", "FP40-2210", "loc_prc_fin", "roll", 100, 60);
    label("user_knit", "K-SJ160", "KS160-512", "loc_knt_grey", "roll", 22, 40);
    label("user_stores", "ST-1042", "PK-1042-07", "loc_gmt_pack", "carton", 20, 30);
    label("user_stores", "ST-2011", "PK-2011-07", "loc_gmt_pack", "carton", 40, 30);
  });
}
