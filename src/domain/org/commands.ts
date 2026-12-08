import { z } from "zod";
import { fmtMonth } from "@/engine/dates";
import { ACTIONS, ACTION_NAME, DEPTS, MODULES, type Action, type ModuleId, type Perms } from "@/config/modules";
import { must, command, newId, rule, zNonNeg, zText } from "../core";
import { LOCATION_USES } from "../schema";
import type { ApprovalRule, Entity, Location, NumberSeries, PeriodLock, Role, Tenant, Unit, User } from "../schema";

const MODULE_IDS = MODULES.map((m) => m.id) as [ModuleId, ...ModuleId[]];
const ADMIN_ROLE = "role_admin";

/* ---------- people and access ---------- */
export const saveUser = command({
  name: "org.saveUser",
  module: "settings",
  action: "edit",
  input: z.object({
    id: z.string(),
    name: zText("a name"),
    title: zText("a job title"),
    email: z.string().trim().regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, "Enter an email address."),
    roleId: z.string().min(1, "Choose a role."),
    unitIds: z.array(z.string()),
    active: z.boolean(),
  }),
  run: (tx, i, ctx): User => {
    must(tx, "roles", i.roleId);
    for (const u of i.unitIds) must(tx, "units", u);
    const email = i.email.toLowerCase();
    const clash = tx.by("users", "email", email).find((u) => u.id !== i.id);
    rule(!clash, "That email already belongs to another user.", "email");
    if (i.id) {
      const before = must(tx, "users", i.id);
      rule(before.id !== ctx.userId || (i.active && i.roleId === before.roleId), "You cannot change your own role or switch yourself off.");
      if (before.roleId === ADMIN_ROLE && (i.roleId !== ADMIN_ROLE || !i.active)) {
        const others = tx.by("users", "role", ADMIN_ROLE).filter((u) => u.active && u.id !== i.id);
        rule(others.length > 0, "At least one active system administrator is needed.");
      }
      return tx.update("users", i.id, { ...i, email });
    }
    const id = newId(tx, "user");
    return tx.insert("users", { ...i, id, email, tenantId: ctx.tenantId, code: id.toUpperCase() });
  },
  summary: (i, o) => `${i.id ? "Changed" : "Added"} user ${o.name}`,
  ref: (_i, o) => o.id,
});

export const setPermission = command({
  name: "org.setPermission",
  module: "settings",
  action: "edit",
  input: z.object({ roleId: z.string(), module: z.enum(MODULE_IDS), action: z.enum(ACTIONS), on: z.boolean() }),
  run: (tx, i): Role => {
    const role = must(tx, "roles", i.roleId);
    rule(!(role.id === ADMIN_ROLE && i.module === "settings" && !i.on), "The administrator role must keep full access to Settings.");
    const set = new Set<Action>(role.perms[i.module] ?? []);
    if (i.on) {
      set.add(i.action);
      set.add("view"); // nobody can act on what they cannot see
    } else {
      set.delete(i.action);
      if (i.action === "view") set.clear();
    }
    const perms: Perms = { ...role.perms, [i.module]: ACTIONS.filter((a) => set.has(a)) };
    return tx.update("roles", role.id, { perms });
  },
  summary: (i, o) => `${o.name}: ${ACTION_NAME[i.action]} on ${MODULES.find((m) => m.id === i.module)?.name} ${i.on ? "allowed" : "removed"}`,
  ref: (i) => i.roleId,
});

export const copyRole = command({
  name: "org.copyRole",
  module: "settings",
  action: "create",
  input: z.object({ fromId: z.string(), name: zText("a name") }),
  run: (tx, i, ctx): Role => {
    const from = must(tx, "roles", i.fromId);
    const clash = tx.all("roles").find((r) => r.tenantId === ctx.tenantId && r.name.toLowerCase() === i.name.trim().toLowerCase());
    rule(!clash, "A role with that name exists.", "name");
    const id = newId(tx, "role");
    return tx.insert("roles", { ...from, id, code: id.toUpperCase(), name: i.name.trim(), about: `Copied from ${from.name}` });
  },
  summary: (_i, o) => `Added role ${o.name}`,
  ref: (_i, o) => o.id,
});

