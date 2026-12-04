import { z } from "zod";
import { fmtDay } from "@/engine/dates";
import { fmtMoneyShort, fmtPct, fmtQty } from "@/engine/num";
import { command, groupNumber, must, newId, notify, requireParty, rule, zDay, zNonNeg, zPos, zText, type Ctx, type R, type T } from "../core";
import { isWaiting, registerApproval, requestApproval, withdrawApprovals } from "../approvals";
import { fmtCur, fxFor, toInr } from "../money";
import { SALE_KINDS, type Amendment, type Inquiry, type Item, type OrderChange, type OrderLine, type Quote, type SaleKind, type SalesOrder } from "../schema";
import { MARGIN_FLOOR_BP, cleanCells, credit, hasShades, lineQty, orderInr, orderQty, orderValue, quoteMargin, quoteValue, sizesOf, uomOf } from "./queries";

const zKind = z.enum(SALE_KINDS);
const KIND_WORD: Record<SaleKind, string> = { yarn: "a yarn", grey: "a grey fabric", finished: "a finished fabric", garment: "a garment" };

function requireItem(r: R, ctx: Ctx, itemId: string, kind: SaleKind, field: string): Item {
  const i = r.get("items", itemId);
  rule(i && i.tenantId === ctx.tenantId, "Choose an item.", field);
  rule(i.kind === kind, `${i.name} is not ${KIND_WORD[kind]}.`, field);
  rule(i.active, `${i.name} is closed.`, field);
  return i;
}
function requireEntity(r: R, ctx: Ctx, id: string): void {
  rule(r.get("entities", id)?.tenantId === ctx.tenantId, "Choose a company.", "entityId");
}
function optionalAgent(r: R, ctx: Ctx, id: string): void {
  if (id) requireParty(r, ctx, id, ["agent"], "agentId");
}

/* ---------- inquiries ---------- */
export const saveInquiry = command({
  name: "sales.saveInquiry",
  module: "sales",
  action: "create",
  input: z.object({
    id: z.string(),
    entityId: z.string(),
    partyId: z.string().min(1, "Choose the buyer."),
    agentId: z.string(),
    kind: zKind,
    itemId: z.string(),
    title: zText("what the buyer asked for"),
    qty: zPos,
    currency: z.string().min(3, "Choose a currency."),
    targetRate: zNonNeg,
    needBy: zDay,
    source: z.string(),
    note: z.string(),
  }),
  run: (tx, i, ctx): Inquiry => {
    requireEntity(tx, ctx, i.entityId);
    requireParty(tx, ctx, i.partyId, ["customer"]);
    optionalAgent(tx, ctx, i.agentId);
    if (i.itemId) requireItem(tx, ctx, i.itemId, i.kind, "itemId");
    rule(i.needBy > ctx.today, "The date needed must be after today.", "needBy");
    if (i.id) {
      rule(must(tx, "inquiries", i.id).status === "open", "Only an open inquiry can be changed.");
      return tx.update("inquiries", i.id, i);
    }
    return tx.insert("inquiries", { ...i, id: newId(tx, "inq"), tenantId: ctx.tenantId, number: groupNumber(tx, ctx, "inquiry", ctx.today), date: ctx.today, status: "open", lostReason: "", by: ctx.userId });
  },
  summary: (i, o) => `${i.id ? "Changed" : "Added"} inquiry ${o.number}: ${o.title}`,
  ref: (_i, o) => o.id,
});

export const loseInquiry = command({
  name: "sales.loseInquiry",
  module: "sales",
  action: "edit",
  input: z.object({ id: z.string(), reason: zText("why it was lost") }),
  run: (tx, i): Inquiry => {
    const q = must(tx, "inquiries", i.id);
    rule(q.status === "open" || q.status === "quoted", "This inquiry is already closed.");
    for (const x of tx.by("quotes", "inquiry", q.id)) {
      rule(x.status !== "waiting", `Quote ${x.number} is waiting for approval. Decide it first.`);
      if (x.status === "draft" || x.status === "sent") tx.update("quotes", x.id, { status: "lost" });
    }
    return tx.update("inquiries", q.id, { status: "lost", lostReason: i.reason });
  },
  summary: (i, o) => `Inquiry ${o.number} lost: ${i.reason}`,
  ref: (i) => i.id,
});

