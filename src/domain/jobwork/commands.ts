import { z } from "zod";
import { fmtMoney, fmtQu, mulDiv, type Milli, type Paise } from "@/engine/num";
import { checkPeriod, command, groupNumber, must, newId, notFuture, requireUnit, rule, zDay, zNonNeg, zPos, zText, type Ctx, type T } from "../core";
import { balanceAt, drawPkgs, makePkg } from "../inventory/packages";
import { freeAt } from "../inventory/queries";
import { jobBalance } from "./queries";
import { postVoucher } from "../ledgers/gl";
import { postStock } from "../ledgers/stock";
import { placeFor } from "../org/places";
import { lotFor, postProduction } from "../production/post";
import { weighOf } from "../production/weight";
import type { Item, JobBill, JobMove, JobOrder, Location, LocationUse, Pkg, Unit } from "../schema";

/** Where goods of each kind are kept when they come home. */
const HOME: Record<string, LocationUse> = { cotton: "bale", mixing: "bale", yarn: "yarn", grey: "grey", finished: "finished", garment: "goods", trim: "trims", packing: "trims", dye: "dyes", chemical: "dyes", waste: "waste" };
export const homeFor = (tx: T, unitId: string, item: Item): Location => placeFor(tx, unitId, HOME[item.kind] ?? "stores");
const PKG_KIND: Record<string, Pkg["kind"]> = { yarn: "bag", grey: "roll", finished: "roll", garment: "carton", cotton: "bale" };
export const pkgKindFor = (item: Item): Pkg["kind"] => PKG_KIND[item.kind] ?? "box";

/** The place that stands for a job worker's premises in a unit's books. Made the first time goods go there. */
export function partyPlace(tx: T, ctx: Ctx, unitId: string, partyId: string): Location {
  const hit = tx.by("locations", "unit", unitId).find((l) => l.kind === "party" && l.partyId === partyId);
  if (hit) return hit;
  const unit = must(tx, "units", unitId);
  const party = must(tx, "parties", partyId);
  return tx.insert("locations", { id: newId(tx, "loc"), tenantId: ctx.tenantId, code: `${unit.code}-JW-${party.code.replace(/^[A-Z]-/, "")}`, name: `At ${party.name}`, active: true, unitId, kind: "party", use: "", partyId });
}

const openJob = (tx: T, ctx: Ctx, id: string, way: JobOrder["way"]): { job: JobOrder; unit: Unit } => {
  const job = must(tx, "jobOrders", id);
  rule(job.status === "open", `Job order ${job.number} is ${job.status}.`, "jobId");
  rule(job.way === way, way === "out" ? "This job order is for a party's goods, not ours." : "This job order is for our goods sent out.", "jobId");
  const unit = must(tx, "units", job.unitId);
  requireUnit(tx, ctx, unit.id);
  return { job, unit };
};
const moveNumber = (tx: T, ctx: Ctx, date: string) => groupNumber(tx, ctx, "jobmove", date);
const splitInto = (qty: Milli, n: number): Milli[] => {
  const k = Math.max(1, Math.min(n, 200));
  const base = Math.floor(qty / k);
  return Array.from({ length: k }, (_, i) => (i === k - 1 ? qty - base * (k - 1) : base)).filter((q) => q > 0);
};
const blank = { lotId: "", kg: 0, pkgIds: [] as string[], value: 0, lossKg: 0, shortKg: 0, shortValue: 0, productionId: "", vehicle: "", partyRef: "", billId: "", note: "" };

