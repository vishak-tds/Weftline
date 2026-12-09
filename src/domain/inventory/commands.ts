import { z } from "zod";
import { fmtMoney0, fmtQty, fmtQu, type Milli, type Paise } from "@/engine/num";
import { checkPeriod, command, groupNumber, must, newId, notFuture, requireUnit, rule, zDay, zNonNeg, zPos, zText, type Ctx, type R, type T } from "../core";
import { registerApproval, requestApproval } from "../approvals";
import { INVENTORY_KEY, postVoucher, type PostLine } from "../ledgers/gl";
import { OWN, linkPkgs, postStock } from "../ledgers/stock";
import type { GatePass, Item, Location, Pkg, Reservation, StockCount, StockIssue, StockLine, Transfer, Unit } from "../schema";
import { PKG_NAME, balanceAt, drawPkgs, looseAt, makePkg, pkgCode } from "./packages";
import { freeAt, openRes } from "./queries";

const zLine = z.object({ itemId: z.string().min(1, "Choose an item."), lotId: z.string(), qty: zPos, pkgIds: z.array(z.string()).optional() });

function place(r: R, ctx: Ctx, id: string, field = "locationId"): { loc: Location; unit: Unit } {
  const loc = r.get("locations", id);
  rule(loc && loc.tenantId === ctx.tenantId, "Choose a location.", field);
  rule(loc.active, `${loc.name} is closed.`, field);
  return { loc, unit: must(r, "units", loc.unitId) };
}
/** Nobody may take stock another order holds. */
export function checkFree(tx: T, itemId: string, lotId: string, loc: Location, qty: Milli, forOrder: string, field: string): void {
  const at = { itemId, lotId, locationId: loc.id };
  const here = balanceAt(tx, at);
  const item = must(tx, "items", itemId);
  rule(here >= qty, `Not enough ${item.name} in ${loc.name}: ${fmtQu(here, item.uom)} there.`, field);
  const free = freeAt(tx, at, here, forOrder);
  rule(free >= qty, `${item.name} in ${loc.name} is held for other orders: ${fmtQu(Math.max(0, free), item.uom)} free.`, field);
}
/** Uses up an order's own holding as its stock leaves. */
export function spendReservation(tx: T, orderId: string, at: { itemId: string; lotId: string; locationId: string }, qty: Milli): void {
  let left = qty;
  for (const v of tx.by("reservations", "order", orderId)) {
    if (left <= 0) break;
    if (v.itemId !== at.itemId || v.lotId !== at.lotId || v.locationId !== at.locationId) continue;
    const n = Math.min(openRes(v), left);
    if (n <= 0) continue;
    left -= n;
    tx.update("reservations", v.id, { used: v.used + n, status: v.used + n === v.qty ? "used" : "active" });
  }
}
/**
 * Takes orders' claims off goods that have to leave their place for a reason that outranks the order, such as a
 * quality hold. The latest claims go first. Returns what each order lost, so it can be given back.
 */
export function takeClaims(tx: T, at: { itemId: string; lotId: string; locationId: string }, need: Milli): { orderId: string; qty: Milli }[] {
  const out: { orderId: string; qty: Milli }[] = [];
  let left = need;
  const claims = tx
    .by("reservations", "item", at.itemId)
    .filter((v) => v.lotId === at.lotId && v.locationId === at.locationId && openRes(v) > 0)
    .sort((a, b) => (a.date === b.date ? (a.id < b.id ? 1 : -1) : a.date < b.date ? 1 : -1));
  for (const v of claims) {
    if (left <= 0) break;
    const n = Math.min(openRes(v), left);
    const qty = v.qty - n;
    tx.update("reservations", v.id, { qty, status: qty > v.used ? "active" : v.used > 0 ? "used" : "released" });
    out.push({ orderId: v.orderId, qty: n });
    left -= n;
  }
  return out;
}
/** Gives orders back the claims taken from them, at the place the goods have returned to. Closed orders get nothing back. */
export function giveClaims(tx: T, ctx: Ctx, at: { itemId: string; lotId: string; locationId: string }, claims: { orderId: string; qty: Milli }[], date: string): void {
  for (const c of claims) {
    if (tx.get("salesOrders", c.orderId)?.status !== "confirmed") continue;
    const same = tx.by("reservations", "order", c.orderId).find((v) => v.status === "active" && v.itemId === at.itemId && v.lotId === at.lotId && v.locationId === at.locationId);
    if (same) tx.update("reservations", same.id, { qty: same.qty + c.qty });
    else tx.insert("reservations", { ...at, id: newId(tx, "res"), tenantId: ctx.tenantId, date, orderId: c.orderId, qty: c.qty, used: 0, status: "active", by: ctx.userId });
  }
}
/** Adds up values per inventory account, so one voucher line covers a whole document. */
export function byAccount(r: R, lines: { itemId: string; value: Paise }[]): Map<string, Paise> {
  const m = new Map<string, Paise>();
  for (const l of lines) {
    const key = INVENTORY_KEY[must(r, "items", l.itemId).kind];
    m.set(key, (m.get(key) ?? 0) + l.value);
  }
  return m;
}
const noRepeats = (lines: { itemId: string; lotId: string }[]): void => {
  const seen = new Set<string>();
  lines.forEach((l, n) => {
    const k = `${l.itemId}|${l.lotId}`;
    rule(!seen.has(k), "The same item and lot is entered twice.", `lines.${n}.itemId`);
    seen.add(k);
  });
};