/* ---------- quotes ---------- */
const zQuoteLine = z.object({ itemId: z.string().min(1, "Choose an item."), note: z.string(), qty: zPos, rate: zPos, material: zNonNeg, making: zNonNeg, trims: zNonNeg, overhead: zNonNeg });

export const saveQuote = command({
  name: "sales.saveQuote",
  module: "sales",
  action: "create",
  input: z.object({
    id: z.string(),
    entityId: z.string(),
    inquiryId: z.string(),
    partyId: z.string().min(1, "Choose the buyer."),
    agentId: z.string(),
    kind: zKind,
    currency: z.string().min(3, "Choose a currency."),
    payTermId: z.string().min(1, "Choose a payment term."),
    incoterm: z.string().min(1, "Choose delivery terms."),
    validTill: zDay,
    lines: z.array(zQuoteLine).min(1, "Add at least one line."),
    note: z.string(),
  }),
  run: (tx, i, ctx): Quote => {
    requireEntity(tx, ctx, i.entityId);
    requireParty(tx, ctx, i.partyId, ["customer"]);
    optionalAgent(tx, ctx, i.agentId);
    must(tx, "payTerms", i.payTermId);
    i.lines.forEach((l, n) => requireItem(tx, ctx, l.itemId, i.kind, `lines.${n}.itemId`));
    rule(i.validTill >= ctx.today, "The quote would already have expired.", "validTill");
    if (i.inquiryId) {
      const q = must(tx, "inquiries", i.inquiryId);
      rule(q.partyId === i.partyId, "The inquiry is from another buyer.", "inquiryId");
      rule(q.status === "open" || q.status === "quoted", "That inquiry is closed.", "inquiryId");
    }
    const body = { ...i, fx: fxFor(tx, ctx.tenantId, i.currency), lines: i.lines.map((l, n) => ({ ...l, id: `l${n + 1}` })) };
    if (i.id) {
      rule(must(tx, "quotes", i.id).status === "draft", "Only a draft can be changed. Revise the quote first.");
      return tx.update("quotes", i.id, body);
    }
    return tx.insert("quotes", { ...body, id: newId(tx, "quo"), tenantId: ctx.tenantId, number: groupNumber(tx, ctx, "quote", ctx.today), date: ctx.today, revision: 0, status: "draft", by: ctx.userId });
  },
  summary: (i, o) => `${i.id ? "Changed" : "Added"} quote ${o.number}`,
  ref: (_i, o) => o.id,
});

function markSent(tx: T, id: string): Quote {
  const q = tx.update("quotes", id, { status: "sent" });
  if (q.inquiryId && must(tx, "inquiries", q.inquiryId).status === "open") tx.update("inquiries", q.inquiryId, { status: "quoted" });
  return q;
}
export const sendQuote = command({
  name: "sales.sendQuote",
  module: "sales",
  action: "post",
  input: z.object({ id: z.string() }),
  run: (tx, i, ctx): Quote => {
    const q = must(tx, "quotes", i.id);
    rule(q.status === "draft", "Only a draft can be sent.");
    const p = requireParty(tx, ctx, q.partyId, ["customer"]);
    const margin = quoteMargin(q);
    if (margin < MARGIN_FLOOR_BP) {
      const waiting = requestApproval(tx, ctx, {
        docType: "quote",
        docId: q.id,
        title: `Quote ${q.number}: margin ${fmtPct(margin)}`,
        detail: `${p.name} · ${fmtCur(quoteValue(q), q.currency)} · the floor is ${fmtPct(MARGIN_FLOOR_BP)}`,
        amount: toInr(quoteValue(q), q.fx),
      });
      if (waiting) return tx.update("quotes", q.id, { status: "waiting" });
    }
    return markSent(tx, q.id);
  },
  summary: (_i, o) => (o.status === "waiting" ? `Quote ${o.number} waits for approval: margin under the floor` : `Sent quote ${o.number}`),
  ref: (i) => i.id,
});

