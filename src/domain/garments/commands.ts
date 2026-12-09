import { z } from "zod";
import { allocate, fmtInt, fmtQu, MILLI, mulDiv, percentOf, type Milli, type Paise } from "@/engine/num";
import { dayOf } from "@/engine/dates";
import { checkPeriod, command, groupNumber, must, newId, notFuture, requireUnit, rule, zDay, zNonNeg, zPos, type Ctx, type R, type T } from "../core";
import { placeFor } from "../org/places";
import { lotFor, makingRate, oldestFirst, postProduction, reverseProduction, type Piece, type Take } from "../production/post";
import { metreGrams, weighOf } from "../production/weight";
import { sizesOf } from "../sales/queries";
import type { Item, Lay, LineDay, LinePlan, Pkg, Production, TechPack, Unit } from "../schema";

/* ---------- rules of the factory ---------- */
/** Cloth lost at each end of every ply, in thousandths of a metre. */
export const PLY_END: Milli = 40;
/** Making cost is added in two steps: a tenth at cutting, the rest as good pieces are packed. */
export const CUT_SHARE_BP = 1000;
/** Working hours of the general shift, with lunch from one to two. */
export const HOURS = ["09:00", "10:00", "11:00", "12:00", "14:00", "15:00", "16:00", "17:00"] as const;
/** Where a bundle is on its way through the factory. */
export const BUNDLE_STAGES = ["cut", "line", "sewn", "checked"] as const;
export type BundleStage = (typeof BUNDLE_STAGES)[number];
export const STAGE_NAME: Record<BundleStage | "packed", string> = { cut: "Cut, waiting", line: "On the line", sewn: "Sewn", checked: "Checked", packed: "Packed" };

const zShift = z.string().min(1, "Choose a shift.");
const zMoment = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Enter a date and time.");

function unitOf(tx: T, ctx: Ctx, unitId: string): Unit {
  const u = tx.get("units", unitId);
  rule(u && u.tenantId === ctx.tenantId && u.dept === "garments", "Choose a garment factory.", "unitId");
  requireUnit(tx, ctx, u.id);
  return u;
}
/** The issued tech pack of a style. */
export const techPackOf = (r: R, itemId: string): TechPack | undefined => r.by("techPacks", "item", itemId).filter((t) => t.status === "issued").sort((a, b) => b.version - a.version)[0];
/** Grams of cloth in one cut piece of a lay's lot. */
export const gramsPerPc = (r: R, lotId: string): number => Number(r.get("lots", lotId)?.attrs.gpc ?? 0);
export const bundleStage = (k: Pkg): BundleStage | "packed" => (k.status !== "open" ? "packed" : ((k.attrs.stage as BundleStage | undefined) ?? "cut"));
export const pcsOf = (k: Pkg): number => Math.round(k.qty / MILLI);
export const rejOf = (k: Pkg): number => Number(k.attrs.rej ?? 0);
/** Cloth a lay takes: every ply runs the marker plus a little at each end. */
export function layCloth(fabric: Item, markerM: Milli, plies: number): Milli {
  const metres = plies * (markerM + PLY_END);
  return fabric.uom === "m" ? metres : Math.round((metres * metreGrams(fabric)) / 1000);
}
/** Order of sizes in the style's size set, so bundles and cartons come out in a sensible order. */
const sizeRank = (r: R, item: Item) => {
  const sizes = sizesOf(r, item);
  return (s: string) => (sizes.indexOf(s) < 0 ? 99 : sizes.indexOf(s));
};