/* ---------- issues ---------- */
const expenseKey = (item: Item): string => (item.kind === "spare" || item.kind === "fuel" ? "exp.stores" : "exp.material");
export const PURPOSES = { production: "Production", maintenance: "Maintenance", sampling: "Sampling", other: "Other" } as const;

export const issueStock = command({
  name: "inventory.issue",
  module: "inventory",
  action: "create",
  input: z.object({
    date: zDay,
    locationId: z.string().min(1, "Choose a store."),
    purpose: z.enum(["production", "maintenance", "sampling", "other"]),
    orderId: z.string(),
    note: z.string(),
    lines: z.array(zLine).min(1, "Add at least one line."),
  }),
  run: (tx, i, ctx): StockIssue => {
    const { loc, unit } = place(tx, ctx, i.locationId);
    requireUnit(tx, ctx, unit.id);
    notFuture(i.date, ctx);
    checkPeriod(tx, unit.entityId, i.date);
    noRepeats(i.lines);
    if (i.orderId) rule(must(tx, "salesOrders", i.orderId).status === "confirmed", "That order is not open.", "orderId");
    const id = newId(tx, "iss");
    const number = groupNumber(tx, ctx, "issue", i.date);
    const lines: StockLine[] = i.lines.map((l, n) => {
      const at = { itemId: l.itemId, lotId: l.lotId, locationId: loc.id };
      checkFree(tx, l.itemId, l.lotId, loc, l.qty, i.orderId, `lines.${n}.qty`);
      drawPkgs(tx, ctx, at, l.qty, { pkgIds: l.pkgIds });
      const value = -postStock(tx, ctx, { ...at, date: i.date, qty: -l.qty, docType: "issue", docId: id, reason: `${PURPOSES[i.purpose]} issue ${number}` });
      if (i.orderId) spendReservation(tx, i.orderId, at, l.qty);
      return { itemId: l.itemId, lotId: l.lotId, qty: l.qty, value };
    });
    const post: PostLine[] = [];
    for (const l of lines) post.push({ account: expenseKey(must(tx, "items", l.itemId)), dr: l.value });
    for (const [account, cr] of byAccount(tx, lines)) post.push({ account, cr });
    const worth = lines.reduce((a, l) => a + l.value, 0);
    const voucherId = worth > 0 ? postVoucher(tx, ctx, { entityId: unit.entityId, unitId: unit.id, type: "stock", date: i.date, narration: `Issue ${number} from ${loc.name}`, refType: "issue", refId: id, lines: merge(post) }) : "";
    return tx.insert("stockIssues", { id, tenantId: ctx.tenantId, number, date: i.date, entityId: unit.entityId, unitId: unit.id, locationId: loc.id, purpose: i.purpose, orderId: i.orderId, lines, voucherId, note: i.note, by: ctx.userId });
  },
  summary: (_i, o) => `Issue ${o.number}: ${o.lines.length} ${o.lines.length === 1 ? "line" : "lines"}, ${fmtMoney0(o.lines.reduce((a, l) => a + l.value, 0))}`,
  ref: (_i, o) => o.id,
});
/** One voucher line per account and side. */
export function merge(lines: PostLine[]): PostLine[] {
  const m = new Map<string, PostLine>();
  for (const l of lines) {
    const k = `${l.account}|${l.partyId ?? ""}|${l.dr ? "d" : "c"}`;
    const had = m.get(k);
    m.set(k, had ? { ...had, dr: (had.dr ?? 0) + (l.dr ?? 0), cr: (had.cr ?? 0) + (l.cr ?? 0) } : l);
  }
  return [...m.values()];
}