export const reviseQuote = command({
  name: "sales.reviseQuote",
  module: "sales",
  action: "edit",
  input: z.object({ id: z.string() }),
  run: (tx, i): Quote => {
    const q = must(tx, "quotes", i.id);
    rule(q.status === "sent" || q.status === "lost", "Only a quote that was sent can be revised.");
    return tx.update("quotes", q.id, { status: "draft", revision: q.revision + 1 });
  },
  summary: (_i, o) => `Quote ${o.number} opened for revision ${o.revision}`,
  ref: (i) => i.id,
});

export const closeQuote = command({
  name: "sales.closeQuote",
  module: "sales",
  action: "edit",
  input: z.object({ id: z.string(), reason: zText("why it was lost") }),
  run: (tx, i): Quote => {
    const q = must(tx, "quotes", i.id);
    rule(q.status === "sent" || q.status === "draft", "This quote is already closed.");
    return tx.update("quotes", q.id, { status: "lost", note: q.note ? `${q.note}\nLost: ${i.reason}` : `Lost: ${i.reason}` });
  },
  summary: (i, o) => `Quote ${o.number} lost: ${i.reason}`,
  ref: (i) => i.id,
});

registerApproval("quote", {
  approve: (tx, _ctx, id) => void markSent(tx, id),
  reject: (tx, _ctx, id) => void tx.update("quotes", id, { status: "draft" }),
  href: (id) => `/orders/quotes?id=${id}`,
});

/* ---------- orders ---------- */
const zCell = z.object({ shadeId: z.string(), size: z.string(), qty: zNonNeg });
const zLine = z.object({ id: z.string(), itemId: z.string().min(1, "Choose an item."), designId: z.string(), rate: zPos, cells: z.array(zCell) });

/** Checks every line and gives new ones an id that no earlier line used. */
function cleanLines(tx: T, ctx: Ctx, kind: SaleKind, lines: z.infer<typeof zLine>[]): OrderLine[] {
  let next = Math.max(0, ...lines.map((l) => Number(l.id.slice(1)) || 0));
  return lines.map((l, n) => {
    const item = requireItem(tx, ctx, l.itemId, kind, `lines.${n}.itemId`);
    const field = `lines.${n}.cells`;
    const sizes = sizesOf(tx, item);
    const cells = cleanCells(l.cells);
    rule(cells.length > 0, `Enter a quantity for ${item.name}.`, field);
    const seen = new Set<string>();
    for (const c of cells) {
      const key = `${c.shadeId}|${c.size}`;
      rule(!seen.has(key), `${item.name} has the same colour and size twice.`, field);
      seen.add(key);
      rule(sizes.includes(c.size), `${item.name} is not made in size ${c.size || "(none)"}.`, field);
      if (hasShades(kind)) rule(tx.get("shades", c.shadeId)?.tenantId === ctx.tenantId, `Choose a shade for ${item.name}.`, field);
      else rule(c.shadeId === "", `${item.name} is sold undyed, so it has no shade.`, field);
      if (item.uom === "pcs") rule(c.qty % 1000 === 0, `${item.name} is counted in whole pieces.`, field);
    }
    if (l.designId) must(tx, "designs", l.designId);
    return { ...l, id: l.id || `l${++next}`, cells };
  });
}

