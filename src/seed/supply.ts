import { addDays, diffDays, weekday, type Day } from "@/engine/dates";
import { milli, mulDiv, type Milli, type Paise } from "@/engine/num";
import { DomainError, execute, type AppDb, type Ctx } from "@/domain/core";
import { decideApproval } from "@/domain/approvals";
import { issueStock, receiveTransfer, sendTransfer } from "@/domain/inventory/commands";
import { OWN } from "@/domain/ledgers/stock";
import { awardRfq, closePo, gateIn, gateOut, postGrn, raiseIndent, raisePo, raiseRfq, recordOffer, returnGoods } from "@/domain/procurement/commands";
import { compareOffers, lastRate, lineOpen, openLines, toReorder } from "@/domain/procurement/queries";
import { freeAt } from "@/domain/inventory/queries";
import type { Grn, Indent, Item, PurchaseOrder } from "@/domain/schema";
import { hash, rng } from "./random";

/**
 * One day of buying, receiving and issuing. The seed and "Advance a day" both run it.
 * `auto` also takes the decisions people would take; the live demo leaves those to you.
 */
export interface SupplyOptions {
  auto: boolean;
}

/* ---------- who buys what from whom ---------- */
interface Habit {
  code: string;
  /** Price against the standard rate. */
  price: number;
  /** Usual days late (negative is early). */
  late: number;
  /** Chance that part of a delivery is turned down. */
  bad: number;
  lead: number;
  term: string;
}
const HABITS: Record<"dye" | "chemical" | "trim" | "packing" | "spare", Habit[]> = {
  dye: [
    { code: "S-CHROMA", price: 0.996, late: -1, bad: 0.12, lead: 9, term: "N45" },
    { code: "S-SOLVEN", price: 1.01, late: 0, bad: 0.15, lead: 7, term: "N45" },
    { code: "S-VARNIK", price: 1.002, late: 3, bad: 0.35, lead: 12, term: "N60" },
  ],
  chemical: [
    { code: "S-SOLVEN", price: 0.99, late: -1, bad: 0.14, lead: 6, term: "N45" },
    { code: "S-CHROMA", price: 1.005, late: -1, bad: 0.1, lead: 8, term: "N45" },
    { code: "S-VARNIK", price: 1.0, late: 2, bad: 0.3, lead: 10, term: "N60" },
  ],
  trim: [
    { code: "S-BUTTON", price: 1.0, late: -1, bad: 0.2, lead: 10, term: "N30" },
    { code: "S-ZARIVA", price: 1.01, late: -2, bad: 0.12, lead: 6, term: "N15" },
  ],
  packing: [
    { code: "S-CARTON", price: 1.0, late: -1, bad: 0.14, lead: 7, term: "N30" },
    { code: "S-BOXVAL", price: 0.985, late: 2, bad: 0.3, lead: 9, term: "N45" },
  ],
  spare: [
    { code: "S-REEDCO", price: 1.0, late: 4, bad: 0.1, lead: 14, term: "N30" },
    { code: "S-LOOMFT", price: 1.04, late: -1, bad: 0.06, lead: 10, term: "N30" },
  ],
};
type Group = keyof typeof HABITS;
const groupOf = (i: Item): Group | undefined => (i.kind in HABITS ? (i.kind as Group) : undefined);
const habitOf = (code: string): Habit | undefined => Object.values(HABITS).flat().find((h) => h.code === code);

const MANAGER: Record<string, string> = { unit_spn: "user_spin", unit_wvg: "user_weave", unit_knt: "user_knit", unit_prc: "user_process", unit_gmt: "user_garment" };
/** The unit that keeps and reorders an item. */
function unitFor(i: Item): string {
  if (i.kind === "spare") return { spinning: "unit_spn", weaving: "unit_wvg", knitting: "unit_knt", processing: "unit_prc", garments: "unit_gmt" }[String(i.attrs.forDept)] ?? "unit_spn";
  if (i.code === "P-CONE") return "unit_spn";
  if (i.code === "P-BALE" || i.attrs.use === "Sizing") return "unit_wvg";
  return i.kind === "dye" || i.kind === "chemical" ? "unit_prc" : "unit_gmt";
}
/** Where a delivery of an item is put away. */
export function storeFor(i: Item, unitId: string): string {
  if (unitId === "unit_spn") return i.kind === "cotton" ? "loc_spn_bale" : "loc_spn_stores";
  if (unitId === "unit_wvg") return "loc_wvg_stores";
  if (unitId === "unit_knt") return "loc_knt_stores";
  if (unitId === "unit_prc") return i.kind === "spare" ? "loc_prc_stores" : "loc_prc_dye";
  return i.kind === "spare" ? "loc_gmt_stores" : "loc_gmt_trim";
}

