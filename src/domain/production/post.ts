import { allocate, amount, fmtQu, mulDiv, rupees, type Milli, type Paise } from "@/engine/num";
import type { Day } from "@/engine/dates";
import type { Dept } from "@/config/modules";
import { checkPeriod, groupNumber, must, newId, notFuture, requireUnit, rule, type Ctx, type R, type T } from "../core";
import { checkFree, spendReservation } from "../inventory/commands";
import { balanceAt, drawPkgs, makePkg, type Draw } from "../inventory/packages";
import { freeAt } from "../inventory/queries";
import { INVENTORY_KEY, postVoucher } from "../ledgers/gl";
import { OWN, linkPkgs, postStock } from "../ledgers/stock";
import { placeFor } from "../org/places";
import { weighOf } from "./weight";
import type { Item, Lot, Pkg, ProdIn, ProdKind, ProdOut, Production } from "../schema";

/**
 * One engine for every step of making. Material leaves stock at its weighted average; the goods made
 * take that value, less the share of what was lost, plus the item's making cost. Weight in = weight out.
 */
export interface Take {
  itemId: string;
  /** Left out, the oldest free lots are used. */
  lotId?: string;
  locationId: string;
  qty: Milli;
  /** Weight of what is taken, for goods counted in metres or pieces. Left out, it is worked out from the item. */
  kg?: Milli;
  pkgIds?: string[];
  /** Adds cost but no weight: cones, size chemicals. */
  extra?: boolean;
  field?: string;
}
export interface Piece {
  kind: Pkg["kind"];
  qty: Milli;
  attrs?: Pkg["attrs"];
  machineId?: string;
  runId?: string;
  /** How much of each take this piece used, by the take's position. Left out, pieces share by quantity. */
  need?: Record<number, Milli>;
}
export interface Make {
  itemId: string;
  lotId: string;
  locationId: string;
  qty: Milli;
  kg: Milli;
  pieces: Piece[];
  /** Making cost per unit for this step. Left out, the item's own rate is added where one item becomes another. */
  rate?: Paise;
}
export interface Job {
  kind: ProdKind;
  date: Day;
  shift: string;
  unitId: string;
  refId?: string;
  orderId?: string;
  takes: Take[];
  makes: Make[];
  waste?: { itemId: string; qty: Milli; processId?: string }[];
  lossQty?: Milli;
  /** The weight lost is normal for the process (size and wax washed out), so its value stays in the goods. */
  keepLoss?: boolean;
  /** Only this much of the loss is normal and keeps its value; the rest is written off. */
  keepQty?: Milli;
  /** Goods that belong to a party: they are moved and changed, but carry no value and post nothing to the books. */
  ownerId?: string;
  /** Where the making cost is owed. Left out, it is absorbed from our own costs; job work owes it to the job worker. */
  makingKey?: string;
  split?: Record<string, Milli>;
  note?: string;
}

/** Making cost of an item per unit, from its master. */
export const makingRate = (item: Item): Paise => rupees(Number(item.attrs.making ?? 0));

/** Finds a lot by its code for this item, or starts it. */
export function lotFor(tx: T, ctx: Ctx, itemId: string, code: string, date: Day, attrs: Lot["attrs"] = {}): Lot {
  const c = code.trim().toUpperCase();
  return tx.by("lots", "item", itemId).find((l) => l.tenantId === ctx.tenantId && l.code.toUpperCase() === c) ?? tx.insert("lots", { id: newId(tx, "lot"), tenantId: ctx.tenantId, code: c, itemId, attrs, createdOn: date });
}

const seq = (id: string): number => Number(id.slice(id.lastIndexOf("_") + 1));
/** Free stock of an item at a place, oldest lot first. */
export function oldestFirst(r: R, itemId: string, locationId: string, forOrder = ""): { lotId: string; free: Milli }[] {
  return r
    .by("stockBals", "item", itemId)
    .filter((b) => b.locationId === locationId && b.ownerId === OWN && b.qty > 0)
    .map((b) => ({ lotId: b.lotId, free: freeAt(r, b, b.qty, forOrder), lot: r.get("lots", b.lotId) }))
    .filter((x) => x.free > 0)
    .sort((a, b) => ((a.lot?.createdOn ?? "") === (b.lot?.createdOn ?? "") ? seq(a.lotId) - seq(b.lotId) : (a.lot?.createdOn ?? "") < (b.lot?.createdOn ?? "") ? -1 : 1))
    .map(({ lotId, free }) => ({ lotId, free }));
}
export const freeHere = (r: R, itemId: string, locationId: string, forOrder = ""): Milli => oldestFirst(r, itemId, locationId, forOrder).reduce((a, x) => a + x.free, 0);