export const createJob = command({
  name: "jobwork.order",
  module: "jobwork",
  action: "create",
  input: z.object({
    date: zDay,
    way: z.enum(["out", "in"]),
    unitId: z.string().min(1, "Choose the unit."),
    partyId: z.string().min(1, "Choose the party."),
    process: zText("the process"),
    sendItemId: z.string().min(1, "Choose what goes."),
    getItemId: z.string().min(1, "Choose what comes back."),
    qty: zPos,
    rate: zPos,
    lossBp: zNonNeg.max(2000, "More than 20% loss looks wrong."),
    dueOn: zDay,
    orderId: z.string(),
    partyRef: z.string(),
    note: z.string(),
  }),
  run: (tx, i, ctx): JobOrder => {
    const unit = must(tx, "units", i.unitId);
    requireUnit(tx, ctx, unit.id);
    rule(unit.dept !== "office", "Choose a production unit.", "unitId");
    notFuture(i.date, ctx);
    rule(i.dueOn >= i.date, "The due date is before the order date.", "dueOn");
    const party = must(tx, "parties", i.partyId);
    rule(i.way === "out" ? party.kinds.includes("jobworker") : party.kinds.includes("customer") || party.kinds.includes("jobworker"), i.way === "out" ? "Choose a job worker." : "Choose a customer or job worker.", "partyId");
    const send = must(tx, "items", i.sendItemId);
    homeFor(tx, unit.id, must(tx, "items", i.getItemId));
    if (i.way === "in") homeFor(tx, unit.id, send);
    if (i.orderId) rule(must(tx, "salesOrders", i.orderId).status === "confirmed", "That order is not open.", "orderId");
    return tx.insert("jobOrders", { ...i, id: newId(tx, "jwo"), tenantId: ctx.tenantId, number: groupNumber(tx, ctx, "joborder", i.date), partyRef: i.partyRef.trim(), status: "open", note: i.note.trim(), by: ctx.userId });
  },
  summary: (_i, o, r) => `Job order ${o.number} ${o.way === "out" ? "to" : "from"} ${r.get("parties", o.partyId)?.name}: ${o.process}`,
  ref: (_i, o) => o.id,
});

/** Our goods go out to the job worker on a delivery challan. They stay ours, at the job worker's place. */
export const sendJob = command({
  name: "jobwork.send",
  module: "jobwork",
  action: "post",
  input: z.object({ jobId: z.string(), date: zDay, itemId: z.string(), fromId: z.string().min(1, "Choose where it goes from."), lotId: z.string().min(1, "Choose the lot."), qty: zPos, pkgIds: z.array(z.string()), vehicle: z.string(), note: z.string() }),
  run: (tx, i, ctx): JobMove => {
    const { job, unit } = openJob(tx, ctx, i.jobId, "out");
    notFuture(i.date, ctx);
    rule(i.date >= job.date, "That is before the job order.", "date");
    checkPeriod(tx, unit.entityId, i.date);
    const from = must(tx, "locations", i.fromId);
    rule(from.unitId === unit.id && from.kind !== "party", `Send from a store of ${unit.name}.`, "fromId");
    // Most jobs send one item; weaving sends warp and weft, so any of our goods may go on the order's challans.
    const item = must(tx, "items", i.itemId || job.sendItemId);
    const at = { itemId: item.id, lotId: i.lotId, locationId: from.id };
    const here = balanceAt(tx, at);
    rule(here >= i.qty, `Not enough ${item.name} in ${from.name}: ${fmtQu(here, item.uom)} there.`, "qty");
    const free = freeAt(tx, at, here, job.orderId);
    rule(free >= i.qty, `${item.name} in ${from.name} is held for other orders: ${fmtQu(Math.max(0, free), item.uom)} free.`, "qty");
    const to = partyPlace(tx, ctx, unit.id, job.partyId);
    const id = newId(tx, "jwm");
    const number = moveNumber(tx, ctx, i.date);
    const reason = `Job work challan ${number}`;
    const pkgIds = drawPkgs(tx, ctx, at, i.qty, { pkgIds: i.pkgIds, moveTo: to.id }).map((d) => d.pkgId);
    const value = -postStock(tx, ctx, { ...at, date: i.date, qty: -i.qty, docType: "jobwork", docId: id, reason });
    postStock(tx, ctx, { ...at, locationId: to.id, date: i.date, qty: i.qty, value, docType: "jobwork", docId: id, reason });
    return tx.insert("jobMoves", { ...blank, id, tenantId: ctx.tenantId, number, date: i.date, jobId: job.id, kind: "send", itemId: item.id, lotId: i.lotId, qty: i.qty, kg: weighOf(item, i.qty) || i.qty, pkgIds, value, vehicle: i.vehicle.trim(), note: i.note.trim(), by: ctx.userId });
  },
  summary: (_i, o, r) => `Challan ${o.number}: ${fmtQu(o.qty, r.get("items", o.itemId)?.uom)} of ${r.get("items", o.itemId)?.name} sent for job work`,
  ref: (_i, o) => o.id,
});

