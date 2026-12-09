import { beforeEach, describe, expect, it } from "vitest";
import { addDays } from "@/engine/dates";
import { milli, rupees } from "@/engine/num";
import { execute, type AppDb } from "@/domain/core";
import { decideApproval } from "@/domain/approvals";
import { accountByKey, balance } from "@/domain/ledgers/gl";
import { OWN, onHand } from "@/domain/ledgers/stock";
import { amendOrder, cancelOrder, confirmOrder, saveInquiry, saveOrder, saveQuote, sendQuote } from "@/domain/sales/commands";
import { credit, orderInr, orderNeeds, orderQty } from "@/domain/sales/queries";
import { decideSample, dipDelta, issueTechPack, requestSample, saveDesign, saveTechPack, saveWeave, sendSample } from "@/domain/pd/commands";
import { awardRfq, callOff, cancelGrn, cancelPo, closePo, gateIn, gateOut, postGrn, raiseIndent, raisePo, raiseRfq, recordOffer, returnGoods, saveContract } from "@/domain/procurement/commands";
import { compareOffers, settleCotton, supplierScore, toReorder } from "@/domain/procurement/queries";
import { issueStock, packLoose, raiseGatePass, receiveTransfer, releaseStock, reserveStock, returnGatePass, saveCount, sendTransfer, splitPkg, startCount, submitCount } from "@/domain/inventory/commands";
import { freeAt, orderCover } from "@/domain/inventory/queries";
import { findPkg, looseAt, pkgsAt, stageOf, traceGraph } from "@/domain/inventory/packages";
import type { PurchaseOrder, SalesOrder } from "@/domain/schema";
import { fxFor, toInr } from "@/domain/money";
import { buildWorld, ctxFor } from "./world";
import { checkBooks } from "./check";
import { ENT_APP, ENT_FAB, TENANT, TODAY } from "./setup";

let db: AppDb;
beforeEach(() => {
  db = buildWorld();
});
const as = (userId: string, time?: string) => ctxFor(userId, TODAY, time);
const item = (code: string) => db.all("items").find((i) => i.code === code)!;
const party = (code: string) => db.all("parties").find((p) => p.code === code)!;
const term = (code: string) => db.all("payTerms").find((t) => t.code === code)!;
const shade = (code: string) => db.all("shades").find((s) => s.code === code)!;
const order = (po: string): SalesOrder => db.all("salesOrders").find((o) => o.buyerPo === po)!;
const decide = (docType: string, docId: string, approve = true, note = "") => {
  const a = db.by("approvals", "doc", `${docType}|${docId}`).find((x) => x.status === "pending")!;
  const user = { role_cfo: "user_cfo", role_md: "user_md", role_purchase: "user_purchase" }[a.roleId]!;
  return execute(db, decideApproval, { id: a.id, approve, note }, as(user));
};
const lotCode = (code: string) => db.all("lots").find((l) => l.code === code)!;
const fails = (f: () => unknown, message: string) => {
  const before = JSON.stringify(db.dump());
  expect(f).toThrow(message);
  expect(JSON.stringify(db.dump())).toBe(before);
};

/** Buttons for a garment unit, all the way to the gate. */
function openPo(qty = 10_000, rate = 0.42): PurchaseOrder {
  return execute(db, raisePo, { unitId: "unit_gmt", partyId: party("S-BUTTON").id, payTermId: term("N30").id, dueOn: addDays(TODAY, 5), freight: 0, orderId: "", note: "", lines: [{ itemId: item("T-BTN18").id, qty: milli(qty), rate: Math.round(rate * 100), indentId: "", indentLineId: "" }] }, as("user_purchase")).out;
}
const gate = (poId: string, challan = "X-1") => execute(db, gateIn, { date: TODAY, poId, challan, vehicle: "tn 01 a 1", driver: "", gross: 0, tare: 0 }, as("user_stores")).out;
const grnLine = (over: Record<string, unknown> = {}) => ({ poLineId: "l1", qty: milli(10_000), rejected: 0, reason: "", lot: "", attrs: {}, pkgKind: "box" as const, parts: [], ...over });

