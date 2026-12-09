import { z } from "zod";
import { fmtMoney } from "@/engine/num";
import { command, groupNumber, must, newId, notFuture, rule, zDay, zNonNeg, type T } from "../core";
import { COST_KINDS, type CostSheet } from "../schema";
import { COST_FIELDS, costLines, totalOf } from "./calc";
import { costKindOf } from "./queries";

export const saveCostSheet = command({
  name: "costing.sheet",
  module: "costing",
  action: "create",
  input: z.object({
    id: z.string(),
    date: zDay,
    kind: z.enum(COST_KINDS),
    itemId: z.string().min(1, "Choose the item."),
    orderId: z.string(),
    inputs: z.record(z.string(), z.number().int("Whole numbers only.")),
    price: zNonNeg,
    note: z.string(),
  }),
  run: (tx, i, ctx): CostSheet => {
    notFuture(i.date, ctx);
    const item = must(tx, "items", i.itemId);
    rule(costKindOf(item) === i.kind, `${item.name} is not costed as ${i.kind}.`, "itemId");
    if (i.orderId) rule(must(tx, "salesOrders", i.orderId).lines.some((l) => l.itemId === item.id), "That order does not have this item.", "orderId");
    const keys = new Set(COST_FIELDS[i.kind].map((f) => f.key));
    for (const k of Object.keys(i.inputs)) rule(keys.has(k), `Unknown field ${k}.`, `inputs.${k}`);
    for (const f of COST_FIELDS[i.kind]) rule((i.inputs[f.key] ?? 0) >= 0, `${f.label} cannot be negative.`, `inputs.${f.key}`);
    if (i.kind === "yarn") rule((i.inputs.realisationBp ?? 0) >= 5000 && (i.inputs.realisationBp ?? 0) <= 10_000, "Realisation is between 50% and 100%.", "inputs.realisationBp");
    if (i.kind === "garment") rule((i.inputs.effBp ?? 0) >= 2000 && (i.inputs.effBp ?? 0) <= 10_000, "Efficiency is between 20% and 100%.", "inputs.effBp");
    const lines = costLines(i.kind, i.inputs, i.price);
    const cost = totalOf(lines);
    rule(cost > 0, "The cost works out at nothing. Fill in the sheet.", "inputs");
    if (i.id) {
      const was = must(tx, "costSheets", i.id);
      rule(was.status === "draft", "An approved sheet cannot change. Start a new version.");
      return tx.update("costSheets", was.id, { date: i.date, inputs: i.inputs, lines, cost, price: i.price, note: i.note.trim() });
    }
    const version = 1 + Math.max(0, ...sameFor(tx, i.itemId, i.orderId).map((s) => s.version));
    return tx.insert("costSheets", { id: newId(tx, "cst"), tenantId: ctx.tenantId, number: groupNumber(tx, ctx, "costsheet", i.date), date: i.date, kind: i.kind, itemId: item.id, orderId: i.orderId, version, inputs: i.inputs, lines, cost, price: i.price, status: "draft", note: i.note.trim(), by: ctx.userId });
  },
  summary: (_i, o, r) => `Cost sheet ${o.number}, ${r.get("items", o.itemId)?.name}: ${fmtMoney(o.cost)} a unit`,
  ref: (_i, o) => o.id,
});
const sameFor = (tx: T, itemId: string, orderId: string): CostSheet[] => tx.by("costSheets", "item", itemId).filter((s) => s.orderId === orderId);

/** Approving a sheet makes it the one costing compares against; the one before it is retired. */
export const approveCostSheet = command({
  name: "costing.approve",
  module: "costing",
  action: "approve",
  input: z.object({ id: z.string() }),
  run: (tx, i): CostSheet => {
    const s = must(tx, "costSheets", i.id);
    rule(s.status === "draft", "Only a draft can be approved.");
    for (const x of sameFor(tx, s.itemId, s.orderId)) if (x.status === "approved") tx.update("costSheets", x.id, { status: "retired" });
    return tx.update("costSheets", s.id, { status: "approved" });
  },
  summary: (_i, o, r) => `Cost sheet ${o.number} approved for ${r.get("items", o.itemId)?.name}`,
  ref: (_i, o) => o.id,
});