/**
 * The job worker sends back what they made. It goes through the making engine: what was used at their place comes
 * off, what they made comes in at our store, and their charge is added to its cost as owed to them. Weight lost
 * within the allowance stays in the cost; more is a shortage, written off and recovered on their bill.
 */
export const receiveJob = command({
  name: "jobwork.receive",
  module: "jobwork",
  action: "post",
  input: z.object({
    jobId: z.string(),
    date: zDay,
    used: z.array(z.object({ itemId: z.string(), lotId: z.string().min(1, "Choose the lot."), qty: zPos })).min(1, "Say what was used."),
    lot: zText("the lot"),
    qty: zPos,
    kg: zPos,
    pieces: z.number("Enter how many.").int().min(1, "At least one.").max(200, "More than 200 at once looks wrong."),
    partyRef: z.string(),
    note: z.string(),
  }),
  run: (tx, i, ctx): JobMove => {
    const { job, unit } = openJob(tx, ctx, i.jobId, "out");
    rule(i.date >= job.date, "That is before the job order.", "date");
    const get = must(tx, "items", job.getItemId);
    const at = partyPlace(tx, ctx, unit.id, job.partyId);
    const used = i.used.map((u) => ({ ...u, item: must(tx, "items", u.itemId || job.sendItemId) }));
    const kgIn = used.reduce((a, u) => a + (weighOf(u.item, u.qty) || u.qty), 0);
    const usedQty = used.reduce((a, u) => a + u.qty, 0);
    const there = jobBalance(tx, job).inputs;
    rule(usedQty <= there, `Only ${fmtQu(there, must(tx, "items", job.sendItemId).uom)} sent on this order is still at the job worker.`, "used");
    rule(i.kg <= kgIn, `More came back than was used: ${kgIn / 1000} kg used, ${i.kg / 1000} kg back.`, "kg");
    const allowed = mulDiv(kgIn, job.lossBp, 10_000);
    const loss = kgIn - i.kg;
    const id = newId(tx, "jwm");
    const lot = lotFor(tx, ctx, get.id, i.lot, i.date, { job: job.number });
    const home = homeFor(tx, unit.id, get);
    const prod = postProduction(tx, ctx, {
      kind: "jobwork",
      date: i.date,
      shift: unit.shifts[0]!,
      unitId: unit.id,
      refId: id,
      orderId: job.orderId,
      takes: used.map((u, n) => ({ itemId: u.item.id, lotId: u.lotId, locationId: at.id, qty: u.qty, kg: weighOf(u.item, u.qty) || u.qty, field: `used.${n}.qty` })),
      makes: [{ itemId: get.id, lotId: lot.id, locationId: home.id, qty: i.qty, kg: i.kg, rate: job.rate, pieces: splitInto(i.qty, i.pieces).map((q) => ({ kind: pkgKindFor(get), qty: q, attrs: { job: job.number } })) }],
      lossQty: loss,
      keepQty: allowed,
      makingKey: "grni",
      note: `${job.process} by ${must(tx, "parties", job.partyId).name}`,
    });
    const number = moveNumber(tx, ctx, i.date);
    return tx.insert("jobMoves", {
      ...blank,
      id,
      tenantId: ctx.tenantId,
      number,
      date: i.date,
      jobId: job.id,
      kind: "receive",
      itemId: get.id,
      lotId: lot.id,
      qty: i.qty,
      kg: i.kg,
      pkgIds: prod.outputs.flatMap((o) => o.pieces.map((p) => p.pkgId)),
      value: prod.outputs.reduce((a, o) => a + o.value, 0),
      lossKg: Math.min(loss, allowed),
      shortKg: Math.max(0, loss - allowed),
      shortValue: prod.lossValue,
      productionId: prod.id,
      partyRef: i.partyRef.trim(),
      note: i.note.trim(),
      by: ctx.userId,
    });
  },
  summary: (_i, o, r) => `Received ${fmtQu(o.qty, r.get("items", o.itemId)?.uom)} of ${r.get("items", o.itemId)?.name} from job work${o.shortKg ? `, ${o.shortKg / 1000} kg short` : ""}`,
  ref: (_i, o) => o.id,
});