describe("order to stock and voucher", () => {
  it("runs inquiry, quote, order, indent, purchase order, gate, receipt, stock and voucher", () => {
    const me = as("user_merch");
    const buyer = party("C-NORDVA");
    const style = item("ST-2011");
    const inq = execute(db, saveInquiry, { id: "", entityId: ENT_APP, partyId: buyer.id, agentId: "", kind: "garment", itemId: style.id, title: "Tee", qty: milli(6000), currency: "EUR", targetRate: 290, needBy: addDays(TODAY, 90), source: "Email", note: "" }, me).out;
    const quote = execute(db, saveQuote, { id: "", entityId: ENT_APP, inquiryId: inq.id, partyId: buyer.id, agentId: "", kind: "garment", currency: "EUR", payTermId: buyer.payTermId, incoterm: "FOB", validTill: addDays(TODAY, 20), note: "", lines: [{ itemId: style.id, note: "", qty: milli(6000), rate: 300, material: rupees(150), making: rupees(60), trims: rupees(20), overhead: rupees(25) }] }, me).out;
    expect(execute(db, sendQuote, { id: quote.id }, me).out.status).toBe("sent");
    expect(db.get("inquiries", inq.id)!.status).toBe("quoted");
    const so = execute(
      db,
      saveOrder,
      { id: "", entityId: ENT_APP, partyId: buyer.id, agentId: "", commissionBp: 0, quoteId: quote.id, buyerPo: "NV-TEST", kind: "garment", currency: "EUR", payTermId: buyer.payTermId, incoterm: "FOB", destination: "Gothenburg", shipDate: addDays(TODAY, 90), note: "", lines: [{ id: "", itemId: style.id, designId: "", rate: 300, cells: [{ shadeId: shade("SH-101").id, size: "M", qty: milli(4000) }, { shadeId: shade("SH-101").id, size: "L", qty: milli(2000) }] }] },
      me,
    ).out;
    const done = execute(db, confirmOrder, { id: so.id }, me).out;
    expect(done.status).toBe("confirmed");
    expect(db.get("quotes", quote.id)!.status).toBe("accepted");
    expect(db.get("inquiries", inq.id)!.status).toBe("won");

    const needs = orderNeeds(db, done);
    const label = needs.find((n) => n.itemId === item("T-LBLM").id)!;
    expect(label.qty).toBe(milli(6120));
    const ind = execute(db, raiseIndent, { unitId: "unit_gmt", orderId: so.id, needBy: addDays(TODAY, 20), reason: "Order", lines: [{ itemId: label.itemId, qty: label.qty, note: "" }] }, as("user_garment")).out;
    expect(ind.status).toBe("waiting");
    fails(() => execute(db, raisePo, { unitId: "unit_gmt", partyId: party("S-BUTTON").id, payTermId: term("N30").id, dueOn: addDays(TODAY, 9), freight: 0, orderId: so.id, note: "", lines: [{ itemId: label.itemId, qty: label.qty, rate: 85, indentId: ind.id, indentLineId: "l1" }] }, as("user_purchase")), "not approved");
    decide("indent", ind.id);
    const po = execute(db, raisePo, { unitId: "unit_gmt", partyId: party("S-BUTTON").id, payTermId: term("N30").id, dueOn: addDays(TODAY, 9), freight: rupees(120), orderId: so.id, note: "", lines: [{ itemId: label.itemId, qty: label.qty, rate: 85, indentId: ind.id, indentLineId: "l1" }] }, as("user_purchase")).out;
    expect(po.status).toBe("open");
    expect(db.get("indents", ind.id)!.status).toBe("ordered");
    expect(orderCover(db, so.id, needs).find((c) => c.itemId === label.itemId)).toMatchObject({ onOrder: label.qty, short: 0 });

    const g = gate(po.id, "BH-99");
    const before = onHand(db, label.itemId);
    const grni = balance(db, accountByKey(db, TENANT, "grni").id);
    const grn = execute(db, postGrn, { gateId: g.id, date: TODAY, locationId: "loc_gmt_trim", lines: [grnLine({ qty: label.qty, lot: "lb-777" })] }, as("user_stores")).out;
    const value = 6120 * 85 + 12_000;
    expect(onHand(db, label.itemId)).toEqual({ qty: before.qty + label.qty, value: before.value + value });
    expect(balance(db, accountByKey(db, TENANT, "grni").id)).toBe(grni - value);
    const v = db.get("vouchers", grn.voucherId)!;
    expect(v.refId).toBe(grn.id);
    expect(v.lines.map((l) => [l.dr, l.cr])).toEqual([[value, 0], [0, value]]);
    expect(v.lines[1]!.partyId).toBe(party("S-BUTTON").id);
    expect(db.get("purchaseOrders", po.id)!.status).toBe("received");
    expect(db.get("lots", grn.lines[0]!.lotId)!.code).toBe("LB-777");
    execute(db, gateOut, { id: g.id }, as("user_stores"));
    // What was bought for the order is held for it.
    expect(orderCover(db, so.id, needs).find((c) => c.itemId === label.itemId)).toMatchObject({ reserved: label.qty, onOrder: 0, short: 0 });
    const iss = execute(db, issueStock, { date: TODAY, locationId: "loc_gmt_trim", purpose: "production", orderId: so.id, note: "", lines: [{ itemId: label.itemId, lotId: grn.lines[0]!.lotId, qty: label.qty }] }, as("user_garment")).out;
    expect(iss.lines[0]!.value).toBe(value);
    expect(db.by("reservations", "order", so.id)[0]!.status).toBe("used");
    checkBooks(db);
  });
});