interface Resolved {
  take: number;
  itemId: string;
  lotId: string;
  locationId: string;
  qty: Milli;
  kg: Milli;
  pkgIds?: string[];
  extra: boolean;
  field: string;
}
function resolve(tx: T, job: Job): Resolved[] {
  const out: Resolved[] = [];
  const generic = new Set<string>();
  job.takes.forEach((t, n) => {
    if (t.qty === 0) return;
    const item = must(tx, "items", t.itemId);
    const weight = t.extra ? 0 : (t.kg ?? weighOf(item, t.qty));
    rule(t.extra || item.uom === "kg" || weight > 0, `The weight of ${item.name} is not known. Enter it with the quantity.`, t.field ?? "qty");
    const base = { take: n, itemId: t.itemId, locationId: t.locationId, extra: !!t.extra, field: t.field ?? "qty" };
    rule(!job.ownerId || t.lotId !== undefined, "Name the lot of a party's goods.", base.field);
    if (t.lotId !== undefined) {
      out.push({ ...base, lotId: t.lotId, qty: t.qty, kg: weight, pkgIds: t.pkgIds });
      return;
    }
    const key = `${t.itemId}|${t.locationId}`;
    if (generic.has(key)) throw new Error("Add up takes of the same item before posting.");
    generic.add(key);
    let left = t.qty;
    const from: { lotId: string; qty: Milli }[] = [];
    for (const x of oldestFirst(tx, t.itemId, t.locationId, job.orderId)) {
      if (left <= 0) break;
      const q = Math.min(left, x.free);
      from.push({ lotId: x.lotId, qty: q });
      left -= q;
    }
    const kgs = allocate(weight, from.map((x) => x.qty));
    from.forEach((x, k) => out.push({ ...base, lotId: x.lotId, qty: x.qty, kg: kgs[k]! }));
    rule(left === 0, `Not enough free ${item.name} in ${must(tx, "locations", t.locationId).name}: ${fmtQu(t.qty - left, item.uom)} there, ${fmtQu(t.qty, item.uom)} needed.`, base.field);
  });
  return out;
}

