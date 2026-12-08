import { assertInt, type Paise } from "@/engine/num";
import { monthOf, type Day } from "@/engine/dates";
import type { Account, AccountType, ItemKind, VoucherType } from "../schema";
import { must, checkPeriod, newId, nextNumber, rule, type Ctx, type R, type T } from "../core";

export interface PostLine {
  /** Posting key ("inv.yarn") or an account id. */
  account: string;
  partyId?: string;
  dr?: Paise;
  cr?: Paise;
  note?: string;
}

/** Which inventory account each kind of item sits in. */
export const INVENTORY_KEY: Record<ItemKind, string> = {
  cotton: "inv.cotton",
  mixing: "inv.wip",
  yarn: "inv.yarn",
  grey: "inv.grey",
  finished: "inv.finished",
  garment: "inv.garment",
  dye: "inv.dyes",
  chemical: "inv.dyes",
  trim: "inv.trims",
  packing: "inv.trims",
  spare: "inv.spares",
  fuel: "inv.spares",
  waste: "inv.waste",
};

export function accountByKey(r: R, tenantId: string, key: string): Account {
  const a = r.by("accounts", "key", `${tenantId}|${key}`)[0];
  rule(a, `No account is mapped to "${key}".`);
  return a;
}

export interface VoucherPost {
  entityId: string;
  unitId?: string;
  type: VoucherType;
  date: Day;
  narration: string;
  refType?: string;
  refId?: string;
  lines: PostLine[];
}

/** Posts a balanced voucher. Throws if debits and credits differ by even one paisa. */
export function postVoucher(tx: T, ctx: Ctx, v: VoucherPost): string {
  checkPeriod(tx, v.entityId, v.date);
  let dr = 0;
  let cr = 0;
  const lines = v.lines
    .filter((l) => (l.dr ?? 0) !== 0 || (l.cr ?? 0) !== 0)
    .map((l) => {
      const d = l.dr ?? 0;
      const c = l.cr ?? 0;
      assertInt(d, "debit");
      assertInt(c, "credit");
      rule(d >= 0 && c >= 0 && !(d > 0 && c > 0), "Each line is either a debit or a credit, never negative.");
      dr += d;
      cr += c;
      const account = tx.get("accounts", l.account) ?? accountByKey(tx, ctx.tenantId, l.account);
      rule(account.active, `${account.name} is closed for posting.`);
      return { accountId: account.id, partyId: l.partyId ?? "", dr: d, cr: c, note: l.note ?? "" };
    });
  rule(lines.length >= 2, "A voucher needs at least two lines.");
  rule(dr === cr, `The voucher does not balance: debit ${dr / 100}, credit ${cr / 100}.`);
  const id = newId(tx, "v");
  tx.insert("vouchers", {
    id,
    tenantId: ctx.tenantId,
    entityId: v.entityId,
    unitId: v.unitId ?? "",
    type: v.type,
    number: nextNumber(tx, ctx, "voucher", v.entityId, v.date),
    date: v.date,
    narration: v.narration,
    refType: v.refType ?? "",
    refId: v.refId ?? "",
    lines,
    total: dr,
  });
  const month = monthOf(v.date);
  for (const l of lines) {
    const bid = `ab|${v.entityId}|${l.accountId}|${month}`;
    const b = tx.get("accountBals", bid) ?? {
      id: bid,
      tenantId: ctx.tenantId,
      entityId: v.entityId,
      accountId: l.accountId,
      month,
      dr: 0,
      cr: 0,
    };
    tx.put("accountBals", { ...b, dr: b.dr + l.dr, cr: b.cr + l.cr });
  }
  return id;
}

/** Debit-positive balance of an account up to the end of a month (all entities unless one is given). */
export function balance(r: R, accountId: string, opts: { entityId?: string; upTo?: string } = {}): Paise {
  let n = 0;
  for (const b of r.by("accountBals", "account", accountId)) {
    if (opts.entityId && b.entityId !== opts.entityId) continue;
    if (opts.upTo && b.month > opts.upTo) continue;
    n += b.dr - b.cr;
  }
  return n;
}

const DEBIT_NORMAL: Record<AccountType, boolean> = { asset: true, expense: true, liability: false, equity: false, income: false };
/** Balance signed the way the account type reads naturally. */
export const natural = (a: Account, debitBalance: Paise): Paise => (DEBIT_NORMAL[a.type] ? debitBalance : -debitBalance);

export function trialBalance(r: R, tenantId: string, entityId?: string): { account: Account; dr: Paise; cr: Paise }[] {
  return r
    .all("accounts")
    .filter((a) => a.tenantId === tenantId)
    .map((account) => {
      const b = balance(r, account.id, { entityId });
      return { account, dr: Math.max(b, 0), cr: Math.max(-b, 0) };
    })
    .filter((x) => x.dr !== 0 || x.cr !== 0);
}

/** Rebuilds balances from vouchers. Used by tests and the health check. */
export function recomputeGl(r: R): Map<string, { dr: Paise; cr: Paise }> {
  const m = new Map<string, { dr: Paise; cr: Paise }>();
  for (const v of r.all("vouchers")) {
    for (const l of v.lines) {
      must(r, "accounts", l.accountId);
      const id = `ab|${v.entityId}|${l.accountId}|${monthOf(v.date)}`;
      const b = m.get(id) ?? { dr: 0, cr: 0 };
      b.dr += l.dr;
      b.cr += l.cr;
      m.set(id, b);
    }
  }
  return m;
}
