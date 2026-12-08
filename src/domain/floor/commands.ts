import { z } from "zod";
import { fmtTime, shiftMoment, type Moment } from "@/engine/dates";
import { checkPeriod, command, groupNumber, must, newId, notify, requireUnit, rule, zInt, zText, type Ctx, type T } from "../core";
import { sendTransfer } from "../inventory/commands";
import { OPEN_MAX_MIN, clockInShift, minutesBetween, shiftAt } from "../production/shift";
import { checkSite } from "./geo";
import type { Breakdown, FloorCheck, Machine, Punch, Stop, Transfer, Unit } from "../schema";

/** A photo is kept as a small picture inside the record, so it has a size limit. */
export const MAX_PHOTO = 90_000;
const zPhoto = z.string().max(MAX_PHOTO, "That photo is too large. Take it again.");
const zAt = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Enter the time.");

function machineOf(tx: T, ctx: Ctx, id: string): { m: Machine; unit: Unit } {
  const m = tx.get("machines", id);
  rule(m && m.tenantId === ctx.tenantId && m.active, "Choose a machine.", "machineId");
  requireUnit(tx, ctx, m.unitId);
  return { m, unit: must(tx, "units", m.unitId) };
}
const openStop = (tx: T, machineId: string): Stop | undefined => tx.by("stops", "machine", machineId).find((s) => !s.to);
const past = (at: Moment, ctx: Ctx, field: string): void => rule(at <= ctx.now, "That time has not come yet.", field);

/* ---------- issue ---------- */
/** Moves material inside one unit, from a store to the floor. */
export const floorIssue = command({
  name: "floor.issue",
  module: "floor",
  action: "create",
  input: sendTransfer.input,
  run: (tx, i, ctx): Transfer => {
    const from = must(tx, "locations", i.fromId);
    const to = must(tx, "locations", i.toId);
    rule(from.unitId === to.unitId, "The floor issues inside one unit. Use a stock transfer for another unit.", "toId");
    return sendTransfer.run(tx, i, ctx);
  },
  summary: (_i, o, r) => `${o.number}: ${r.get("locations", o.fromId)?.name} to ${r.get("locations", o.toId)?.name}`,
  ref: (_i, o) => o.id,
});

/* ---------- stoppages ---------- */
function insertStop(tx: T, ctx: Ctx, m: Machine, unit: Unit, reasonId: string, from: Moment, over: Partial<Stop>): Stop {
  const reason = must(tx, "stopReasons", reasonId);
  rule(reason.dept === m.dept, `${reason.name} is not a reason for this department.`, "reasonId");
  const at = shiftAt(from, unit.shifts);
  checkPeriod(tx, unit.entityId, at.date);
  return tx.insert("stops", { id: newId(tx, "stp"), tenantId: ctx.tenantId, date: at.date, shift: at.shift, unitId: unit.id, dept: m.dept, machineId: m.id, reasonId, from, to: "", minutes: 0, breakdownId: "", note: "", by: ctx.userId, ...over });
}
export const startStop = command({
  name: "floor.startStop",
  module: "floor",
  action: "create",
  input: z.object({ machineId: z.string().min(1, "Choose a machine."), reasonId: z.string().min(1, "Choose a reason."), from: zAt, note: z.string() }),
  run: (tx, i, ctx): Stop => {
    const { m, unit } = machineOf(tx, ctx, i.machineId);
    past(i.from, ctx, "from");
    rule(!openStop(tx, m.id), `${m.code} is already stopped.`, "machineId");
    if (m.status === "running") tx.update("machines", m.id, { status: "stopped" });
    return insertStop(tx, ctx, m, unit, i.reasonId, i.from, { note: i.note });
  },
  summary: (i, o, r) => `${r.get("machines", o.machineId)?.code} stopped: ${r.get("stopReasons", i.reasonId)?.name.toLowerCase()}`,
  ref: (_i, o) => o.id,
});
/** The machine is running again. The minutes are entered, because the demo clock stands still in a day. */
function close(tx: T, s: Stop, minutes: number): Stop {
  const m = must(tx, "machines", s.machineId);
  if (m.status === "stopped") tx.update("machines", m.id, { status: "running" });
  return tx.update("stops", s.id, { to: shiftMoment(s.from, minutes), minutes });
}
const zMinutes = zInt.min(1, "Enter the minutes.").max(60 * 24 * 14, "That is more than two weeks.");
export const endStop = command({
  name: "floor.endStop",
  module: "floor",
  action: "create",
  input: z.object({ id: z.string(), minutes: zMinutes }),
  run: (tx, i, ctx): Stop => {
    const s = must(tx, "stops", i.id);
    requireUnit(tx, ctx, s.unitId);
    rule(!s.to, "This stoppage has already ended.");
    const b = tx.get("breakdowns", s.breakdownId);
    rule(!b || b.status === "closed", `${b?.number} is still open. Close the breakdown to start the machine.`);
    return close(tx, s, i.minutes);
  },
  summary: (i, o, r) => `${r.get("machines", o.machineId)?.code} running again after ${i.minutes} minutes`,
  ref: (i) => i.id,
});
/** A stoppage that is already over. */
export const logStop = command({
  name: "floor.logStop",
  module: "floor",
  action: "create",
  input: z.object({ machineId: z.string().min(1, "Choose a machine."), reasonId: z.string().min(1, "Choose a reason."), from: zAt, minutes: zMinutes, note: z.string() }),
  run: (tx, i, ctx): Stop => {
    const { m, unit } = machineOf(tx, ctx, i.machineId);
    const to = shiftMoment(i.from, i.minutes);
    past(to, ctx, "from");
    return insertStop(tx, ctx, m, unit, i.reasonId, i.from, { to, minutes: i.minutes, note: i.note });
  },
  summary: (i, o, r) => `${r.get("machines", o.machineId)?.code} stopped ${i.minutes} minutes: ${r.get("stopReasons", i.reasonId)?.name.toLowerCase()}`,
  ref: (_i, o) => o.id,
});

