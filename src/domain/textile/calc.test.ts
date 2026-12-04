import { describe, expect, it } from "vitest";
import {
  coverFactor,
  deltaE76,
  fourPointScore,
  gramsPerMetre,
  labToHex,
  loomMetresPerHour,
  neToDenier,
  neToNm,
  neToTex,
  resultantNe,
  ringGramsPerSpindle,
  texToNe,
  tightnessFactor,
  warpGramsPerMetre,
  weftGramsPerMetre,
  wovenGsm,
  type WovenSpec,
} from "./calc";

/** Every expected figure is worked by hand from the definition in the comment beside it. */
describe("yarn counts", () => {
  it("uses the standard constants", () => {
    expect(neToTex(1)).toBeCloseTo(590.54, 2); // published Ne/tex constant
    expect(neToNm(1)).toBeCloseTo(1.6934, 3); // published Ne/Nm constant
    expect(neToDenier(1)).toBeCloseTo(5314.9, 1); // published Ne/denier constant
  });
  it("round-trips", () => {
    expect(texToNe(neToTex(40))).toBeCloseTo(40, 9);
    expect(resultantNe(40, 2)).toBe(20);
  });
});

const poplin: WovenSpec = { warpNe: 40, weftNe: 40, epi: 132, ppi: 72, widthIn: 63, warpCrimp: 8, weftCrimp: 5 };

describe("woven fabric", () => {
  it("weighs warp and weft", () => {
    // 132 x 63 ends x 1.08 x 14.7635 tex / 1000 = 132.60 g
    expect(warpGramsPerMetre(poplin)).toBeCloseTo(132.6, 1);
    // 72/0.0254 picks x 1.6002 m x 1.05 x 14.7635 / 1000 = 70.32 g
    expect(weftGramsPerMetre(poplin)).toBeCloseTo(70.32, 1);
  });
  it("gives GSM as weight over width", () => {
    expect(wovenGsm(poplin)).toBeCloseTo((132.6 + 70.32) / 1.6002, 0); // 126.8
  });
  it("gives cover", () => {
    // Kw 20.871, Kf 11.384, product/28 = 8.486 -> 23.77
    expect(coverFactor(poplin)).toBeCloseTo(23.77, 1);
  });
  it("gives loom output", () => {
    // 800 x 60 / 2834.65 picks per metre x 0.9 = 15.24 m/h
    expect(loomMetresPerHour(800, 72, 90)).toBeCloseTo(15.24, 2);
  });
});

describe("knits, spinning, inspection, colour", () => {
  it("tightness factor", () => {
    expect(tightnessFactor(30, 2.8)).toBeCloseTo(Math.sqrt(590.54 / 30) / 0.28, 2); // 15.85
  });
  it("grams per metre", () => {
    expect(gramsPerMetre(160, 180)).toBe(288);
  });
  it("ring frame output", () => {
    // 18000/26 x 60 x 8 x 0.95 in x 0.0254 x 14.7635/1000 = 118.4 g
    expect(ringGramsPerSpindle(40, 18000, 26, 8, 95)).toBeCloseTo(118.4, 1);
  });
  it("four point score", () => {
    // 24 points on 100 yd of 60 in: 24 x 3600 / (100 x 60) = 14.4
    expect(fourPointScore(24, 91.44, 60)).toBeCloseTo(14.4, 6);
  });
  it("delta E", () => {
    expect(deltaE76([50, 0, 0], [53, 4, 0])).toBe(5);
  });
  it("shows measured colours on screen (D65 white, black and the sRGB primaries)", () => {
    expect(labToHex([100, 0, 0])).toBe("#ffffff");
    expect(labToHex([0, 0, 0])).toBe("#000000");
    expect(labToHex([53.24, 80.09, 67.2])).toBe("#ff0000");
    expect(labToHex([32.3, 79.19, -107.86])).toBe("#0000ff");
  });
});