/* ---------- weekly use ---------- */
interface Use {
  day: number;
  locationId: string;
  userId: string;
  purpose: "production" | "maintenance";
  items: [string, number][];
  /** From this day the floor records its own use. */
  until?: Day;
}
const DYEHOUSE: [string, number][] = [["D-RB222", 18], ["D-RR195", 20], ["D-RY145", 22], ["D-RBK5", 44], ["D-RB19", 9], ["D-VB1", 24], ["C-NAOH", 720], ["C-H2O2", 480], ["C-SODA", 880], ["C-GLAUB", 1400], ["C-SOFT", 250], ["C-WET", 180]];
const TRIMS: [string, number][] = [["T-BTN18", 36_000], ["T-THR120", 150], ["T-LBLM", 7_200], ["T-LBLC", 7_600], ["T-ZIP7", 1_500], ["P-CTN5", 360], ["P-POLY", 8_200], ["T-TAG", 3_000], ["T-FUSE", 210], ["T-BTN16", 2_600]];
const USES: Use[] = [
  { day: 1, locationId: "loc_prc_dye", userId: "user_process", purpose: "production", items: DYEHOUSE, until: "2026-11-23" },
  { day: 4, locationId: "loc_prc_dye", userId: "user_process", purpose: "production", items: [...DYEHOUSE, ["C-SEQ", 160], ["C-RESIN", 190], ["C-FIX", 140], ["D-RO122", 8], ["D-VG1", 4], ["D-PB15", 6]], until: "2026-11-23" },
  { day: 2, locationId: "loc_wvg_stores", userId: "user_weave", purpose: "production", items: [["S-STARCH", 620], ["S-PVA", 180]], until: "2026-11-20" },
  { day: 2, locationId: "loc_gmt_trim", userId: "user_garment", purpose: "production", items: TRIMS, until: "2026-11-23" },
  { day: 5, locationId: "loc_gmt_trim", userId: "user_garment", purpose: "production", items: TRIMS, until: "2026-11-23" },
  { day: 3, locationId: "loc_spn_stores", userId: "user_spin", purpose: "production", items: [["P-CONE", 9_400]], until: "2026-11-24" },
  { day: 6, locationId: "loc_spn_stores", userId: "user_spin", purpose: "maintenance", items: [["SP-TRV", 9_200], ["SP-TAPE", 52]] },
  { day: 6, locationId: "loc_wvg_stores", userId: "user_weave", purpose: "maintenance", items: [["SP-HEALD", 4_300], ["SP-REED", 2], ["SP-NOZ", 17]] },
  { day: 6, locationId: "loc_knt_stores", userId: "user_knit", purpose: "maintenance", items: [["SP-NDL", 620], ["SP-SNK", 440]] },
  { day: 6, locationId: "loc_gmt_stores", userId: "user_garment", purpose: "maintenance", items: [["SP-MN14", 540]] },
  { day: 6, locationId: "loc_prc_stores", userId: "user_process", purpose: "maintenance", items: [["SP-PIN", 22]] },
];
/** Grey cloth sent from the weaving shed to the process house each week. */
const GREY: [string, number][] = [["G-POP40", 11_000], ["G-POP60", 5_200], ["G-CAM60", 3_800], ["G-OXF40", 3_000], ["G-TWL16", 3_600]];

const REASONS: Record<Group, string[]> = {
  dye: ["Strength 4% below standard", "Shade off against standard", "Torn drums"],
  chemical: ["Purity below certificate", "Leaking carboys", "Moisture above limit"],
  trim: ["Shade does not match the approved swatch", "Chipped edges", "Wrong size mixed in"],
  packing: ["Burst strength below order", "Print smudged", "Board crushed in transit"],
  spare: ["Wrong part number", "Surface rust", "Size out of tolerance"],
};