/* ---------- breakdowns ---------- */
export const reportBreakdown = command({
  name: "floor.breakdown",
  module: "floor",
  action: "create",
  input: z.object({ machineId: z.string().min(1, "Choose a machine."), what: zText("what happened"), urgent: z.boolean(), stopped: z.boolean(), photo: zPhoto, at: zAt }),
  run: (tx, i, ctx): Breakdown => {
    const { m, unit } = machineOf(tx, ctx, i.machineId);
    past(i.at, ctx, "at");
    const same = tx.by("breakdowns", "machine", m.id).find((b) => b.status !== "closed");
    rule(!same, `${m.code} already has an open breakdown, ${same?.number}.`, "machineId");
    const date = i.at.slice(0, 10);
    const number = groupNumber(tx, ctx, "breakdown", date);
    const b = tx.insert("breakdowns", { id: newId(tx, "bdn"), tenantId: ctx.tenantId, number, date, unitId: unit.id, dept: m.dept, machineId: m.id, what: i.what, urgent: i.urgent, photo: i.photo, status: "open", openedAt: i.at, takenAt: "", takenBy: "", closedAt: "", closedBy: "", action: "", by: ctx.userId });
    const stop = openStop(tx, m.id);
    if (stop) tx.update("stops", stop.id, { breakdownId: b.id });
    else if (i.stopped) {
      const reason = tx.by("stopReasons", "dept", m.dept).find((x) => x.active && x.group === "Mechanical") ?? tx.by("stopReasons", "dept", m.dept)[0];
      rule(reason, "Set up stop reasons for this department in Masters.");
      insertStop(tx, ctx, m, unit, reason.id, i.at, { breakdownId: b.id, note: i.what });
      if (m.status === "running") tx.update("machines", m.id, { status: "stopped" });
    }
    notify(tx, ctx, { roleId: "role_maint", tone: i.urgent ? "bad" : "warn", title: `${m.code} breakdown`, body: `${number}: ${i.what}`, href: `/make/breakdowns?id=${b.id}` });
    return b;
  },
  summary: (_i, o, r) => `${o.number}, ${r.get("machines", o.machineId)?.code}: ${o.what}`,
  ref: (_i, o) => o.id,
});
export const takeBreakdown = command({
  name: "floor.takeBreakdown",
  module: "floor",
  action: "edit",
  input: z.object({ id: z.string(), at: zAt }),
  run: (tx, i, ctx): Breakdown => {
    const b = must(tx, "breakdowns", i.id);
    requireUnit(tx, ctx, b.unitId);
    rule(b.status === "open", "Someone is already on this breakdown.");
    rule(i.at >= b.openedAt, "It cannot be taken up before it was reported.", "at");
    past(i.at, ctx, "at");
    if (openStop(tx, b.machineId)) tx.update("machines", b.machineId, { status: "maintenance" });
    return tx.update("breakdowns", b.id, { status: "working", takenAt: i.at, takenBy: ctx.userId });
  },
  summary: (_i, o) => `${o.number} taken up`,
  ref: (i) => i.id,
});
export const closeBreakdown = command({
  name: "floor.closeBreakdown",
  module: "floor",
  action: "edit",
  input: z.object({ id: z.string(), action: zText("what was done"), minutes: zMinutes }),
  run: (tx, i, ctx): Breakdown => {
    const b = must(tx, "breakdowns", i.id);
    requireUnit(tx, ctx, b.unitId);
    rule(b.status !== "closed", "This breakdown is already closed.");
    const s = openStop(tx, b.machineId);
    const m = must(tx, "machines", b.machineId);
    if (m.status === "maintenance" && s?.breakdownId === b.id) tx.update("machines", m.id, { status: "stopped" });
    if (s?.breakdownId === b.id) close(tx, s, i.minutes);
    return tx.update("breakdowns", b.id, { status: "closed", closedAt: shiftMoment(b.openedAt, i.minutes), closedBy: ctx.userId, takenAt: b.takenAt || b.openedAt, takenBy: b.takenBy || ctx.userId, action: i.action });
  },
  summary: (i, o) => `${o.number} closed: ${i.action}`,
  ref: (i) => i.id,
});

