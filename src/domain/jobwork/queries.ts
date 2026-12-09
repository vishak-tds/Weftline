import { addDays, diffDays, type Day } from "@/engine/dates";
import { mulDiv, type Milli, type Paise } from "@/engine/num";
import type { R } from "../core";
import { OWN } from "../ledgers/stock";
import type { Item, JobBill, JobMove, JobOrder, Location, Party, SalesOrder, Unit } from "../schema";

/**
 * Section 143 of the CGST Act: inputs sent for job work must come back, or be supplied from the job worker's place,
 * within one year; capital goods within three. Checked on the CBIC tax information portal, 2026-12-09.
 */
export const INPUT_DAYS = 365;
export const CAPITAL_DAYS = 3 * 365;
export const MOVE_NAME: Record<JobMove["kind"], string> = { send: "Sent", receive: "Received back", take: "Party goods in", work: "Work done", return: "Returned to party" };

export type JobState = "waiting" | "out" | "back" | "billed" | "closed" | "cancelled";
export const JOB_STATE_TEXT: Record<JobState, string> = { waiting: "Nothing moved yet", out: "Goods at the other side", back: "Back, not billed", billed: "Billed", closed: "Closed", cancelled: "Cancelled" };

export interface JobView {
  job: JobOrder;
  party?: Party;
  unit?: Unit;
  send?: Item;
  get?: Item;
  order?: SalesOrder;
  moves: JobMove[];
  bills: JobBill[];
  /** Out: sent to the job worker. In: the party's goods taken in. */
  sent: Milli;
  /** Out: what was used of the sent goods. In: what was worked on. */
  used: Milli;
  /** What came back made (out) or was made and returned (in). */
  made: Milli;
  returned: Milli;
  /** Goods still at the other side: ours at the job worker, or theirs with us. */
  left: Milli;
  lossKg: Milli;
  shortKg: Milli;
  shortValue: Paise;
  charges: Paise;
  billed: Paise;
  unbilled: JobMove[];
  /** Days the oldest goods still at the other side have been there. */
  age: number;
  /** Out only: days left before the one-year limit. */
  daysLeft: number;
  state: JobState;
}

/**
 * What a job order still has on the other side, read from its own challans: what went out less what the work used,
 * and for work taken in, what was made and not yet returned. Two orders drawing on the same lot never mix.
 */
