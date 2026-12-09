/**
 * Exact numbers. Money is whole paise; quantities are whole thousandths (kg -> g, m -> mm).
 * Nothing in the domain layer multiplies floats and stores the result.
 */
export type Paise = number;
export type Milli = number;
/** Hundredths of a percent: 8640 = 86.40%. */
export type BasisPoints = number;

export const MILLI = 1000;

export const rupees = (r: number): Paise => Math.round(r * 100);
export const milli = (q: number): Milli => Math.round(q * MILLI);
export const fromMilli = (q: Milli): number => q / MILLI;
export const fromPaise = (p: Paise): number => p / 100;

export function assertInt(n: number, what: string): void {
  if (!Number.isSafeInteger(n)) throw new Error(`${what} must be a whole number, got ${n}`);
}

/** a * b / c, rounded half away from zero, exact for any safe integers. */
export function mulDiv(a: number, b: number, c: number): number {
  assertInt(a, "a");
  assertInt(b, "b");
  assertInt(c, "c");
  if (c === 0) throw new Error("mulDiv by zero");
  const product = BigInt(a) * BigInt(b);
  const divisor = BigInt(c);
  const negative = product < 0n !== divisor < 0n;
  const p = product < 0n ? -product : product;
  const d = divisor < 0n ? -divisor : divisor;
  const q = (p * 2n + d) / (d * 2n);
  const out = Number(negative ? -q : q);
  return out === 0 ? 0 : out;
}

/** Amount for a quantity (thousandths) at a rate (paise per whole unit). */
export const amount = (qty: Milli, rate: Paise): Paise => mulDiv(qty, rate, MILLI);
export const percentOf = (value: number, bp: BasisPoints): number => mulDiv(value, bp, 10_000);
/** part / whole as basis points; 0 when the whole is 0. */
export const ratioBp = (part: number, whole: number): BasisPoints => (whole === 0 ? 0 : mulDiv(part, 10_000, whole));

/** Splits a total across weights so the parts add up exactly (largest remainder). */
export function allocate(total: number, weights: number[]): number[] {
  assertInt(total, "total");
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum <= 0) return weights.map((_, i) => (i === 0 ? total : 0));
  const raw = weights.map((w) => (total * w) / sum);
  const out = raw.map((r) => Math.trunc(r));
  let left = total - out.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => ({ i, frac: Math.abs(r - Math.trunc(r)) })).sort((a, b) => b.frac - a.frac || a.i - b.i);
  const step = left < 0 ? -1 : 1;
  for (let k = 0; left !== 0; k = (k + 1) % order.length, left -= step) {
    const slot = order[k]!.i;
    out[slot] = (out[slot] ?? 0) + step;
  }
  return out;
}

const INR = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const INR0 = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });

export const fmtMoney = (p: Paise): string => `${p < 0 ? "−" : ""}₹${INR.format(Math.abs(p) / 100)}`;
export const fmtMoney0 = (p: Paise): string => `${p < 0 ? "−" : ""}₹${INR0.format(Math.abs(p) / 100)}`;

/** ₹1.24 Cr, ₹45.6 L, ₹8,400. */
export function fmtMoneyShort(p: Paise): string {
  const r = Math.abs(p) / 100;
  const sign = p < 0 ? "−" : "";
  if (r >= 1e7) return `${sign}₹${(r / 1e7).toFixed(2)} Cr`;
  if (r >= 1e5) return `${sign}₹${(r / 1e5).toFixed(1)} L`;
  return `${sign}₹${INR0.format(r)}`;
}

export function fmtQty(q: Milli, dp = 0): string {
  return new Intl.NumberFormat("en-IN", { minimumFractionDigits: dp, maximumFractionDigits: dp }).format(q / MILLI);
}

/** Things that are counted, not weighed or measured. */
const WHOLE = new Set(["pcs", "cone", "doz", "set", "box"]);
export const isCounted = (uom: string | undefined): boolean => WHOLE.has(uom ?? "");
/** Rounds a need up to whole units when the goods are counted: nobody buys part of a label. */
export const wholeUp = (q: Milli, uom: string | undefined): Milli => (isCounted(uom) ? Math.ceil(q / MILLI) * MILLI : q);
/** Quantity to the precision its unit deserves: whole pieces, two places for weights and lengths. */
export const fmtQ = (q: Milli, uom: string | undefined): string => fmtQty(q, WHOLE.has(uom ?? "") && q % MILLI === 0 ? 0 : 2);
/** The same with the unit after it. */
export const fmtQu = (q: Milli, uom: string | undefined): string => `${fmtQ(q, uom)} ${uom ?? ""}`.trim();

export const fmtPct = (bp: BasisPoints, dp = 1): string => `${(bp / 100).toFixed(dp)}%`;
export const fmtInt = (n: number): string => INR0.format(n);

const UNIT_WORD: Record<string, string> = { kg: "a kg", m: "a metre", pcs: "a piece", cone: "a cone", doz: "a dozen", set: "a set", box: "a box", l: "a litre", ltr: "a litre", g: "a gram", min: "a minute" };
/** "a kg", "a metre", "a piece": how a rate per unit reads in a sentence. */
export const perUnit = (uom?: string): string => (uom ? (UNIT_WORD[uom] ?? `a ${uom}`) : "a unit");
