import { z } from "zod";
import { addDays, fmtDay } from "@/engine/dates";
import { fmtMoneyShort, fmtQty, fmtQu, mulDiv, type Milli, type Paise } from "@/engine/num";
import { checkPeriod, command, groupNumber, must, newId, notFuture, notify, requireParty, requireUnit, rule, zDay, zNonNeg, zPos, zText, type Ctx, type R, type T } from "../core";
import { registerApproval, requestApproval, withdrawApprovals } from "../approvals";
import { fmtCur, fxFor, lineAmount, toInr } from "../money";
import { postVoucher } from "../ledgers/gl";
import { OWN, balId, postStock } from "../ledgers/stock";
import { byAccount } from "../inventory/commands";
import { PKG_NAME, balanceAt, drawPkgs, makePkg, pkgsAt } from "../inventory/packages";
import { freeAt, openRes } from "../inventory/queries";
import type { CottonContract, GateEntry, Grn, GrnLine, Indent, IndentLine, Pkg, PurchaseOrder, PurchaseReturn, Rfq, SupplierQuote } from "../schema";
import { OVER_BP, SHORT_BP, candyToKg, compareOffers, contractProgress, contractValue, lineOpen, poGoods, poInr, poValue } from "./queries";

const buyable = (r: R, ctx: Ctx, itemId: string, field: string) => {
  const it = r.get("items", itemId);
  rule(it && it.tenantId === ctx.tenantId, "Choose an item.", field);
  rule(it.active, `${it.name} is closed.`, field);
  return it;
};

/* ---------- indents ---------- */
export const raiseIndent = command({
  name: "procurement.raiseIndent",
  module: "procurement",
  action: "create",
  input: z.object({
    unitId: z.string().min(1, "Choose a unit."),
    orderId: z.string(),
    needBy: zDay,
    reason: zText("why it is needed"),
    lines: z.array(z.object({ itemId: z.string().min(1, "Choose an item."), qty: zPos, note: z.string() })).min(1, "Add at least one line."),
  }),
  run: (tx, i, ctx): Indent => {
    requireUnit(tx, ctx, i.unitId);
    const unit = must(tx, "units", i.unitId);
    rule(i.needBy >= ctx.today, "The date needed has passed.", "needBy");
    if (i.orderId) rule(must(tx, "salesOrders", i.orderId).status === "confirmed", "That order is not open.", "orderId");
    const seen = new Set<string>();
    const lines: IndentLine[] = i.lines.map((l, n) => {
      const it = buyable(tx, ctx, l.itemId, `lines.${n}.itemId`);
      rule(!seen.has(it.id), `${it.name} is entered twice.`, `lines.${n}.itemId`);
      seen.add(it.id);
      return { ...l, id: `l${n + 1}`, ordered: 0 };
    });
    const id = newId(tx, "ind");
    const number = groupNumber(tx, ctx, "indent", ctx.today);
    const worth = lines.reduce((a, l) => a + lineAmount(l.qty, must(tx, "items", l.itemId).stdRate), 0);
    const first = must(tx, "items", lines[0]!.itemId);
    const waiting = requestApproval(tx, ctx, { docType: "indent", docId: id, title: `Indent ${number}: ${unit.name}`, detail: `${first.name}${lines.length > 1 ? ` and ${lines.length - 1} more` : ""} · about ${fmtMoneyShort(worth)} · needed ${fmtDay(i.needBy)}`, amount: worth });
    return tx.insert("indents", { id, tenantId: ctx.tenantId, number, date: ctx.today, entityId: unit.entityId, unitId: unit.id, orderId: i.orderId, needBy: i.needBy, reason: i.reason, lines, status: waiting ? "waiting" : "approved", by: ctx.userId });
  },
  summary: (_i, o) => `Raised indent ${o.number}: ${o.lines.length} ${o.lines.length === 1 ? "line" : "lines"}`,
  ref: (_i, o) => o.id,
});
export const cancelIndent = command({
  name: "procurement.cancelIndent",
  module: "procurement",
  action: "create",
  input: z.object({ id: z.string(), reason: zText("why it is being cancelled") }),
  run: (tx, i, ctx): Indent => {
    const d = must(tx, "indents", i.id);
    requireUnit(tx, ctx, d.unitId);
    rule(d.status === "waiting" || d.status === "approved", "This indent is already closed.");
    rule(d.lines.every((l) => l.ordered === 0), "Part of it is already ordered.");
    rule(!tx.all("rfqs").some((q) => q.status === "open" && q.lines.some((l) => l.indentId === d.id)), "Suppliers have been asked to quote for it. Cancel that first.");
    withdrawApprovals(tx, ctx, "indent", d.id, "Indent cancelled");
    return tx.update("indents", d.id, { status: "cancelled", reason: `${d.reason}\nCancelled: ${i.reason}` });
  },
  summary: (i, o) => `Cancelled indent ${o.number}: ${i.reason}`,
  ref: (i) => i.id,
});
registerApproval("indent", {
  approve: (tx, ctx, id) => {
    const d = tx.update("indents", id, { status: "approved" });
    notify(tx, ctx, { roleId: "role_purchase", tone: "info", title: `Indent ${d.number} approved`, body: "Ready to buy.", href: `/supply/indents?id=${id}` });
  },
  reject: (tx, _ctx, id) => void tx.update("indents", id, { status: "rejected" }),
  href: (id) => `/supply/indents?id=${id}`,
});
/** Marks part of an indent as bought, or gives it back when an order falls through. */
function orderIndent(tx: T, indentId: string, lineId: string, qty: Milli): void {
  const d = must(tx, "indents", indentId);
  const lines = d.lines.map((l) => (l.id === lineId ? { ...l, ordered: Math.max(0, l.ordered + qty) } : l));
  tx.update("indents", d.id, { lines, status: lines.every((l) => l.ordered >= l.qty) ? "ordered" : "approved" });
}

