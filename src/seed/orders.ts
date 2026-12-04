import { addDays, weekday, type Day } from "@/engine/dates";
import { milli, mulDiv } from "@/engine/num";
import { execute, type AppDb, type Ctx } from "@/domain/core";
import { decideApproval } from "@/domain/approvals";
import { toInr } from "@/domain/money";
import { amendOrder, cancelOrder, closeQuote, confirmOrder, loseInquiry, saveInquiry, saveOrder, saveQuote, sendQuote } from "@/domain/sales/commands";
import { decideSample, issueTechPack, requestSample, reviseTechPack, saveDesign, saveTechPack, saveWeave, sendSample, startSample } from "@/domain/pd/commands";
import { expandColours, preset } from "@/domain/pd/weave";
import { hasShades, sizesOf } from "@/domain/sales/queries";
import type { Item, SaleKind, SalesOrder, SampleType, Shade } from "@/domain/schema";
import { hash, rng } from "./random";
import { TENANT } from "./setup";

export type Events = Map<Day, ((day: Day) => void)[]>;
export interface Kit {
  db: AppDb;
  id: (code: string) => string;
  on: (day: Day, f: (day: Day) => void) => void;
  as: (userId: string, day: Day, time?: string) => Ctx;
}
export const makeKit = (db: AppDb, id: (code: string) => string, events: Events): Kit => ({
  db,
  id,
  on: (day, f) => events.set(day, [...(events.get(day) ?? []), f]),
  as: (userId, day, time = "11:00") => ({ tenantId: TENANT, userId, today: day, now: `${day}T${time}` }),
});

const ENT: Record<SaleKind, string> = { garment: "ent_app", finished: "ent_fab", grey: "ent_fab", yarn: "ent_fab" };
/** Moves a date off Sunday. */
const work = (d: Day): Day => (weekday(d) === 0 ? addDays(d, 1) : d);

interface Book {
  day: Day;
  buyer: string;
  kind: SaleKind;
  item: string;
  qty: number;
  rate: number;
  shades?: string[];
  ship: Day;
  po: string;
  dest: string;
  inco: string;
  agent?: [string, number];
  margin?: number;
  /** Leave the confirmation waiting for a decision. */
  waits?: boolean;
  state?: "draft";
  key?: string;
}