export const saveOrder = command({
  name: "sales.saveOrder",
  module: "sales",
  action: "create",
  input: z.object({
    id: z.string(),
    entityId: z.string(),
    partyId: z.string().min(1, "Choose the buyer."),
    agentId: z.string(),
    commissionBp: zNonNeg.max(2000, "Commission cannot be more than 20%."),
    quoteId: z.string(),
    buyerPo: zText("the buyer's order number"),
    kind: zKind,
    currency: z.string().min(3, "Choose a currency."),
    payTermId: z.string().min(1, "Choose a payment term."),
    incoterm: z.string().min(1, "Choose delivery terms."),
    destination: zText("the destination"),
    shipDate: zDay,
    lines: z.array(zLine).min(1, "Add at least one line."),
    note: z.string(),
  }),
  run: (tx, i, ctx): SalesOrder => {
    requireEntity(tx, ctx, i.entityId);
    requireParty(tx, ctx, i.partyId, ["customer"]);
    optionalAgent(tx, ctx, i.agentId);
    must(tx, "payTerms", i.payTermId);
    rule(i.shipDate > ctx.today, "The ship date must be after today.", "shipDate");
    const clash = tx.by("salesOrders", "party", i.partyId).find((o) => o.buyerPo.toLowerCase() === i.buyerPo.toLowerCase() && o.id !== i.id && o.status !== "cancelled");
    rule(!clash, `This buyer order is already entered as ${clash?.number}.`, "buyerPo");
    if (i.quoteId) {
      const q = must(tx, "quotes", i.quoteId);
      rule(q.partyId === i.partyId, "That quote was made for another buyer.", "quoteId");
      rule(q.status === "sent" || q.status === "accepted", "Only a quote that was sent can become an order.", "quoteId");
    }
    const body = { ...i, fx: fxFor(tx, ctx.tenantId, i.currency), lines: cleanLines(tx, ctx, i.kind, i.lines) };
    if (i.id) {
      rule(must(tx, "salesOrders", i.id).status === "draft", "Only a draft can be changed here. Amend a confirmed order.");
      return tx.update("salesOrders", i.id, body);
    }
    return tx.insert("salesOrders", { ...body, id: newId(tx, "so"), tenantId: ctx.tenantId, number: groupNumber(tx, ctx, "order", ctx.today), date: ctx.today, revision: 0, status: "draft", confirmedOn: "", by: ctx.userId });
  },
  summary: (i, o) => `${i.id ? "Changed" : "Added"} order ${o.number}`,
  ref: (_i, o) => o.id,
});

function finishConfirm(tx: T, ctx: Ctx, id: string): SalesOrder {
  const o = tx.update("salesOrders", id, { status: "confirmed", confirmedOn: ctx.today });
  if (o.quoteId) {
    const q = tx.update("quotes", o.quoteId, { status: "accepted" });
    if (q.inquiryId) tx.update("inquiries", q.inquiryId, { status: "won" });
  }
  notify(tx, ctx, {
    roleId: "role_purchase",
    tone: "info",
    title: `Order ${o.number} confirmed`,
    body: `${must(tx, "parties", o.partyId).name}, ${fmtQty(orderQty(o))} ${uomOf(tx, o)}, ships ${fmtDay(o.shipDate)}`,
    href: "/supply",
  });
  return o;
}

export const confirmOrder = command({
  name: "sales.confirmOrder",
  module: "sales",
  action: "post",
  input: z.object({ id: z.string() }),
  run: (tx, i, ctx): SalesOrder => {
    const o = must(tx, "salesOrders", i.id);
    rule(o.status === "draft", "Only a draft can be confirmed.");
    const p = requireParty(tx, ctx, o.partyId, ["customer"]);
    rule(o.shipDate > ctx.today, "The ship date has passed. Change it first.", "shipDate");
    const value = orderInr(o);
    const c = credit(tx, o.partyId, { exceptOrder: o.id });
    const overLimit =
      c.used + value > c.limit &&
      requestApproval(tx, ctx, {
        docType: "order.credit",
        docId: o.id,
        title: `${p.name}: over the credit limit`,
        detail: `Order ${o.number} takes it to ${fmtMoneyShort(c.used + value)} against ${fmtMoneyShort(c.limit)}`,
        amount: value,
      });
    const big = requestApproval(tx, ctx, { docType: "order", docId: o.id, title: `Order ${o.number}: ${p.name}`, detail: `${fmtCur(orderValue(o), o.currency)} · ships ${fmtDay(o.shipDate)}`, amount: value });
    return overLimit || big ? tx.update("salesOrders", o.id, { status: "waiting" }) : finishConfirm(tx, ctx, o.id);
  },
  summary: (_i, o) => (o.status === "waiting" ? `Order ${o.number} waits for approval` : `Confirmed order ${o.number}`),
  ref: (i) => i.id,
});