/* ---------- helpers ---------- */
const at = (db: AppDb, userId: string, day: Day, time: string): Ctx => ({ tenantId: db.all("tenants")[0]!.id, userId, today: day, now: `${day}T${time}` });
const itemBy = (db: AppDb, code: string): Item | undefined => db.all("items").find((i) => i.code === code);
const partyBy = (db: AppDb, code: string) => db.all("parties").find((p) => p.code === code)!;
const termBy = (db: AppDb, code: string) => db.all("payTerms").find((t) => t.code === code)!;
const countable = (i: Item): boolean => i.uom === "pcs" || i.uom === "cone";
const whole = (i: Item, q: Milli): Milli => (countable(i) ? Math.round(q / 1000) * 1000 : Math.round(q / 100) * 100);
/** Rounds an order up to a quantity people would actually write. */
function tidy(q: Milli): Milli {
  const n = q / 1000;
  const step = n >= 50_000 ? 5_000 : n >= 5_000 ? 500 : n >= 500 ? 50 : n >= 50 ? 10 : 1;
  return Math.ceil(n / step) * step * 1000;
}
function rateFor(db: AppDb, item: Item, h: Habit, key: string): Paise {
  const r = rng(hash(`${key}|${h.code}|${item.code}`));
  return Math.max(1, Math.round(item.stdRate * h.price * (0.975 + r() * 0.05)));
}
/** Free stock at a place, oldest lot first. */
function pick(db: AppDb, itemId: string, locationId: string, want: Milli): { itemId: string; lotId: string; qty: Milli }[] {
  const out: { itemId: string; lotId: string; qty: Milli }[] = [];
  let left = want;
  const bals = db
    .by("stockBals", "item", itemId)
    .filter((b) => b.locationId === locationId && b.ownerId === OWN && b.qty > 0)
    .sort((a, b) => {
      const x = db.get("lots", a.lotId)!;
      const y = db.get("lots", b.lotId)!;
      return x.createdOn === y.createdOn ? Number(x.id.slice(4)) - Number(y.id.slice(4)) : x.createdOn < y.createdOn ? -1 : 1;
    });
  for (const b of bals) {
    if (left <= 0) break;
    const n = Math.min(left, freeAt(db, b, b.qty));
    if (n <= 0) continue;
    out.push({ itemId, lotId: b.lotId, qty: n });
    left -= n;
  }
  return out;
}

/* ---------- arrivals ---------- */
/** When the next vehicle for an order turns up, and how much of what is due it carries. */
export function nextArrival(db: AppDb, p: PurchaseOrder): { day: Day; share: number } | undefined {
  const trips = db.by("gateEntries", "po", p.id).length;
  const code = db.get("parties", p.partyId)?.code ?? "";
  const h = habitOf(code);
  const r = rng(hash(`trip|${p.number}`));
  const drift = Math.round((h?.late ?? -1) + (r() - 0.5) * 4);
  const split = p.lines.length > 0 && r() < 0.12;
  if (trips === 0) return { day: addDays(p.dueOn, Math.max(diffDays(p.date, p.dueOn) + 1, drift)), share: split ? 0.6 : 1 };
  if (trips === 1 && split) return { day: addDays(p.dueOn, drift + 6), share: 1 };
  return undefined;
}