/* ---------- requests for quotation ---------- */
export const raiseRfq = command({
  name: "procurement.raiseRfq",
  module: "procurement",
  action: "edit",
  input: z.object({
    unitId: z.string().min(1, "Choose a unit."),
    replyBy: zDay,
    supplierIds: z.array(z.string()).min(1, "Choose at least one supplier."),
    lines: z.array(z.object({ itemId: z.string().min(1, "Choose an item."), qty: zPos, indentId: z.string(), indentLineId: z.string() })).min(1, "Add at least one line."),
  }),
  run: (tx, i, ctx): Rfq => {
    const unit = must(tx, "units", i.unitId);
    rule(i.replyBy >= ctx.today, "The reply date has passed.", "replyBy");
    for (const s of i.supplierIds) requireParty(tx, ctx, s, ["supplier"], "supplierIds");
    const seen = new Set<string>();
    i.lines.forEach((l, n) => {
      buyable(tx, ctx, l.itemId, `lines.${n}.itemId`);
      rule(!seen.has(l.itemId), "The same item is entered twice.", `lines.${n}.itemId`);
      seen.add(l.itemId);
      if (l.indentId) checkIndentLine(tx, l.indentId, l.indentLineId, l.qty, n);
    });
    return tx.insert("rfqs", { id: newId(tx, "rfq"), tenantId: ctx.tenantId, number: groupNumber(tx, ctx, "rfq", ctx.today), date: ctx.today, entityId: unit.entityId, unitId: unit.id, replyBy: i.replyBy, supplierIds: i.supplierIds, lines: i.lines.map((l, n) => ({ ...l, id: `l${n + 1}` })), status: "open", awardedTo: "", awardReason: "", by: ctx.userId });
  },
  summary: (i, o) => `Asked ${i.supplierIds.length} ${i.supplierIds.length === 1 ? "supplier" : "suppliers"} to quote in ${o.number}`,
  ref: (_i, o) => o.id,
});
function checkIndentLine(tx: T, indentId: string, lineId: string, qty: Milli, n: number): void {
  const d = must(tx, "indents", indentId);
  rule(d.status === "approved", `Indent ${d.number} is not approved.`, `lines.${n}.qty`);
  const l = d.lines.find((x) => x.id === lineId);
  rule(l, `Indent ${d.number} has no such line.`, `lines.${n}.qty`);
  rule(qty <= mulDiv(l.qty - l.ordered, 10_000 + OVER_BP, 10_000), `Indent ${d.number} has ${fmtQty(l.qty - l.ordered, 2)} left to buy.`, `lines.${n}.qty`);
}
export const recordOffer = command({
  name: "procurement.recordOffer",
  module: "procurement",
  action: "edit",
  input: z.object({
    rfqId: z.string(),
    partyId: z.string().min(1, "Choose the supplier."),
    payTermId: z.string().min(1, "Choose a payment term."),
    freight: zNonNeg,
    lines: z.array(z.object({ rfqLineId: z.string(), rate: zNonNeg, leadDays: zNonNeg })),
    note: z.string(),
  }),
  run: (tx, i, ctx): SupplierQuote => {
    const q = must(tx, "rfqs", i.rfqId);
    rule(q.status === "open", "This request is closed.");
    rule(q.supplierIds.includes(i.partyId), "That supplier was not asked.", "partyId");
    must(tx, "payTerms", i.payTermId);
    rule(i.lines.some((l) => l.rate > 0), "Enter at least one rate.", "lines.0.rate");
    for (const l of i.lines) rule(q.lines.some((x) => x.id === l.rfqLineId), "A line does not belong to this request.");
    const had = tx.by("supplierQuotes", "rfq", q.id).find((x) => x.partyId === i.partyId);
    if (had) return tx.update("supplierQuotes", had.id, { ...i, date: ctx.today });
    return tx.insert("supplierQuotes", { ...i, id: newId(tx, "sq"), tenantId: ctx.tenantId, date: ctx.today });
  },
  summary: (i, _o, r) => `Offer from ${r.get("parties", i.partyId)?.name} on ${r.get("rfqs", i.rfqId)?.number}`,
  ref: (i) => i.rfqId,
});
export const awardRfq = command({
  name: "procurement.awardRfq",
  module: "procurement",
  action: "post",
  input: z.object({ id: z.string(), partyId: z.string(), reason: z.string() }),
  run: (tx, i, ctx): PurchaseOrder => {
    const q = must(tx, "rfqs", i.id);
    rule(q.status === "open", "This request is closed.");
    const { offers, best } = compareOffers(tx, q);
    const pick = offers.find((o) => o.partyId === i.partyId);
    rule(pick, "That supplier has not quoted.", "partyId");
    rule(pick.complete, `${pick.name} has not quoted for every line.`, "partyId");
    rule(pick.partyId === best?.partyId || i.reason.trim() !== "", "Say why the lowest offer was not taken.", "reason");
    tx.update("rfqs", q.id, { status: "awarded", awardedTo: i.partyId, awardReason: i.reason.trim() });
    return makePo(tx, ctx, {
      unitId: q.unitId,
      partyId: i.partyId,
      payTermId: pick.quote.payTermId,
      dueOn: addDays(ctx.today, pick.lead),
      freight: pick.freight,
      rfqId: q.id,
      contractId: "",
      orderId: "",
      note: "",
      lines: q.lines.map((l) => ({ itemId: l.itemId, qty: l.qty, rate: pick.quote.lines.find((x) => x.rfqLineId === l.id)!.rate, indentId: l.indentId, indentLineId: l.indentLineId })),
    });
  },
  summary: (i, o, r) => `Awarded ${r.get("rfqs", i.id)?.number} to ${r.get("parties", i.partyId)?.name}: purchase order ${o.number}`,
  ref: (i) => i.id,
});
export const cancelRfq = command({
  name: "procurement.cancelRfq",
  module: "procurement",
  action: "cancel",
  input: z.object({ id: z.string(), reason: zText("why it is being cancelled") }),
  run: (tx, i): Rfq => {
    rule(must(tx, "rfqs", i.id).status === "open", "This request is already closed.");
    return tx.update("rfqs", i.id, { status: "cancelled", awardReason: i.reason });
  },
  summary: (i, o) => `Cancelled ${o.number}: ${i.reason}`,
  ref: (i) => i.id,
});