const BOOKED: Book[] = [
  { day: "2026-08-12", buyer: "C-HALDEN", kind: "garment", item: "ST-1058", qty: 14_400, rate: 6.1, shades: ["SH-101", "SH-301", "SH-805"], ship: "2026-12-12", po: "HR-448120", dest: "Felixstowe", inco: "FOB", agent: ["A-HARBOR", 250], margin: 15 },
  { day: "2026-08-20", buyer: "C-NORDVA", kind: "garment", item: "ST-2011", qty: 36_000, rate: 2.95, shades: ["SH-101", "SH-322", "SH-505", "SH-901"], ship: "2026-12-15", po: "NV26-3307", dest: "Gothenburg", inco: "FOB", margin: 13 },
  { day: "2026-08-27", buyer: "C-SAHYA", kind: "finished", item: "F-POP40-RD", qty: 48_000, rate: 132, shades: ["SH-101", "SH-301", "SH-322", "SH-702"], ship: "2026-12-10", po: "SS/PO/2291", dest: "Mumbai", inco: "FOR", agent: ["A-INDUSA", 100], margin: 11 },
  { day: "2026-09-03", buyer: "C-KALINK", kind: "finished", item: "F-SAT60-BL", qty: 18_000, rate: 278, shades: ["SH-101"], ship: "2026-12-18", po: "KH-7714", dest: "Panipat", inco: "FOR", margin: 12 },
  { day: "2026-09-08", buyer: "C-MAISON", kind: "garment", item: "ST-4002", qty: 9_600, rate: 8.4, shades: ["SH-402", "SH-331", "SH-603"], ship: "2026-12-22", po: "MV-20871", dest: "Le Havre", inco: "FOB", margin: 18 },
  { day: "2026-09-11", buyer: "C-PEARLK", kind: "yarn", item: "Y-30KH", qty: 24_000, rate: 296, ship: "2026-12-08", po: "PK-2609-18", dest: "Ludhiana", inco: "FOR", margin: 9 },
  { day: "2026-09-15", buyer: "C-KALINK", kind: "finished", item: "F-SAT60-BL", qty: 9_000, rate: 274, shades: ["SH-114"], ship: "2026-12-24", po: "KH-7740", dest: "Panipat", inco: "FOR", margin: 11, key: "cancelled" },
  { day: "2026-09-17", buyer: "C-BRIGHT", kind: "garment", item: "ST-2024", qty: 22_800, rate: 5.15, shades: ["SH-322", "SH-212", "SH-409"], ship: "2026-12-28", po: "BW-27-10398", dest: "Portland", inco: "FOB", agent: ["A-HARBOR", 200], margin: 14 },
  { day: "2026-09-22", buyer: "C-VARUNA", kind: "finished", item: "F-CAM60-RP", qty: 26_000, rate: 148, shades: ["SH-402", "SH-331"], ship: "2026-12-16", po: "VF-0922", dest: "Bengaluru", inco: "FOR", margin: 12 },
  { day: "2026-09-28", buyer: "C-BRIGHT", kind: "garment", item: "ST-1042", qty: 24_000, rate: 7.35, shades: ["SH-101", "SH-301", "SH-322", "SH-205"], ship: "2027-01-12", po: "BW-27-10442", dest: "Portland", inco: "FOB", agent: ["A-HARBOR", 250], margin: 16, key: "golden" },
  { day: "2026-10-01", buyer: "C-DUNEST", kind: "finished", item: "F-TWL16-VD", qty: 30_000, rate: 8.3, shades: ["SH-702", "SH-511", "SH-322"], ship: "2026-12-20", po: "DT-1188", dest: "Jebel Ali", inco: "CFR", margin: 12 },
  { day: "2026-10-06", buyer: "C-HALDEN", kind: "garment", item: "ST-3007", qty: 12_000, rate: 6.95, shades: ["SH-702", "SH-322", "SH-511"], ship: "2027-01-08", po: "HR-448233", dest: "Felixstowe", inco: "FOB", agent: ["A-HARBOR", 250], margin: 14 },
  { day: "2026-10-09", buyer: "C-SAHYA", kind: "grey", item: "G-POP60", qty: 40_000, rate: 97, ship: "2026-12-14", po: "SS/PO/2340", dest: "Mumbai", inco: "FOR", margin: 10 },
  { day: "2026-10-14", buyer: "C-NORDVA", kind: "garment", item: "ST-2050", qty: 10_800, rate: 6.9, shades: ["SH-212", "SH-409", "SH-505"], ship: "2027-01-12", po: "NV26-3391", dest: "Gothenburg", inco: "FOB", margin: 15 },
  { day: "2026-10-19", buyer: "C-KALINK", kind: "garment", item: "ST-9001", qty: 4_800, rate: 2180, shades: ["SH-101", "SH-114"], ship: "2027-01-05", po: "KH-7802", dest: "Panipat", inco: "FOR", margin: 13 },
  { day: "2026-10-23", buyer: "C-BRIGHT", kind: "garment", item: "ST-2011", qty: 60_000, rate: 3.25, shades: ["SH-101", "SH-901", "SH-322", "SH-205", "SH-402"], ship: "2027-01-28", po: "BW-27-10517", dest: "Portland", inco: "FOB", agent: ["A-HARBOR", 200], margin: 14, key: "tees" },
  { day: "2026-10-27", buyer: "C-PEARLK", kind: "yarn", item: "Y-20KH", qty: 16_000, rate: 282, ship: "2026-12-21", po: "PK-2610-07", dest: "Ludhiana", inco: "FOR", margin: 10 },
  { day: "2026-10-30", buyer: "C-MAISON", kind: "garment", item: "ST-1063", qty: 8_400, rate: 9.2, shades: ["SH-101", "SH-301"], ship: "2027-02-05", po: "MV-20944", dest: "Le Havre", inco: "FOB", margin: 19, key: "dobby" },
  { day: "2026-11-03", buyer: "C-SAHYA", kind: "finished", item: "F-DOB80-WF", qty: 22_000, rate: 252, shades: ["SH-101", "SH-301", "SH-805"], ship: "2027-01-14", po: "SS/PO/2388", dest: "Mumbai", inco: "FOR", agent: ["A-INDUSA", 100], margin: 13 },
  { day: "2026-11-05", buyer: "C-VARUNA", kind: "finished", item: "F-POP60-RD", qty: 12_000, rate: 165, shades: ["SH-301", "SH-505"], ship: "2027-01-10", po: "VF-1105", dest: "Bengaluru", inco: "FOR", margin: 12 },
  { day: "2026-11-12", buyer: "C-HALDEN", kind: "garment", item: "ST-1042", qty: 18_000, rate: 5.85, shades: ["SH-101", "SH-301"], ship: "2027-02-12", po: "HR-448301", dest: "Felixstowe", inco: "FOB", agent: ["A-HARBOR", 250], margin: 13 },
  { day: "2026-11-16", buyer: "C-NORDVA", kind: "garment", item: "ST-2024", qty: 15_600, rate: 4.6, shades: ["SH-322", "SH-505"], ship: "2027-02-10", po: "NV26-3455", dest: "Gothenburg", inco: "FOB", margin: 14 },
  { day: "2026-11-18", buyer: "C-DUNEST", kind: "garment", item: "ST-2011", qty: 28_800, rate: 11.6, shades: ["SH-101", "SH-901"], ship: "2027-01-24", po: "DT-1240", dest: "Jebel Ali", inco: "CFR", margin: 11 },
  { day: "2026-11-23", buyer: "C-SAHYA", kind: "finished", item: "F-OXF40-RD", qty: 26_000, rate: 152, shades: ["SH-301", "SH-322"], ship: "2027-01-30", po: "SS/PO/2412", dest: "Mumbai", inco: "FOR", margin: 11 },
  { day: "2026-11-26", buyer: "C-BRIGHT", kind: "garment", item: "ST-1058", qty: 20_400, rate: 8.05, shades: ["SH-101", "SH-301", "SH-322"], ship: "2027-02-26", po: "BW-27-10588", dest: "Portland", inco: "FOB", agent: ["A-HARBOR", 250], margin: 15 },
  { day: "2026-11-30", buyer: "C-VARUNA", kind: "finished", item: "F-POP40-RD", qty: 42_000, rate: 131, shades: ["SH-101", "SH-205", "SH-603"], ship: "2027-01-22", po: "VF-1130", dest: "Bengaluru", inco: "FOR", margin: 10, waits: true },
  { day: "2026-12-01", buyer: "C-MAISON", kind: "garment", item: "ST-3007", qty: 14_400, rate: 8.6, shades: ["SH-702", "SH-511"], ship: "2027-03-05", po: "MV-21002", dest: "Le Havre", inco: "FOB", margin: 16 },
  { day: "2026-12-02", buyer: "C-BRIGHT", kind: "garment", item: "ST-1042", qty: 48_000, rate: 7.2, shades: ["SH-101", "SH-301", "SH-322"], ship: "2027-03-18", po: "BW-27-10631", dest: "Portland", inco: "FOB", agent: ["A-HARBOR", 250], margin: 15, waits: true },
  { day: "2026-12-02", buyer: "C-PEARLK", kind: "grey", item: "K-SJ160", qty: 6_000, rate: 352, ship: "2027-01-18", po: "PK-2612-01", dest: "Ludhiana", inco: "FOR", margin: 9, state: "draft" },
];

