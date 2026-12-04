import { z } from "zod";
import { must, command, newId, rule, type Ctx, type R, type T } from "../core";
import { registerApproval, requestApproval } from "../approvals";
import { formValues, masterDef, masterRows, type Field, type MasterDef } from "./defs";
import type { Account, Item, Master, Party, TableName } from "../schema";

/** Checks one value against its field definition and returns what should be stored. */
function clean(r: R, f: Field, raw: unknown, tenantId: string): unknown {
  const empty = raw === undefined || raw === null || raw === "" || (Array.isArray(raw) && raw.length === 0);
  rule(!(f.required && empty), `Enter ${f.label.toLowerCase()}.`, f.key);
  switch (f.type) {
    case "text":
    case "textarea":
      return typeof raw === "string" ? raw.trim() : "";
    case "hex":
      rule(empty || (typeof raw === "string" && /^#[0-9a-f]{6}$/i.test(raw)), `${f.label} must look like #1f4e9e.`, f.key);
      return empty ? "#cccccc" : raw;
    case "bool":
      return raw === true;
    case "int":
    case "milli":
    case "money":
    case "percent": {
      if (empty) return 0;
      rule(typeof raw === "number" && Number.isSafeInteger(raw), `${f.label} must be a number.`, f.key);
      return raw;
    }
    case "dec": {
      if (empty) return 0;
      rule(typeof raw === "number" && Number.isFinite(raw), `${f.label} must be a number.`, f.key);
      return raw;
    }
    case "select":
      rule(empty || f.options.some((o) => o.value === raw), `Choose a listed ${f.label.toLowerCase()}.`, f.key);
      return empty ? "" : raw;
    case "multi":
      rule(empty || (Array.isArray(raw) && raw.every((v) => f.options.some((o) => o.value === v))), `Choose from the list.`, f.key);
      return empty ? [] : raw;
    case "ref": {
      if (empty) return "";
      const row = r.get(f.table, raw as string) as Master | undefined;
      rule(row && row.tenantId === tenantId, `Choose a listed ${f.label.toLowerCase()}.`, f.key);
      return raw;
    }
    case "codeRef": {
      if (empty) return "";
      const hit = (r.all(f.table) as unknown as Master[]).some((x) => x.tenantId === tenantId && x.code === raw && (f.where?.(x) ?? true));
      rule(hit, `Choose a listed ${f.label.toLowerCase()}.`, f.key);
      return raw;
    }
    case "refs": {
      if (empty) return [];
      rule(Array.isArray(raw) && raw.every((id) => (r.get(f.table, id as string) as Master | undefined)?.tenantId === tenantId), "Choose from the list.", f.key);
      return raw;
    }
  }
}

const NON_NEGATIVE = new Set(["stdRate", "reorderLevel", "creditLimit", "days", "advanceBp", "gstBp", "decimals", "year", "depthBp", "rate"]);

export const saveMaster = command({
  name: "masters.save",
  module: "masters",
  action: "edit",
  input: z.object({ master: z.string(), id: z.string(), values: z.record(z.string(), z.unknown()) }),
  run: (tx: T, i, ctx: Ctx): Master => {
    const def = masterDef(i.master);
    rule(def, "Unknown master.");
    const before = i.id ? (must(tx, def.table, i.id) as unknown as Master) : undefined;
    rule(!before || before.tenantId === ctx.tenantId, "That record belongs to another company.");
    const flat: Record<string, unknown> = {};
    const attrs: Record<string, unknown> = {};
    for (const f of def.fields) {
      const v = clean(tx, f, i.values[f.key], ctx.tenantId);
      if (NON_NEGATIVE.has(f.key)) rule((v as number) >= 0, `${f.label} cannot be negative.`, f.key);
      if (f.attr) attrs[f.key] = v;
      else flat[f.key] = v;
    }
    // Units keep their written form (kg, m); every other code is upper case.
    const code = def.id === "uoms" ? String(flat.code) : String(flat.code).toUpperCase();
    const clash = siblings(tx, def, ctx.tenantId).find((x) => x.code.toUpperCase() === code.toUpperCase() && x.id !== i.id);
    rule(!clash, `Code ${code} is already used by ${clash?.name}.`, "code");
    flat.code = code;
    if (def.id === "defects") rule((flat.points as number) >= 0 && (flat.points as number) <= 4, "Points run from 0 to 4.", "points");
    if (def.id === "accounts") checkAccount(tx, before as Account | undefined, flat, ctx);

    if (before) {
      const patch = { ...flat, ...(def.kind ? { attrs } : {}) };
      tx.update(def.table, before.id, patch as never);
      return must(tx, def.table, before.id) as unknown as Master;
    }
    const id = newId(tx, def.idPrefix);
    const row = {
      id,
      tenantId: ctx.tenantId,
      active: true,
      ...flat,
      ...(def.kind ? { kind: def.kind, attrs } : {}),
      ...(def.id === "parties" ? { status: "approved" } : {}),
    };
    tx.insert(def.table, row as never);
    if (def.id === "parties") {
      const p = row as unknown as Party;
      const waiting = requestApproval(tx, ctx, {
        docType: "party",
        docId: id,
        title: `New party: ${p.name}`,
        detail: `${kindNames(p)} · ${p.city}, ${p.country}`,
        amount: p.creditLimit,
      });
      if (waiting) tx.update("parties", id, { status: "pending" });
    }
    return must(tx, def.table, id) as unknown as Master;
  },
  summary: (i, o) => `${i.id ? "Changed" : "Added"} ${masterDef(i.master)?.singular} ${(o as Master).code} ${(o as Master).name}`,
  ref: (_i, o) => (o as Master).id,
});

const KIND_NAME: Record<Party["kinds"][number], string> = { customer: "Customer", supplier: "Supplier", jobworker: "Job worker", agent: "Agent", transporter: "Transporter", bank: "Bank" };
const kindNames = (p: Party): string => p.kinds.map((k, i) => (i ? KIND_NAME[k].toLowerCase() : KIND_NAME[k])).join(", ");

/** Items share one code space across kinds, so a label can never mean two things. */
function siblings(tx: T, def: MasterDef, tenantId: string): Master[] {
  if (def.table === "items") return tx.all("items").filter((x) => x.tenantId === tenantId);
  return masterRows(tx, def, tenantId);
}

function checkAccount(tx: T, before: Account | undefined, flat: Record<string, unknown>, ctx: Ctx): void {
  if (before) {
    rule(!before.key || (before.type === flat.type && before.key === flat.key), "This account is used for automatic posting, so its type and key are fixed.", "type");
    const used = tx.by("accountBals", "account", before.id).length > 0;
    rule(!used || before.type === flat.type, "The type cannot change once the account has entries.", "type");
  }
  if (flat.key) {
    const clash = tx.by("accounts", "key", `${ctx.tenantId}|${String(flat.key)}`).find((a) => a.id !== before?.id);
    rule(!clash, `Posting key ${String(flat.key)} already belongs to ${clash?.name}.`, "key");
  }
}

export const setMasterActive = command({
  name: "masters.setActive",
  module: "masters",
  action: "edit",
  input: z.object({ master: z.string(), id: z.string(), active: z.boolean() }),
  run: (tx, i, ctx): Master => {
    const def = masterDef(i.master);
    rule(def, "Unknown master.");
    const row = must(tx, def.table, i.id) as unknown as Master;
    rule(row.tenantId === ctx.tenantId, "That record belongs to another company.");
    if (!i.active && def.table === "items") {
      const held = tx.by("stockBals", "item", i.id).some((b) => b.qty !== 0);
      rule(!held, `${row.name} still has stock, so it cannot be closed.`);
    }
    if (!i.active && def.id === "accounts") rule(!(row as Account).key, "This account is used for automatic posting, so it cannot be closed.");
    tx.update(def.table as TableName, i.id, { active: i.active } as never);
    return must(tx, def.table, i.id) as unknown as Master;
  },
  summary: (i, o) => `${i.active ? "Reopened" : "Closed"} ${(o as Master).code} ${(o as Master).name}`,
  ref: (i) => i.id,
});

registerApproval("party", {
  approve: (tx, _ctx, id) => void tx.update("parties", id, { status: "approved" }),
  reject: (tx, _ctx, id) => void tx.update("parties", id, { status: "blocked" }),
  href: (id) => `/masters/parties?id=${id}`,
});

export const itemValues = (row: Item): Record<string, unknown> => formValues(row);