/* ---------- purchase orders ---------- */
interface PoInput {
  unitId: string;
  partyId: string;
  payTermId: string;
  dueOn: string;
  freight: number;
  rfqId: string;
  contractId: string;
  orderId: string;
  note: string;
  lines: { itemId: string; qty: Milli; rate: number; indentId: string; indentLineId: string }[];
}
function makePo(tx: T, ctx: Ctx, i: PoInput): PurchaseOrder {
  const p = requireParty(tx, ctx, i.partyId, ["supplier"]);
  const unit = must(tx, "units", i.unitId);
  must(tx, "payTerms", i.payTermId);
  rule(i.dueOn >= ctx.today, "The delivery date has passed.", "dueOn");
  if (i.orderId) rule(must(tx, "salesOrders", i.orderId).status === "confirmed", "That sales order is not open.", "orderId");
  i.lines.forEach((l, n) => {
    buyable(tx, ctx, l.itemId, `lines.${n}.itemId`);
    if (l.indentId) {
      checkIndentLine(tx, l.indentId, l.indentLineId, l.qty, n);
      orderIndent(tx, l.indentId, l.indentLineId, l.qty);
    }
  });
  const id = newId(tx, "po");
  const number = groupNumber(tx, ctx, "po", ctx.today);
  const po: PurchaseOrder = {
    id,
    tenantId: ctx.tenantId,
    number,
    date: ctx.today,
    entityId: unit.entityId,
    unitId: unit.id,
    partyId: p.id,
    currency: p.currency,
    fx: fxFor(tx, ctx.tenantId, p.currency),
    payTermId: i.payTermId,
    dueOn: i.dueOn,
    lines: i.lines.map((l, n) => ({ ...l, id: `l${n + 1}`, received: 0, accepted: 0 })),
    freight: i.freight,
    rfqId: i.rfqId,
    contractId: i.contractId,
    orderId: i.orderId,
    status: "open",
    note: i.note,
    by: ctx.userId,
  };
  // A call-off from an approved contract has already been agreed.
  const waiting =
    !i.contractId &&
    requestApproval(tx, ctx, { docType: "po", docId: id, title: `Purchase order ${number}: ${p.name}`, detail: `${fmtCur(poValue(po), po.currency)} for ${unit.name} · due ${fmtDay(i.dueOn)}`, amount: poInr(po) });
  return tx.insert("purchaseOrders", { ...po, status: waiting ? "waiting" : "open" });
}
export const raisePo = command({
  name: "procurement.raisePo",
  module: "procurement",
  action: "post",
  input: z.object({
    unitId: z.string().min(1, "Choose a unit."),
    partyId: z.string().min(1, "Choose the supplier."),
    payTermId: z.string().min(1, "Choose a payment term."),
    dueOn: zDay,
    freight: zNonNeg,
    orderId: z.string(),
    note: z.string(),
    lines: z.array(z.object({ itemId: z.string().min(1, "Choose an item."), qty: zPos, rate: zPos, indentId: z.string(), indentLineId: z.string() })).min(1, "Add at least one line."),
  }),
  run: (tx, i, ctx): PurchaseOrder => makePo(tx, ctx, { ...i, rfqId: "", contractId: "" }),
  summary: (_i, o, r) => `Purchase order ${o.number} on ${r.get("parties", o.partyId)?.name}${o.status === "waiting" ? ", waits for approval" : ""}`,
  ref: (_i, o) => o.id,
});
function giveBack(tx: T, p: PurchaseOrder): void {
  for (const l of p.lines) if (l.indentId) orderIndent(tx, l.indentId, l.indentLineId, -(l.qty - l.accepted));
}
export const cancelPo = command({
  name: "procurement.cancelPo",
  module: "procurement",
  action: "cancel",
  input: z.object({ id: z.string(), reason: zText("why it is being cancelled") }),
  run: (tx, i, ctx): PurchaseOrder => {
    const p = must(tx, "purchaseOrders", i.id);
    rule(p.status === "open" || p.status === "waiting", "This order is already closed.");
    rule(p.lines.every((l) => l.received === 0), "Goods have been received. Close it short instead.");
    rule(!tx.by("gateEntries", "po", p.id).some((g) => g.status === "inside"), "A vehicle for this order is inside the gate.");
    withdrawApprovals(tx, ctx, "po", p.id, "Order cancelled");
    giveBack(tx, p);
    return tx.update("purchaseOrders", p.id, { status: "cancelled", note: p.note ? `${p.note}\nCancelled: ${i.reason}` : `Cancelled: ${i.reason}` });
  },
  summary: (i, o) => `Cancelled purchase order ${o.number}: ${i.reason}`,
  ref: (i) => i.id,
});
export const closePo = command({
  name: "procurement.closePo",
  module: "procurement",
  action: "cancel",
  input: z.object({ id: z.string(), reason: zText("why the rest is not wanted") }),
  run: (tx, i): PurchaseOrder => {
    const p = must(tx, "purchaseOrders", i.id);
    rule(p.status === "open", "This order is not open.");
    rule(!tx.by("gateEntries", "po", p.id).some((g) => g.status === "inside"), "A vehicle for this order is inside the gate.");
    return tx.update("purchaseOrders", p.id, { status: "closed", note: p.note ? `${p.note}\nClosed short: ${i.reason}` : `Closed short: ${i.reason}` });
  },
  summary: (i, o) => `Closed purchase order ${o.number} short: ${i.reason}`,
  ref: (i) => i.id,
});
registerApproval("po", {
  approve: (tx, ctx, id) => {
    const p = tx.update("purchaseOrders", id, { status: "open" });
    notify(tx, ctx, { roleId: "role_stores", tone: "info", title: `Purchase order ${p.number} released`, body: `${must(tx, "parties", p.partyId).name}, due ${fmtDay(p.dueOn)}`, href: `/supply/orders/${id}` });
  },
  reject: (tx, _ctx, id) => {
    const p = tx.update("purchaseOrders", id, { status: "rejected" });
    giveBack(tx, p);
  },
  href: (id) => `/supply/orders/${id}`,
});