/** Size curve: more in the middle, whole pieces, adds up exactly. */
function spread(total: number, n: number): number[] {
  const w = Array.from({ length: n }, (_, i) => 1 + 1.6 * Math.sin((Math.PI * (i + 0.7)) / (n + 0.4)));
  const sum = w.reduce((a, b) => a + b, 0);
  const out = w.map((x) => Math.floor((total * x) / sum / 10) * 10);
  out[Math.floor(n / 2)]! += total - out.reduce((a, b) => a + b, 0);
  return out;
}
function cellsFor(k: Kit, b: Book, item: Item) {
  const shades = hasShades(b.kind) ? b.shades!.map((c) => k.id(c)) : [""];
  const share = spread(b.qty, shades.length);
  const sizes = sizesOf(k.db, item);
  return shades.flatMap((shadeId, n) => {
    const qs = sizes.length === 1 ? [share[n]!] : spread(share[n]!, sizes.length);
    return sizes.map((size, m) => ({ shadeId, size, qty: milli(qs[m]!) }));
  });
}
const minor = (rate: number): number => Math.round(rate * 100);
const costs = (kind: SaleKind, sellInr: number, marginPct: number) => {
  const cost = Math.round(sellInr * (1 - marginPct / 100));
  const split = kind === "garment" ? [58, 24, 9, 9] : kind === "finished" ? [70, 21, 0, 9] : kind === "grey" ? [72, 20, 0, 8] : [76, 17, 0, 7];
  const [material, making, trims] = split.map((s) => mulDiv(cost, s, 100)) as [number, number, number, number];
  return { material, making, trims, overhead: cost - material - making - trims };
};
const currencyFor = (k: Kit, buyer: string) => k.db.get("parties", k.id(buyer))!.currency;
const fxOf = (k: Kit, code: string) => (code === "INR" ? 100 : k.db.all("currencies").find((c) => c.code === code)!.rate);
const WHO: Record<string, string> = { role_cfo: "user_cfo", role_md: "user_md", role_purchase: "user_purchase" };

function decideFor(k: Kit, docType: string, docId: string, day: Day): void {
  for (const a of k.db.by("approvals", "doc", `${docType}|${docId}`)) if (a.status === "pending") execute(k.db, decideApproval, { id: a.id, approve: true, note: "" }, k.as(WHO[a.roleId]!, day, "17:05"));
}