/* ---------- company ---------- */
export const saveEntity = command({
  name: "org.saveEntity",
  module: "settings",
  action: "edit",
  input: z.object({ id: z.string(), name: zText("a name"), pan: zText("a PAN"), cin: z.string(), address: zText("an address") }),
  run: (tx, i): Entity => {
    must(tx, "entities", i.id);
    return tx.update("entities", i.id, i);
  },
  summary: (_i, o) => `Changed company ${o.name}`,
  ref: (i) => i.id,
});

export const saveUnit = command({
  name: "org.saveUnit",
  module: "settings",
  action: "edit",
  input: z.object({
    id: z.string(),
    name: zText("a name"),
    code: zText("a code"),
    entityId: z.string(),
    dept: z.enum([...DEPTS, "office"]),
    city: zText("a city"),
    state: zText("a state"),
    stateCode: z.string().regex(/^\d{2}$/, "Two digits."),
    gstin: z.string(),
    shifts: z.array(z.string().min(1)).min(1, "Enter at least one shift."),
    active: z.boolean(),
  }),
  run: (tx, i, ctx): Unit => {
    must(tx, "entities", i.entityId);
    const code = i.code.toUpperCase();
    const clash = tx.all("units").find((u) => u.tenantId === ctx.tenantId && u.code === code && u.id !== i.id);
    rule(!clash, `Code ${code} is already used by ${clash?.name}.`, "code");
    if (i.id) {
      const before = must(tx, "units", i.id);
      const used = tx.by("dailyReports", "unit", i.id).length > 0 || tx.all("stockMoves").some((m) => m.unitId === i.id);
      rule(!used || (before.dept === i.dept && before.entityId === i.entityId), "The company and department are fixed once the unit has entries.", "dept");
      return tx.update("units", i.id, { ...i, code });
    }
    const id = newId(tx, "unit");
    const unit = tx.insert("units", { ...i, id, code, tenantId: ctx.tenantId });
    tx.insert("locations", { id: newId(tx, "loc"), tenantId: ctx.tenantId, unitId: id, code: `${code}-ST`, name: `${i.name} store`, kind: "store", use: "stores", active: true });
    return unit;
  },
  summary: (i, o) => `${i.id ? "Changed" : "Added"} unit ${o.name}`,
  ref: (_i, o) => o.id,
});

export const saveLocation = command({
  name: "org.saveLocation",
  module: "settings",
  action: "edit",
  input: z.object({
    id: z.string(),
    unitId: z.string().min(1, "Choose a unit."),
    code: zText("a code"),
    name: zText("a name"),
    kind: z.enum(["store", "wip", "qc", "transit", "party"]),
    use: z.enum(["", ...LOCATION_USES]),
    active: z.boolean(),
  }),
  run: (tx, i, ctx): Location => {
    must(tx, "units", i.unitId);
    const code = i.code.toUpperCase();
    const clash = tx.all("locations").find((l) => l.tenantId === ctx.tenantId && l.code === code && l.id !== i.id);
    rule(!clash, `Code ${code} is already used by ${clash?.name}.`, "code");
    if (i.id) {
      const before = must(tx, "locations", i.id);
      const held = tx.by("stockBals", "location", i.id).some((b) => b.qty !== 0);
      rule(!held || (before.unitId === i.unitId && i.active), "This location holds stock, so it cannot be moved or closed.");
      return tx.update("locations", i.id, { ...i, code });
    }
    return tx.insert("locations", { ...i, id: newId(tx, "loc"), code, tenantId: ctx.tenantId });
  },
  summary: (i, o) => `${i.id ? "Changed" : "Added"} location ${o.name}`,
  ref: (_i, o) => o.id,
});

export const setModule = command({
  name: "org.setModule",
  module: "settings",
  action: "edit",
  input: z.object({ module: z.enum(MODULE_IDS), on: z.boolean() }),
  run: (tx, i, ctx): Tenant => {
    rule(i.on || !["overview", "settings", "masters"].includes(i.module), "This module is always on.");
    const t = must(tx, "tenants", ctx.tenantId);
    const set = new Set(t.modules);
    if (i.on) set.add(i.module);
    else set.delete(i.module);
    return tx.update("tenants", t.id, { modules: MODULE_IDS.filter((m) => set.has(m)) });
  },
  summary: (i) => `Module ${MODULES.find((m) => m.id === i.module)?.name} switched ${i.on ? "on" : "off"}`,
});