/* ---------- transfers ---------- */
const transitOf = (tx: T, ctx: Ctx): Location => {
  const t = tx.all("locations").find((l) => l.tenantId === ctx.tenantId && l.kind === "transit" && l.active);
  rule(t, "Set up a goods-in-transit location first.");
  return t;
};
export const sendTransfer = command({
  name: "inventory.sendTransfer",
  module: "inventory",
  action: "create",
  input: z.object({ date: zDay, fromId: z.string().min(1, "Choose a store."), toId: z.string().min(1, "Choose a store."), vehicle: z.string(), note: z.string(), lines: z.array(zLine).min(1, "Add at least one line.") }),
  run: (tx, i, ctx): Transfer => {
    const from = place(tx, ctx, i.fromId, "fromId");
    const to = place(tx, ctx, i.toId, "toId");
    rule(from.loc.id !== to.loc.id, "Choose two different locations.", "toId");
    rule(from.loc.kind !== "transit" && to.loc.kind !== "transit", "Goods in transit are moved by receiving the transfer.", "fromId");
    // Between the group's two companies goods go at cost; the sale invoice and its GST come with finance.
    const across = from.unit.entityId !== to.unit.entityId;
    rule(!across || (from.loc.kind === "store" && to.loc.kind === "store"), "Goods go to the other company from a store to a store.", "toId");
    requireUnit(tx, ctx, from.unit.id);
    notFuture(i.date, ctx);
    checkPeriod(tx, from.unit.entityId, i.date);
    noRepeats(i.lines);
    const same = from.unit.id === to.unit.id && !across;
    const target = same ? to.loc : transitOf(tx, ctx);
    const id = newId(tx, "trf");
    const number = groupNumber(tx, ctx, "transfer", i.date);
    const lines: StockLine[] = i.lines.map((l, n) => {
      const at = { itemId: l.itemId, lotId: l.lotId, locationId: from.loc.id };
      checkFree(tx, l.itemId, l.lotId, from.loc, l.qty, "", `lines.${n}.qty`);
      const pkgIds = drawPkgs(tx, ctx, at, l.qty, { pkgIds: l.pkgIds, moveTo: target.id }).map((d) => d.pkgId);
      const reason = `Transfer ${number}, ${from.loc.name} to ${to.loc.name}`;
      const value = -postStock(tx, ctx, { ...at, date: i.date, qty: -l.qty, docType: "transfer", docId: id, reason });
      postStock(tx, ctx, { ...at, locationId: target.id, date: i.date, qty: l.qty, value, docType: "transfer", docId: id, reason });
      return { itemId: l.itemId, lotId: l.lotId, qty: l.qty, value, pkgIds, received: same ? l.qty : undefined };
    });
    return tx.insert("transfers", { id, tenantId: ctx.tenantId, number, date: i.date, entityId: from.unit.entityId, ...(across ? { toEntityId: to.unit.entityId } : {}), fromId: from.loc.id, toId: to.loc.id, lines, vehicle: i.vehicle, status: same ? "received" : "sent", receivedOn: same ? i.date : "", voucherId: "", note: i.note, by: ctx.userId });
  },
  summary: (_i, o) => `${o.toEntityId ? "Delivery" : "Transfer"} ${o.number} ${o.status === "sent" ? "sent" : "moved"}`,
  ref: (_i, o) => o.id,
});