const ORDER_DOCS = ["order", "order.credit"] as const;
for (const docType of ORDER_DOCS) {
  const other = ORDER_DOCS.find((d) => d !== docType)!;
  registerApproval(docType, {
    approve: (tx, ctx, id) => {
      if (!isWaiting(tx, other, id)) finishConfirm(tx, ctx, id);
    },
    reject: (tx, ctx, id, note) => {
      withdrawApprovals(tx, ctx, other, id, `Closed because the other request was rejected: ${note}`);
      tx.update("salesOrders", id, { status: "draft" });
    },
    href: (id) => `/orders/book/${id}`,
  });
}

export const cancelOrder = command({
  name: "sales.cancelOrder",
  module: "sales",
  action: "cancel",
  input: z.object({ id: z.string(), reason: zText("why it is being cancelled") }),
  run: (tx, i, ctx): SalesOrder => {
    const o = must(tx, "salesOrders", i.id);
    rule(o.status !== "cancelled" && o.status !== "shipped", `The order is already ${o.status}.`);
    for (const d of ORDER_DOCS) withdrawApprovals(tx, ctx, d, o.id, "Order cancelled");
    for (const a of tx.by("amendments", "order", o.id)) {
      if (a.status !== "waiting") continue;
      withdrawApprovals(tx, ctx, "amend", a.id, "Order cancelled");
      tx.update("amendments", a.id, { status: "rejected" });
    }
    for (const v of tx.by("reservations", "order", o.id)) if (v.status === "active") tx.update("reservations", v.id, { status: "released" });
    for (const s of tx.by("samples", "order", o.id)) if (!["approved", "dropped"].includes(s.status)) tx.update("samples", s.id, { status: "dropped" });
    return tx.update("salesOrders", o.id, { status: "cancelled", note: o.note ? `${o.note}\nCancelled: ${i.reason}` : `Cancelled: ${i.reason}` });
  },
  summary: (i, o) => `Cancelled order ${o.number}: ${i.reason}`,
  ref: (i) => i.id,
});

/* ---------- amendments ---------- */
export type OrderPatch = Amendment["patch"];
/** What would change, in words. Empty when nothing would. */
export function diffOrder(r: R, o: SalesOrder, p: OrderPatch): OrderChange[] {
  const out: OrderChange[] = [];
  const term = (id: string) => r.get("payTerms", id)?.name ?? "";
  const put = (label: string, from: string, to: string) => {
    if (from !== to) out.push({ label, from, to });
  };
  put("Ship date", fmtDay(o.shipDate), fmtDay(p.shipDate));
  put("Buyer's order number", o.buyerPo, p.buyerPo);
  put("Destination", o.destination, p.destination);
  put("Delivery terms", o.incoterm, p.incoterm);
  put("Payment term", term(o.payTermId), term(p.payTermId));
  for (const l of o.lines) {
    const n = p.lines.find((x) => x.id === l.id);
    const it = r.get("items", l.itemId);
    if (!n) {
      out.push({ label: `${it?.code}`, from: `${fmtQty(lineQty(l))} ${it?.uom}`, to: "Removed" });
      continue;
    }
    put(`${it?.code} rate`, fmtCur(l.rate, o.currency), fmtCur(n.rate, o.currency));
    const keys = [...new Map([...l.cells, ...n.cells].map((c) => [`${c.shadeId}|${c.size}`, c])).values()];
    for (const k of keys) {
      const at = (cells: OrderLine["cells"]) => cells.find((c) => c.shadeId === k.shadeId && c.size === k.size)?.qty ?? 0;
      const name = [r.get("shades", k.shadeId)?.name, k.size].filter(Boolean).join(" ") || "quantity";
      put(`${it?.code} ${name}`, `${fmtQty(at(l.cells))} ${it?.uom}`, `${fmtQty(at(n.cells))} ${it?.uom}`);
    }
  }
  for (const n of p.lines) {
    if (o.lines.some((l) => l.id === n.id)) continue;
    const it = r.get("items", n.itemId);
    out.push({ label: `${it?.code}`, from: "Not on the order", to: `${fmtQty(lineQty(n))} ${it?.uom}` });
  }
  return out;
}