/** A party's goods come in for us to work on. They are theirs: counted, labelled, never valued. */
export const takeIn = command({
  name: "jobwork.take",
  module: "jobwork",
  action: "post",
  input: z.object({ jobId: z.string(), date: zDay, lot: zText("the party's lot"), qty: zPos, pieces: z.number("Enter how many.").int().min(1, "At least one.").max(200, "More than 200 at once looks wrong."), partyRef: zText("the party's challan number"), vehicle: z.string(), note: z.string() }),
  run: (tx, i, ctx): JobMove => {
    const { job, unit } = openJob(tx, ctx, i.jobId, "in");
    notFuture(i.date, ctx);
    rule(i.date >= job.date, "That is before the job order.", "date");
    const item = must(tx, "items", job.sendItemId);
    const home = homeFor(tx, unit.id, item);
    const lot = lotFor(tx, ctx, item.id, i.lot, i.date, { owner: job.partyId });
    const id = newId(tx, "jwm");
    const number = moveNumber(tx, ctx, i.date);
    const at = { itemId: item.id, lotId: lot.id, locationId: home.id, ownerId: job.partyId };
    postStock(tx, ctx, { ...at, date: i.date, qty: i.qty, docType: "jobwork", docId: id, reason: `Party goods in, ${number}` });
    const pkgIds = splitInto(i.qty, i.pieces).map((q) => makePkg(tx, ctx, at, pkgKindFor(item), q, { job: job.number }).id);
    return tx.insert("jobMoves", { ...blank, id, tenantId: ctx.tenantId, number, date: i.date, jobId: job.id, kind: "take", itemId: item.id, lotId: lot.id, qty: i.qty, kg: weighOf(item, i.qty) || i.qty, pkgIds, partyRef: i.partyRef.trim(), vehicle: i.vehicle.trim(), note: i.note.trim(), by: ctx.userId });
  },
  summary: (_i, o, r) => `Party goods in, ${o.number}: ${fmtQu(o.qty, r.get("items", o.itemId)?.uom)} of ${r.get("items", o.itemId)?.name}`,
  ref: (_i, o) => o.id,
});

/** We do the work on a party's goods. The making engine moves them and keeps the weight honest; nothing is valued. */
export const workJob = command({
  name: "jobwork.work",
  module: "jobwork",
  action: "post",
  input: z.object({ jobId: z.string(), date: zDay, shift: z.string().min(1, "Choose the shift."), used: z.array(z.object({ lotId: z.string().min(1, "Choose the lot."), qty: zPos })).min(1, "Say what was used."), lot: zText("the lot"), qty: zPos, kg: zPos, pieces: z.number("Enter how many.").int().min(1, "At least one.").max(200, "More than 200 at once looks wrong."), note: z.string() }),
  run: (tx, i, ctx): JobMove => {
    const { job, unit } = openJob(tx, ctx, i.jobId, "in");
    rule(i.date >= job.date, "That is before the job order.", "date");
    const send = must(tx, "items", job.sendItemId);
    const get = must(tx, "items", job.getItemId);
    const from = homeFor(tx, unit.id, send);
    const kgIn = i.used.reduce((a, u) => a + (weighOf(send, u.qty) || u.qty), 0);
    const here = jobBalance(tx, job).inputs;
    rule(i.used.reduce((a, u) => a + u.qty, 0) <= here, `Only ${fmtQu(here, send.uom)} of the party's goods on this order is left to work.`, "used");
    rule(i.kg <= kgIn, `More was made than was used: ${kgIn / 1000} kg used, ${i.kg / 1000} kg made.`, "kg");
    const allowed = mulDiv(kgIn, job.lossBp, 10_000);
    const id = newId(tx, "jwm");
    const lot = lotFor(tx, ctx, get.id, i.lot, i.date, { owner: job.partyId, job: job.number });
    const prod = postProduction(tx, ctx, {
      kind: "jobwork",
      date: i.date,
      shift: i.shift,
      unitId: unit.id,
      refId: id,
      ownerId: job.partyId,
      takes: i.used.map((u, n) => ({ itemId: send.id, lotId: u.lotId, locationId: from.id, qty: u.qty, kg: weighOf(send, u.qty) || u.qty, field: `used.${n}.qty` })),
      makes: [{ itemId: get.id, lotId: lot.id, locationId: homeFor(tx, unit.id, get).id, qty: i.qty, kg: i.kg, pieces: splitInto(i.qty, i.pieces).map((q) => ({ kind: pkgKindFor(get), qty: q, attrs: { job: job.number } })) }],
      lossQty: kgIn - i.kg,
      note: `${job.process} for ${must(tx, "parties", job.partyId).name}`,
    });
    return tx.insert("jobMoves", {
      ...blank,
      id,
      tenantId: ctx.tenantId,
      number: moveNumber(tx, ctx, i.date),
      date: i.date,
      jobId: job.id,
      kind: "work",
      itemId: get.id,
      lotId: lot.id,
      qty: i.qty,
      kg: i.kg,
      pkgIds: prod.outputs.flatMap((o) => o.pieces.map((p) => p.pkgId)),
      lossKg: Math.min(kgIn - i.kg, allowed),
      shortKg: Math.max(0, kgIn - i.kg - allowed),
      productionId: prod.id,
      note: i.note.trim(),
      by: ctx.userId,
    });
  },
  summary: (_i, o, r) => `Job work done: ${fmtQu(o.qty, r.get("items", o.itemId)?.uom)} of ${r.get("items", o.itemId)?.name}`,
  ref: (_i, o) => o.id,
});