/** As many of these packages as it takes to make up a quantity, skipping any that have gone. */
function enough(tx: T, ids: string[], qty: Milli): string[] {
  const out: string[] = [];
  let sum = 0;
  for (const id of ids) {
    if (sum >= qty) break;
    const k = must(tx, "pkgs", id);
    if (k.status !== "open" || must(tx, "locations", k.locationId).kind !== "transit") continue;
    out.push(id);
    sum += k.qty;
  }
  return out;
}
export const receiveTransfer = command({
  name: "inventory.receiveTransfer",
  module: "inventory",
  action: "create",
  input: z.object({ id: z.string(), date: zDay, received: z.array(zNonNeg), note: z.string() }),
  run: (tx, i, ctx): Transfer => {
    const t = must(tx, "transfers", i.id);
    rule(t.status === "sent", "This transfer has already arrived.");
    const to = place(tx, ctx, t.toId);
    requireUnit(tx, ctx, to.unit.id);
    notFuture(i.date, ctx);
    rule(i.date >= t.date, "It cannot arrive before it was sent.", "date");
    checkPeriod(tx, t.entityId, i.date);
    rule(i.received.length === t.lines.length, "Enter what arrived on every line.");
    const transit = transitOf(tx, ctx);
    const lost: { itemId: string; value: Paise }[] = [];
    const arrived: { itemId: string; value: Paise }[] = [];
    const lines = t.lines.map((l, n) => {
      const got = i.received[n]!;
      rule(got <= l.qty, `Line ${n + 1}: more arrived than was sent.`, `received.${n}`);
      const at = { itemId: l.itemId, lotId: l.lotId, locationId: transit.id };
      // What went missing leaves the books; the rest moves on with its share of the value.
      const short = l.qty - got;
      if (got > 0) {
        drawPkgs(tx, ctx, at, got, { pkgIds: enough(tx, l.pkgIds ?? [], got), moveTo: to.loc.id });
        const value = -postStock(tx, ctx, { ...at, date: i.date, qty: -got, docType: "transfer", docId: t.id, reason: `Transfer ${t.number} arrived` });
        postStock(tx, ctx, { ...at, locationId: to.loc.id, date: i.date, qty: got, value, docType: "transfer", docId: t.id, reason: `Transfer ${t.number} arrived` });
        arrived.push({ itemId: l.itemId, value });
      }
      if (short > 0) {
        rule(i.note.trim() !== "", "Say why the quantity is short.", "note");
        drawPkgs(tx, ctx, at, short, { pkgIds: enough(tx, l.pkgIds ?? [], short) });
        lost.push({ itemId: l.itemId, value: -postStock(tx, ctx, { ...at, date: i.date, qty: -short, docType: "transfer", docId: t.id, reason: `Transfer ${t.number} short` }) });
      }
      return { ...l, received: got };
    });
    const worth = lost.reduce((a, l) => a + l.value, 0);
    // The sender bears what was lost on the road.
    const sender = must(tx, "units", must(tx, "locations", t.fromId).unitId);
    let voucherId =
      worth > 0
        ? postVoucher(tx, ctx, { entityId: t.entityId, unitId: t.toEntityId ? sender.id : to.unit.id, type: "stock", date: i.date, narration: `Short on transfer ${t.number}: ${i.note.trim()}`, refType: "transfer", refId: t.id, lines: [{ account: "exp.stockdiff", dr: worth }, ...[...byAccount(tx, lost)].map(([account, cr]) => ({ account, cr }))] })
        : "";
    if (t.toEntityId) voucherId = [voucherId, ...handOver(tx, ctx, t, sender, to.unit, i.date, arrived)].filter(Boolean).join(",");
    return tx.update("transfers", t.id, { lines, status: "received", receivedOn: i.date, voucherId, note: [t.note, i.note.trim()].filter(Boolean).join("\n") });
  },
  summary: (_i, o) => `Transfer ${o.number} received`,
  ref: (i) => i.id,
});

/**
 * Goods that reach the other company change hands at cost: the sender's stock becomes money owed by the
 * other company, and the receiver's stock is money it owes. Both books balance and the group nets to nil.
 */
function handOver(tx: T, ctx: Ctx, t: Transfer, from: Unit, to: Unit, date: string, arrived: { itemId: string; value: Paise }[]): string[] {
  const worth = arrived.reduce((a, l) => a + l.value, 0);
  if (worth === 0) return [];
  checkPeriod(tx, to.entityId, date);
  const stock = [...byAccount(tx, arrived)];
  const narration = `Delivery ${t.number} to ${must(tx, "entities", to.entityId).name}, at cost. The sale invoice comes with finance.`;
  return [
    postVoucher(tx, ctx, { entityId: from.entityId, unitId: from.id, type: "stock", date, narration, refType: "transfer", refId: t.id, lines: [{ account: "intercompany", dr: worth }, ...stock.map(([account, cr]) => ({ account, cr }))] }),
    postVoucher(tx, ctx, { entityId: to.entityId, unitId: to.id, type: "stock", date, narration, refType: "transfer", refId: t.id, lines: [...stock.map(([account, dr]) => ({ account, dr })), { account: "intercompany", cr: worth }] }),
  ];
}

