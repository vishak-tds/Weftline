import { z } from "zod";
import { mulDiv } from "@/engine/num";
import type { Dept } from "@/config/modules";
import { checkPeriod, groupNumber, must, newId, notFuture, requireUnit, rule, zDay, zPos, zNonNeg, type Ctx, type R, type T } from "../core";
import { postStock } from "../ledgers/stock";
import { placeFor } from "../org/places";
import { lineQty, orderNeeds } from "../sales/queries";
import { cappedPoints, faultPoints, fourPointScore, rollMetres } from "../textile/calc";
import type { Fault, Inspection, Item, Location, Pkg } from "../schema";

/** Points per 100 square yards, in hundredths. House limits, not a published standard. */
export const GRADE_LIMIT = { A: 800, B: 1400 } as const;
export const GRADE_NAME: Record<Inspection["grade"], string> = { A: "A, first quality", B: "B, with allowance", C: "C, seconds", hold: "On hold" };

export interface RollCheck {
  qty: number;
  widthIn: number;
  faults: Fault[];
}
/** Points, score and grade of a roll. Knits are weighed, so their length comes from the weight. */
export function scoreRoll(item: Item, c: RollCheck): { metres: number; points: number; score: number; grade: "A" | "B" | "C" } {
  const metres = item.uom === "m" ? c.qty / 1000 : rollMetres(c.qty / 1000, Number(item.attrs.gsmKnit ?? item.attrs.gsm ?? 0) || 1, c.widthIn);
  const points = cappedPoints(c.faults.map(([, at, size]) => ({ at: at / 1000, points: faultPoints(size) })));
  const score = Math.round(fourPointScore(points, metres, c.widthIn) * 100);
  return { metres: Math.round(metres * 1000), points, score, grade: score <= GRADE_LIMIT.A ? "A" : score <= GRADE_LIMIT.B ? "B" : "C" };
}

export const zInspect = z.object({
  date: zDay,
  shift: z.string().min(1, "Choose a shift."),
  rolls: z
    .array(
      z.object({
        pkgId: z.string().min(1, "Choose a roll."),
        qty: zPos,
        widthIn: z.number("Enter the width.").positive("Enter the width.").max(160, "That width is too large."),
        faults: z.array(z.object({ defectId: z.string().min(1, "Choose the fault."), at: zNonNeg, size: z.number("Enter the length.").int().positive("Enter the length."), across: z.number().int().min(0).max(400).optional() })),
        hold: z.boolean(),
        note: z.string(),
      }),
    )
    .min(1, "Choose a roll."),
});
type Input = z.infer<typeof zInspect>;

const fault = (x: { defectId: string; at: number; size: number; across?: number }): Fault => (x.across === undefined ? [x.defectId, x.at, x.size] : [x.defectId, x.at, x.size, x.across]);
/** What a department inspects, and where a good roll goes after. */
const KIND_OF: Partial<Record<Dept, { kind: Item["kind"]; to: "grey" | "finished" }>> = { weaving: { kind: "grey", to: "grey" }, knitting: { kind: "grey", to: "grey" }, processing: { kind: "finished", to: "finished" } };
/** The order a roll was made for, through the loom, programme or batch it came from. */
export const orderOfRun = (r: R, runId: string): string => r.get("loomRuns", runId)?.orderId || r.get("knitRuns", runId)?.orderId || r.get("procBatches", runId)?.orderId || "";