/* ---------- quality photo ---------- */
export const raiseCheck = command({
  name: "floor.check",
  module: "floor",
  action: "create",
  input: z.object({ machineId: z.string(), pkgId: z.string(), unitId: z.string().min(1, "Choose a unit."), defectId: z.string(), what: zText("what you saw"), photo: zPhoto }),
  run: (tx, i, ctx): FloorCheck => {
    const unit = must(tx, "units", i.unitId);
    requireUnit(tx, ctx, unit.id);
    rule(unit.dept !== "office", "Choose a production unit.", "unitId");
    if (i.machineId) rule(must(tx, "machines", i.machineId).unitId === unit.id, "That machine is in another unit.", "machineId");
    if (i.pkgId) must(tx, "pkgs", i.pkgId);
    if (i.defectId) rule(must(tx, "defects", i.defectId).dept === unit.dept, "That fault is for another department.", "defectId");
    const { date, shift } = shiftAt(ctx.now, unit.shifts);
    const row = tx.insert("floorChecks", { id: newId(tx, "fck"), tenantId: ctx.tenantId, number: groupNumber(tx, ctx, "check", date), date, shift, unitId: unit.id, dept: unit.dept as FloorCheck["dept"], machineId: i.machineId, pkgId: i.pkgId, defectId: i.defectId, what: i.what, photo: i.photo, status: "open", action: "", closedBy: "", closedOn: "", at: ctx.now, by: ctx.userId });
    notify(tx, ctx, { roleId: "role_quality", tone: "warn", title: `Quality note from ${unit.name}`, body: `${row.number}: ${i.what}`, href: `/make/checks?id=${row.id}` });
    return row;
  },
  summary: (_i, o) => `${o.number}: ${o.what}`,
  ref: (_i, o) => o.id,
});
export const closeCheck = command({
  name: "floor.closeCheck",
  module: "floor",
  action: "edit",
  input: z.object({ id: z.string(), action: zText("what was done") }),
  run: (tx, i, ctx): FloorCheck => {
    const c = must(tx, "floorChecks", i.id);
    requireUnit(tx, ctx, c.unitId);
    rule(c.status === "open", "This note is already closed.");
    return tx.update("floorChecks", c.id, { status: "closed", action: i.action, closedBy: ctx.userId, closedOn: ctx.today });
  },
  summary: (i, o) => `${o.number} closed: ${i.action}`,
  ref: (i) => i.id,
});

/* ---------- clock ---------- */
/** Metres allowed for the phone's own error. */
export const GRACE_M = 50;
export const punch = command({
  name: "floor.punch",
  module: "floor",
  action: "create",
  input: z.object({ unitId: z.string().min(1, "Choose a unit."), kind: z.enum(["in", "out"]), at: zAt, how: z.enum(["location", "demo", "none"]), lat: z.number(), lng: z.number(), accuracy: z.number(), note: z.string() }),
  run: (tx, i, ctx): Punch => {
    const unit = must(tx, "units", i.unitId);
    requireUnit(tx, ctx, unit.id);
    past(i.at, ctx, "at");
    // A punch more than a long shift old is a forgotten clock-out, not an open one.
    const last = tx
      .by("punches", "user", ctx.userId)
      .filter((p) => p.at <= i.at && minutesBetween(p.at, i.at) <= OPEN_MAX_MIN)
      .sort((a, b) => (a.at < b.at ? -1 : 1))
      .at(-1);
    if (i.kind === "in") rule(last?.kind !== "in", `You are already clocked in since ${fmtTime(last?.at ?? "")}.`);
    else rule(last?.kind === "in", "Clock in first.");
    // A clock-out belongs to the shift its clock-in opened, even after midnight.
    const { date, shift } = i.kind === "out" && last ? { date: last.date, shift: last.shift } : clockInShift(i.at, unit.shifts);
    const site = unit.site;
    const c = i.how === "none" || !site ? { distanceM: -1, inZone: false } : checkSite({ lat: i.lat, lng: i.lng }, i.accuracy, site, GRACE_M);
    rule(c.inZone || i.note.trim() !== "", i.how === "none" || !site ? "Your place is not known. Say why." : "You are outside the gate. Say why.", "note");
    return tx.insert("punches", { id: newId(tx, "pun"), tenantId: ctx.tenantId, userId: ctx.userId, unitId: unit.id, date, shift, kind: i.kind, at: i.at, distance: c.distanceM, inside: c.inZone, how: i.how, note: i.note });
  },
  summary: (i, o, r) => `Clocked ${i.kind} at ${r.get("units", o.unitId)?.name}, ${fmtTime(o.at)}`,
  ref: (_i, o) => o.id,
});