/* ---------- reservations ---------- */
export const reserveStock = command({
  name: "inventory.reserve",
  module: "inventory",
  action: "create",
  input: z.object({ orderId: z.string(), itemId: z.string(), lotId: z.string(), locationId: z.string(), qty: zPos }),
  run: (tx, i, ctx): Reservation => {
    const o = must(tx, "salesOrders", i.orderId);
    rule(o.tenantId === ctx.tenantId && o.status === "confirmed", "Stock can only be held for a confirmed order.", "orderId");
    const { loc, unit } = place(tx, ctx, i.locationId);
    requireUnit(tx, ctx, unit.id);
    checkFree(tx, i.itemId, i.lotId, loc, i.qty, "", "qty");
    return tx.insert("reservations", { ...i, id: newId(tx, "res"), tenantId: ctx.tenantId, date: ctx.today, used: 0, status: "active", by: ctx.userId });
  },
  summary: (i, _o, r) => `Held ${fmtQu(i.qty, r.get("items", i.itemId)?.uom)} of ${r.get("items", i.itemId)?.code} for ${r.get("salesOrders", i.orderId)?.number}`,
  ref: (_i, o) => o.id,
});
export const releaseStock = command({
  name: "inventory.release",
  module: "inventory",
  action: "edit",
  input: z.object({ id: z.string() }),
  run: (tx, i, ctx): Reservation => {
    const v = must(tx, "reservations", i.id);
    rule(v.status === "active", "This holding is already closed.");
    requireUnit(tx, ctx, must(tx, "locations", v.locationId).unitId);
    return tx.update("reservations", v.id, { status: "released" });
  },
  summary: (_i, o, r) => `Released ${fmtQty(o.qty - o.used, 2)} of ${r.get("items", o.itemId)?.code} from ${r.get("salesOrders", o.orderId)?.number}`,
  ref: (i) => i.id,
});