export function jobBalance(r: R, job: JobOrder, moves: JobMove[] = r.by("jobMoves", "job", job.id)): { inputs: Milli; made: Milli } {
  const out = job.way === "out";
  const qty = (kind: JobMove["kind"]) => moves.filter((m) => m.kind === kind).reduce((a, m) => a + m.qty, 0);
  const used = moves
    .filter((m) => m.kind === (out ? "receive" : "work") && m.productionId)
    .reduce((a, m) => a + (r.get("productions", m.productionId)?.inputs.reduce((b, x) => b + x.qty, 0) ?? 0), 0);
  return { inputs: qty(out ? "send" : "take") - used, made: out ? 0 : qty("work") - qty("return") };
}
export function jobView(r: R, job: JobOrder, today: Day): JobView {
  const moves = r
    .by("jobMoves", "job", job.id)
    .slice()
    .sort((a, b) => (a.date === b.date ? a.number.localeCompare(b.number) : a.date < b.date ? -1 : 1));
  const bills = r.by("jobBills", "job", job.id);
  const sum = (kind: JobMove["kind"], f: (m: JobMove) => number = (m) => m.qty) => moves.filter((m) => m.kind === kind).reduce((a, m) => a + f(m), 0);
  const prodIn = (kinds: JobMove["kind"][]) =>
    moves
      .filter((m) => kinds.includes(m.kind) && m.productionId)
      .reduce((a, m) => a + (r.get("productions", m.productionId)?.inputs.reduce((b, x) => b + x.qty, 0) ?? 0), 0);
  const out = job.way === "out";
  const bal = jobBalance(r, job, moves);
  const left = bal.inputs + bal.made;
  const firstIn = moves.find((m) => m.kind === (out ? "send" : "take"))?.date ?? "";
  const age = left > 0 && firstIn ? diffDays(today, firstIn) : 0;
  const billable = moves.filter((m) => m.kind === (out ? "receive" : "return"));
  const charges = billable.reduce((a, m) => a + mulDiv(m.qty, job.rate, 1000), 0);
  const unbilled = billable.filter((m) => !m.billId);
  const state: JobState =
    job.status === "closed" ? "closed" : job.status === "cancelled" ? "cancelled" : moves.length === 0 ? "waiting" : left > 0 ? "out" : unbilled.length > 0 ? "back" : "billed";
  return {
    job,
    party: r.get("parties", job.partyId),
    unit: r.get("units", job.unitId),
    send: r.get("items", job.sendItemId),
    get: r.get("items", job.getItemId),
    order: job.orderId ? r.get("salesOrders", job.orderId) : undefined,
    moves,
    bills,
    sent: sum(out ? "send" : "take"),
    used: prodIn(out ? ["receive"] : ["work"]),
    made: sum(out ? "receive" : "work"),
    returned: out ? sum("receive") : sum("return"),
    left,
    lossKg: moves.reduce((a, m) => a + m.lossKg, 0),
    shortKg: moves.reduce((a, m) => a + m.shortKg, 0),
    shortValue: moves.reduce((a, m) => a + m.shortValue, 0),
    charges,
    billed: bills.reduce((a, b) => a + b.charges, 0),
    unbilled,
    age,
    daysLeft: out && left > 0 ? INPUT_DAYS - age : 0,
    state,
  };
}
export const jobsOf = (r: R, tenantId: string, today: Day): JobView[] =>
  r
    .all("jobOrders")
    .filter((j) => j.tenantId === tenantId)
    .map((j) => jobView(r, j, today))
    .sort((a, b) => (a.job.date === b.job.date ? b.job.number.localeCompare(a.job.number) : a.job.date < b.job.date ? 1 : -1));

export interface PartyStock {
  way: "out" | "in";
  party?: Party;
  unit?: Unit;
  item?: Item;
  lot: string;
  lotId: string;
  location?: Location;
  qty: Milli;
  /** Ours at a job worker carries its value; a party's goods with us carry none. */
  value: Paise;
  since: Day;
  days: number;
  daysLeft: number;
  jobs: string[];
}
/** Goods on the other side of job work: ours at job workers, and parties' goods with us. */
export function partyStock(r: R, tenantId: string, today: Day): PartyStock[] {
  const moves = r.all("jobMoves").filter((m) => m.tenantId === tenantId);
  const jobs = new Map(r.all("jobOrders").filter((j) => j.tenantId === tenantId).map((j) => [j.id, j]));
  const rows: PartyStock[] = [];
  for (const b of r.all("stockBals")) {
    if (b.tenantId !== tenantId || b.qty <= 0) continue;
    const loc = r.get("locations", b.locationId);
    if (!loc) continue;
    const out = loc.kind === "party" && b.ownerId === OWN;
    const inn = b.ownerId !== OWN;
    if (!out && !inn) continue;
    const partyId = out ? (loc.partyId ?? "") : b.ownerId;
    const mine = moves.filter((m) => m.lotId === b.lotId && jobs.get(m.jobId)?.partyId === partyId);
    const since = mine.filter((m) => m.kind === (out ? "send" : "take") || m.kind === "work").map((m) => m.date).sort()[0] ?? "";
    const days = since ? diffDays(today, since) : 0;
    rows.push({
      way: out ? "out" : "in",
      party: r.get("parties", partyId),
      unit: r.get("units", loc.unitId),
      item: r.get("items", b.itemId),
      lot: r.get("lots", b.lotId)?.code ?? "",
      lotId: b.lotId,
      location: loc,
      qty: b.qty,
      value: out ? b.value : 0,
      since,
      days,
      daysLeft: out ? INPUT_DAYS - days : 0,
      jobs: [...new Set(mine.map((m) => jobs.get(m.jobId)?.number ?? ""))].filter(Boolean),
    });
  }
  return rows.sort((a, b) => b.days - a.days);
}
export const AGE_BUCKETS: [string, number][] = [["Up to 30 days", 30], ["31 to 90 days", 90], ["91 to 180 days", 180], ["181 to 365 days", 365], ["Over a year", Number.MAX_SAFE_INTEGER]];
export const bucketOf = (days: number): string => AGE_BUCKETS.find(([, top]) => days <= top)![0];