export const setFinanceMode = command({
  name: "org.setFinanceMode",
  module: "settings",
  action: "edit",
  input: z.object({ mode: z.enum(["books", "tally", "both"]) }),
  run: (tx, i, ctx): Tenant => tx.update("tenants", ctx.tenantId, { financeMode: i.mode }),
  summary: (i) => `Finance set to ${i.mode === "books" ? "full books" : i.mode === "tally" ? "Tally export" : "full books and Tally export"}`,
});

/* ---------- numbering, periods, approvals ---------- */
export const saveSeries = command({
  name: "org.saveSeries",
  module: "settings",
  action: "edit",
  input: z.object({ id: z.string(), prefix: z.string().trim().regex(/^[A-Z0-9-]{1,8}$/, "Use 1 to 8 capitals, digits or dashes."), width: z.number().int().min(3).max(8) }),
  run: (tx, i, ctx): NumberSeries => {
    const clash = tx.all("series").find((s) => s.tenantId === ctx.tenantId && s.prefix === i.prefix && s.id !== i.id);
    rule(!clash, `${clash?.label} already uses ${i.prefix}.`, "prefix");
    return tx.update("series", i.id, { prefix: i.prefix, width: i.width });
  },
  summary: (_i, o) => `Numbering for ${o.label} is now ${o.prefix}/yy-yy/${"0".repeat(o.width)}`,
  ref: (i) => i.id,
});

export const lockPeriod = command({
  name: "org.lockPeriod",
  module: "settings",
  action: "post",
  input: z.object({ entityId: z.string(), month: z.string().regex(/^\d{4}-\d{2}$/) }),
  run: (tx, i, ctx): PeriodLock => {
    must(tx, "entities", i.entityId);
    rule(i.month < ctx.today.slice(0, 7), "Only a finished month can be locked.");
    rule(tx.by("periodLocks", "entityMonth", `${i.entityId}|${i.month}`).length === 0, "That month is already locked.");
    return tx.insert("periodLocks", { ...i, id: newId(tx, "lock"), tenantId: ctx.tenantId, lockedBy: ctx.userId, at: ctx.now });
  },
  summary: (i, _o, r) => `Locked ${fmtMonth(i.month)} for ${r.get("entities", i.entityId)?.name}`,
});

export const unlockPeriod = command({
  name: "org.unlockPeriod",
  module: "settings",
  action: "cancel",
  input: z.object({ id: z.string(), reason: z.string().trim().min(3, "Say why it is being unlocked.") }),
  run: (tx, i): PeriodLock => {
    const lock = must(tx, "periodLocks", i.id);
    tx.remove("periodLocks", i.id);
    return lock;
  },
  summary: (i, o, r) => `Unlocked ${fmtMonth(o.month)} for ${r.get("entities", o.entityId)?.name}: ${i.reason}`,
});

export const saveApprovalRule = command({
  name: "org.saveApprovalRule",
  module: "settings",
  action: "edit",
  input: z.object({ id: z.string(), always: z.boolean(), minAmount: zNonNeg, roleId: z.string(), active: z.boolean() }),
  run: (tx, i): ApprovalRule => {
    must(tx, "roles", i.roleId);
    return tx.update("approvalRules", i.id, i);
  },
  summary: (_i, o) => `Changed approval rule for ${o.label}`,
  ref: (i) => i.id,
});

/* ---------- notices ---------- */
export const readNotices = command({
  name: "org.readNotices",
  module: "overview",
  action: "view",
  input: z.object({ ids: z.array(z.string()) }),
  run: (tx, i, ctx) => {
    for (const id of i.ids) {
      const n = must(tx, "notices", id);
      if (!n.readBy.includes(ctx.userId)) tx.update("notices", id, { readBy: [...n.readBy, ctx.userId] });
    }
  },
  summary: (i) => `Read ${i.ids.length} notices`,
});