describe("sales rules", () => {
  const draft = (over: Record<string, unknown> = {}) =>
    execute(
      db,
      saveOrder,
      { id: "", entityId: ENT_FAB, partyId: party("C-SAHYA").id, agentId: "", commissionBp: 0, quoteId: "", buyerPo: "T-1", kind: "finished", currency: "INR", payTermId: term("N45").id, incoterm: "FOR", destination: "Mumbai", shipDate: addDays(TODAY, 40), note: "", lines: [{ id: "", itemId: item("F-POP40-RD").id, designId: "", rate: 13_000, cells: [{ shadeId: shade("SH-101").id, size: "", qty: milli(1000) }] }], ...over } as never,
      as("user_merch"),
    ).out;
  it("locks the exchange rate into the order", () => {
    const o = order("BW-27-10442");
    expect(o.fx).toBe(8850);
    expect(orderInr(o)).toBe(toInr(24_000 * 735, 8850));
    expect(db.tx((tx) => fxFor(tx, TENANT, "INR")).result).toBe(100);
  });
  it("refuses what a buyer order cannot be", () => {
    fails(() => draft({ buyerPo: "ss/po/2291" }), "already entered");
    fails(() => draft({ lines: [{ id: "", itemId: item("F-POP40-RD").id, designId: "", rate: 100, cells: [] }] }), "Enter a quantity");
    fails(() => draft({ lines: [{ id: "", itemId: item("G-POP40").id, designId: "", rate: 100, cells: [{ shadeId: "", size: "", qty: 1000 }] }] }), "not a finished fabric");
    fails(() => draft({ lines: [{ id: "", itemId: item("F-POP40-RD").id, designId: "", rate: 100, cells: [{ shadeId: "", size: "", qty: 1000 }] }] }), "Choose a shade");
    fails(() => draft({ shipDate: TODAY }), "after today");
    fails(() => draft({ partyId: party("S-CHROMA").id }), "not set up as a customer");
    fails(() => draft({ partyId: party("C-TERRAN").id }), "waiting for approval");
  });
  it("makes an order over the credit limit wait for finance, and can be turned down", () => {
    const waiting = order("VF-1130");
    expect(waiting.status).toBe("waiting");
    const c = credit(db, waiting.partyId, { exceptOrder: waiting.id });
    expect(c.used + orderInr(waiting)).toBeGreaterThan(c.limit);
    decide("order.credit", waiting.id, false, "Collect the overdue bills first");
    expect(order("VF-1130").status).toBe("draft");
  });
  it("needs both decisions when an order is over the limit and large", () => {
    const o = draft({ buyerPo: "BIG-1", partyId: party("C-VARUNA").id, lines: [{ id: "", itemId: item("F-POP40-RD").id, designId: "", rate: 13_000, cells: [{ shadeId: shade("SH-101").id, size: "", qty: milli(200_000) }] }] });
    expect(execute(db, confirmOrder, { id: o.id }, as("user_merch")).out.status).toBe("waiting");
    decide("order.credit", o.id);
    expect(db.get("salesOrders", o.id)!.status).toBe("waiting");
    decide("order", o.id);
    expect(db.get("salesOrders", o.id)!.status).toBe("confirmed");
  });
  it("rejecting one of two requests closes the other", () => {
    const o = draft({ buyerPo: "BIG-2", partyId: party("C-VARUNA").id, lines: [{ id: "", itemId: item("F-POP40-RD").id, designId: "", rate: 13_000, cells: [{ shadeId: shade("SH-101").id, size: "", qty: milli(200_000) }] }] });
    execute(db, confirmOrder, { id: o.id }, as("user_merch"));
    decide("order", o.id, false, "No");
    expect(db.by("approvals", "doc", `order.credit|${o.id}`).map((a) => a.status)).toEqual(["rejected"]);
    expect(db.get("salesOrders", o.id)!.status).toBe("draft");
  });
  it("stops a thin quote until finance agrees", () => {
    const q = db.all("quotes").find((x) => x.status === "waiting")!;
    decide("quote", q.id);
    expect(db.get("quotes", q.id)!.status).toBe("sent");
  });
  it("amends with a record of what changed, and waits when the value moves a lot", () => {
    const o = order("BW-27-10442");
    expect(o.revision).toBe(1);
    expect(orderQty(o)).toBe(milli(24_000));
    const a = db.by("amendments", "order", o.id)[0]!;
    expect(a.changes.map((c) => c.label)).toEqual(["Ship date", "ST-1042 Navy 41", "ST-1042 Mid grey 41"]);
    const tees = order("BW-27-10517");
    const waiting = db.by("amendments", "order", tees.id)[0]!;
    const before = orderQty(tees);
    fails(() => execute(db, amendOrder, { orderId: tees.id, reason: "again", patch: { ...tees, shipDate: addDays(TODAY, 80) } }, as("user_merch")), "still waiting");
    decide("amend", waiting.id);
    expect(order("BW-27-10517").revision).toBe(1);
    expect(orderQty(order("BW-27-10517"))).toBeGreaterThan(before);
  });
  it("refuses an amendment that changes nothing", () => {
    const o = order("BW-27-10442");
    fails(() => execute(db, amendOrder, { orderId: o.id, reason: "x", patch: o }, as("user_merch")), "Nothing has changed");
  });
  it("cancelling gives back what was held", () => {
    const o = order("BW-27-10442");
    expect(db.by("reservations", "order", o.id).some((v) => v.status === "active")).toBe(true);
    execute(db, cancelOrder, { id: o.id, reason: "Buyer closed" }, as("user_merch"));
    expect(db.by("reservations", "order", o.id).every((v) => v.status === "released")).toBe(true);
    checkBooks(db);
  });
});

