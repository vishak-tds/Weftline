import { describe, expect, it } from "vitest";
import { allocate, amount, fmtMoney, fmtMoneyShort, milli, mulDiv, percentOf, ratioBp, rupees } from "./num";

describe("exact numbers", () => {
  it("rounds half away from zero, both signs", () => {
    expect(mulDiv(5, 1, 2)).toBe(3);
    expect(mulDiv(-5, 1, 2)).toBe(-3);
    expect(mulDiv(1, 1, 3)).toBe(0);
    expect(Object.is(mulDiv(-1, 1, 3), 0)).toBe(true);
  });
  it("stays exact past the float limit", () => {
    expect(mulDiv(9_007_199_254_740_991, 1_000, 1_000)).toBe(9_007_199_254_740_991);
  });
  it("prices quantities", () => {
    expect(amount(milli(12.345), rupees(289.5))).toBe(357388);
    expect(percentOf(100_05, 500)).toBe(500);
    expect(ratioBp(1, 0)).toBe(0);
  });
  it("allocates without losing a paisa", () => {
    expect(allocate(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(allocate(-100, [1, 1, 1]).reduce((a, b) => a + b, 0)).toBe(-100);
    expect(allocate(7, [0, 0])).toEqual([7, 0]);
  });
  it("formats Indian grouping", () => {
    expect(fmtMoney(123456789)).toBe("₹12,34,567.89");
    expect(fmtMoneyShort(rupees(12_400_000))).toBe("₹1.24 Cr");
    expect(fmtMoneyShort(-rupees(4_560_000))).toBe("−₹45.6 L");
  });
});