/* ---------- stock counts ---------- */
export const startCount = command({
  name: "inventory.startCount",
  module: "inventory",
  action: "create",
  input: z.object({ date: zDay, locationId: z.string().min(1, "Choose a store.") }),
  run: (tx, i, ctx): StockCount => {
    const { loc, unit } = place(tx, ctx, i.locationId);
    requireUnit(tx, ctx, unit.id);
    notFuture(i.date, ctx);
    checkPeriod(tx, unit.entityId, i.date);
    const open = tx.all("stockCounts").find((c) => c.locationId === loc.id && (c.status === "counting" || c.status === "waiting"));
    rule(!open, `${loc.name} is already being counted in ${open?.number}.`, "locationId");
    const lines = tx
      .by("stockBals", "location", loc.id)
      .filter((b) => b.ownerId === OWN && b.qty !== 0)
      .map((b) => ({ itemId: b.itemId, lotId: b.lotId, book: b.qty, rateValue: b.value, counted: null, reason: "" }));
    rule(lines.length > 0, `There is nothing in ${loc.name} to count.`, "locationId");
    return tx.insert("stockCounts", { id: newId(tx, "cnt"), tenantId: ctx.tenantId, number: groupNumber(tx, ctx, "count", i.date), date: i.date, entityId: unit.entityId, unitId: unit.id, locationId: loc.id, lines, status: "counting", voucherId: "", by: ctx.userId });
  },
  summary: (_i, o, r) => `Started count ${o.number} of ${r.get("locations", o.locationId)?.name}`,
  ref: (_i, o) => o.id,
});
export const saveCount = command({
  name: "inventory.saveCount",
  module: "inventory",
  action: "edit",
  input: z.object({ id: z.string(), lines: z.array(z.object({ itemId: z.string(), lotId: z.string(), counted: zNonNeg.nullable(), reason: z.string() })) }),
  run: (tx, i, ctx): StockCount => {
    const c = must(tx, "stockCounts", i.id);
    rule(c.status === "counting", "This count is closed.");
    requireUnit(tx, ctx, c.unitId);
    const lines = c.lines.map((l) => {
      const n = i.lines.find((x) => x.itemId === l.itemId && x.lotId === l.lotId);
      return n ? { ...l, counted: n.counted, reason: n.reason } : l;
    });
    return tx.update("stockCounts", c.id, { lines });
  },
  summary: (_i, o) => `Saved count ${o.number}: ${o.lines.filter((l) => l.counted !== null).length} of ${o.lines.length} lines`,
  ref: (i) => i.id,
});
/** Difference on one counted line, valued at the average rate in the books. */
export function countDiff(l: StockCount["lines"][number]): { qty: Milli; value: Paise } {
  const qty = l.counted === null ? 0 : l.counted - l.book;
  return { qty, value: l.book === 0 ? 0 : Math.round((l.rateValue * qty) / l.book) };
}
export const countTotal = (c: Pick<StockCount, "lines">): { over: Paise; short: Paise; net: Paise; lines: number } => {
  const ds = c.lines.map(countDiff).filter((d) => d.qty !== 0);
  const over = ds.reduce((a, d) => a + Math.max(0, d.value), 0);
  const short = ds.reduce((a, d) => a + Math.max(0, -d.value), 0);
  return { over, short, net: over - short, lines: ds.length };
};
function postCount(tx: T, ctx: Ctx, id: string): StockCount {
  const c = must(tx, "stockCounts", id);
  const loc = must(tx, "locations", c.locationId);
  const moved: { itemId: string; value: Paise }[] = [];
  for (const l of c.lines) {
    const d = countDiff(l);
    if (d.qty === 0) continue;
    const at = { itemId: l.itemId, lotId: l.lotId, locationId: c.locationId };
    const item = must(tx, "items", l.itemId);
    if (d.qty < 0) {
      rule(balanceAt(tx, at) >= -d.qty, `${item.name} has moved since the count. Count it again.`);
      drawPkgs(tx, ctx, at, -d.qty);
      moved.push({ itemId: l.itemId, value: postStock(tx, ctx, { ...at, date: c.date, qty: d.qty, docType: "count", docId: c.id, reason: `Count ${c.number}: ${l.reason}` }) });
    } else {
      moved.push({ itemId: l.itemId, value: postStock(tx, ctx, { ...at, date: c.date, qty: d.qty, value: d.value, docType: "count", docId: c.id, reason: `Count ${c.number}: ${l.reason}` }) });
    }
  }
  const lines: PostLine[] = [];
  for (const [account, v] of byAccount(tx, moved)) lines.push(v >= 0 ? { account, dr: v } : { account, cr: -v });
  const net = moved.reduce((a, l) => a + l.value, 0);
  lines.push(net >= 0 ? { account: "exp.stockdiff", cr: net } : { account: "exp.stockdiff", dr: -net });
  const live = lines.filter((l) => (l.dr ?? 0) + (l.cr ?? 0) > 0);
  const voucherId = live.length > 1 ? postVoucher(tx, ctx, { entityId: c.entityId, unitId: c.unitId, type: "stock", date: c.date, narration: `Stock count ${c.number}, ${loc.name}`, refType: "count", refId: c.id, lines: live }) : "";
  return tx.update("stockCounts", c.id, { status: "posted", voucherId });
}
export const submitCount = command({
  name: "inventory.submitCount",
  module: "inventory",
  action: "post",
  input: z.object({ id: z.string() }),
  run: (tx, i, ctx): StockCount => {
    const c = must(tx, "stockCounts", i.id);
    rule(c.status === "counting", "This count is closed.");
    requireUnit(tx, ctx, c.unitId);
    const missing = c.lines.filter((l) => l.counted === null).length;
    rule(missing === 0, `${missing} ${missing === 1 ? "line is" : "lines are"} not counted yet.`);
    const bare = c.lines.findIndex((l) => countDiff(l).qty !== 0 && l.reason.trim() === "");
    rule(bare < 0, "Give a reason for every difference.", `lines.${bare}.reason`);
    const t = countTotal(c);
    const loc = must(tx, "locations", c.locationId);
    const waiting =
      t.lines > 0 &&
      requestApproval(tx, ctx, { docType: "count", docId: c.id, title: `Stock count ${c.number}: ${loc.name}`, detail: `${t.lines} ${t.lines === 1 ? "line differs" : "lines differ"} · short ${fmtMoney0(t.short)}, over ${fmtMoney0(t.over)}`, amount: t.over + t.short });
    return waiting ? tx.update("stockCounts", c.id, { status: "waiting" }) : postCount(tx, ctx, c.id);
  },
  summary: (_i, o) => (o.status === "waiting" ? `Count ${o.number} waits for approval` : `Posted count ${o.number}`),
  ref: (i) => i.id,
});
export const cancelCount = command({
  name: "inventory.cancelCount",
  module: "inventory",
  action: "cancel",
  input: z.object({ id: z.string(), reason: zText("why it is being cancelled") }),
  run: (tx, i, ctx): StockCount => {
    const c = must(tx, "stockCounts", i.id);
    rule(c.status === "counting", "Only a count in progress can be cancelled.");
    requireUnit(tx, ctx, c.unitId);
    return tx.update("stockCounts", c.id, { status: "cancelled" });
  },
  summary: (i, o) => `Cancelled count ${o.number}: ${i.reason}`,
  ref: (i) => i.id,
});
registerApproval("count", {
  approve: (tx, ctx, id) => void postCount(tx, ctx, id),
  reject: (tx, _ctx, id) => void tx.update("stockCounts", id, { status: "counting" }),
  href: (id) => `/stock/counts/${id}`,
});