describe("product development", () => {
  it("sends, rejects and approves a lab dip in rounds", () => {
    const me = as("user_merch");
    const s = execute(db, requestSample, { type: "labdip", partyId: party("C-BRIGHT").id, orderId: "", itemId: item("ST-1042").id, shadeId: shade("SH-318").id, designId: "", size: "", dueOn: addDays(TODAY, 10), note: "" }, me).out;
    fails(() => execute(db, sendSample, { id: s.id, courier: "", options: [{ code: "A", note: "", recipe: [] }] }, me), "measured colour");
    execute(db, sendSample, { id: s.id, courier: "", options: [{ code: "A", note: "", lab: [2900, 1500, -3800], recipe: [] }] }, me);
    fails(() => execute(db, decideSample, { id: s.id, approved: [], comment: "" }, me), "did not accept");
    execute(db, decideSample, { id: s.id, approved: [], comment: "Too light" }, me);
    execute(db, sendSample, { id: s.id, courier: "", options: [{ code: "A", note: "", lab: [2860, 1480, -3820], recipe: [] }] }, me);
    const done = execute(db, decideSample, { id: s.id, approved: ["A"], comment: "" }, me).out;
    expect(done.status).toBe("approved");
    expect(done.rounds.map((r) => r.result)).toEqual(["rejected", "approved"]);
    expect(dipDelta(shade("SH-318"), [2860, 1480, -3820])).toBe(0);
  });
  it("will not save a weave that cannot hold together", () => {
    const d = execute(db, saveDesign, { id: "", code: "wv-x", name: "Test", kind: "weave", partyId: "", itemId: "", season: "", tags: "", colours: [], active: true }, as("user_merch")).out;
    fails(() => execute(db, saveWeave, { id: d.id, weave: { shafts: 2, threading: [0, 1], peg: ["11", "01"], warp: ["#ffffff"], weft: ["#ffffff"] } }, as("user_merch")), "lie loose");
  });
  it("keeps an issued tech pack fixed and checks it is complete first", () => {
    const issued = db.all("techPacks").find((t) => t.status === "issued")!;
    fails(() => execute(db, saveTechPack, issued, as("user_merch")), "fixed");
    const draft = execute(db, saveTechPack, { id: "", itemId: item("ST-4002").id, partyId: "", bom: [], measures: [], ops: [], wash: "", packing: "" }, as("user_merch")).out;
    fails(() => execute(db, issueTechPack, { id: draft.id }, as("user_merch")), "Add the cloth");
  });
});

