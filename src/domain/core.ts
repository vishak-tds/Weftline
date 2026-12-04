import { z } from "zod";
import { Db, must as mustRow, type Change, type Reader, type Tx } from "@/engine/db";
import { fmtMonth, fyOf, type Day, type Moment } from "@/engine/dates";
import type { Action, ModuleId } from "@/config/modules";
import type { Notice, Party, PartyKind, Schema, TableName, User } from "./schema";

export type R = Reader<Schema>;
export type T = Tx<Schema>;
export type AppDb = Db<Schema>;

/** Reads a row that has to exist. */
export const must = <K extends TableName>(r: R, table: K, id: string): Schema[K] => mustRow<Schema, K>(r, table, id);

export interface Ctx {
  tenantId: string;
  userId: string;
  today: Day;
  now: Moment;
}

/** A rule was broken. The message is shown to the user as written. */
export class DomainError extends Error {
  constructor(
    message: string,
    public fields: Record<string, string> = {},
  ) {
    super(message);
  }
}
export function rule(ok: unknown, message: string, field?: string): asserts ok {
  if (!ok) throw new DomainError(message, field ? { [field]: message } : {});
}

export interface Command<I, O> {
  name: string;
  module: ModuleId;
  action: Action;
  input: z.ZodType<I>;
  /** One line for the audit log, written after the command ran. */
  summary: (input: I, out: O, r: R) => string;
  ref?: (input: I, out: O) => string;
  run: (tx: T, input: I, ctx: Ctx) => O;
}
export const command = <I, O>(c: Command<I, O>): Command<I, O> => c;

export function can(r: R, userId: string, module: ModuleId, action: Action): boolean {
  const user = r.get("users", userId);
  if (!user?.active) return false;
  const role = r.get("roles", user.roleId);
  return role?.perms[module]?.includes(action) ?? false;
}

export function inScope(user: User, unitId: string): boolean {
  return user.unitIds.length === 0 || user.unitIds.includes(unitId);
}

export function requireUnit(tx: T, ctx: Ctx, unitId: string): void {
  const user = must(tx, "users", ctx.userId);
  rule(inScope(user, unitId), `You do not have access to ${tx.get("units", unitId)?.name ?? "that unit"}.`, "unitId");
}

/** Runs a command: permission, validation, all-or-nothing change, audit. */
export function execute<I, O>(db: AppDb, c: Command<I, O>, input: NoInfer<I>, ctx: Ctx): { out: O; changes: Change[] } {
  if (!can(db, ctx.userId, c.module, c.action)) {
    throw new DomainError("Your role does not allow this.");
  }
  const parsed = c.input.safeParse(input);
  if (!parsed.success) {
    const fields: Record<string, string> = {};
    for (const i of parsed.error.issues) fields[i.path.join(".")] ??= i.message;
    throw new DomainError(parsed.error.issues[0]?.message ?? "Check the form.", fields);
  }
  const { result, changes } = db.tx((tx) => {
    const out = c.run(tx, parsed.data, ctx);
    const seq = bump(tx, "audit");
    tx.insert("audit", {
      id: `aud_${seq}`,
      tenantId: ctx.tenantId,
      at: ctx.now,
      seq,
      userId: ctx.userId,
      command: c.name,
      module: c.module,
      action: c.action,
      summary: c.summary(parsed.data, out, tx),
      ref: c.ref?.(parsed.data, out) ?? "",
    });
    return out;
  });
  return { out: result, changes };
}

function bump(tx: T, key: string): number {
  const n = (tx.get("counters", key)?.n ?? 0) + 1;
  tx.put("counters", { id: key, n });
  return n;
}

/** Short stable ids such as "party_14". */
export const newId = (tx: T, prefix: string): string => `${prefix}_${bump(tx, prefix)}`;

/** Document numbers such as "DPR/26-27/00041", separate per entity and financial year. */
export function nextNumber(tx: T, ctx: Ctx, docType: string, entityId: string, date: Day): string {
  const s = tx.by("series", "docType", docType).find((x) => x.tenantId === ctx.tenantId);
  rule(s, `No numbering series is set up for ${docType}.`);
  const fy = fyOf(date);
  const key = `${entityId}|${fy}`;
  const n = s.next[key] ?? 1;
  tx.update("series", s.id, { next: { ...s.next, [key]: n + 1 } });
  return `${s.prefix}/${fy}/${String(n).padStart(s.width, "0")}`;
}

/** Orders, purchase papers and stock papers share one sequence across the group, so a number means one document. */
export const groupNumber = (tx: T, ctx: Ctx, docType: string, date: Day): string => nextNumber(tx, ctx, docType, "group", date);

export function checkPeriod(tx: T, entityId: string, date: Day): void {
  const locked = tx.by("periodLocks", "entityMonth", `${entityId}|${date.slice(0, 7)}`).length > 0;
  rule(!locked, `${fmtMonth(date)} is locked for ${tx.get("entities", entityId)?.name ?? "this company"}.`, "date");
}

export function notify(tx: T, ctx: Ctx, n: Pick<Notice, "roleId" | "tone" | "title" | "body" | "href" | "approvalId">): void {
  tx.insert("notices", { ...n, id: newId(tx, "ntc"), tenantId: ctx.tenantId, at: ctx.now, readBy: [] });
}

export const tenantRows = <X extends { tenantId: string }>(rows: X[], tenantId: string): X[] => rows.filter((r) => r.tenantId === tenantId);

/** An approved, open trading partner of the right kind. */
export function requireParty(r: R, ctx: Ctx, partyId: string, kinds: PartyKind[], field = "partyId"): Party {
  const p = r.get("parties", partyId);
  rule(p && p.tenantId === ctx.tenantId, "Choose a party.", field);
  rule(p.kinds.some((k) => kinds.includes(k)), `${p.name} is not set up as ${kinds.map((k) => (k === "agent" ? "an agent" : k === "jobworker" ? "a job worker" : `a ${k}`)).join(" or ")}.`, field);
  rule(p.status !== "pending", `${p.name} is still waiting for approval.`, field);
  rule(p.active && p.status === "approved", `${p.name} is blocked.`, field);
  return p;
}
/** Documents may not be dated ahead of the demo clock. */
export const notFuture = (date: Day, ctx: Ctx): void => rule(date <= ctx.today, "The date is in the future.", "date");

/* ---------- shared field schemas ---------- */
export const zDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a date.");
export const zInt = z.number("Enter a number.").int("Enter a whole number.");
export const zPos = zInt.positive("Enter an amount above zero.");
export const zNonNeg = zInt.min(0, "Cannot be negative.");
export const zText = (label: string) => z.string().trim().min(1, `Enter ${label}.`);