/** The half-year an ITC-04 return covers: April to September, or October to March. Due on the 25th after it ends. */
export function itc04Period(d: Day): { from: Day; to: Day; due: Day; label: string } {
  const y = Number(d.slice(0, 4));
  const m = Number(d.slice(5, 7));
  if (m >= 4 && m <= 9) return { from: `${y}-04-01`, to: `${y}-09-30`, due: `${y}-10-25`, label: `April to September ${y}` };
  const start = m >= 10 ? y : y - 1;
  return { from: `${start}-10-01`, to: `${start + 1}-03-31`, due: `${start + 1}-04-25`, label: `October ${start} to March ${start + 1}` };
}
export const previousPeriod = (d: Day) => itc04Period(addDays(itc04Period(d).from, -1));

export interface Itc04Row {
  table: "4" | "5A";
  party?: Party;
  registered: boolean;
  gstin: string;
  state: string;
  challan: string;
  challanDate: Day;
  /** For goods received back: the challan they first went out on. */
  original: string;
  originalDate: Day;
  item?: Item;
  qty: Milli;
  uom: string;
  value: Paise;
  lossQty: Milli;
  moveId: string;
}
/**
 * Rows for ITC-04 from our own challans: table 4 for goods sent to job workers, table 5A for goods received back
 * from the same job worker. Simulated: nothing is filed.
 */
export function itc04Rows(r: R, tenantId: string, from: Day, to: Day): Itc04Row[] {
  const out: Itc04Row[] = [];
  for (const j of r.all("jobOrders")) {
    if (j.tenantId !== tenantId || j.way !== "out") continue;
    const party = r.get("parties", j.partyId);
    const head = { party, registered: !!party?.gstin, gstin: party?.gstin ?? "", state: party?.state ?? "" };
    const moves = r.by("jobMoves", "job", j.id).slice().sort((a, b) => (a.date < b.date ? -1 : 1));
    const sends = moves.filter((m) => m.kind === "send");
    for (const m of moves) {
      if (m.date < from || m.date > to) continue;
      if (m.kind === "send") {
        const item = r.get("items", m.itemId);
        out.push({ table: "4", ...head, challan: m.number, challanDate: m.date, original: "", originalDate: "", item, qty: m.qty, uom: item?.uom ?? "", value: m.value, lossQty: 0, moveId: m.id });
      } else if (m.kind === "receive") {
        // One row for each input that came back as goods made, with the challan it first went out on.
        const prod = r.get("productions", m.productionId);
        const kgIn = prod?.inputs.reduce((a, x) => a + (x.kg ?? x.qty), 0) ?? 0;
        for (const x of prod?.inputs ?? []) {
          const first = sends.find((s) => s.lotId === x.lotId && s.itemId === x.itemId);
          const item = r.get("items", x.itemId);
          const lossQty = kgIn > 0 ? mulDiv(m.lossKg + m.shortKg, x.kg ?? x.qty, kgIn) : 0;
          out.push({ table: "5A", ...head, challan: m.partyRef || m.number, challanDate: m.date, original: first?.number ?? "", originalDate: first?.date ?? "", item, qty: x.qty, uom: item?.uom ?? "", value: x.value, lossQty, moveId: m.id });
        }
      }
    }
  }
  return out.sort((a, b) => (a.table === b.table ? (a.challanDate < b.challanDate ? -1 : 1) : a.table < b.table ? -1 : 1));
}