describe("buying rules", () => {
  it("compares offers on landed cost and credit, and wants a reason for another choice", () => {
    const q = db.all("rfqs").find((x) => x.status === "open")!;
    const { offers, best } = compareOffers(db, q);
    expect(offers).toHaveLength(3);
    expect(Math.min(...offers.map((o) => o.effective))).toBe(best!.effective);
    const other = offers.find((o) => o.partyId !== best!.partyId)!;
    fails(() => execute(db, awardRfq, { id: q.id, partyId: other.partyId, reason: " " }, as("user_purchase")), "Say why");
    const po = execute(db, awardRfq, { id: q.id, partyId: best!.partyId, reason: "" }, as("user_purchase")).out;
    expect(po.lines.map((l) => l.qty)).toEqual(q.lines.map((l) => l.qty));
    expect(po.status).toBe("waiting");
    decide("po", po.id);
    expect(db.get("purchaseOrders", po.id)!.status).toBe("open");
  });
  it("gives an indent back when its order is turned down", () => {
    const ind = execute(db, raiseIndent, { unitId: "unit_gmt", orderId: "", needBy: addDays(TODAY, 20), reason: "x", lines: [{ itemId: item("T-BTN18").id, qty: milli(2_000_000), note: "" }] }, as("user_garment")).out;
    decide("indent", ind.id);
    const po = execute(db, raisePo, { unitId: "unit_gmt", partyId: party("S-BUTTON").id, payTermId: term("N30").id, dueOn: addDays(TODAY, 9), freight: 0, orderId: "", note: "", lines: [{ itemId: item("T-BTN18").id, qty: milli(2_000_000), rate: 42, indentId: ind.id, indentLineId: "l1" }] }, as("user_purchase")).out;
    expect(po.status).toBe("waiting");
    expect(db.get("indents", ind.id)!.status).toBe("ordered");
    decide("po", po.id, false, "Buy half");
    expect(db.get("indents", ind.id)).toMatchObject({ status: "approved", lines: [{ ordered: 0 }] });
    checkBooks(db);
  });
  it("keeps the gate in order", () => {
    const po = openPo();
    const g = gate(po.id);
    expect(g.vehicle).toBe("TN 01 A 1");
    fails(() => gate(po.id), "already entered");
    fails(() => execute(db, gateOut, { id: g.id }, as("user_stores")), "not been received");
    fails(() => execute(db, cancelPo, { id: po.id, reason: "x" }, as("user_purchase")), "inside the gate");
  });
  it("takes part, rejects part, and keeps rejected goods out of our value", () => {
    const po = openPo();
    const g = gate(po.id);
    fails(() => execute(db, postGrn, { gateId: g.id, date: TODAY, locationId: "loc_gmt_trim", lines: [grnLine({ rejected: milli(500) })] }, as("user_stores")), "Say why");
    fails(() => execute(db, postGrn, { gateId: g.id, date: TODAY, locationId: "loc_prc_dye", lines: [grnLine()] }, as("user_stores")), "Choose a location");
    fails(() => execute(db, postGrn, { gateId: g.id, date: TODAY, locationId: "loc_gmt_trim", lines: [grnLine({ qty: milli(10_600) })] }, as("user_stores")), "Up to 5% over");
    fails(() => execute(db, postGrn, { gateId: g.id, date: TODAY, locationId: "loc_gmt_trim", lines: [grnLine({ parts: [{ qty: milli(9_000), attrs: {} }] })] }, as("user_stores")), "add up to");
    const grn = execute(db, postGrn, { gateId: g.id, date: TODAY, locationId: "loc_gmt_trim", lines: [grnLine({ qty: milli(6_000), rejected: milli(1_000), reason: "Chipped", parts: [{ qty: milli(2_500), attrs: {} }, { qty: milli(2_500), attrs: {} }] })] }, as("user_stores")).out;
    const lotId = grn.lines[0]!.lotId;
    expect(grn.lines[0]!.value).toBe(rupees(2_100));
    const bals = db.by("stockBals", "item", item("T-BTN18").id).filter((b) => b.lotId === lotId);
    expect(bals.map((b) => [b.ownerId === OWN, b.qty, b.value])).toEqual([[true, milli(5_000), rupees(2_100)], [false, milli(1_000), 0]]);
    expect(pkgsAt(db, { itemId: item("T-BTN18").id, lotId, locationId: "loc_gmt_trim" })).toHaveLength(2);
    expect(db.get("purchaseOrders", po.id)!.status).toBe("open");
    checkBooks(db);

    // Rejected goods go back without touching the books; good ones reverse their value.
    const n = db.all("vouchers").length;
    execute(db, returnGoods, { grnId: grn.id, date: TODAY, reason: "Chipped", vehicle: "", lines: [{ grnLineId: "l1", rejected: true, qty: milli(1_000) }] }, as("user_stores"));
    expect(db.all("vouchers")).toHaveLength(n);
    execute(db, returnGoods, { grnId: grn.id, date: TODAY, reason: "Not wanted", vehicle: "", lines: [{ grnLineId: "l1", rejected: false, qty: milli(2_000) }] }, as("user_stores"));
    expect(db.all("vouchers")).toHaveLength(n + 1);
    expect(db.get("purchaseOrders", po.id)!.lines[0]!.accepted).toBe(milli(3_000));
    fails(() => execute(db, returnGoods, { grnId: grn.id, date: TODAY, reason: "x", vehicle: "", lines: [{ grnLineId: "l1", rejected: false, qty: milli(3_001) }] }, as("user_stores")), "can go back");
    checkBooks(db);
    execute(db, closePo, { id: po.id, reason: "Enough" }, as("user_purchase"));
    expect(db.get("purchaseOrders", po.id)!.status).toBe("closed");
  });
  it("undoes a receipt only while it is untouched", () => {
    const po = openPo();
    const g = gate(po.id);
    const grn = execute(db, postGrn, { gateId: g.id, date: TODAY, locationId: "loc_gmt_trim", lines: [grnLine()] }, as("user_stores")).out;
    const before = balance(db, accountByKey(db, TENANT, "grni").id);
    execute(db, cancelGrn, { id: grn.id, reason: "Wrong order" }, as("user_stores"));
    expect(balance(db, accountByKey(db, TENANT, "grni").id)).toBe(before + rupees(4_200));
    expect(db.get("purchaseOrders", po.id)).toMatchObject({ status: "open", lines: [{ received: 0, accepted: 0 }] });
    expect(db.get("gateEntries", g.id)!.status).toBe("inside");
    checkBooks(db);
    const again = execute(db, postGrn, { gateId: g.id, date: TODAY, locationId: "loc_gmt_trim", lines: [grnLine()] }, as("user_stores")).out;
    execute(db, issueStock, { date: TODAY, locationId: "loc_gmt_trim", purpose: "production", orderId: "", note: "", lines: [{ itemId: item("T-BTN18").id, lotId: again.lines[0]!.lotId, qty: milli(1) }] }, as("user_garment"));
    fails(() => execute(db, cancelGrn, { id: again.id, reason: "x" }, as("user_stores")), "already moved");
  });
  it("works out cotton by the candy and calls off no more than the contract", () => {
    const c = db.all("contracts")[0]!;
    fails(() => execute(db, callOff, { contractId: c.id, bales: 201, dueOn: addDays(TODAY, 5), freight: 0 }, as("user_purchase")), "Only 200 bales");
    const po = execute(db, callOff, { contractId: c.id, bales: 200, dueOn: addDays(TODAY, 5), freight: 0 }, as("user_purchase")).out;
    expect(po).toMatchObject({ status: "open", lines: [{ qty: milli(34_000), rate: 16_197 }] });
    expect(db.get("contracts", c.id)!.status).toBe("closed");
    fails(() => execute(db, saveContract, { ...c, bales: 10, deliveries: [{ month: "2027-01", bales: 9 }] }, as("user_purchase")), "add up to 10");
    const s = settleCotton({ staple: 28.5, micMin: 3.8, micMax: 4.5, strength: 28, trash: 3.5, moisture: 8.5 }, { staple: 28, mic: 4, strength: 28, trash: 4, moisture: 9 }, milli(17_000));
    expect(s.faults).toHaveLength(3);
    expect(s.payable).toBe(milli(16_830));
  });
  it("scores suppliers from their own deliveries", () => {
    const x = supplierScore(db, party("S-CHROMA").id)!;
    expect(x.receipts).toBeGreaterThan(5);
    expect(x.score).toBe(Math.round((x.onTimeBp * 40 + x.qualityBp * 40 + x.fullBp * 20) / 100));
    expect(supplierScore(db, party("S-ALPINF").id)).toBeUndefined();
  });
  it("only suggests buying what is short and not already coming", () => {
    for (const x of toReorder(db, TENANT, TODAY)) expect(x.free + x.coming).toBeLessThan(x.item.reorderLevel);
  });
  it("asks suppliers and records each once", () => {
    const q = execute(db, raiseRfq, { unitId: "unit_prc", replyBy: addDays(TODAY, 2), supplierIds: [party("S-CHROMA").id], lines: [{ itemId: item("C-SODA").id, qty: milli(1000), indentId: "", indentLineId: "" }] }, as("user_purchase")).out;
    const offer = (rate: number) => execute(db, recordOffer, { rfqId: q.id, partyId: party("S-CHROMA").id, payTermId: term("N45").id, freight: 0, lines: [{ rfqLineId: "l1", rate, leadDays: 5 }], note: "" }, as("user_purchase"));
    offer(3400);
    offer(3300);
    expect(db.by("supplierQuotes", "rfq", q.id).map((x) => x.lines[0]!.rate)).toEqual([3300]);
    fails(() => execute(db, recordOffer, { rfqId: q.id, partyId: party("S-SOLVEN").id, payTermId: term("N45").id, freight: 0, lines: [{ rfqLineId: "l1", rate: 1, leadDays: 5 }], note: "" }, as("user_purchase")), "was not asked");
  });
});