/** Every order starts as an inquiry, becomes a quote, then an order, as it would in the office. */
export function seedOrders(k: Kit): Map<string, () => SalesOrder> {
  const { db, id, on, as } = k;
  const ids = new Map<string, string>();
  for (const b of BOOKED) {
    const item = () => db.get("items", id(b.item))!;
    const cur = currencyFor(k, b.buyer);
    const rate = minor(b.rate);
    const inr = toInr(rate, fxOf(k, cur));
    const agentId = b.agent ? id(b.agent[0]) : "";
    const payTermId = db.get("parties", id(b.buyer))!.payTermId;
    let inquiryId = "";
    let quoteId = "";
    const asked = work(addDays(b.day, -15) < "2026-08-03" ? "2026-08-03" : addDays(b.day, -15));
    const quoted = work(addDays(b.day, -9) < "2026-08-05" ? "2026-08-05" : addDays(b.day, -9));
    on(asked, (day) => {
      inquiryId = execute(
        db,
        saveInquiry,
        { id: "", entityId: ENT[b.kind], partyId: id(b.buyer), agentId, kind: b.kind, itemId: id(b.item), title: `${item().name}, ${b.qty.toLocaleString("en-IN")} ${item().uom}`, qty: milli(b.qty), currency: cur, targetRate: Math.round(rate * 0.97), needBy: b.ship, source: b.agent ? "Agent" : "Email", note: "" },
        as("user_merch", day, "10:20"),
      ).out.id;
    });
    on(quoted, (day) => {
      quoteId = execute(
        db,
        saveQuote,
        {
          id: "", entityId: ENT[b.kind], inquiryId, partyId: id(b.buyer), agentId, kind: b.kind, currency: cur, payTermId, incoterm: b.inco, validTill: addDays(day, 30), note: "",
          lines: [{ itemId: id(b.item), note: "", qty: milli(b.qty), rate, ...costs(b.kind, inr, b.margin ?? 12) }],
        },
        as("user_merch", day, "12:10"),
      ).out.id;
      execute(db, sendQuote, { id: quoteId }, as("user_merch", day, "12:30"));
    });
    on(b.day, (day) => {
      const o = execute(
        db,
        saveOrder,
        {
          id: "", entityId: ENT[b.kind], partyId: id(b.buyer), agentId, commissionBp: b.agent?.[1] ?? 0, quoteId, buyerPo: b.po, kind: b.kind, currency: cur, payTermId, incoterm: b.inco, destination: b.dest, shipDate: b.ship, note: "",
          lines: [{ id: "", itemId: id(b.item), designId: "", rate, cells: cellsFor(k, b, item()) }],
        },
        as("user_merch", day, "15:10"),
      ).out;
      ids.set(b.po, o.id);
      if (b.key) ids.set(b.key, o.id);
      if (b.state === "draft") return;
      execute(db, confirmOrder, { id: o.id }, as("user_merch", day, "15:40"));
      if (b.waits) return;
      decideFor(k, "order.credit", o.id, day);
      decideFor(k, "order", o.id, day);
    });
  }

  on("2026-10-20", (day) => execute(db, cancelOrder, { id: ids.get("cancelled")!, reason: "Buyer closed the programme" }, as("user_merch", day)));

  // Amendments: one applied to the golden order, one large one waiting for the managing director.
  const patchOf = (o: SalesOrder) => ({ shipDate: o.shipDate, buyerPo: o.buyerPo, destination: o.destination, payTermId: o.payTermId, incoterm: o.incoterm, lines: o.lines });
  on("2026-10-26", (day) => {
    const o = db.get("salesOrders", ids.get("golden")!)!;
    const navy = id("SH-322");
    const grey = id("SH-205");
    const l = o.lines[0]!;
    const cells = l.cells.map((c) => (c.size === "41" && c.shadeId === navy ? { ...c, qty: c.qty + milli(60) } : c.size === "41" && c.shadeId === grey ? { ...c, qty: c.qty - milli(60) } : c));
    execute(db, amendOrder, { orderId: o.id, reason: "Buyer moved the vessel and asked for more navy", patch: { ...patchOf(o), shipDate: "2027-01-20", lines: [{ ...l, cells }] } }, as("user_merch", day, "14:15"));
  });
  on("2026-12-02", (day) => {
    const o = db.get("salesOrders", ids.get("tees")!)!;
    const l = o.lines[0]!;
    const black = id("SH-901");
    const cells = l.cells.map((c) => (c.shadeId === black ? { ...c, qty: c.qty * 2 } : c));
    execute(db, amendOrder, { orderId: o.id, reason: "Buyer doubled the black for the spring floor set", patch: { ...patchOf(o), shipDate: "2027-02-04", lines: [{ ...l, cells }] } }, as("user_merch", day, "16:20"));
  });

  /* ---------- inquiries still open, quotes out, and business that was lost ---------- */
  const ask = (day: Day, buyer: string, kind: SaleKind, item: string, qty: number, rate: number, need: Day, title: string, then?: { quote?: { day: Day; margin: number; send?: boolean; lost?: [Day, string] }; lose?: [Day, string] }) => {
    const cur = currencyFor(k, buyer);
    let inq = "";
    let quo = "";
    on(day, (d) => {
      inq = execute(db, saveInquiry, { id: "", entityId: ENT[kind], partyId: id(buyer), agentId: "", kind, itemId: id(item), title, qty: milli(qty), currency: cur, targetRate: minor(rate), needBy: need, source: "Email", note: "" }, as("user_merch", d, "10:45")).out.id;
    });
    const q = then?.quote;
    if (q) {
      on(q.day, (d) => {
        const price = Math.round(minor(rate) * 1.04);
        quo = execute(
          db,
          saveQuote,
          { id: "", entityId: ENT[kind], inquiryId: inq, partyId: id(buyer), agentId: "", kind, currency: cur, payTermId: db.get("parties", id(buyer))!.payTermId, incoterm: cur === "INR" ? "FOR" : "FOB", validTill: addDays(d, 30), note: "", lines: [{ itemId: id(item), note: "", qty: milli(qty), rate: price, ...costs(kind, toInr(price, fxOf(k, cur)), q.margin) }] },
          as("user_merch", d, "13:10"),
        ).out.id;
        if (q.send !== false) execute(db, sendQuote, { id: quo }, as("user_merch", d, "13:20"));
      });
      if (q.lost) on(q.lost[0], (d) => execute(db, closeQuote, { id: quo, reason: q.lost![1] }, as("user_merch", d, "16:00")));
    }
    if (then?.lose) on(then.lose[0], (d) => execute(db, loseInquiry, { id: inq, reason: then.lose![1] }, as("user_merch", d, "16:05")));
  };
  ask("2026-08-14", "C-MAISON", "garment", "ST-1042", 7_200, 6.4, "2027-01-15", "Poplin shirt, small run in four colours", { quote: { day: "2026-08-20", margin: 14 }, lose: ["2026-09-04", "Price: another mill was 6% lower"] });
  ask("2026-08-31", "C-DUNEST", "finished", "F-POP40-RD", 60_000, 5.1, "2026-12-30", "Poplin for uniform programme", { quote: { day: "2026-09-04", margin: 10 }, lose: ["2026-09-18", "Delivery: needed in six weeks"] });
  ask("2026-09-14", "C-PEARLK", "yarn", "Y-30CM", 12_000, 310, "2026-12-15", "Cotton modal 30s for innerwear", { lose: ["2026-09-21", "Not our count range at that price"] });
  ask("2026-10-05", "C-KALINK", "finished", "F-SAT60-BL", 30_000, 262, "2027-02-01", "Satin 300 TC for a hotel tender", { quote: { day: "2026-10-12", margin: 11 }, lose: ["2026-11-06", "Tender went to another bidder"] });
  ask("2026-10-21", "C-SAHYA", "grey", "G-CAM60", 35_000, 68, "2026-12-28", "Cambric grey, regular booking", { quote: { day: "2026-10-26", margin: 9 }, lose: ["2026-11-10", "Price"] });
  ask("2026-11-10", "C-NORDVA", "garment", "ST-1058", 16_800, 6.9, "2027-03-20", "Oxford shirt for summer, organic if possible", { quote: { day: "2026-11-17", margin: 14 } });
  ask("2026-11-13", "C-BRIGHT", "garment", "ST-3007", 18_000, 7.6, "2027-04-02", "Chino in five washes", { quote: { day: "2026-11-21", margin: 16 } });
  ask("2026-11-19", "C-HALDEN", "garment", "ST-2050", 9_600, 6.2, "2027-03-28", "Heavy fleece crew, garment dyed look", { quote: { day: "2026-11-25", margin: 12 } });
  ask("2026-11-20", "C-KALINK", "garment", "ST-9001", 6_000, 2_090, "2027-02-20", "Satin bed sets, four sizes", { quote: { day: "2026-11-27", margin: 10 } });
  ask("2026-11-24", "C-DUNEST", "finished", "F-TWL16-VD", 45_000, 7.6, "2027-02-10", "Vat twill for workwear, annual rate", { quote: { day: "2026-12-01", margin: 5 } });
  ask("2026-11-27", "C-MAISON", "garment", "ST-4002", 12_000, 8.2, "2027-03-30", "Printed dress, two new artworks", { quote: { day: "2026-12-02", margin: 17, send: false } });
  ask("2026-11-28", "C-SAHYA", "finished", "F-POP60-RD", 40_000, 158, "2027-02-05", "Fine poplin, twelve shades");
  ask("2026-12-01", "C-PEARLK", "yarn", "Y-30OR", 18_000, 324, "2027-01-30", "Organic 30s combed with certificate");
  ask("2026-12-02", "C-BRIGHT", "garment", "ST-1063", 14_400, 10.4, "2027-04-15", "Wrinkle-free dobby shirt, two fits");

  return new Map([...ids.keys(), ...BOOKED.map((b) => b.po)].map((key) => [key, () => db.get("salesOrders", ids.get(key)!)!]));
}