/* ---------- gate passes ---------- */
export const raiseGatePass = command({
  name: "inventory.raiseGatePass",
  module: "inventory",
  action: "create",
  input: z.object({
    date: zDay,
    unitId: z.string().min(1, "Choose a unit."),
    partyId: z.string().min(1, "Choose who it goes to."),
    returnable: z.boolean(),
    purpose: zText("the purpose"),
    backBy: z.string(),
    vehicle: z.string(),
    lines: z.array(z.object({ what: zText("what is going out"), uom: zText("a unit"), qty: zPos })).min(1, "Add at least one line."),
  }),
  run: (tx, i, ctx): GatePass => {
    requireUnit(tx, ctx, i.unitId);
    const unit = must(tx, "units", i.unitId);
    rule(tx.get("parties", i.partyId)?.tenantId === ctx.tenantId, "Choose who it goes to.", "partyId");
    notFuture(i.date, ctx);
    if (i.returnable) rule(/^\d{4}-\d{2}-\d{2}$/.test(i.backBy) && i.backBy >= i.date, "Enter when it should come back.", "backBy");
    return tx.insert("gatePasses", { ...i, backBy: i.returnable ? i.backBy : "", lines: i.lines.map((l, n) => ({ ...l, id: `l${n + 1}`, returned: 0 })), id: newId(tx, "gp"), tenantId: ctx.tenantId, number: groupNumber(tx, ctx, "gatepass", i.date), entityId: unit.entityId, status: i.returnable ? "out" : "closed", by: ctx.userId });
  },
  summary: (_i, o) => `${o.returnable ? "Returnable gate pass" : "Gate pass"} ${o.number}: ${o.purpose}`,
  ref: (_i, o) => o.id,
});
export const returnGatePass = command({
  name: "inventory.returnGatePass",
  module: "inventory",
  action: "edit",
  input: z.object({ id: z.string(), back: z.array(zNonNeg) }),
  run: (tx, i, ctx): GatePass => {
    const g = must(tx, "gatePasses", i.id);
    rule(g.status === "out", "Nothing is outstanding on this gate pass.");
    requireUnit(tx, ctx, g.unitId);
    rule(i.back.some((n) => n > 0), "Enter what came back.");
    const lines = g.lines.map((l, n) => {
      const back = i.back[n] ?? 0;
      rule(l.returned + back <= l.qty, `${l.what}: only ${fmtQty(l.qty - l.returned, 2)} is still out.`, `back.${n}`);
      return { ...l, returned: l.returned + back };
    });
    return tx.update("gatePasses", g.id, { lines, status: lines.every((l) => l.returned === l.qty) ? "closed" : "out" });
  },
  summary: (_i, o) => `Gate pass ${o.number}: ${o.status === "closed" ? "all back" : "part back"}`,
  ref: (i) => i.id,
});