/* ---------- cotton contracts ---------- */
export const saveContract = command({
  name: "procurement.saveContract",
  module: "procurement",
  action: "post",
  input: z.object({
    unitId: z.string().min(1, "Choose a unit."),
    partyId: z.string().min(1, "Choose the supplier."),
    itemId: z.string().min(1, "Choose the cotton."),
    station: zText("the station"),
    cropYear: zText("the crop year"),
    bales: z.number("Enter a number.").int().positive("Enter the number of bales."),
    qty: zPos,
    candyRate: zPos,
    spec: z.object({ staple: z.number().positive("Enter the staple."), micMin: z.number().positive(), micMax: z.number().positive(), strength: z.number().positive(), trash: z.number().min(0), moisture: z.number().min(0) }),
    deliveries: z.array(z.object({ month: z.string().regex(/^\d{4}-\d{2}$/, "Choose a month."), bales: z.number().int().positive("Enter bales.") })).min(1, "Add at least one delivery."),
    payTermId: z.string().min(1, "Choose a payment term."),
  }),
  run: (tx, i, ctx): CottonContract => {
    const p = requireParty(tx, ctx, i.partyId, ["supplier"]);
    const unit = must(tx, "units", i.unitId);
    const item = buyable(tx, ctx, i.itemId, "itemId");
    rule(item.kind === "cotton", "Choose a cotton or fibre.", "itemId");
    rule(i.spec.micMin <= i.spec.micMax, "The micronaire range is the wrong way round.", "spec.micMin");
    rule(i.deliveries.reduce((a, d) => a + d.bales, 0) === i.bales, `Deliveries must add up to ${i.bales} bales.`, "deliveries");
    const id = newId(tx, "cct");
    const number = groupNumber(tx, ctx, "contract", ctx.today);
    const c: CottonContract = { ...i, id, tenantId: ctx.tenantId, number, date: ctx.today, entityId: unit.entityId, status: "open", by: ctx.userId };
    const waiting = requestApproval(tx, ctx, { docType: "contract", docId: id, title: `Cotton contract ${number}: ${p.name}`, detail: `${i.bales} bales of ${item.name} at ${fmtMoneyShort(i.candyRate)} a candy`, amount: contractValue(c) });
    return tx.insert("contracts", { ...c, status: waiting ? "waiting" : "open" });
  },
  summary: (i, o) => `Cotton contract ${o.number}: ${i.bales} bales`,
  ref: (_i, o) => o.id,
});
registerApproval("contract", {
  approve: (tx, _ctx, id) => void tx.update("contracts", id, { status: "open" }),
  reject: (tx, _ctx, id) => void tx.update("contracts", id, { status: "rejected" }),
  href: (id) => `/supply/contracts?id=${id}`,
});
/** Orders part of a contract. The rate and quality are the contract's. */
export const callOff = command({
  name: "procurement.callOff",
  module: "procurement",
  action: "post",
  input: z.object({ contractId: z.string(), bales: z.number("Enter a number.").int().positive("Enter the number of bales."), dueOn: zDay, freight: zNonNeg }),
  run: (tx, i, ctx): PurchaseOrder => {
    const c = must(tx, "contracts", i.contractId);
    rule(c.status === "open", "This contract is not open.");
    const done = contractProgress(tx, c);
    const left = c.bales - done.calledBales;
    rule(i.bales <= left, `Only ${left} bales are left on this contract.`, "bales");
    const po = makePo(tx, ctx, {
      unitId: c.unitId,
      partyId: c.partyId,
      payTermId: c.payTermId,
      dueOn: i.dueOn,
      freight: i.freight,
      rfqId: "",
      contractId: c.id,
      orderId: "",
      note: `Call-off ${i.bales} bales from contract ${c.number}`,
      lines: [{ itemId: c.itemId, qty: mulDiv(c.qty, i.bales, c.bales), rate: candyToKg(c.candyRate), indentId: "", indentLineId: "" }],
    });
    if (i.bales === left) tx.update("contracts", c.id, { status: "closed" });
    return po;
  },
  summary: (i, o, r) => `Called off ${i.bales} bales from ${r.get("contracts", i.contractId)?.number}: ${o.number}`,
  ref: (i) => i.contractId,
});