function applyAmendment(tx: T, ctx: Ctx, id: string): Amendment {
  const a = must(tx, "amendments", id);
  const o = must(tx, "salesOrders", a.orderId);
  rule(o.status === "confirmed", "The order is no longer open.");
  tx.update("salesOrders", o.id, { ...a.patch, revision: a.revision });
  notify(tx, ctx, { roleId: "role_purchase", tone: "info", title: `Order ${o.number} amended`, body: a.changes.map((c) => `${c.label}: ${c.from} to ${c.to}`).slice(0, 3).join("; "), href: "/supply" });
  return tx.update("amendments", id, { status: "applied" });
}
export const amendOrder = command({
  name: "sales.amendOrder",
  module: "sales",
  action: "edit",
  input: z.object({
    orderId: z.string(),
    reason: zText("the reason"),
    patch: z.object({ shipDate: zDay, buyerPo: zText("the buyer's order number"), destination: zText("the destination"), payTermId: z.string(), incoterm: z.string(), lines: z.array(zLine).min(1, "An order needs at least one line.") }),
  }),
  run: (tx, i, ctx): Amendment => {
    const o = must(tx, "salesOrders", i.orderId);
    rule(o.status === "confirmed", "Only a confirmed order is amended.");
    rule(!tx.by("amendments", "order", o.id).some((a) => a.status === "waiting"), "An earlier amendment is still waiting for approval.");
    rule(i.patch.shipDate > ctx.today, "The ship date must be after today.", "shipDate");
    must(tx, "payTerms", i.patch.payTermId);
    const clash = tx.by("salesOrders", "party", o.partyId).find((x) => x.buyerPo.toLowerCase() === i.patch.buyerPo.toLowerCase() && x.id !== o.id && x.status !== "cancelled");
    rule(!clash, `This buyer order is already entered as ${clash?.number}.`, "buyerPo");
    const patch: OrderPatch = { ...i.patch, lines: cleanLines(tx, ctx, o.kind, i.patch.lines) };
    const changes = diffOrder(tx, o, patch);
    rule(changes.length > 0, "Nothing has changed.");
    const after = orderInr({ lines: patch.lines, fx: o.fx });
    const diff = after - orderInr(o);
    if (diff > 0) {
      const c = credit(tx, o.partyId, { exceptOrder: o.id });
      rule(c.used + after <= c.limit || c.used + orderInr(o) > c.limit, `This would take the buyer over the credit limit of ${fmtMoneyShort(c.limit)}. Ask finance to raise it first.`);
    }
    const a = tx.insert("amendments", { id: newId(tx, "amd"), tenantId: ctx.tenantId, orderId: o.id, revision: o.revision + 1, date: ctx.today, reason: i.reason, changes, patch, status: "waiting", by: ctx.userId });
    const waiting = requestApproval(tx, ctx, {
      docType: "amend",
      docId: a.id,
      title: `Order ${o.number}: amendment ${a.revision}`,
      detail: `${must(tx, "parties", o.partyId).name} · value ${diff === 0 ? "unchanged" : `${diff > 0 ? "up" : "down"} ${fmtMoneyShort(Math.abs(diff))}`} · ${i.reason}`,
      amount: Math.abs(diff),
    });
    return waiting ? a : applyAmendment(tx, ctx, a.id);
  },
  summary: (_i, o, r) => `Amendment ${o.revision} to ${r.get("salesOrders", o.orderId)?.number}: ${o.status === "waiting" ? "waits for approval" : "applied"}`,
  ref: (i) => i.orderId,
});
registerApproval("amend", {
  approve: (tx, ctx, id) => void applyAmendment(tx, ctx, id),
  reject: (tx, _ctx, id) => void tx.update("amendments", id, { status: "rejected" }),
  href: (id) => `/orders/book?amendment=${id}`,
});