/* ---------- design library ---------- */
export function seedDesigns(k: Kit): void {
  const { db, id, as } = k;
  const day = "2026-08-04";
  const me = as("user_merch", day, "12:00");
  const weave = (code: string, name: string, presetId: string, item: string, warp: [string, number][], weft: [string, number][], tags: string, buyer = "") => {
    const colours = [...new Set([...warp, ...weft].map(([c]) => c))];
    const d = execute(db, saveDesign, { id: "", code, name, kind: "weave", partyId: buyer ? id(buyer) : "", itemId: id(item), season: "SS27", tags, colours, active: true }, me).out;
    execute(db, saveWeave, { id: d.id, weave: { ...preset(presetId), warp: expandColours(warp), weft: expandColours(weft) } }, me);
  };
  const white = "#f7f8fa";
  weave("WV-101", "Solid poplin", "plain", "G-POP40", [["#a9c8e8", 1]], [["#a9c8e8", 1]], "poplin, solid");
  weave("WV-108", "End on end", "plain", "G-POP40", [["#2f6fb3", 1], [white, 1]], [[white, 1]], "poplin, end on end, shirting", "C-BRIGHT");
  weave("WV-114", "Gingham quarter inch", "plain", "G-POP40", [["#2f3f7f", 16], [white, 16]], [["#2f3f7f", 16], [white, 16]], "gingham, check");
  weave("WV-121", "Bengal stripe", "plain", "G-POP60", [["#3f78b5", 12], [white, 12]], [[white, 1]], "stripe, shirting", "C-HALDEN");
  weave("WV-133", "Oxford pinpoint", "oxford", "G-OXF40", [["#7aa6d6", 1]], [[white, 1]], "oxford", "C-NORDVA");
  weave("WV-140", "Chino twill", "twill31", "G-TWL16", [["#b19a77", 1]], [["#c9b795", 1]], "twill, chino");
  weave("WV-152", "Herringbone shirting", "herringbone", "G-DOB80", [["#8fa58b", 1]], [[white, 1]], "herringbone, dobby", "C-MAISON");
  weave("WV-160", "Diamond dobby", "diamond", "G-DOB80", [["#b9a7d3", 1]], [[white, 1]], "dobby, diamond", "C-MAISON");
  weave("WV-171", "Satin 300 TC", "satin5", "G-SAT60", [[white, 1]], [[white, 1]], "satin, bed linen", "C-KALINK");
  weave("WV-185", "Tattersall check", "plain", "G-POP60", [[white, 18], ["#b24a63", 2], [white, 18], ["#2f7f86", 2]], [[white, 18], ["#b24a63", 2], [white, 18], ["#2f7f86", 2]], "check, tattersall", "C-HALDEN");
  const other = (code: string, name: string, kind: "print" | "style", item: string, colours: string[], tags: string, buyer = "") =>
    execute(db, saveDesign, { id: "", code, name, kind, partyId: buyer ? id(buyer) : "", itemId: id(item), season: "SS27", tags, colours, active: true }, me);
  other("PR-204", "Madder vine, 8 colours", "print", "F-CAM60-RP", ["#b24a63", "#6b1f34", "#f3ead8", "#8fa58b", "#d2a23a", "#2f7f86", "#15161a", "#f7f8fa"], "floral, all over", "C-MAISON");
  other("PR-211", "Tide marks, 5 colours", "print", "F-CAM60-RP", ["#2f7f86", "#a9c8e8", "#f7f8fa", "#2f3f7f", "#d2a23a"], "abstract, dress", "C-MAISON");
  other("ST-D01", "Spread collar formal block", "style", "ST-1042", ["#f7f8fa", "#a9c8e8"], "shirt, formal", "C-BRIGHT");
}