/* ---------- packages ---------- */
const KINDS = Object.keys(PKG_NAME) as [Pkg["kind"], ...Pkg["kind"][]];
/** Puts labels on stock that has none yet, in equal packages. */
export const packLoose = command({
  name: "inventory.packLoose",
  module: "inventory",
  action: "create",
  input: z.object({ itemId: z.string(), lotId: z.string(), locationId: z.string(), kind: z.enum(KINDS), each: zPos, count: z.number("Enter a number.").int().min(1, "Make at least one.").max(200, "Make at most 200 at a time.") }),
  run: (tx, i, ctx): Pkg[] => {
    const { unit } = place(tx, ctx, i.locationId);
    requireUnit(tx, ctx, unit.id);
    const at = { itemId: i.itemId, lotId: i.lotId, locationId: i.locationId };
    const loose = looseAt(tx, at);
    rule(i.each * i.count <= loose, `Only ${fmtQty(loose, 2)} has no label.`, "each");
    return Array.from({ length: i.count }, () => makePkg(tx, ctx, at, i.kind, i.each));
  },
  summary: (i, o) => `Labelled ${o.length} ${PKG_NAME[i.kind].toLowerCase()}${o.length === 1 ? "" : "s"}, ${o[0]!.code} to ${o[o.length - 1]!.code}`,
  ref: (_i, o) => o[0]!.id,
});
export const splitPkg = command({
  name: "inventory.splitPkg",
  module: "inventory",
  action: "create",
  input: z.object({ id: z.string(), qty: zPos }),
  run: (tx, i, ctx): Pkg => {
    const k = must(tx, "pkgs", i.id);
    rule(k.status === "open", "This package has already been used.");
    requireUnit(tx, ctx, must(tx, "locations", k.locationId).unitId);
    rule(i.qty < k.qty, `Take less than the ${fmtQty(k.qty, 2)} in it.`, "qty");
    tx.update("pkgs", k.id, { qty: k.qty - i.qty });
    const part = makePkg(tx, ctx, k, k.kind, i.qty, { ...k.attrs, splitFrom: k.code });
    linkPkgs(tx, ctx, k.id, part.id, i.qty);
    return part;
  },
  summary: (i, o) => `Split ${fmtQty(i.qty, 2)} from ${String(o.attrs.splitFrom)} into ${o.code}`,
  ref: (i) => i.id,
});

/** Go-live history: packages that already existed, what they were made from, and what is still in stock. */
export const importPkgs = command({
  name: "inventory.importPkgs",
  module: "inventory",
  action: "post",
  input: z.object({
    rows: z
      .array(
        z.object({
          code: z.string(),
          kind: z.enum(KINDS),
          itemId: z.string(),
          lot: zText("a lot"),
          locationId: z.string(),
          qty: zPos,
          status: z.enum(["open", "used", "shipped"]),
          madeOn: zDay,
          attrs: z.record(z.string(), z.union([z.string(), z.number()])),
          from: z.array(z.object({ code: z.string(), qty: zPos })),
        }),
      )
      .min(1, "There is nothing to import."),
  }),
  run: (tx, i, ctx): Pkg[] => {
    const made: Pkg[] = [];
    i.rows.forEach((row, n) => {
      const item = must(tx, "items", row.itemId);
      const { loc, unit } = place(tx, ctx, row.locationId, `rows.${n}.locationId`);
      requireUnit(tx, ctx, unit.id);
      let lot = tx.by("lots", "item", item.id).find((l) => l.code === row.lot);
      lot ??= tx.insert("lots", { id: newId(tx, "lot"), tenantId: ctx.tenantId, code: row.lot, itemId: item.id, attrs: {}, createdOn: row.madeOn });
      const at = { itemId: item.id, lotId: lot.id, locationId: loc.id };
      if (row.status === "open") rule(looseAt(tx, at) >= row.qty, `${row.code || `Row ${n + 1}`}: there is not that much unlabelled ${item.name} in ${loc.name}.`, `rows.${n}.qty`);
      const code = row.code || pkgCode(tx, row.kind);
      let k = makePkg(tx, ctx, at, row.kind, row.qty, { ...row.attrs, madeOn: row.madeOn }, code);
      if (row.status !== "open") k = tx.update("pkgs", k.id, { status: row.status });
      for (const f of row.from) {
        const parent = tx.by("pkgs", "code", f.code.toUpperCase()).find((x) => x.tenantId === ctx.tenantId);
        rule(parent, `${code}: there is no package ${f.code}. List packages before the ones made from them.`, `rows.${n}.from`);
        linkPkgs(tx, ctx, parent.id, k.id, f.qty);
      }
      made.push(k);
    });
    return made;
  },
  summary: (_i, o) => `Imported ${o.length} packages`,
});