/* ---------- gate ---------- */
export const gateIn = command({
  name: "procurement.gateIn",
  module: "procurement",
  action: "create",
  input: z.object({ date: zDay, poId: z.string().min(1, "Choose the purchase order."), challan: zText("the challan number"), vehicle: zText("the vehicle number"), driver: z.string(), gross: zNonNeg, tare: zNonNeg }),
  run: (tx, i, ctx): GateEntry => {
    const p = must(tx, "purchaseOrders", i.poId);
    rule(p.tenantId === ctx.tenantId && p.status === "open", "That purchase order is not open.", "poId");
    requireUnit(tx, ctx, p.unitId);
    notFuture(i.date, ctx);
    rule(i.date >= p.date, "The goods cannot arrive before they were ordered.", "date");
    rule(i.gross === 0 || i.gross > i.tare, "The loaded weight must be more than the empty weight.", "gross");
    const challan = i.challan.toUpperCase();
    const clash = tx.all("gateEntries").find((g) => g.partyId === p.partyId && g.challan === challan);
    rule(!clash, `This challan was already entered in ${clash?.number}.`, "challan");
    return tx.insert("gateEntries", { ...i, challan, vehicle: i.vehicle.toUpperCase(), id: newId(tx, "gat"), tenantId: ctx.tenantId, number: groupNumber(tx, ctx, "gate", i.date), entityId: p.entityId, unitId: p.unitId, partyId: p.partyId, inAt: ctx.now, outAt: "", status: "inside", by: ctx.userId });
  },
  summary: (_i, o) => `Gate entry ${o.number}: ${o.vehicle}, challan ${o.challan}`,
  ref: (_i, o) => o.id,
});
export const gateOut = command({
  name: "procurement.gateOut",
  module: "procurement",
  action: "create",
  input: z.object({ id: z.string() }),
  run: (tx, i, ctx): GateEntry => {
    const g = must(tx, "gateEntries", i.id);
    rule(g.status !== "left", "This vehicle has already left.");
    rule(g.status === "received", "The goods have not been received yet.");
    requireUnit(tx, ctx, g.unitId);
    return tx.update("gateEntries", g.id, { status: "left", outAt: ctx.now });
  },
  summary: (_i, o) => `${o.vehicle} left, gate entry ${o.number}`,
  ref: (i) => i.id,
});