export function arrive(db: AppDb, p: PurchaseOrder, day: Day, at0?: string): string {
  const r = rng(hash(`truck|${p.number}|${day}`));
  const minutes = 7 * 60 + 35 + Math.floor(rng(hash(`time|${p.number}|${day}`))() * 210);
  const time = at0 ?? `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
  const cotton = db.get("items", p.lines[0]!.itemId)!.kind === "cotton";
  const net = cotton ? p.lines.reduce((a, l) => a + lineOpen(l), 0) : 0;
  const tare = 8_000_000 + Math.round(r() * 40) * 10_000;
  const state = ["TN", "GJ", "TN", "MH"][Math.floor(r() * 4)]!;
  const vehicle = `${state}${10 + Math.floor(r() * 89)} ${String.fromCharCode(65 + Math.floor(r() * 26))}${String.fromCharCode(65 + Math.floor(r() * 26))} ${1000 + Math.floor(r() * 8999)}`;
  return execute(
    db,
    gateIn,
    { date: day, poId: p.id, challan: `DC-${p.number.slice(-5)}-${db.by("gateEntries", "po", p.id).length + 1}`, vehicle, driver: ["Selvam", "Ramesh", "Iqbal", "Dinesh", "Murugesan"][Math.floor(r() * 5)]!, gross: cotton ? net + tare + 20_000 + Math.floor(r() * 10) * 10_000 : 0, tare: cotton ? tare : 0 },
    at(db, "user_stores", day, time),
  ).out.id;
}

/** Bale by bale labels started with the new season. */
const LABELS_FROM = "2026-10-15";

/** Receives what came on a gate entry, the way the store would. */
export function receive(db: AppDb, gateId: string, day: Day, opts: { clean?: boolean } = {}): Grn {
  const g = db.get("gateEntries", gateId)!;
  const p = db.get("purchaseOrders", g.poId)!;
  const h = habitOf(db.get("parties", p.partyId)!.code);
  const r = rng(hash(`grn|${g.number}`));
  const trips = db.by("gateEntries", "po", p.id).length;
  const first = rng(hash(`trip|${p.number}`));
  first();
  const share = trips === 1 && first() < 0.12 ? 0.6 : 1;
  const spoiled = !opts.clean && h ? r() < h.bad || Number(g.number.slice(-5)) % 7 === 5 : false;
  const lines = p.lines
    .filter((l) => lineOpen(l) > 0)
    .map((l, n) => {
      const item = db.get("items", l.itemId)!;
      const qty = Math.max(countable(item) ? 1000 : 100, whole(item, Math.round(lineOpen(l) * share)));
      const rejected = spoiled && n === 0 ? whole(item, Math.round(qty * (0.02 + r() * 0.05))) : 0;
      const group = groupOf(item);
      const reason = rejected && group ? REASONS[group][Math.floor(r() * 3)]! : "";
      const cotton = item.kind === "cotton";
      const test = cotton ? hvi(item, r) : undefined;
      const bales = cotton ? Math.round(qty / 170_000) : 0;
      return {
        poLineId: l.id,
        qty,
        rejected,
        reason,
        lot: cotton ? `${item.code.slice(3)}-${day.slice(2, 4)}${day.slice(5, 7)}${day.slice(8, 10)}` : "",
        attrs: { ...test } as Record<string, string | number>,
        pkgKind: "bale" as const,
        parts: cotton && bales <= 120 && day >= LABELS_FROM ? baleWeights(qty, bales, r).map((w) => ({ qty: w, attrs: baleTest(test!, r) })) : [],
      };
    });
  const item = db.get("items", p.lines[0]!.itemId)!;
  const { out } = execute(db, postGrn, { gateId, date: day, locationId: storeFor(item, p.unitId), lines }, at(db, "user_stores", day, "11:40"));
  execute(db, gateOut, { id: gateId }, at(db, "user_stores", day, "12:25"));
  return out;
}
const hvi = (i: Item, r: () => number) => ({
  staple: Math.round((Number(i.attrs.staple) + (r() - 0.45) * 1.2) * 10) / 10,
  mic: Math.round((Number(i.attrs.micronaire) + (r() - 0.5) * 0.5) * 100) / 100,
  strength: Math.round((Number(i.attrs.strength) + (r() - 0.45) * 1.6) * 10) / 10,
  trash: Math.round((Number(i.attrs.trash) + (r() - 0.5) * 1) * 10) / 10,
  moisture: Math.round((Number(i.attrs.moisture) + (r() - 0.5) * 1.2) * 10) / 10,
});
/** Each bale is a little different from its lot. */
const baleTest = (lot: ReturnType<typeof hvi>, r: () => number): Record<string, string | number> => ({ mic: Math.round((lot.mic + (r() - 0.5) * 0.36) * 100) / 100, staple: Math.round((lot.staple + (r() - 0.5) * 1) * 10) / 10, strength: Math.round((lot.strength + (r() - 0.5) * 1.6) * 10) / 10 });
function baleWeights(total: Milli, n: number, r: () => number): Milli[] {
  if (n < 1) return [];
  const raw = Array.from({ length: n }, () => Math.round(total / n / 1000 + (r() - 0.5) * 8) * 1000);
  raw[n - 1]! += total - raw.reduce((a, b) => a + b, 0);
  return raw;
}

/* ---------- the day ---------- */
export function supplyDay(db: AppDb, day: Day, opts: SupplyOptions): void {
  const wd = weekday(day);
  if (wd === 0) return;
  // In the live demo someone may have locked a month or closed a store; that step is skipped and the day goes on.
  const step = (f: () => void): void => {
    try {
      f();
    } catch (e) {
      if (opts.auto || !(e instanceof DomainError)) throw e;
    }
  };

  // Yesterday's vehicles are unloaded first, then today's come in.
  for (const g of db.by("gateEntries", "status", "inside")) if (g.date < day) step(() => receive(db, g.id, day));
  for (const p of db.by("purchaseOrders", "status", "open")) {
    if (db.by("gateEntries", "po", p.id).some((g) => g.status === "inside")) continue;
    const n = nextArrival(db, p);
    if (n && n.day <= day)
      step(() => {
        const gate = arrive(db, p, day);
        if (opts.auto) receive(db, gate, day);
      });
  }
  for (const t of db.by("transfers", "status", "sent")) {
    if (diffDays(day, t.date) < 2) continue;
    const short = opts.auto && t.date === "2026-10-16";
    const received = t.lines.map((l, n) => (short && n === 0 ? l.qty - milli(46) : l.qty));
    const user = MANAGER[db.get("locations", t.toId)!.unitId] ?? "user_stores";
    step(() => execute(db, receiveTransfer, { id: t.id, date: day, received, note: short ? "One roll end torn and wet, left with the transporter" : "" }, at(db, user, day, "13:10")));
  }

  for (const u of USES) {
    if (u.day !== wd || (u.until && day >= u.until)) continue;
    const r = rng(hash(`use|${day}|${u.locationId}|${u.purpose}`));
    const lines = u.items.flatMap(([code, q]) => {
      const item = itemBy(db, code);
      const swing = 0.85 + r() * 0.3;
      return item ? pick(db, item.id, u.locationId, whole(item, Math.round(milli(q) * swing))) : [];
    });
    if (lines.length) step(() => execute(db, issueStock, { date: day, locationId: u.locationId, purpose: u.purpose, orderId: "", note: "", lines }, at(db, u.userId, day, "15:20")));
  }
  if (wd === 5) {
    const r = rng(hash(`grey|${day}`));
    const lines = GREY.flatMap(([code, q]) => {
      const item = itemBy(db, code);
      return item ? pick(db, item.id, "loc_wvg_grey", milli(Math.round((q * (0.8 + r() * 0.3)) / 10) * 10)) : [];
    });
    if (lines.length) step(() => execute(db, sendTransfer, { date: day, fromId: "loc_wvg_grey", toId: "loc_prc_grey", vehicle: "TN37 CK 4471", note: "Weekly dispatch to process house", lines }, at(db, "user_weave", day, "16:45")));
  }

  if (opts.auto) decide(db, day);
  if (wd === 3) reorder(db, day, step);
  buy(db, day, opts, step);
}

/** Decisions that people took before the demo starts. Anything raised today waits until tomorrow. */
function decide(db: AppDb, day: Day): void {
  const who: Record<string, string> = { role_purchase: "user_purchase", role_cfo: "user_cfo", role_md: "user_md" };
  for (const a of db.by("approvals", "status", "pending")) {
    if (!["indent", "po"].includes(a.docType) || a.at.slice(0, 10) >= day) continue;
    execute(db, decideApproval, { id: a.id, approve: true, note: "" }, at(db, who[a.roleId]!, day, "17:20"));
  }
  for (const g of db.all("grns")) {
    // Rejects go back to the supplier a week after they came in.
    if (g.status !== "posted" || diffDays(day, g.date) !== 7) continue;
    const lines = g.lines.filter((l) => l.rejected > l.returned).map((l) => ({ grnLineId: l.id, rejected: true, qty: l.rejected - l.returned }));
    if (lines.length) execute(db, returnGoods, { grnId: g.id, date: day, reason: g.lines.find((l) => l.rejected > 0)!.reason, vehicle: "TN66 AB 2081", lines }, at(db, "user_stores", day, "14:30"));
  }
  for (const p of db.by("purchaseOrders", "status", "open")) {
    if (p.lines.some((l) => l.received > 0) && diffDays(day, p.dueOn) > 18) execute(db, closePo, { id: p.id, reason: "Balance not needed, supplier informed" }, at(db, "user_purchase", day, "17:40"));
  }
}

type Step = (f: () => void) => void;
function reorder(db: AppDb, day: Day, step: Step): void {
  const tenantId = db.all("tenants")[0]!.id;
  const byUnit = new Map<string, { item: Item; suggest: Milli }[]>();
  for (const x of toReorder(db, tenantId, day)) {
    if (x.item.kind === "cotton" || !groupOf(x.item)) continue;
    const u = unitFor(x.item);
    byUnit.set(u, [...(byUnit.get(u) ?? []), x]);
  }
  for (const [unitId, xs] of byUnit) {
    const lines = xs.slice(0, 8).map((x) => ({ itemId: x.item.id, qty: tidy(x.suggest), note: "" }));
    step(() => execute(db, raiseIndent, { unitId, orderId: "", needBy: addDays(day, 14), reason: "Below reorder level", lines }, at(db, MANAGER[unitId]!, day, "11:15")));
  }
}

function buy(db: AppDb, day: Day, opts: SupplyOptions, step: Step): void {
  const buyer = at(db, "user_purchase", day, "12:30");
  // Suppliers answer on the reply date; the award is a person's decision.
  for (const q of db.all("rfqs")) {
    if (q.status !== "open") continue;
    if (q.replyBy <= day) {
      for (const s of q.supplierIds) {
        if (db.by("supplierQuotes", "rfq", q.id).some((x) => x.partyId === s)) continue;
        const h = habitOf(db.get("parties", s)!.code);
        if (!h) continue;
        const r = rng(hash(`offer|${q.number}|${h.code}`));
        const lines = q.lines.map((l) => ({ rfqLineId: l.id, rate: rateFor(db, db.get("items", l.itemId)!, h, q.number), leadDays: Math.max(2, Math.round(h.lead + (r() - 0.5) * 4)) }));
        const goods = q.lines.reduce((a, l, n) => a + mulDiv(l.qty, lines[n]!.rate, 1000), 0);
        const freight = r() < 0.4 ? 0 : Math.floor((goods * 8) / 100_000) * 100;
        step(() => execute(db, recordOffer, { rfqId: q.id, partyId: s, payTermId: termBy(db, h.term).id, freight, lines, note: "" }, buyer));
      }
    }
    if (opts.auto && q.replyBy < day && !KEEP_OPEN.has(q.replyBy)) {
      const { offers, best } = compareOffers(db, q);
      if (!best) continue;
      const other = offers.find((o) => o.complete && o.partyId !== best.partyId);
      const r = rng(hash(`award|${q.number}`));
      const faster = other && r() < 0.25 && other.lead < best.lead;
      execute(db, awardRfq, { id: q.id, partyId: faster ? other.partyId : best.partyId, reason: faster ? "Needed sooner than the lowest offer could deliver" : "" }, buyer);
    }
  }
  if (!opts.auto) return;
  for (const d of db.by("indents", "status", "approved")) {
    if (d.orderId || openLines(d) === 0 || db.all("rfqs").some((q) => q.status === "open" && q.lines.some((l) => l.indentId === d.id))) continue;
    const groups = new Map<Group, Indent["lines"]>();
    for (const l of d.lines) {
      const g = groupOf(db.get("items", l.itemId)!);
      if (g && l.ordered < l.qty) groups.set(g, [...(groups.get(g) ?? []), l]);
    }
    for (const [g, ls] of groups) {
      const worth = ls.reduce((a, l) => a + mulDiv(l.qty, db.get("items", l.itemId)!.stdRate, 1000), 0);
      const lines = ls.map((l) => ({ itemId: l.itemId, qty: l.qty - l.ordered, indentId: d.id, indentLineId: l.id }));
      if (worth >= 15_000_000) {
        execute(db, raiseRfq, { unitId: d.unitId, replyBy: addDays(day, 2), supplierIds: HABITS[g].map((h) => partyBy(db, h.code).id), lines }, buyer);
      } else {
        const h = HABITS[g][0]!;
        execute(
          db,
          raisePo,
          { unitId: d.unitId, partyId: partyBy(db, h.code).id, payTermId: termBy(db, h.term).id, dueOn: addDays(day, h.lead), freight: 0, orderId: "", note: "", lines: lines.map((l) => ({ ...l, rate: lastRate(db, l.itemId)?.rate ?? rateFor(db, db.get("items", l.itemId)!, h, d.number) })) },
          buyer,
        );
      }
    }
  }
}
/** Requests with these reply dates are left for you to award. */
const KEEP_OPEN = new Set(["2026-12-01"]);