/* ---------- tech packs ---------- */
export function seedTechPacks(k: Kit): void {
  const { db, id, on, as } = k;
  type Bom = [string, string, number, number][];
  const pack = (day: Day, style: string, buyer: string, bom: Bom, points: [string, number, number, number][], ops: [string, string, number, number][], wash: string, packing: string, issue = true) => {
    on(day, (d) => {
      const sizes = sizesOf(db, db.get("items", id(style))!);
      const { out } = execute(
        db,
        saveTechPack,
        {
          id: "", itemId: id(style), partyId: buyer ? id(buyer) : "", wash, packing,
          bom: bom.map(([code, placement, per, waste]) => ({ id: "", itemId: id(code), placement, perPc: milli(per), wastageBp: Math.round(waste * 100) })),
          measures: points.map(([point, first, grade, tol]) => ({ id: "", point, tol, bySize: Object.fromEntries(sizes.map((s, n) => [s, first + grade * n])) })),
          ops: ops.map(([name, stitch, spi, smv]) => ({ id: "", name, stitch, spi, smv: milli(smv) })),
        },
        as("user_merch", d, "14:00"),
      );
      if (issue) execute(db, issueTechPack, { id: out.id }, as("user_merch", d, "17:30"));
    });
  };
  const shirtPoints: [string, number, number, number][] = [["Chest, 2.5 cm below armhole", 1040, 40, 10], ["Waist", 980, 40, 10], ["Back length", 760, 8, 8], ["Shoulder to shoulder", 440, 10, 6], ["Sleeve length", 620, 8, 8], ["Collar, button to buttonhole", 380, 10, 4], ["Cuff", 230, 5, 4]];
  const shirtOps: [string, string, number, number][] = [["Collar run and turn", "Lockstitch 301", 14, 2.4], ["Cuff make", "Lockstitch 301", 14, 2.1], ["Front placket", "Lockstitch 301", 12, 1.6], ["Yoke attach", "Lockstitch 301", 12, 1.2], ["Sleeve placket", "Lockstitch 301", 12, 1.9], ["Shoulder join", "Feed off the arm 401", 12, 0.9], ["Collar attach and close", "Lockstitch 301", 14, 2.6], ["Sleeve attach", "Feed off the arm 401", 12, 1.8], ["Side seam", "Feed off the arm 401", 12, 1.5], ["Cuff attach", "Lockstitch 301", 14, 2.0], ["Bottom hem", "Lockstitch 301", 12, 1.3], ["Buttonhole and button", "Buttonhole 304", 0, 2.2]];
  const shirtTrims = (fabric: string, per: number): Bom => [[fabric, "Body, sleeves, collar, cuffs", per, 3], ["T-FUSE", "Collar, cuffs, placket", 0.18, 4], ["T-BTN18", "Front, cuffs and 1 spare", 11, 2], ["T-THR120", "All seams", 0.028, 5], ["T-LBLM", "Centre back neck", 1, 2], ["T-LBLC", "Left side seam", 1, 2], ["T-TAG", "Through the second buttonhole", 1, 2], ["P-POLY", "One per shirt", 1, 2], ["P-CTN5", "20 shirts in a carton", 0.05, 1]];
  pack("2026-08-11", "ST-1058", "C-HALDEN", shirtTrims("F-OXF40-RD", 1.68), shirtPoints, shirtOps.map(([n, s, p, m]) => [n, s, p, Math.round(m * 1.1 * 10) / 10]), "Wash at 40, do not bleach, warm iron", "Stand pack with collar stay, 20 per carton, solid size");
  pack("2026-08-19", "ST-2011", "C-NORDVA", [["F-SJ160-RD", "Body and sleeves", 0.21, 4], ["T-THR120", "All seams", 0.012, 5], ["T-LBLM", "Back neck", 1, 2], ["T-LBLC", "Side seam", 1, 2], ["P-POLY", "One per piece", 1, 2], ["P-CTN5", "40 pieces in a carton", 0.025, 1]], [["Chest, 2.5 cm below armhole", 920, 60, 10], ["Body length", 680, 20, 10], ["Shoulder", 400, 16, 6], ["Sleeve length", 190, 8, 6], ["Neck width", 170, 4, 4]], [["Shoulder join", "Overlock 514", 12, 0.5], ["Neck rib attach", "Overlock 514", 12, 0.9], ["Neck tape", "Lockstitch 301", 11, 0.7], ["Sleeve attach", "Overlock 514", 12, 1.1], ["Side seam", "Overlock 514", 12, 1.2], ["Sleeve hem", "Coverstitch 406", 12, 0.9], ["Bottom hem", "Coverstitch 406", 12, 0.8], ["Labels", "Lockstitch 301", 10, 0.6], ["Trim and check", "Hand", 0, 0.7]], "Wash at 30 with like colours", "Flat pack, 40 per carton, ratio pack 1-2-2-2-1-1");
  pack("2026-09-16", "ST-2024", "C-BRIGHT", [["F-PQ220-RD", "Body and sleeves", 0.34, 4], ["T-BTN18", "Placket and 1 spare", 4, 2], ["T-THR120", "All seams", 0.02, 5], ["T-FUSE", "Placket", 0.05, 4], ["T-LBLM", "Back neck", 1, 2], ["T-LBLC", "Side seam", 1, 2], ["P-POLY", "One per piece", 1, 2], ["P-CTN5", "24 pieces in a carton", 0.042, 1]], [["Chest, 2.5 cm below armhole", 960, 60, 10], ["Body length", 700, 20, 10], ["Shoulder", 420, 16, 6], ["Sleeve length", 210, 8, 6], ["Placket length", 150, 0, 4]], [["Placket make", "Lockstitch 301", 12, 2.6], ["Shoulder join", "Overlock 514", 12, 0.6], ["Collar attach", "Lockstitch 301", 12, 2.2], ["Sleeve attach", "Overlock 514", 12, 1.3], ["Cuff attach", "Overlock 514", 12, 1.2], ["Side seam", "Overlock 514", 12, 1.4], ["Bottom hem", "Coverstitch 406", 12, 1.0], ["Buttonhole and button", "Buttonhole 304", 0, 1.8], ["Trim and check", "Hand", 0, 2.1]], "Wash at 40, do not tumble dry", "Flat pack with collar support, 24 per carton");
  pack("2026-09-25", "ST-1042", "C-BRIGHT", shirtTrims("F-POP40-RD", 1.62), shirtPoints, shirtOps, "Wash at 40, do not bleach, warm iron, do not tumble dry", "Stand pack with collar stay and back card, 20 per carton, solid colour and size");
  pack("2026-10-03", "ST-3007", "C-HALDEN", [["F-TWL16-VD", "Panels, waistband, fly", 1.38, 3], ["T-ZIP7", "Fly", 1, 2], ["T-BTN18", "Waistband and back pocket", 3, 2], ["T-THR120", "All seams", 0.036, 5], ["T-FUSE", "Waistband", 0.12, 4], ["T-LBLM", "Centre back", 1, 2], ["T-LBLC", "Inside waistband", 1, 2], ["P-POLY", "One per piece", 1, 2], ["P-CTN5", "20 pieces in a carton", 0.05, 1]], [["Waist, relaxed", 740, 50, 10], ["Hip", 940, 50, 10], ["Thigh", 600, 30, 8], ["Inseam", 810, 0, 10], ["Front rise", 250, 6, 6], ["Leg opening", 360, 10, 6]], [["Pocket set", "Lockstitch 301", 12, 4.2], ["Fly make", "Lockstitch 301", 12, 3.6], ["Back pocket welt", "Pocket welt", 12, 3.2], ["Side seam", "Safety stitch 516", 11, 2.0], ["Inseam", "Safety stitch 516", 11, 2.0], ["Seat seam", "Chainstitch 401", 11, 1.2], ["Waistband attach", "Chainstitch 401", 11, 4.4], ["Belt loops", "Bartack", 0, 2.6], ["Hem", "Lockstitch 301", 11, 1.8], ["Button and hole", "Buttonhole 304", 0, 1.4], ["Trim and check", "Hand", 0, 2.0]], "Wash at 40 inside out", "Folded with size sticker, 20 per carton");
  pack("2026-11-04", "ST-1063", "C-MAISON", shirtTrims("F-DOB80-WF", 1.64), shirtPoints, shirtOps, "Wash at 40, hang dry, no iron needed", "Stand pack, 20 per carton", false);
  on("2026-11-24", (d) => {
    const v1 = db.by("techPacks", "item", id("ST-1058")).find((t) => t.status === "issued")!;
    execute(db, reviseTechPack, { id: v1.id }, as("user_merch", d, "12:20"));
  });
}