/** The party's finished goods go back to them on our challan. */
export const returnJob = command({
  name: "jobwork.return",
  module: "jobwork",
  action: "post",
  input: z.object({ jobId: z.string(), date: zDay, lotId: z.string().min(1, "Choose the lot."), qty: zPos, pkgIds: z.array(z.string()), vehicle: z.string(), note: z.string() }),
  run: (tx, i, ctx): JobMove => {
    const { job, unit } = openJob(tx, ctx, i.jobId, "in");
    notFuture(i.date, ctx);
    const item = must(tx, "items", job.getItemId);
    const home = homeFor(tx, unit.id, item);
    const at = { itemId: item.id, lotId: i.lotId, locationId: home.id, ownerId: job.partyId };
    const here = balanceAt(tx, at);
    rule(here >= i.qty, `Only ${fmtQu(here, item.uom)} of the party's ${item.name} is here.`, "qty");
    const id = newId(tx, "jwm");
    const number = moveNumber(tx, ctx, i.date);
    const pkgIds = drawPkgs(tx, ctx, at, i.qty, { pkgIds: i.pkgIds, status: "shipped" }).map((d) => d.pkgId);
    postStock(tx, ctx, { ...at, date: i.date, qty: -i.qty, docType: "jobwork", docId: id, reason: `Party goods back, ${number}` });
    return tx.insert("jobMoves", { ...blank, id, tenantId: ctx.tenantId, number, date: i.date, jobId: job.id, kind: "return", itemId: item.id, lotId: i.lotId, qty: i.qty, kg: weighOf(item, i.qty) || i.qty, pkgIds, vehicle: i.vehicle.trim(), note: i.note.trim(), by: ctx.userId });
  },
  summary: (_i, o, r) => `Challan ${o.number}: ${fmtQu(o.qty, r.get("items", o.itemId)?.uom)} of ${r.get("items", o.itemId)?.name} returned to the party`,
  ref: (_i, o) => o.id,
});

/**
 * The bill for work done. Out: the job worker's bill clears what was owed on receipt, less what their shortage was
 * worth. In: our bill to the party for the goods returned, less anything we lost of theirs. Before GST, which comes
 * with the tax milestone.
 */