export function postProduction(tx: T, ctx: Ctx, job: Job): Production {
  const unit = must(tx, "units", job.unitId);
  requireUnit(tx, ctx, unit.id);
  rule(unit.dept !== "office", "Choose a production unit.", "unitId");
  rule(unit.shifts.includes(job.shift), `${unit.name} does not run shift ${job.shift}.`, "shift");
  notFuture(job.date, ctx);
  checkPeriod(tx, unit.entityId, job.date);
  const orderId = job.orderId ?? "";
  const ownerId = job.ownerId ?? OWN;
  const party = ownerId !== OWN;
  rule(!party || !(job.waste ?? []).some((w) => w.qty > 0), "A party's goods are not turned into our waste. Enter the weight lost.", "waste");
  const id = newId(tx, "prd");
  const number = groupNumber(tx, ctx, `prod.${job.kind}`, job.date);
  const waste = (job.waste ?? []).filter((w) => w.qty > 0);
  const lossQty = job.lossQty ?? 0;
  const reason = `${KIND_NAME[job.kind]} ${number}`;

  /* ---------- out of stock ---------- */
  const parts = resolve(tx, job);
  const drawsOf = new Map<number, { draws: Draw[]; loose: Milli }>();
  const groups = new Map<string, { in: ProdIn; field: string }>();
  for (const p of parts) {
    const key = `${p.itemId}|${p.lotId}|${p.locationId}|${p.extra}`;
    const g = groups.get(key) ?? { in: { itemId: p.itemId, lotId: p.lotId, locationId: p.locationId, qty: 0, kg: 0, value: 0, extra: p.extra, draws: [] }, field: p.field };
    const at = { itemId: p.itemId, lotId: p.lotId, locationId: p.locationId, ownerId };
    if (party) rule(balanceAt(tx, at) >= g.in.qty + p.qty, `Not enough of the party's ${must(tx, "items", p.itemId).name} in ${must(tx, "locations", p.locationId).name}.`, p.field);
    else checkFree(tx, p.itemId, p.lotId, must(tx, "locations", p.locationId), g.in.qty + p.qty, orderId, p.field);
    const draws = drawPkgs(tx, ctx, at, p.qty, { pkgIds: p.pkgIds });
    const had = drawsOf.get(p.take) ?? { draws: [], loose: 0 };
    const drawn = draws.reduce((a, d) => a + d.qty, 0);
    drawsOf.set(p.take, { draws: [...had.draws, ...draws], loose: had.loose + p.qty - drawn });
    g.in.qty += p.qty;
    g.in.kg = (g.in.kg ?? 0) + p.kg;
    g.in.draws.push(...draws);
    groups.set(key, g);
  }
  const inputs: ProdIn[] = [...groups.values()].map(({ in: x }) => {
    const at = { itemId: x.itemId, lotId: x.lotId, locationId: x.locationId };
    const value = -postStock(tx, ctx, { ...at, ownerId, date: job.date, qty: -x.qty, docType: "production", docId: id, reason });
    if (orderId && !party) spendReservation(tx, orderId, at, x.qty);
    // The weight is kept only where it differs from the quantity.
    const { kg, ...rest } = x;
    return x.extra || must(tx, "items", x.itemId).uom === "kg" ? { ...rest, value } : { ...rest, kg, value };
  });

  /* ---------- weight and value ---------- */
  const main = inputs.filter((x) => !x.extra);
  const kgIn = main.reduce((a, x) => a + (x.kg ?? x.qty), 0);
  const kgOut = job.makes.reduce((a, m) => a + m.kg, 0);
  const kgWaste = waste.reduce((a, w) => a + w.qty, 0);
  rule(kgIn === kgOut + kgWaste + lossQty, `The weights do not agree: ${kgIn / 1000} kg went in, ${(kgOut + kgWaste + lossQty) / 1000} kg is accounted for.`);
  const worth = main.reduce((a, x) => a + x.value, 0);
  const extras = inputs.reduce((a, x) => (x.extra ? a + x.value : a), 0);
  const kept = job.keepLoss ? lossQty : Math.min(lossQty, job.keepQty ?? 0);
  const material = kgIn > 0 ? mulDiv(worth, kgOut + kept, kgIn) : 0;
  const byKg = job.makes.map((m) => m.kg);
  // Goods that say what they used carry the cost of exactly that yarn; the rest share by weight.
  const takeWorth = job.takes.map((_, n) =>
    parts.reduce((sum, p) => {
      const x = inputs.find((g) => g.itemId === p.itemId && g.lotId === p.lotId && g.locationId === p.locationId && g.extra === p.extra);
      return p.take === n && !p.extra && x ? sum + (x.value * p.qty) / x.qty : sum;
    }, 0),
  );
  const used = job.makes.map((m) => (m.pieces.length && m.pieces.every((p) => p.need) ? job.takes.reduce((sum, t, n) => sum + (t.qty ? (takeWorth[n]! * m.pieces.reduce((a, p) => a + (p.need![n] ?? 0), 0)) / t.qty : 0), 0) : -1));
  const matShare = allocate(material, used.every((v) => v >= 0) ? used : byKg);
  const extraShare = allocate(kgOut > 0 ? extras : 0, byKg);
  const left = worth - material + (kgOut > 0 ? 0 : extras);
  let making = 0;

  /* ---------- into stock ---------- */
  const outputs: ProdOut[] = job.makes.map((m, n) => {
    const item = must(tx, "items", m.itemId);
    // Warping and sizing give the same yarn back, so its making cost is not added again.
    const add = party ? 0 : m.rate !== undefined ? amount(m.qty, m.rate) : main.some((x) => x.itemId === m.itemId) ? 0 : amount(m.qty, makingRate(item));
    making += add;
    const value = party ? 0 : matShare[n]! + extraShare[n]! + add;
    const at = { itemId: m.itemId, lotId: m.lotId, locationId: m.locationId, ownerId };
    postStock(tx, ctx, { ...at, date: job.date, qty: m.qty, value: party ? undefined : value, docType: "production", docId: id, reason });
    const labelled = m.pieces.reduce((a, p) => a + p.qty, 0);
    rule(labelled <= m.qty, "The packages hold more than was made.");
    const pieces = m.pieces.map((p) => {
      const k = makePkg(tx, ctx, at, p.kind, p.qty, p.attrs ?? {});
      tx.update("pkgs", k.id, { madeIn: id });
      return { pkgId: k.id, qty: p.qty, machineId: p.machineId ?? "", runId: p.runId ?? "" };
    });
    return { itemId: m.itemId, lotId: m.lotId, locationId: m.locationId, qty: m.qty, kg: m.kg, value, pieces };
  });
  link(tx, ctx, job, outputs, drawsOf);

  const wasteLoc = waste.length ? placeFor(tx, unit.id, "waste").id : "";
  let wasteLeft = left;
  const wasteOut = waste.map((w) => {
    const item = must(tx, "items", w.itemId);
    rule(item.kind === "waste", `${item.name} is not a kind of waste.`, "waste");
    const lotId = lotFor(tx, ctx, w.itemId, `W-${job.date.slice(2, 4)}${job.date.slice(5, 7)}`, job.date).id;
    const value = Math.min(wasteLeft, amount(w.qty, item.stdRate));
    wasteLeft -= value;
    postStock(tx, ctx, { date: job.date, itemId: w.itemId, lotId, locationId: wasteLoc, qty: w.qty, value, docType: "production", docId: id, reason });
    return { itemId: w.itemId, lotId, locationId: wasteLoc, qty: w.qty, value, processId: w.processId ?? "" };
  });

  /* ---------- the books ---------- */
  const net = new Map<string, Paise>();
  const post = (key: string, v: Paise) => net.set(key, (net.get(key) ?? 0) + v);
  for (const x of inputs) post(INVENTORY_KEY[must(tx, "items", x.itemId).kind], -x.value);
  for (const x of outputs) post(INVENTORY_KEY[must(tx, "items", x.itemId).kind], x.value);
  for (const x of wasteOut) post("inv.waste", x.value);
  post("exp.loss", wasteLeft);
  post(job.makingKey ?? "exp.absorbed", -making);
  const voucherId = book(tx, ctx, net, { entityId: unit.entityId, unitId: unit.id, date: job.date, narration: reason, refId: id });

  return tx.insert("productions", {
    id,
    tenantId: ctx.tenantId,
    number,
    date: job.date,
    shift: job.shift,
    entityId: unit.entityId,
    unitId: unit.id,
    dept: unit.dept as Dept,
    kind: job.kind,
    refId: job.refId ?? "",
    orderId,
    inputs,
    outputs,
    waste: wasteOut,
    lossQty,
    lossValue: wasteLeft,
    making,
    ...(party ? { ownerId } : {}),
    ...(job.split ? { split: job.split } : {}),
    voucherId,
    status: "posted",
    note: job.note ?? "",
    by: ctx.userId,
  });
}