/* ---------- goods receipt ---------- */
const zPart = z.object({ qty: zPos, attrs: z.record(z.string(), z.union([z.string(), z.number()])) });
export const postGrn = command({
  name: "procurement.postGrn",
  module: "inventory",
  action: "post",
  input: z.object({
    gateId: z.string().min(1, "Choose the gate entry."),
    date: zDay,
    locationId: z.string().min(1, "Choose where the goods go."),
    lines: z
      .array(
        z.object({
          poLineId: z.string(),
          qty: zNonNeg,
          rejected: zNonNeg,
          reason: z.string(),
          lot: z.string(),
          attrs: z.record(z.string(), z.union([z.string(), z.number()])),
          pkgKind: z.enum(Object.keys(PKG_NAME) as [Pkg["kind"], ...Pkg["kind"][]]),
          parts: z.array(zPart),
        }),
      )
      .min(1, "Add at least one line."),
  }),
  run: (tx, i, ctx): Grn => {
    const g = must(tx, "gateEntries", i.gateId);
    rule(g.status === "inside", "This gate entry has already been received.", "gateId");
    const p = must(tx, "purchaseOrders", g.poId);
    rule(p.status === "open", "The purchase order is not open.", "gateId");
    requireUnit(tx, ctx, p.unitId);
    notFuture(i.date, ctx);
    rule(i.date >= g.date, "Goods cannot be received before they came in.", "date");
    checkPeriod(tx, p.entityId, i.date);
    const loc = must(tx, "locations", i.locationId);
    rule(loc.unitId === p.unitId && loc.active, `Choose a location in ${must(tx, "units", p.unitId).name}.`, "locationId");
    const live = i.lines.filter((l) => l.qty > 0);
    rule(live.length > 0, "Enter what was received.", "lines.0.qty");
    const id = newId(tx, "grn");
    const number = groupNumber(tx, ctx, "grn", i.date);
    const goods = poGoods(p);
    const made: GrnLine[] = [];
    let poLines = p.lines;
    live.forEach((l) => {
      const n = i.lines.indexOf(l);
      const pl = poLines.find((x) => x.id === l.poLineId);
      rule(pl, "A line does not belong to this order.", `lines.${n}.qty`);
      const item = must(tx, "items", pl.itemId);
      rule(l.rejected <= l.qty, `${item.name}: more rejected than received.`, `lines.${n}.rejected`);
      const ok = l.qty - l.rejected;
      const most = mulDiv(pl.qty, 10_000 + OVER_BP, 10_000);
      rule(pl.accepted + ok <= most, `${item.name}: ${fmtQu(lineOpen(pl), item.uom)} is still due. Up to 5% over the order can be taken.`, `lines.${n}.qty`);
      rule(l.rejected === 0 || l.reason.trim() !== "", `Say why ${item.name} was rejected.`, `lines.${n}.reason`);
      const sum = l.parts.reduce((a, x) => a + x.qty, 0);
      rule(l.parts.length === 0 || sum === ok, `${item.name}: the packages add up to ${fmtQty(sum, 2)}, the accepted quantity is ${fmtQty(ok, 2)}.`, `lines.${n}.parts`);
      rule(l.parts.length <= 400, "Enter at most 400 packages at a time.", `lines.${n}.parts`);
      const code = l.lot.trim().toUpperCase() || `${number.slice(-5)}-${pl.id.toUpperCase()}`;
      const lot = tx.insert("lots", { id: newId(tx, "lot"), tenantId: ctx.tenantId, code, itemId: item.id, attrs: l.attrs, createdOn: i.date });
      const at = { itemId: item.id, lotId: lot.id, locationId: loc.id };
      const gross = lineAmount(ok, pl.rate);
      const value: Paise = toInr(gross + (goods === 0 ? 0 : mulDiv(p.freight, gross, goods)), p.fx);
      if (ok > 0) {
        postStock(tx, ctx, { ...at, date: i.date, qty: ok, value, docType: "grn", docId: id, reason: `Received ${number} from ${must(tx, "parties", p.partyId).name}` });
        for (const x of l.parts) makePkg(tx, ctx, at, l.pkgKind, x.qty, { ...x.attrs, grn: number });
      }
      // What was bought for an order is held for it as soon as it arrives.
      if (ok > 0 && p.orderId && tx.get("salesOrders", p.orderId)?.status === "confirmed") {
        tx.insert("reservations", { ...at, id: newId(tx, "res"), tenantId: ctx.tenantId, date: i.date, orderId: p.orderId, qty: ok, used: 0, status: "active", by: ctx.userId });
      }
      // Rejected goods are in our yard but still belong to the supplier.
      if (l.rejected > 0) postStock(tx, ctx, { ...at, ownerId: p.partyId, date: i.date, qty: l.rejected, docType: "grn", docId: id, reason: `Rejected on ${number}: ${l.reason.trim()}` });
      made.push({ id: pl.id, poLineId: pl.id, itemId: item.id, lotId: lot.id, qty: l.qty, rejected: l.rejected, reason: l.reason.trim(), value, returned: 0, returnedGood: 0 });
      poLines = poLines.map((x) => (x.id === pl.id ? { ...x, received: x.received + l.qty, accepted: x.accepted + ok } : x));
    });
    const worth = made.reduce((a, l) => a + l.value, 0);
    const voucherId =
      worth > 0
        ? postVoucher(tx, ctx, {
            entityId: p.entityId,
            unitId: p.unitId,
            type: "purchase",
            date: i.date,
            narration: `Goods received ${number} against ${p.number}, challan ${g.challan}`,
            refType: "grn",
            refId: id,
            lines: [...[...byAccount(tx, made)].map(([account, dr]) => ({ account, dr })), { account: "grni", partyId: p.partyId, cr: worth }],
          })
        : "";
    tx.update("purchaseOrders", p.id, { lines: poLines, status: allIn(poLines) ? "received" : "open" });
    tx.update("gateEntries", g.id, { status: "received" });
    const bad = made.filter((l) => l.rejected > 0);
    if (bad.length) notify(tx, ctx, { roleId: "role_purchase", tone: "warn", title: `Rejected on ${number}`, body: bad.map((l) => `${fmtQu(l.rejected, must(tx, "items", l.itemId).uom)} ${must(tx, "items", l.itemId).name}: ${l.reason}`).join("; "), href: `/supply/receipts/${id}` });
    return tx.insert("grns", { id, tenantId: ctx.tenantId, number, date: i.date, entityId: p.entityId, unitId: p.unitId, locationId: loc.id, partyId: p.partyId, poId: p.id, gateId: g.id, challan: g.challan, lines: made, voucherId, status: "posted", by: ctx.userId });
  },
  summary: (_i, o, r) => `Received ${o.number} from ${r.get("parties", o.partyId)?.name}: ${fmtMoneyShort(o.lines.reduce((a, l) => a + l.value, 0))}`,
  ref: (_i, o) => o.id,
});
const allIn = (lines: PurchaseOrder["lines"]): boolean => lines.every((l) => l.accepted >= mulDiv(l.qty, 10_000 - SHORT_BP, 10_000));