/* ---------- lays and cutting ---------- */
const zLay = z.object({
  id: z.string(),
  date: zDay,
  unitId: z.string().min(1, "Choose a unit."),
  orderId: z.string().min(1, "Choose the order."),
  itemId: z.string().min(1, "Choose the style."),
  shadeId: z.string(),
  rollIds: z.array(z.string()).min(1, "Choose the rolls for this lay."),
  markerM: zPos,
  markerEffBp: z.number("Enter the marker efficiency.").int().min(5000, "Below 50% the marker should be made again.").max(9500, "Over 95% is not possible with real patterns."),
  plies: z.number("Enter the plies.").int().positive("Enter the plies.").max(200, "Over 200 plies is too high to cut."),
  ratio: z.array(z.object({ size: z.string().min(1), n: zNonNeg })).min(1, "Enter the size ratio."),
  bundleSize: z.number("Enter the bundle size.").int().min(5, "A bundle of fewer than 5 is too small.").max(60, "A bundle over 60 pieces is too big to handle."),
  note: z.string(),
});
export const planLay = command({
  name: "garments.lay",
  module: "garments",
  action: "create",
  input: zLay,
  run: (tx, i, ctx): Lay => {
    const unit = unitOf(tx, ctx, i.unitId);
    const item = must(tx, "items", i.itemId);
    rule(item.kind === "garment", "Choose a style.", "itemId");
    const order = must(tx, "salesOrders", i.orderId);
    rule(order.status === "confirmed", "That order is not open.", "orderId");
    rule(order.lines.some((l) => l.itemId === item.id), "That style is not on the order.", "itemId");
    const fabric = tx.all("items").find((x) => x.tenantId === ctx.tenantId && x.kind === "finished" && x.code === item.attrs.fabricCode);
    rule(fabric, `${item.name} has no fabric set in Masters.`, "itemId");
    const store = placeFor(tx, unit.id, "finished");
    const rolls = i.rollIds.map((id, n) => {
      const k = must(tx, "pkgs", id);
      rule(k.kind === "roll" && k.status === "open" && k.locationId === store.id && k.itemId === fabric.id, `${k.code} is not a ${fabric.name} roll in ${store.name}.`, `rollIds.${n}`);
      return k;
    });
    // Rolls of different shade bands give garments whose panels do not match.
    const bands = new Set(rolls.map((k) => String(k.attrs.band ?? "")));
    rule(bands.size === 1, "These rolls are from different shade bands. Lay each band on its own.", "rollIds");
    const sizes = sizesOf(tx, item);
    i.ratio.forEach((x, n) => rule(sizes.includes(x.size), `${x.size} is not a size of this style.`, `ratio.${n}.size`));
    const per = i.ratio.reduce((a, x) => a + x.n, 0);
    rule(per > 0, "Enter the size ratio.", "ratio");
    const fabricQty = layCloth(fabric, i.markerM, i.plies);
    const have = rolls.reduce((a, k) => a + k.qty, 0);
    rule(have >= fabricQty, `The lay needs ${fmtQu(fabricQty, fabric.uom)}; the rolls hold ${fmtQu(have, fabric.uom)}.`, "rollIds");
    for (const k of rolls) {
      const other = tx.by("lays", "status", "planned").find((l) => l.id !== i.id && l.rollIds.includes(k.id));
      rule(!other, `${k.code} is already in lay ${other?.number}.`, "rollIds");
    }
    const row = { ...i, fabricId: fabric.id, band: [...bands][0]!, ratio: i.ratio.filter((x) => x.n > 0), pcs: per * i.plies, fabricQty };
    if (i.id) {
      const was = must(tx, "lays", i.id);
      rule(was.status === "planned", "Only a planned lay can be changed.");
      return tx.update("lays", was.id, { ...row, unitId: was.unitId, date: was.date });
    }
    return tx.insert("lays", { ...row, id: newId(tx, "lay"), tenantId: ctx.tenantId, number: groupNumber(tx, ctx, "lay", i.date), entityId: unit.entityId, status: "planned", productionId: "", by: ctx.userId });
  },
  summary: (_i, o) => `Lay ${o.number} planned: ${fmtInt(o.pcs)} pieces in ${o.plies} plies`,
  ref: (_i, o) => o.id,
});
export const cancelLay = command({
  name: "garments.cancelLay",
  module: "garments",
  action: "cancel",
  input: z.object({ id: z.string(), reason: z.string().trim().min(3, "Say why.") }),
  run: (tx, i, ctx): Lay => {
    const x = must(tx, "lays", i.id);
    unitOf(tx, ctx, x.unitId);
    rule(x.status === "planned", "A lay that has been cut cannot be cancelled. Take the cutting entry back instead.");
    return tx.update("lays", x.id, { status: "cancelled", note: [x.note, `Cancelled: ${i.reason}`].filter(Boolean).join("\n") });
  },
  summary: (i, o) => `Lay ${o.number} cancelled: ${i.reason}`,
  ref: (i) => i.id,
});