function book(tx: T, ctx: Ctx, net: Map<string, Paise>, v: { entityId: string; unitId: string; date: Day; narration: string; refId: string }): string {
  const lines = [...net].filter(([, n]) => n !== 0).map(([account, n]) => (n > 0 ? { account, dr: n } : { account, cr: -n }));
  return lines.length < 2 ? "" : postVoucher(tx, ctx, { ...v, type: "stock", refType: "production", lines });
}

/** Records which package went into which: material is shared out in the order it was taken. */
function link(tx: T, ctx: Ctx, job: Job, outputs: ProdOut[], drawsOf: Map<number, { draws: Draw[]; loose: Milli }>): void {
  const pieces = job.makes.flatMap((m, n) => m.pieces.map((p, k) => ({ p, pkgId: outputs[n]!.pieces[k]!.pkgId })));
  if (pieces.length === 0) return;
  drawsOf.forEach(({ draws, loose }, n) => {
    const total = draws.reduce((a, d) => a + d.qty, 0);
    if (total === 0 || job.takes[n]!.extra) return;
    const users = pieces.map((x) => ({ pkgId: x.pkgId, w: x.p.need ? (x.p.need[n] ?? 0) : x.p.qty })).filter((x) => x.w > 0);
    if (users.length === 0) return;
    const share = allocate(total + loose, users.map((u) => u.w));
    let k = 0;
    let room = share[0]!;
    const step = (qty: Milli, from?: string) => {
      let q = qty;
      while (q > 0 && k < users.length) {
        const x = Math.min(q, room);
        if (x > 0 && from) linkPkgs(tx, ctx, from, users[k]!.pkgId, x);
        q -= x;
        room -= x;
        if (room === 0) room = share[++k] ?? 0;
      }
    };
    step(loose);
    for (const d of draws) step(d.qty, d.pkgId);
  });
}