/** Checks rolls and moves them on to the godown. A roll on hold stays at inspection. */
export function inspect(tx: T, ctx: Ctx, dept: Dept, i: Input): Inspection[] {
  const spec = KIND_OF[dept];
  rule(spec, "This department does not inspect rolls.");
  notFuture(i.date, ctx);
  const moves = new Map<string, { k: Pkg; from: Location; to: Location; out: number; in: number }>();
  const done: Inspection[] = [];
  i.rolls.forEach((roll, n) => {
    const k = must(tx, "pkgs", roll.pkgId);
    const item = must(tx, "items", k.itemId);
    const from = must(tx, "locations", k.locationId);
    const unit = must(tx, "units", from.unitId);
    const f = `rolls.${n}`;
    rule(k.kind === "roll" && item.kind === spec.kind && unit.dept === dept, `${k.code} is not a ${dept} roll.`, `${f}.pkgId`);
    rule(k.status === "open" && from.use === "qc", `${k.code} is not waiting for inspection.`, `${f}.pkgId`);
    requireUnit(tx, ctx, unit.id);
    rule(unit.shifts.includes(i.shift), `${unit.name} does not run shift ${i.shift}.`, "shift");
    checkPeriod(tx, unit.entityId, i.date);
    rule(Math.abs(roll.qty - k.qty) * 10 <= k.qty, `${k.code} was made as ${k.qty / 1000} ${item.uom}. A difference over 10% needs a new doff entry.`, `${f}.qty`);
    const faults = roll.faults.map(fault);
    const s = scoreRoll(item, { ...roll, faults });
    faults.forEach(([defectId, at], m) => {
      const d = must(tx, "defects", defectId);
      rule(d.dept === dept, `${d.name} is not a ${dept} fault.`, `${f}.faults.${m}.defectId`);
      rule(at <= s.metres, "The fault lies beyond the end of the roll.", `${f}.faults.${m}.at`);
    });
    const grade = roll.hold ? "hold" : s.grade;
    const made = productionOf(tx, k.id);
    const row = tx.insert("inspections", {
      id: newId(tx, "ins"),
      tenantId: ctx.tenantId,
      number: groupNumber(tx, ctx, "inspection", i.date),
      date: i.date,
      shift: i.shift,
      entityId: unit.entityId,
      unitId: unit.id,
      dept,
      pkgId: k.id,
      itemId: k.itemId,
      lotId: k.lotId,
      machineId: made?.machineId ?? "",
      runId: made?.runId ?? "",
      made: k.qty,
      qty: roll.qty,
      metres: s.metres,
      widthIn: roll.widthIn,
      faults,
      points: s.points,
      score: s.score,
      grade,
      note: roll.note,
      by: ctx.userId,
    });
    done.push(row);
    const attrs = { ...k.attrs, grade, points: (s.score / 100).toFixed(1), width: roll.widthIn };
    if (grade === "hold") {
      tx.update("pkgs", k.id, { attrs });
      return;
    }
    const to = placeFor(tx, unit.id, spec.to);
    tx.update("pkgs", k.id, { attrs, qty: roll.qty, locationId: to.id });
    const key = `${k.itemId}|${k.lotId}|${from.id}`;
    const g = moves.get(key) ?? { k, from, to, out: 0, in: 0 };
    moves.set(key, { ...g, out: g.out + k.qty, in: g.in + roll.qty });
  });
  for (const m of moves.values()) {
    const at = { itemId: m.k.itemId, lotId: m.k.lotId, date: i.date, docType: "inspection", docId: done[0]!.id, reason: `Inspection ${done[0]!.number}` };
    const value = -postStock(tx, ctx, { ...at, locationId: m.from.id, qty: -m.out });
    postStock(tx, ctx, { ...at, locationId: m.to.id, qty: m.in, value });
  }
  for (const x of done) if (x.grade === "A" || x.grade === "B") holdForOrder(tx, ctx, { orderId: orderOfRun(tx, x.runId), itemId: x.itemId, lotId: x.lotId, locationId: must(tx, "pkgs", x.pkgId).locationId, qty: x.qty, date: x.date });
  return done;
}

/** The machine and run a package came off. */
export function productionOf(r: R, pkgId: string): { machineId: string; runId: string } | undefined {
  return r.get("productions", r.get("pkgs", pkgId)?.madeIn ?? "")?.outputs.flatMap((o) => o.pieces).find((p) => p.pkgId === pkgId);
}

/** Goods made for an order are kept for it as soon as they are good, up to what it needs. */
export function holdForOrder(tx: T, ctx: Ctx, x: { orderId: string; itemId: string; lotId: string; locationId: string; qty: number; date: string }): void {
  const order = x.orderId ? tx.get("salesOrders", x.orderId) : undefined;
  if (!order || order.status !== "confirmed") return;
  const sold = order.lines.filter((l) => l.itemId === x.itemId).reduce((a, l) => a + lineQty(l), 0);
  const need = sold + (orderNeeds(tx, order).find((v) => v.itemId === x.itemId)?.qty ?? 0);
  const had = tx.by("reservations", "order", order.id).filter((v) => v.itemId === x.itemId && v.status !== "released");
  const qty = Math.min(x.qty, need - had.reduce((a, v) => a + v.qty, 0));
  if (qty <= 0) return;
  const same = had.find((v) => v.status === "active" && v.lotId === x.lotId && v.locationId === x.locationId);
  if (same) tx.update("reservations", same.id, { qty: same.qty + qty });
  else tx.insert("reservations", { id: newId(tx, "res"), tenantId: ctx.tenantId, date: x.date, orderId: order.id, itemId: x.itemId, lotId: x.lotId, locationId: x.locationId, qty, used: 0, status: "active", by: ctx.userId });
}

/** Points by fault, worst first. */
export function faultTotals(r: R, rows: Inspection[]): { defectId: string; name: string; count: number; points: number; shareBp: number }[] {
  const m = new Map<string, { count: number; points: number }>();
  for (const x of rows) for (const [id, , size] of x.faults) {
    const g = m.get(id) ?? { count: 0, points: 0 };
    m.set(id, { count: g.count + 1, points: g.points + faultPoints(size) });
  }
  const total = [...m.values()].reduce((a, x) => a + x.points, 0);
  return [...m].map(([defectId, x]) => ({ defectId, name: r.get("defects", defectId)?.name ?? "", ...x, shareBp: total ? mulDiv(x.points, 10_000, total) : 0 })).sort((a, b) => b.points - a.points);
}