/** Cuts a lay: the rolls become numbered bundles of pieces, size by size, and the rest is cutting waste. */
export const cutLay = command({
  name: "garments.cut",
  module: "garments",
  action: "create",
  input: z.object({ id: z.string(), date: zDay, shift: zShift, note: z.string() }),
  run: (tx, i, ctx): Lay => {
    const lay = must(tx, "lays", i.id);
    const unit = unitOf(tx, ctx, lay.unitId);
    rule(lay.status === "planned", `${lay.number} has already been cut.`);
    const item = must(tx, "items", lay.itemId);
    const fabric = must(tx, "items", lay.fabricId);
    const store = placeFor(tx, unit.id, "finished");
    // Cloth comes off the rolls in the order they were laid; the last roll may keep a remnant.
    let left = lay.fabricQty;
    const takes: Take[] = [];
    for (const id of lay.rollIds) {
      if (left <= 0) break;
      const k = must(tx, "pkgs", id);
      rule(k.status === "open" && k.locationId === store.id, `${k.code} is no longer in ${store.name}.`, "rollIds");
      const q = Math.min(k.qty, left);
      takes.push({ itemId: fabric.id, lotId: k.lotId, locationId: store.id, qty: q, kg: weighOf(fabric, q), pkgIds: [k.id], field: "rollIds" });
      left -= q;
    }
    rule(left === 0, "The rolls no longer hold enough cloth for this lay.", "rollIds");
    const kgIn = takes.reduce((a, t) => a + (t.kg ?? 0), 0);
    rule(kgIn > 0, `The weight of ${fabric.name} is not known. Set its weight and width in Masters.`);
    const gpc = Math.floor(mulDiv(kgIn, lay.markerEffBp, 10_000) / lay.pcs);
    const kgOut = gpc * lay.pcs;
    const waste = tx.by("items", "kind", "waste").find((w) => w.active && w.attrs.from === "garments" && w.attrs.soft === "Cut bits");
    rule(waste, "Set up cutting waste in Masters.");
    const shade = lay.shadeId ? must(tx, "shades", lay.shadeId).code : "";
    const lot = lotFor(tx, ctx, item.id, lay.number.replace(/\//g, "-"), i.date, { gpc, lay: lay.number, order: must(tx, "salesOrders", lay.orderId).number, ...(shade ? { shade } : {}), band: lay.band });
    const rank = sizeRank(tx, item);
    let no = 0;
    const pieces: Piece[] = [...lay.ratio]
      .sort((a, b) => rank(a.size) - rank(b.size))
      .flatMap((x) => {
        const count = x.n * lay.plies;
        const bundles = Math.ceil(count / lay.bundleSize);
        return Array.from({ length: bundles }, (_, k) => ({
          kind: "bundle" as const,
          qty: Math.min(lay.bundleSize, count - k * lay.bundleSize) * MILLI,
          attrs: { size: x.size, ...(shade ? { shade } : {}), band: lay.band, lay: lay.number, no: ++no, stage: "cut" },
          runId: lay.id,
        }));
      });
    const p: Production = postProduction(tx, ctx, {
      kind: "cut",
      date: i.date,
      shift: i.shift,
      unitId: unit.id,
      refId: lay.id,
      orderId: lay.orderId,
      takes,
      makes: [{ itemId: item.id, lotId: lot.id, locationId: placeFor(tx, unit.id, "floor").id, qty: lay.pcs * MILLI, kg: kgOut, pieces, rate: percentOf(makingRate(item), CUT_SHARE_BP) }],
      waste: [{ itemId: waste.id, qty: kgIn - kgOut }],
      note: i.note,
    });
    return tx.update("lays", lay.id, { status: "cut", productionId: p.id });
  },
  summary: (_i, o) => `Lay ${o.number} cut: ${fmtInt(o.pcs)} pieces`,
  ref: (i) => i.id,
});

/* ---------- bundles ---------- */
function bundles(tx: T, ctx: Ctx, ids: string[], from: BundleStage): { unit: Unit; rows: Pkg[] } {
  rule(ids.length > 0, "Choose the bundles.", "pkgIds");
  rule(new Set(ids).size === ids.length, "A bundle is chosen twice.", "pkgIds");
  let unit: Unit | undefined;
  const rows = ids.map((id) => {
    const k = must(tx, "pkgs", id);
    const loc = must(tx, "locations", k.locationId);
    rule(k.kind === "bundle" && k.status === "open" && loc.use === "floor", `${k.code} is not a bundle on the floor.`, "pkgIds");
    rule(bundleStage(k) === from, `${k.code} is ${STAGE_NAME[bundleStage(k)].toLowerCase()}.`, "pkgIds");
    unit ??= unitOf(tx, ctx, loc.unitId);
    rule(loc.unitId === unit.id, "Choose bundles of one factory.", "pkgIds");
    return k;
  });
  return { unit: unit!, rows };
}
const zWhen = z.object({ at: zMoment, pkgIds: z.array(z.string()) });
function when(tx: T, ctx: Ctx, unit: Unit, at: string): void {
  rule(at <= ctx.now, "That time has not come yet.", "at");
  checkPeriod(tx, unit.entityId, dayOf(at));
}

export const issueBundles = command({
  name: "garments.issue",
  module: "garments",
  action: "create",
  input: zWhen.extend({ lineId: z.string().min(1, "Choose the line.") }),
  run: (tx, i, ctx): Pkg[] => {
    const { unit, rows } = bundles(tx, ctx, i.pkgIds, "cut");
    when(tx, ctx, unit, i.at);
    const line = tx.get("machines", i.lineId);
    rule(line && line.unitId === unit.id && line.active, "Choose a sewing line of this factory.", "lineId");
    return rows.map((k) => tx.update("pkgs", k.id, { attrs: { ...k.attrs, stage: "line", line: line.code, issued: i.at } }));
  },
  summary: (i, o) => `${o.length} ${o.length === 1 ? "bundle" : "bundles"} issued to ${o[0]?.attrs.line ?? i.lineId}`,
  ref: (_i, o) => o[0]?.id ?? "",
});
export const sewBundles = command({
  name: "garments.sew",
  module: "garments",
  action: "create",
  input: zWhen,
  run: (tx, i, ctx): Pkg[] => {
    const { unit, rows } = bundles(tx, ctx, i.pkgIds, "line");
    when(tx, ctx, unit, i.at);
    for (const k of rows) rule(String(k.attrs.issued ?? "") <= i.at, `${k.code} was given to the line after that time.`, "at");
    return rows.map((k) => tx.update("pkgs", k.id, { attrs: { ...k.attrs, stage: "sewn", sewn: i.at } }));
  },
  summary: (_i, o) => `${o.length} ${o.length === 1 ? "bundle" : "bundles"} off the line`,
  ref: (_i, o) => o[0]?.id ?? "",
});
export const checkBundles = command({
  name: "garments.check",
  module: "garments",
  action: "create",
  input: z.object({
    at: zMoment,
    rows: z.array(z.object({ pkgId: z.string(), rej: zNonNeg, rework: zNonNeg, defectId: z.string() })).min(1, "Choose the bundles."),
  }),
  run: (tx, i, ctx): Pkg[] => {
    const { unit, rows } = bundles(tx, ctx, i.rows.map((x) => x.pkgId), "sewn");
    when(tx, ctx, unit, i.at);
    return rows.map((k, n) => {
      const x = i.rows[n]!;
      rule(x.rej + x.rework <= pcsOf(k), `${k.code} holds ${pcsOf(k)} pieces.`, `rows.${n}.rej`);
      if (x.rej + x.rework > 0) {
        const d = tx.get("defects", x.defectId);
        rule(d && d.dept === "garments", "Say what was wrong.", `rows.${n}.defectId`);
      }
      return tx.update("pkgs", k.id, { attrs: { ...k.attrs, stage: "checked", checked: i.at, rej: x.rej, rework: x.rework, ...(x.defectId ? { defect: must(tx, "defects", x.defectId).code } : {}) } });
    });
  },
  summary: (_i, o) => `${o.length} ${o.length === 1 ? "bundle" : "bundles"} checked, ${o.reduce((a, k) => a + rejOf(k), 0)} rejected`,
  ref: (_i, o) => o[0]?.id ?? "",
});

/* ---------- packing ---------- */
export interface CartonPlan {
  sizes: { size: string; pcs: number }[];
  /** Pieces used from each bundle, by bundle position. */
  from: Record<number, number>;
}
/**
 * Fills cartons from checked bundles. Solid cartons hold one size; ratio cartons hold the ratio set as many
 * times as fits. What is left of a size goes into a part carton of its own.
 */
export function planCartons(r: R, item: Item, rows: Pkg[], mode: "solid" | "ratio", perCarton: number, ratio: { size: string; n: number }[]): CartonPlan[] {
  const rank = sizeRank(r, item);
  // Good pieces of each bundle, by size, in bundle order.
  const pool = new Map<string, { n: number; good: number }[]>();
  rows.forEach((k, n) => {
    const size = String(k.attrs.size ?? "");
    const list = pool.get(size) ?? [];
    list.push({ n, good: pcsOf(k) - rejOf(k) });
    pool.set(size, list);
  });
  const draw = (size: string, pcs: number, from: Record<number, number>): void => {
    let left = pcs;
    for (const b of pool.get(size) ?? []) {
      if (left === 0) break;
      const q = Math.min(b.good, left);
      if (q === 0) continue;
      b.good -= q;
      left -= q;
      from[b.n] = (from[b.n] ?? 0) + q;
    }
  };
  const have = (size: string) => (pool.get(size) ?? []).reduce((a, b) => a + b.good, 0);
  const out: CartonPlan[] = [];
  const set = ratio.filter((x) => x.n > 0);
  const per = set.reduce((a, x) => a + x.n, 0);
  if (mode === "ratio" && per > 0) {
    const k = Math.max(1, Math.floor(perCarton / per));
    for (;;) {
      if (!set.every((x) => have(x.size) >= x.n * k)) break;
      const from: Record<number, number> = {};
      for (const x of set) draw(x.size, x.n * k, from);
      out.push({ sizes: set.map((x) => ({ size: x.size, pcs: x.n * k })), from });
    }
  }
  for (const size of [...pool.keys()].sort((a, b) => rank(a) - rank(b))) {
    for (let left = have(size); left > 0; left = have(size)) {
      const pcs = Math.min(perCarton, left);
      const from: Record<number, number> = {};
      draw(size, pcs, from);
      out.push({ sizes: [{ size, pcs }], from });
    }
  }
  return out;
}
/** Trims and packing a style uses for a number of good pieces, from its tech pack. Cloth is left out: it was used at cutting. */
export function trimsFor(r: R, tp: TechPack | undefined, pcs: number, cartons: number): { itemId: string; qty: Milli }[] {
  if (!tp) return [];
  return tp.bom.flatMap((b) => {
    const it = r.get("items", b.itemId);
    if (!it || (it.kind !== "trim" && it.kind !== "packing")) return [];
    const carton = it.kind === "packing" && it.attrs.packType === "Carton";
    const base = carton ? cartons * MILLI : pcs * b.perPc;
    const qty = carton ? base : base + mulDiv(base, b.wastageBp, 10_000);
    // Counted trims are whole; cones and metres keep their decimals.
    return [{ itemId: b.itemId, qty: ["pcs", "doz", "box"].includes(it.uom) ? Math.ceil(qty / MILLI) * MILLI : qty }];
  });
}

export const packCartons = command({
  name: "garments.pack",
  module: "garments",
  action: "create",
  input: z.object({
    date: zDay,
    shift: zShift,
    unitId: z.string().min(1, "Choose a unit."),
    orderId: z.string().min(1, "Choose the order."),
    pkgIds: z.array(z.string()).min(1, "Choose checked bundles."),
    mode: z.enum(["solid", "ratio"]),
    perCarton: z.number("Enter the pieces per carton.").int().min(1, "Enter the pieces per carton.").max(200, "Over 200 pieces will not fit a carton."),
    ratio: z.array(z.object({ size: z.string(), n: zNonNeg })),
    note: z.string(),
  }),
  run: (tx, i, ctx): Production => {
    const unit = unitOf(tx, ctx, i.unitId);
    const order = must(tx, "salesOrders", i.orderId);
    rule(order.status === "confirmed", "That order is not open.", "orderId");
    const { rows } = bundles(tx, ctx, i.pkgIds, "checked");
    const itemId = rows[0]!.itemId;
    rule(rows.every((k) => k.itemId === itemId), "Pack one style at a time.", "pkgIds");
    const shades = new Set(rows.map((k) => String(k.attrs.shade ?? "")));
    rule(shades.size === 1, "Pack one colour at a time.", "pkgIds");
    const shade = [...shades][0]!;
    const item = must(tx, "items", itemId);
    rule(order.lines.some((l) => l.itemId === itemId), "That style is not on the order.", "orderId");
    rows.forEach((k) => rule(String(tx.get("lots", k.lotId)?.attrs.order ?? "") === order.number, `${k.code} was cut for another order.`, "pkgIds"));
    const plan = planCartons(tx, item, rows, i.mode, i.perCarton, i.ratio);
    rule(plan.length > 0, "Nothing good to pack in these bundles.", "pkgIds");
    const good = plan.reduce((a, c) => a + c.sizes.reduce((s, x) => s + x.pcs, 0), 0);
    const rej = rows.reduce((a, k) => a + rejOf(k), 0);
    const gpcOf = rows.map((k) => gramsPerPc(tx, k.lotId));
    rule(gpcOf.every((g) => g > 0), "These bundles have no cut weight. Were they cut in the system?", "pkgIds");
    const floor = placeFor(tx, unit.id, "floor");
    const takes: Take[] = rows.map((k, n) => ({ itemId: k.itemId, lotId: k.lotId, locationId: floor.id, qty: k.qty, kg: pcsOf(k) * gpcOf[n]!, pkgIds: [k.id], field: "pkgIds" }));
    // Trims come off the trim store, oldest lot first; they add cost but no weight.
    const store = placeFor(tx, unit.id, "trims");
    for (const t of trimsFor(tx, techPackOf(tx, itemId), good, plan.length)) {
      const it = must(tx, "items", t.itemId);
      const here = oldestFirst(tx, t.itemId, store.id, order.id).reduce((a, x) => a + x.free, 0);
      rule(here >= t.qty, `Only ${fmtQu(here, it.uom)} of ${it.name} is in ${store.name}; ${fmtQu(t.qty, it.uom)} is needed.`, "pkgIds");
      takes.push({ itemId: t.itemId, locationId: store.id, qty: t.qty, extra: true });
    }
    const goodKg = rows.reduce((a, k, n) => a + (pcsOf(k) - rejOf(k)) * gpcOf[n]!, 0);
    const rejKg = rows.reduce((a, k, n) => a + rejOf(k) * gpcOf[n]!, 0);
    const scrap = tx.by("items", "kind", "waste").find((w) => w.active && w.attrs.from === "garments" && w.attrs.soft === "Rejects");
    rule(rej === 0 || scrap, "Set up rejected garments as waste in Masters.");
    const lot = lotFor(tx, ctx, itemId, `PK-${order.number.replace(/\W/g, "").slice(-4)}${shade ? `-${shade.replace(/^SH-/, "")}` : ""}`, i.date, { order: order.number, ...(shade ? { shade } : {}) });
    const before = tx.by("pkgs", "lot", lot.id).filter((k) => k.kind === "carton").length;
    const kgs = allocate(goodKg, plan.map((c) => c.sizes.reduce((a, x) => a + x.pcs, 0)));
    const rate: Paise = makingRate(item) - percentOf(makingRate(item), CUT_SHARE_BP);
    return postProduction(tx, ctx, {
      kind: "pack",
      date: i.date,
      shift: i.shift,
      unitId: unit.id,
      refId: order.id,
      orderId: order.id,
      takes,
      makes: [
        {
          itemId,
          lotId: lot.id,
          locationId: placeFor(tx, unit.id, "goods").id,
          qty: good * MILLI,
          kg: goodKg,
          rate,
          pieces: plan.map((c, n) => ({
            kind: "carton" as const,
            qty: c.sizes.reduce((a, x) => a + x.pcs, 0) * MILLI,
            attrs: { order: order.number, ...(shade ? { shade } : {}), sizes: c.sizes.map((x) => `${x.size} × ${x.pcs}`).join(", "), no: before + n + 1, weight: `${(kgs[n]! / 1000).toFixed(1)} kg` },
            need: Object.fromEntries(Object.entries(c.from).map(([b, q]) => [Number(b), q * MILLI])),
          })),
        },
      ],
      waste: rej ? [{ itemId: scrap!.id, qty: rejKg }] : [],
      note: i.note,
    });
  },
  summary: (_i, o) => `Packed ${fmtInt(Math.round((o.outputs[0]?.qty ?? 0) / MILLI))} pieces in ${o.outputs[0]?.pieces.length ?? 0} cartons, ${o.number}`,
  ref: (_i, o) => o.id,
});

/** Takes a cutting or packing entry back while what it made has not moved on. */
export const undoGarments = command({
  name: "garments.undo",
  module: "garments",
  action: "cancel",
  input: z.object({ id: z.string(), reason: z.string().trim().min(3, "Say why.") }),
  run: (tx, i, ctx): Production => {
    const p = must(tx, "productions", i.id);
    rule(p.dept === "garments", "That entry is not from garments.");
    if (p.kind === "cut")
      for (const o of p.outputs)
        for (const x of o.pieces) {
          const k = must(tx, "pkgs", x.pkgId);
          rule(bundleStage(k) === "cut", `${k.code} has gone to a line, so the cutting cannot be taken back.`);
        }
    if (p.kind === "pack") {
      // The bundles come back checked, as they were before packing.
      for (const x of p.inputs) for (const d of x.draws) {
        const k = must(tx, "pkgs", d.pkgId);
        rule(k.kind !== "bundle" || k.status === "used", `${k.code} has changed since it was packed.`);
      }
    }
    const out = reverseProduction(tx, ctx, i.id, i.reason);
    const lay = tx.get("lays", p.refId);
    if (p.kind === "cut" && lay) tx.update("lays", lay.id, { status: "planned", productionId: "" });
    return out;
  },
  summary: (i, o) => `${o.number} taken back: ${i.reason}`,
  ref: (i) => i.id,
});

/* ---------- sewing lines ---------- */
/**
 * Spreads a line's people over the operations by their standard minutes, so each operation keeps pace:
 * every operation gets at least one person, and the rest go where the work is heaviest.
 */
export function balanceLine(ops: { id: string; smv: Milli }[], operators: number): { opId: string; operators: number }[] {
  if (!ops.length) return [];
  const base = ops.map(() => 1);
  const spare = Math.max(0, operators - ops.length);
  const total = ops.reduce((a, o) => a + o.smv, 0);
  const extra = allocate(spare, ops.map((o) => Math.max(0, o.smv * operators - total)));
  return ops.map((o, n) => ({ opId: o.id, operators: base[n]! + extra[n]! }));
}
/** Pieces an hour a line should make: minutes available over the standard minutes of one piece, at the target efficiency. */
export const hourTarget = (operators: number, smv: Milli, effBp: number): number => (smv > 0 ? Math.floor((operators * 60 * MILLI * effBp) / (smv * 10_000)) : 0);
export const styleSmv = (tp: TechPack | undefined): Milli => (tp?.ops ?? []).reduce((a, o) => a + o.smv, 0);

export const saveLinePlan = command({
  name: "garments.linePlan",
  module: "garments",
  action: "create",
  input: z.object({
    unitId: z.string().min(1, "Choose a unit."),
    lineId: z.string().min(1, "Choose the line."),
    orderId: z.string().min(1, "Choose the order."),
    itemId: z.string().min(1, "Choose the style."),
    startedOn: zDay,
    operators: z.number("Enter the operators.").int().min(4, "A line needs at least 4 people.").max(80, "Over 80 people is more than one line."),
    targetEffBp: z.number("Enter the target efficiency.").int().min(3000, "Below 30% is not a target.").max(9000, "Over 90% is not a fair target."),
  }),
  run: (tx, i, ctx): LinePlan => {
    const unit = unitOf(tx, ctx, i.unitId);
    const line = tx.get("machines", i.lineId);
    rule(line && line.unitId === unit.id && line.active, "Choose a sewing line of this factory.", "lineId");
    const order = must(tx, "salesOrders", i.orderId);
    rule(order.status === "confirmed" && order.lines.some((l) => l.itemId === i.itemId), "Choose an open order with this style.", "orderId");
    const tp = techPackOf(tx, i.itemId);
    rule(tp && tp.ops.length > 0, "The style has no issued tech pack with operations.", "itemId");
    notFuture(i.startedOn, ctx);
    for (const p of tx.by("linePlans", "line", i.lineId)) if (p.status === "running") tx.update("linePlans", p.id, { status: "done" });
    return tx.insert("linePlans", { ...i, id: newId(tx, "lpl"), tenantId: ctx.tenantId, alloc: balanceLine(tp.ops, i.operators), status: "running", by: ctx.userId });
  },
  summary: (_i, o, r) => `${r.get("machines", o.lineId)?.code} set up for ${r.get("items", o.itemId)?.name} with ${o.operators} people`,
  ref: (_i, o) => o.id,
});

/** One hour's output on the hourly board. */
export const logHour = command({
  name: "garments.hour",
  module: "garments",
  action: "create",
  input: z.object({ date: zDay, lineId: z.string().min(1, "Choose the line."), hour: z.number().int().min(0).max(HOURS.length - 1), pcs: zNonNeg, defects: zNonNeg, operators: z.number().int().min(1).max(80).optional() }),
  run: (tx, i, ctx): LineDay => {
    const line = must(tx, "machines", i.lineId);
    const unit = unitOf(tx, ctx, line.unitId);
    notFuture(i.date, ctx);
    checkPeriod(tx, unit.entityId, i.date);
    if (i.date === ctx.today) rule(`${i.date}T${HOURS[i.hour]}` < ctx.now, "That hour has not started yet.", "hour");
    rule(i.defects <= i.pcs * 2, "More faults than twice the pieces looks wrong.", "defects");
    const plan = tx.by("linePlans", "line", line.id).find((p) => p.status === "running");
    rule(plan, `${line.code} has no style set up. Set up the line first.`, "lineId");
    const day = tx.by("lineDays", "date", i.date).find((d) => d.lineId === line.id);
    const operators = i.operators ?? day?.operators ?? plan.operators;
    const target = hourTarget(operators, styleSmv(techPackOf(tx, plan.itemId)), plan.targetEffBp);
    const set = (xs: number[], v: number) => HOURS.map((_, n) => (n === i.hour ? v : (xs[n] ?? 0)));
    if (day) return tx.update("lineDays", day.id, { hours: set(day.hours, i.pcs), defects: set(day.defects, i.defects), operators, target, by: ctx.userId });
    return tx.insert("lineDays", { id: newId(tx, "lday"), tenantId: ctx.tenantId, date: i.date, unitId: unit.id, lineId: line.id, orderId: plan.orderId, itemId: plan.itemId, operators, target, hours: set([], i.pcs), defects: set([], i.defects), by: ctx.userId });
  },
  summary: (i, o, r) => `${r.get("machines", o.lineId)?.code} ${HOURS[i.hour]}: ${i.pcs} pieces, ${i.defects} faults`,
  ref: (_i, o) => o.id,
});