describe("stock rules", () => {
  const lot = () => lotCode("FP40-2188");
  it("keeps held stock for its order", () => {
    const o = order("SS/PO/2388");
    const at = { itemId: item("F-POP40-RD").id, lotId: lot().id, locationId: "loc_gmt_fab" };
    const bal = db.by("stockBals", "item", at.itemId).find((b) => b.lotId === at.lotId && b.locationId === at.locationId)!;
    const free = freeAt(db, at, bal.qty);
    expect(free).toBe(milli(4_000));
    fails(() => execute(db, issueStock, { date: TODAY, locationId: at.locationId, purpose: "production", orderId: "", note: "", lines: [{ ...at, qty: free + 1 }] }, as("user_garment")), "held for other orders");
    fails(() => execute(db, reserveStock, { ...at, orderId: o.id, qty: free + 1 }, as("user_stores")), "held for other orders");
    // The export order's own lays have already used part of its holding; an issue for it uses more.
    const golden = order("BW-27-10442");
    const was = db.by("reservations", "order", golden.id).find((v) => v.lotId === at.lotId && v.locationId === at.locationId)!;
    execute(db, issueStock, { date: TODAY, locationId: at.locationId, purpose: "production", orderId: golden.id, note: "", lines: [{ ...at, qty: milli(10_000) }] }, as("user_garment"));
    const held = db.get("reservations", was.id)!;
    expect(held).toMatchObject({ used: was.used + milli(10_000), status: "active" });
    execute(db, releaseStock, { id: held.id }, as("user_stores"));
    const others = db.by("reservations", "item", at.itemId).filter((v) => v.status === "active" && v.lotId === at.lotId && v.locationId === at.locationId).reduce((a, v) => a + v.qty - v.used, 0);
    expect(freeAt(db, at, bal.qty - milli(10_000))).toBe(bal.qty - milli(10_000) - others);
    checkBooks(db);
  });
  it("moves stock between units through transit, and charges what went missing", () => {
    const t = db.by("transfers", "status", "sent")[0]!;
    expect(t.lines[0]!.pkgIds).toHaveLength(12);
    fails(() => execute(db, receiveTransfer, { id: t.id, date: TODAY, received: [milli(250)], note: "" }, as("user_process")), "Say why");
    execute(db, receiveTransfer, { id: t.id, date: TODAY, received: [milli(250)], note: "One roll wet" }, as("user_process"));
    const done = db.get("transfers", t.id)!;
    expect(done.status).toBe("received");
    expect(db.get("vouchers", done.voucherId)!.lines[0]!.accountId).toBe("acc_exp_stockdiff");
    checkBooks(db);
  });
  it("delivers to the other company only from a store to a store, at cost, with both books balanced", () => {
    const line = { itemId: item("F-POP40-RD").id, lotId: lotCode("FP40-2210").id, qty: milli(10) };
    fails(() => execute(db, sendTransfer, { date: TODAY, fromId: "loc_prc_qc", toId: "loc_gmt_fab", vehicle: "", note: "", lines: [line] }, as("user_stores")), "from a store to a store");
    const t = execute(db, sendTransfer, { date: TODAY, fromId: "loc_prc_fin", toId: "loc_gmt_fab", vehicle: "", note: "", lines: [line] }, as("user_stores")).out;
    expect(t.toEntityId).toBeTruthy();
    const done = execute(db, receiveTransfer, { id: t.id, date: TODAY, received: [milli(10)], note: "" }, as("user_garment")).out;
    const vouchers = done.voucherId.split(",").map((v) => db.get("vouchers", v)!);
    expect(vouchers).toHaveLength(2);
    expect(new Set(vouchers.map((v) => v.entityId)).size).toBe(2);
    checkBooks(db);
  });
  it("counts, explains and posts differences after approval", () => {
    const c = db.by("stockCounts", "status", "waiting")[0]!;
    decide("count", c.id);
    const done = db.get("stockCounts", c.id)!;
    expect(done.status).toBe("posted");
    expect(db.get("vouchers", done.voucherId)!.total).toBeGreaterThan(0);
    checkBooks(db);
    const open = db.by("stockCounts", "status", "counting")[0]!;
    fails(() => execute(db, submitCount, { id: open.id }, as("user_stores")), "not counted yet");
    const fresh = execute(db, startCount, { date: TODAY, locationId: "loc_spn_stores" }, as("user_stores")).out;
    fails(() => execute(db, startCount, { date: TODAY, locationId: "loc_spn_stores" }, as("user_stores")), "already being counted");
    const lines = fresh.lines.map((l, n) => ({ itemId: l.itemId, lotId: l.lotId, counted: n === 0 ? l.book + milli(2) : l.book, reason: "" }));
    execute(db, saveCount, { id: fresh.id, lines }, as("user_stores"));
    fails(() => execute(db, submitCount, { id: fresh.id }, as("user_stores")), "Give a reason");
    execute(db, saveCount, { id: fresh.id, lines: lines.map((l) => ({ ...l, reason: "Found" })) }, as("user_stores"));
    expect(execute(db, submitCount, { id: fresh.id }, as("user_stores")).out.status).toBe("posted");
    checkBooks(db);
  });
  it("labels loose stock, splits a package, and never labels more than there is", () => {
    const at = { itemId: item("Y-30KH").id, lotId: lotCode("26H044").id, locationId: "loc_knt_yarn" };
    const loose = looseAt(db, at);
    fails(() => execute(db, packLoose, { ...at, kind: "bag", each: loose, count: 2 }, as("user_knit")), "has no label");
    const made = execute(db, packLoose, { ...at, kind: "bag", each: milli(50), count: 3 }, as("user_knit")).out;
    expect(new Set(made.map((k) => k.code)).size).toBe(3);
    expect(looseAt(db, at)).toBe(loose - milli(150));
    const part = execute(db, splitPkg, { id: made[0]!.id, qty: milli(12) }, as("user_knit")).out;
    expect([part.qty, db.get("pkgs", made[0]!.id)!.qty]).toEqual([milli(12), milli(38)]);
    expect(findPkg(db, TENANT, ` ${part.code.toLowerCase()} `)!.id).toBe(part.id);
    checkBooks(db);
  });
  it("traces a carton to its bales", () => {
    const carton = findPkg(db, TENANT, "CN005101")!;
    const g = traceGraph(db, carton.id);
    const stages = new Set(g.pkgs.map((p) => stageOf(db, p)));
    expect([...stages].sort()).toEqual(["Bales", "Beams", "Cartons", "Cut bundles", "Dye batches", "Finished rolls", "Grey rolls", "Yarn"]);
    expect(g.pkgs.filter((p) => stageOf(db, p) === "Bales").length).toBeGreaterThanOrEqual(5);
    const bale = findPkg(db, TENANT, "BL000901")!;
    expect(traceGraph(db, bale.id).pkgs.some((p) => p.kind === "carton")).toBe(true);
  });
  it("follows goods that go out to come back", () => {
    const g = execute(db, raiseGatePass, { date: TODAY, unitId: "unit_gmt", partyId: party("J-THREAD").id, returnable: true, purpose: "Trial", backBy: addDays(TODAY, 5), vehicle: "", lines: [{ what: "Panels", uom: "pcs", qty: milli(10) }] }, as("user_stores")).out;
    fails(() => execute(db, returnGatePass, { id: g.id, back: [milli(11)] }, as("user_stores")), "still out");
    expect(execute(db, returnGatePass, { id: g.id, back: [milli(4)] }, as("user_stores")).out.status).toBe("out");
    expect(execute(db, returnGatePass, { id: g.id, back: [milli(6)] }, as("user_stores")).out.status).toBe("closed");
  });
});