/** Gives up part of an order's own holding on a lot. */
function unhold(tx: T, orderId: string, at: { itemId: string; lotId: string; locationId: string }, qty: Milli): void {
  let left = qty;
  for (const v of orderId ? tx.by("reservations", "order", orderId) : []) {
    if (left <= 0) break;
    if (v.itemId !== at.itemId || v.lotId !== at.lotId || v.locationId !== at.locationId) continue;
    const n = Math.min(openRes(v), left);
    if (n <= 0) continue;
    left -= n;
    const rest = v.qty - n;
    tx.update("reservations", v.id, { qty: rest, status: rest > v.used ? "active" : v.used > 0 ? "used" : "released" });
  }
}

/** Undoes a receipt while every bit of it is still where it was put. */
export const cancelGrn = command({
  name: "procurement.cancelGrn",
  module: "inventory",
  action: "cancel",
  input: z.object({ id: z.string(), reason: zText("why it is being cancelled") }),
  run: (tx, i, ctx): Grn => {
    const g = must(tx, "grns", i.id);
    rule(g.status === "posted", "This receipt is already cancelled.");
    requireUnit(tx, ctx, g.unitId);
    checkPeriod(tx, g.entityId, g.date);
    const p = must(tx, "purchaseOrders", g.poId);
    rule(p.status !== "closed", "The purchase order has been closed.");
    let poLines = p.lines;
    for (const l of g.lines) {
      const at = { itemId: l.itemId, lotId: l.lotId, locationId: g.locationId };
      const ok = l.qty - l.rejected;
      const bal = tx.get("stockBals", balId({ ...at, ownerId: OWN }));
      const item = must(tx, "items", l.itemId);
      rule(ok === 0 || (bal?.qty === ok && bal.value === l.value), `${item.name} from this receipt has already moved.`);
      rule(l.returned === 0 && l.returnedGood === 0, `${item.name} from this receipt has been returned.`);
      unhold(tx, p.orderId, at, ok);
      rule(!tx.by("reservations", "item", l.itemId).some((v) => v.status === "active" && v.lotId === l.lotId), `${item.name} from this receipt is held for an order.`);
      for (const k of pkgsAt(tx, at)) tx.remove("pkgs", k.id);
      if (ok > 0) postStock(tx, ctx, { ...at, date: g.date, qty: -ok, docType: "grn", docId: g.id, reason: `Receipt ${g.number} cancelled` });
      if (l.rejected > 0) postStock(tx, ctx, { ...at, ownerId: g.partyId, date: g.date, qty: -l.rejected, docType: "grn", docId: g.id, reason: `Receipt ${g.number} cancelled` });
      poLines = poLines.map((x) => (x.id === l.poLineId ? { ...x, received: x.received - l.qty, accepted: x.accepted - ok } : x));
    }
    const worth = g.lines.reduce((a, l) => a + l.value, 0);
    if (worth > 0) {
      postVoucher(tx, ctx, {
        entityId: g.entityId,
        unitId: g.unitId,
        type: "purchase",
        date: g.date,
        narration: `Receipt ${g.number} cancelled: ${i.reason}`,
        refType: "grn",
        refId: g.id,
        lines: [{ account: "grni", partyId: g.partyId, dr: worth }, ...[...byAccount(tx, g.lines)].map(([account, cr]) => ({ account, cr }))],
      });
    }
    tx.update("purchaseOrders", p.id, { lines: poLines, status: "open" });
    tx.update("gateEntries", g.gateId, { status: "inside" });
    return tx.update("grns", g.id, { status: "cancelled" });
  },
  summary: (i, o) => `Cancelled receipt ${o.number}: ${i.reason}`,
  ref: (i) => i.id,
});

