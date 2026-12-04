import { fmtMoney, mulDiv, type Milli, type Paise } from "@/engine/num";
import { rule, type R, type T } from "./core";
import type { Currency, Minor } from "./schema";

/** A document amount in rupees. `fx` is paise for one whole unit of the document's currency. */
export const toInr = (minor: Minor, fx: Paise): Paise => mulDiv(minor, fx, 100);
/** Rupees expressed in another currency, for showing a cost beside a foreign price. */
export const fromInr = (paise: Paise, fx: Paise): Minor => (fx === 0 ? 0 : mulDiv(paise, 100, fx));
/** Quantity (thousandths) times a rate per whole unit. */
export const lineAmount = (qty: Milli, rate: Minor): Minor => mulDiv(qty, rate, 1000);

const FOREIGN = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const FOREIGN0 = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
export function fmtCur(minor: Minor, code: string): string {
  if (code === "INR") return fmtMoney(minor);
  return `${minor < 0 ? "−" : ""}${code} ${FOREIGN.format(Math.abs(minor) / 100)}`;
}
export function fmtCurShort(minor: Minor, code: string): string {
  const n = Math.abs(minor) / 100;
  const sign = minor < 0 ? "−" : "";
  if (code === "INR") return n >= 1e7 ? `${sign}₹${(n / 1e7).toFixed(2)} Cr` : n >= 1e5 ? `${sign}₹${(n / 1e5).toFixed(1)} L` : `${sign}₹${FOREIGN0.format(n)}`;
  return n >= 1e6 ? `${sign}${code} ${(n / 1e6).toFixed(2)} M` : n >= 1e4 ? `${sign}${code} ${(n / 1e3).toFixed(1)}k` : `${sign}${code} ${FOREIGN0.format(n)}`;
}

export function currencyOf(r: R, tenantId: string, code: string): Currency | undefined {
  return r.all("currencies").find((c) => c.tenantId === tenantId && c.code === code);
}
/** The rate to lock into a document. Rupees are always one for one. */
export function fxFor(tx: T, tenantId: string, code: string): Paise {
  if (code === "INR") return 100;
  const c = currencyOf(tx, tenantId, code);
  rule(c && c.active && c.rate > 0, `Set a rate for ${code} under Masters, Currencies first.`, "currency");
  return c.rate;
}