export const billJob = command({
  name: "jobwork.bill",
  module: "jobwork",
  action: "post",
  input: z.object({ jobId: z.string(), date: zDay, moveIds: z.array(z.string()).min(1, "Choose what the bill is for."), recovery: zNonNeg, partyRef: z.string() }),
  run: (tx, i, ctx): JobBill => {
    const job = must(tx, "jobOrders", i.jobId);
    rule(job.status !== "cancelled", "This job order is cancelled.");
    const unit = must(tx, "units", job.unitId);
    requireUnit(tx, ctx, unit.id);
    notFuture(i.date, ctx);
    if (job.way === "out") rule(i.partyRef.trim().length > 0, "Enter the job worker's bill number.", "partyRef");
    const want = job.way === "out" ? "receive" : "return";
    const moves = i.moveIds.map((id) => must(tx, "jobMoves", id));
    for (const m of moves) {
      rule(m.jobId === job.id && m.kind === want, job.way === "out" ? "Choose receipts from this job worker." : "Choose goods returned to this party.", "moveIds");
      rule(!m.billId, `${m.number} is already billed.`, "moveIds");
      rule(m.date <= i.date, `${m.number} is after the bill date.`, "date");
    }
    const qty = moves.reduce((a, m) => a + m.qty, 0);
    const charges: Paise = moves.reduce((a, m) => a + mulDiv(m.qty, job.rate, 1000), 0);
    rule(i.recovery <= charges, "The recovery is more than the charges.", "recovery");
    const net = charges - i.recovery;
    const id = newId(tx, "jwb");
    const number = groupNumber(tx, ctx, "jobbill", i.date);
    const party = must(tx, "parties", job.partyId);
    const lines =
      job.way === "out"
        ? [{ account: "grni", dr: charges }, { account: "creditors", partyId: party.id, cr: net }, ...(i.recovery ? [{ account: "exp.loss", cr: i.recovery, note: "Shortage recovered" }] : [])]
        : [{ account: "debtors", partyId: party.id, dr: net }, ...(i.recovery ? [{ account: "exp.loss", dr: i.recovery, note: "Party goods short" }] : []), { account: "sales.jobwork", cr: charges }];
    const voucherId = postVoucher(tx, ctx, { entityId: unit.entityId, unitId: unit.id, date: i.date, type: job.way === "out" ? "purchase" : "sales", narration: `Job work bill ${number}, ${party.name}`, refType: "jobbill", refId: id, lines });
    for (const m of moves) tx.update("jobMoves", m.id, { billId: id });
    return tx.insert("jobBills", { id, tenantId: ctx.tenantId, number, date: i.date, jobId: job.id, way: job.way === "out" ? "in" : "out", moveIds: i.moveIds, qty, rate: job.rate, charges, recovery: i.recovery, net, partyRef: i.partyRef.trim(), voucherId, by: ctx.userId });
  },
  summary: (_i, o, r) => `Job work bill ${o.number}: ${fmtMoney(o.net)} ${o.way === "in" ? "owed to" : "due from"} ${r.get("parties", r.get("jobOrders", o.jobId)?.partyId ?? "")?.name}`,
  ref: (_i, o) => o.id,
});

/** Closes a job order once nothing is left at the other side, or cancels one that never moved. */
export const closeJob = command({
  name: "jobwork.close",
  module: "jobwork",
  action: "edit",
  input: z.object({ jobId: z.string(), cancel: z.boolean() }),
  run: (tx, i, ctx): JobOrder => {
    const job = must(tx, "jobOrders", i.jobId);
    rule(job.status === "open", `Job order ${job.number} is ${job.status}.`);
    requireUnit(tx, ctx, job.unitId);
    const moves = tx.by("jobMoves", "job", job.id);
    if (i.cancel) rule(moves.length === 0, "Goods have moved on this job order. Close it instead.");
    else {
      const bal = jobBalance(tx, job, moves);
      if (job.way === "out") rule(bal.inputs === 0, "Goods sent on this order are still at the job worker. Receive them or write them off first.");
      else rule(bal.inputs + bal.made === 0, "The party's goods from this order are still here. Return them first.");
      rule(!moves.some((m) => (m.kind === "receive" || m.kind === "return") && !m.billId), "Some work on this order is not billed yet.");
    }
    return tx.update("jobOrders", job.id, { status: i.cancel ? "cancelled" : "closed" });
  },
  summary: (i, o) => `Job order ${o.number} ${i.cancel ? "cancelled" : "closed"}`,
  ref: (_i, o) => o.id,
});