/** Takes a step back. Only while everything it made is still where it was put. */
export function reverseProduction(tx: T, ctx: Ctx, id: string, reason: string): Production {
  const p = must(tx, "productions", id);
  rule(p.status === "posted", `${p.number} has already been taken back.`);
  requireUnit(tx, ctx, p.unitId);
  checkPeriod(tx, p.entityId, p.date);
  const why = `${p.number} taken back: ${reason}`;
  const net = new Map<string, Paise>();
  const post = (key: string, v: Paise) => net.set(key, (net.get(key) ?? 0) + v);
  for (const o of p.outputs) {
    const item = must(tx, "items", o.itemId);
    const pkgIds: string[] = [];
    for (const x of o.pieces) {
      const k = must(tx, "pkgs", x.pkgId);
      rule(k.status === "open" && k.locationId === o.locationId && k.qty === x.qty, `${k.code} has already moved on, so ${p.number} cannot be taken back.`);
      pkgIds.push(k.id);
    }
    const at = { itemId: o.itemId, lotId: o.lotId, locationId: o.locationId };
    checkFree(tx, o.itemId, o.lotId, must(tx, "locations", o.locationId), o.qty, "", "qty");
    for (const k of pkgIds) {
      for (const l of tx.by("pkgLinks", "to", k)) tx.remove("pkgLinks", l.id);
      tx.remove("pkgs", k);
    }
    post(INVENTORY_KEY[item.kind], postStock(tx, ctx, { ...at, date: p.date, qty: -o.qty, docType: "production", docId: p.id, reason: why }));
  }
  for (const w of p.waste) post("inv.waste", postStock(tx, ctx, { itemId: w.itemId, lotId: w.lotId, locationId: w.locationId, date: p.date, qty: -w.qty, docType: "production", docId: p.id, reason: why }));
  for (const x of p.inputs) {
    postStock(tx, ctx, { itemId: x.itemId, lotId: x.lotId, locationId: x.locationId, date: p.date, qty: x.qty, value: x.value, docType: "production", docId: p.id, reason: why });
    post(INVENTORY_KEY[must(tx, "items", x.itemId).kind], x.value);
    for (const d of x.draws) {
      const k = must(tx, "pkgs", d.pkgId);
      tx.update("pkgs", k.id, k.status === "used" ? { status: "open", qty: d.qty } : { qty: k.qty + d.qty });
    }
  }
  post("exp.absorbed", p.making);
  const gap = [...net.values()].reduce((a, b) => a + b, 0);
  post("exp.loss", -gap);
  book(tx, ctx, net, { entityId: p.entityId, unitId: p.unitId, date: p.date, narration: why, refId: p.id });
  return tx.update("productions", p.id, { status: "reversed", note: p.note ? `${p.note}\n${why}` : why });
}

export const KIND_NAME: Record<ProdKind, string> = { laydown: "Laydown", cone: "Cone packing", spinwaste: "Spinning waste", warp: "Warping", size: "Sizing", weave: "Cloth doff", fell: "Beam finished", knit: "Knit rolls", dye: "Dyed and finished", cut: "Cutting", jobwork: "Job work", pack: "Packing" };
/** Goods taken out of stock, weight only. */
export const kgIn = (p: Production): Milli => p.inputs.reduce((a, x) => (x.extra ? a : a + (x.kg ?? x.qty)), 0);
export const kgOut = (p: Production): Milli => p.outputs.reduce((a, x) => a + x.kg, 0);
export const kgWaste = (p: Production): Milli => p.waste.reduce((a, x) => a + x.qty, 0);