/* ---------- samples ---------- */
export function seedSamples(k: Kit, orders: Map<string, () => SalesOrder>): void {
  const { db, id, on, as } = k;
  const merch = (d: Day, time: string) => as("user_merch", d, time);
  /** A measured colour a given distance from the target. */
  const near = (s: Shade, gap: number, seed: string): [number, number, number] => {
    const r = rng(hash(seed));
    const t = r() * Math.PI * 2;
    const z = (r() - 0.5) * gap;
    const flat = Math.sqrt(Math.max(0, gap * gap - z * z));
    return [Math.min(10_000, Math.round(s.labL + z * 100)), Math.round(s.labA + Math.cos(t) * flat * 100), Math.round(s.labB + Math.sin(t) * flat * 100)];
  };
  const DYES: Record<string, [string, number][]> = { Blue: [["D-RB222", 12], ["D-RR195", 1.4]], Grey: [["D-RBK5", 8], ["D-RB222", 1.1]], White: [["D-RB19", 0.2]], Black: [["D-RBK5", 46]], Red: [["D-RR195", 22], ["D-RY145", 3]], Brown: [["D-RY145", 6], ["D-RR195", 2.2]], Green: [["D-RB222", 6], ["D-RY145", 5]], Yellow: [["D-RY145", 18]], Violet: [["D-RB19", 5], ["D-RR195", 1]] };
  interface Step {
    sent?: Day;
    gaps?: number[];
    decided?: Day;
    ok?: string[];
    say?: string;
  }
  const sample = (day: Day, type: SampleType, po: string, opts: { shade?: string; design?: string; size?: string; due: Day; note?: string; start?: boolean; steps?: Step[] }) => {
    let sid = "";
    on(day, (d) => {
      const o = orders.get(po)!();
      sid = execute(db, requestSample, { type, partyId: o.partyId, orderId: o.id, itemId: o.lines[0]!.itemId, shadeId: opts.shade ? id(opts.shade) : "", designId: opts.design ? designId(opts.design) : "", size: opts.size ?? "", dueOn: opts.due, note: opts.note ?? "" }, merch(d, "10:30")).out.id;
    });
    if (opts.start || opts.steps?.length) on(work(addDays(day, 2)), (d) => void (db.get("samples", sid)!.status === "requested" && execute(db, startSample, { id: sid }, merch(d, "09:40"))));
    for (const [n, s] of (opts.steps ?? []).entries()) {
      if (s.sent)
        on(s.sent, (d) => {
          const shade = opts.shade ? db.get("shades", id(opts.shade))! : undefined;
          const options = (s.gaps ?? [0.8]).map((gap, m) => ({
            code: "ABCDEF"[m]!,
            note: shade ? "" : n === 0 ? "First submission" : "Corrected to comments",
            lab: shade ? near(shade, gap, `${sid}|${n}|${m}`) : undefined,
            recipe: shade ? DYES[shade.family]!.map(([code, g]) => ({ itemId: id(code), gpl: milli(Math.round(g * (1 + (m - 1) * 0.06) * 100) / 100) })) : [],
          }));
          execute(db, sendSample, { id: sid, courier: "Air courier", options }, merch(d, "16:10"));
        });
      if (s.decided) on(s.decided, (d) => execute(db, decideSample, { id: sid, approved: s.ok ?? [], comment: s.say ?? "" }, merch(d, "18:00")));
    }
  };
  const designId = (code: string) => db.all("designs").find((x) => x.code === code)!.id;

  const G = "BW-27-10442";
  sample("2026-09-29", "labdip", G, { shade: "SH-101", due: "2026-10-12", steps: [{ sent: "2026-10-06", gaps: [0.9, 0.5], decided: "2026-10-12", ok: ["B"], say: "B is closest" }] });
  sample("2026-09-29", "labdip", G, { shade: "SH-301", due: "2026-10-12", steps: [{ sent: "2026-10-06", gaps: [1.6, 1.3, 1.9], decided: "2026-10-12", say: "All three read green. Redden slightly" }, { sent: "2026-10-19", gaps: [0.7, 0.6], decided: "2026-10-26", ok: ["A", "B"], say: "Both acceptable, A preferred" }] });
  sample("2026-09-29", "labdip", G, { shade: "SH-322", due: "2026-10-12", steps: [{ sent: "2026-10-06", gaps: [0.8, 1.0], decided: "2026-10-13", ok: ["A"], say: "Approved" }] });
  sample("2026-09-29", "labdip", G, { shade: "SH-205", due: "2026-10-12", steps: [{ sent: "2026-10-07", gaps: [0.6, 0.9], decided: "2026-10-13", ok: ["A"], say: "Approved" }] });
  sample("2026-10-03", "fit", G, { size: "41", due: "2026-10-19", steps: [{ sent: "2026-10-16", decided: "2026-10-24", say: "Collar stand 3 mm high, sleeve 1 cm long" }, { sent: "2026-10-30", decided: "2026-11-06", ok: ["A"], say: "Fit approved" }] });
  sample("2026-11-09", "pp", G, { size: "41", due: "2026-11-24", steps: [{ sent: "2026-11-23" }], note: "Bulk fabric and bulk trims" });
  sample("2026-10-24", "labdip", "BW-27-10517", { shade: "SH-402", due: "2026-11-06", steps: [{ sent: "2026-11-03", gaps: [1.8, 1.5], decided: "2026-11-11", say: "Too yellow under store light" }, { sent: "2026-11-20", gaps: [1.1, 0.8, 1.3] }] });
  sample("2026-10-24", "labdip", "BW-27-10517", { shade: "SH-901", due: "2026-11-06", steps: [{ sent: "2026-11-03", gaps: [0.7], decided: "2026-11-10", ok: ["A"], say: "Approved" }] });
  sample("2026-11-02", "labdip", "MV-20944", { shade: "SH-301", due: "2026-11-16", steps: [{ sent: "2026-11-13", gaps: [0.9, 0.7], decided: "2026-11-20", ok: ["B"], say: "B approved" }] });
  sample("2026-11-02", "handloom", "MV-20944", { design: "WV-160", due: "2026-11-21", steps: [{ sent: "2026-11-21" }] });
  sample("2026-09-10", "strikeoff", "MV-20871", { design: "PR-204", due: "2026-09-28", steps: [{ sent: "2026-09-24", decided: "2026-10-01", say: "Outline too heavy on the leaf" }, { sent: "2026-10-08", decided: "2026-10-15", ok: ["A"], say: "Approved for bulk" }] });
  sample("2026-11-17", "labdip", "HR-448301", { shade: "SH-101", due: "2026-11-30", steps: [{ sent: "2026-11-26", gaps: [0.6, 0.8], decided: "2026-12-02", ok: ["A"], say: "Approved" }] });
  sample("2026-11-17", "labdip", "HR-448301", { shade: "SH-301", due: "2026-11-30", steps: [{ sent: "2026-11-26", gaps: [1.4, 1.2], decided: "2026-12-02", say: "Both dull. One more round please" }] });
  sample("2026-11-18", "labdip", "NV26-3455", { shade: "SH-505", due: "2026-12-04", start: true });
  sample("2026-11-28", "labdip", "BW-27-10588", { shade: "SH-322", due: "2026-12-11" });
  sample("2026-11-28", "fit", "BW-27-10588", { size: "M", due: "2026-12-12" });
  sample("2026-11-30", "pp", "HR-448233", { size: "34", due: "2026-12-10", start: true });
  sample("2026-11-19", "shipment", "HR-448120", { size: "L", due: "2026-12-05", steps: [{ sent: "2026-12-01" }] });
}