describe("who may do what", () => {
  it("keeps buying, receiving and approving apart", () => {
    const po = openPo();
    fails(() => execute(db, gateIn, { date: TODAY, poId: po.id, challan: "Z", vehicle: "Z", driver: "", gross: 0, tare: 0 }, as("user_hr")), "does not allow");
    const g = gate(po.id);
    fails(() => execute(db, postGrn, { gateId: g.id, date: TODAY, locationId: "loc_gmt_trim", lines: [grnLine()] }, as("user_purchase")), "does not allow");
    fails(() => execute(db, raisePo, { unitId: "unit_gmt", partyId: party("S-BUTTON").id, payTermId: term("N30").id, dueOn: addDays(TODAY, 5), freight: 0, orderId: "", note: "", lines: [{ itemId: item("T-BTN18").id, qty: milli(1), rate: 1, indentId: "", indentLineId: "" }] }, as("user_stores")), "does not allow");
    fails(() => execute(db, raiseIndent, { unitId: "unit_prc", orderId: "", needBy: addDays(TODAY, 5), reason: "x", lines: [{ itemId: item("T-BTN18").id, qty: milli(1), note: "" }] }, as("user_garment")), "do not have access");
    fails(() => execute(db, confirmOrder, { id: order("PK-2612-01").id }, as("user_purchase")), "does not allow");
  });
  it("respects period locks", () => {
    const po = openPo();
    const g = gate(po.id);
    db.tx((tx) => tx.insert("periodLocks", { id: "pl_x", tenantId: TENANT, entityId: ENT_APP, month: "2026-12", lockedBy: "user_cfo", at: `${TODAY}T10:00` }));
    fails(() => execute(db, postGrn, { gateId: g.id, date: TODAY, locationId: "loc_gmt_trim", lines: [grnLine()] }, as("user_stores")), "locked");
  });
});