/* ---------- returns ---------- */
export const returnGoods = command({
  name: "procurement.returnGoods",
  module: "inventory",
  action: "post",
  input: z.object({
    grnId: z.string().min(1, "Choose the receipt."),
    date: zDay,
    reason: zText("the reason"),
    vehicle: z.string(),
    lines: z.array(z.object({ grnLineId: z.string(), rejected: z.boolean(), qty: zPos })).min(1, "Enter what is going back."),
  }),
  run: (tx, i, ctx): PurchaseReturn => {
    const g = must(tx, "grns", i.grnId);
    rule(g.status === "posted", "That receipt is cancelled.", "grnId");
    requireUnit(tx, ctx, g.unitId);
    notFuture(i.date, ctx);
    rule(i.date >= g.date, "Goods cannot go back before they came.", "date");
    checkPeriod(tx, g.entityId, i.date);
    const id = newId(tx, "prt");
    const number = groupNumber(tx, ctx, "preturn", i.date);
    let grnLines = g.lines;
    const p = must(tx, "purchaseOrders", g.poId);
    let poLines = p.lines;
    const lines: PurchaseReturn["lines"] = i.lines.map((l, n) => {
      const x = grnLines.find((y) => y.id === l.grnLineId);
      rule(x, "A line does not belong to this receipt.");
      const item = must(tx, "items", x.itemId);
      const at = { itemId: x.itemId, lotId: x.lotId, locationId: g.locationId };
      const left = l.rejected ? x.rejected - x.returned : x.qty - x.rejected - x.returnedGood;
      rule(l.qty <= left, `${item.name}: ${fmtQu(left, item.uom)} can go back.`, `lines.${n}.qty`);
      if (l.rejected) {
        postStock(tx, ctx, { ...at, ownerId: g.partyId, date: i.date, qty: -l.qty, docType: "preturn", docId: id, reason: `Returned ${number}: ${i.reason}` });
        grnLines = grnLines.map((y) => (y.id === x.id ? { ...y, returned: y.returned + l.qty } : y));
        return { grnLineId: x.id, itemId: x.itemId, qty: l.qty, rejected: true, value: 0 };
      }
      const here = balanceAt(tx, at);
      rule(here >= l.qty, `${item.name}: only ${fmtQu(here, item.uom)} of this receipt is still here.`, `lines.${n}.qty`);
      rule(freeAt(tx, at, here, p.orderId) >= l.qty, `${item.name} from this receipt is held for another order.`, `lines.${n}.qty`);
      unhold(tx, p.orderId, at, l.qty);
      drawPkgs(tx, ctx, at, l.qty);
      const value = -postStock(tx, ctx, { ...at, date: i.date, qty: -l.qty, docType: "preturn", docId: id, reason: `Returned ${number}: ${i.reason}` });
      grnLines = grnLines.map((y) => (y.id === x.id ? { ...y, returnedGood: y.returnedGood + l.qty } : y));
      poLines = poLines.map((y) => (y.id === x.poLineId ? { ...y, accepted: y.accepted - l.qty } : y));
      return { grnLineId: x.id, itemId: x.itemId, qty: l.qty, rejected: false, value };
    });
    const worth = lines.reduce((a, l) => a + l.value, 0);
    const voucherId =
      worth > 0
        ? postVoucher(tx, ctx, {
            entityId: g.entityId,
            unitId: g.unitId,
            type: "purchase",
            date: i.date,
            narration: `Goods returned ${number} against ${g.number}: ${i.reason}`,
            refType: "preturn",
            refId: id,
            lines: [{ account: "grni", partyId: g.partyId, dr: worth }, ...[...byAccount(tx, lines)].map(([account, cr]) => ({ account, cr }))],
          })
        : "";
    tx.update("grns", g.id, { lines: grnLines });
    if (p.status === "open" || p.status === "received") tx.update("purchaseOrders", p.id, { lines: poLines, status: allIn(poLines) ? "received" : "open" });
    else tx.update("purchaseOrders", p.id, { lines: poLines });
    return tx.insert("purchaseReturns", { id, tenantId: ctx.tenantId, number, date: i.date, entityId: g.entityId, unitId: g.unitId, partyId: g.partyId, grnId: g.id, lines, reason: i.reason, vehicle: i.vehicle, voucherId, by: ctx.userId });
  },
  summary: (_i, o, r) => `Returned ${o.number} to ${r.get("parties", o.partyId)?.name}: ${o.reason}`,
  ref: (_i, o) => o.id,
});
