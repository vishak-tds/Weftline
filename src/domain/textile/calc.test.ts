import { describe, expect, it } from "vitest";
import {
  cappedPoints,
  clothFromWarp,
  coverFactor,
  cvPct,
  deltaE76,
  deltaECmc,
  faultPoints,
  fourPointScore,
  gramsPerMetre,
  knitKgPerHour,
  labToHex,
  shadeBand,
  loomMetresPerHour,
  loomPicks,
  metresPerKg,
  needleCount,
  neToDenier,
  neToNm,
  neToTex,
  picksToMetres,
  resultantNe,
  ringGramsPerSpindle,
  rollMetres,
  texToNe,
  tightnessFactor,
  warpGramsPerMetre,
  weftGramsPerMetre,
  weightedMean,
  wovenGsm,
  yarnKg,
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
  // Expected values are worked by hand from the CMC(l:c) equations (Clarke, McDonald and Rigg, 1984).
  it("CMC 2:1, lightness only", () => {
    // SL = 0.040975 x 50 / (1 + 0.01765 x 50) = 1.08831; dE = 1 / (2 x SL)
    expect(deltaECmc([50, 0, 0], [51, 0, 0])).toBeCloseTo(0.459426, 6);
    // 1:1 counts lightness twice as hard
    expect(deltaECmc([50, 0, 0], [51, 0, 0], 1, 1)).toBeCloseTo(0.918853, 6);
    // Below L 16 the lightness weight is fixed at 0.511
    expect(deltaECmc([10, 0, 0], [11, 0, 0])).toBeCloseTo(0.978474, 6);
  });
  it("CMC 2:1, chroma and hue", () => {
    // A grey standard: SC = 0.638 and F = 0, so one unit of chroma is 1 / 0.638
    expect(deltaECmc([50, 0, 0], [50, 1, 0])).toBeCloseTo(1.567398, 6);
    // Hue 180 is in the 164-345 band: T = 0.56 + |0.2 cos 348| = 0.75563; SC = 1.64909; F = 0.99411; SH = 1.24848.
    // Turning the hue 2 degrees at chroma 20 is a hue difference of 0.69810.
    expect(deltaECmc([50, -20, 0], [50, -20 * Math.cos(Math.PI / 90), 20 * Math.sin(Math.PI / 90)])).toBeCloseTo(0.559159, 5);
    expect(deltaECmc([62, 18, -30], [62, 18, -30])).toBe(0);
    // Weighted on the standard, so the order matters
    expect(deltaECmc([40, 30, 10], [42, 20, 5])).not.toBeCloseTo(deltaECmc([42, 20, 5], [40, 30, 10]), 3);
  });
  it("shade bands, 5-5-5 on the standard", () => {
    expect(shadeBand([50, 10, -20], [50, 10, -20])).toBe("5-5-5");
    expect(shadeBand([50, 0, 0], [50.8, 0.4, -0.4])).toBe("7-6-4");
    expect(shadeBand([50, 0, 0], [50.1, -0.1, 0.15])).toBe("5-5-5");
    expect(shadeBand([50, 0, 0], [55, -5, 0])).toBe("9-1-5");
  });
  it("shows measured colours on screen (D65 white, black and the sRGB primaries)", () => {
    expect(labToHex([100, 0, 0])).toBe("#ffffff");
    expect(labToHex([0, 0, 0])).toBe("#000000");
    expect(labToHex([53.24, 80.09, 67.2])).toBe("#ff0000");
    expect(labToHex([32.3, 79.19, -107.86])).toBe("#0000ff");
  });
});

describe("warps, looms and knitting machines", () => {
  it("weighs a warp set", () => {
    // 8,316 ends x 1,500 m x 14.7635 tex / 1e6 = 184.16 kg
    expect(yarnKg(8316, 1500, 40)).toBeCloseTo(184.16, 2);
    expect(metresPerKg(8316, 40) * 184.16).toBeCloseTo(1500, 0);
  });
  it("loses the crimp", () => {
    expect(clothFromWarp(1620, 8)).toBeCloseTo(1500, 9); // 1620 / 1.08
  });
  it("turns picks into cloth", () => {
    // 850 rpm x 480 min x 90% = 367,200 picks; at 72 per inch, 2,834.65 per metre = 129.54 m
    expect(loomPicks(850, 480, 90)).toBeCloseTo(367_200, 6);
    expect(picksToMetres(367_200, 72)).toBeCloseTo(129.54, 2);
  });
  it("counts needles", () => {
    expect(needleCount(30, 28)).toBe(2638); // pi x 30 x 28 = 2,638.9, rounded to a pair
  });
  it("gives knitting output", () => {
    // 26 rpm x 60 x 96 feeders x 2,638 needles x 2.8 mm = 1,106,174 m; x 19.685 tex / 1e6 = 21.775 kg at 100%
    expect(knitKgPerHour(26, 96, 2638, 2.8, 30, 100)).toBeCloseTo(21.77, 1);
    // The published form (Spencer): l x pi x D x G x F x rpm x 60 / (10 x 2.54 x 36 x 840 x Ne x 2.2046)
    const spencer = (2.8 * 2638 * 96 * 26 * 60) / (10 * 2.54 * 36 * 840 * 30 * 2.2046);
    expect(knitKgPerHour(26, 96, 2638, 2.8, 30, 100)).toBeCloseTo(spencer, 1);
  });
  it("gives the length of a roll", () => {
    // 22 kg at 160 g/m2 and 72 in (1.8288 m): 22,000 / 292.6 = 75.19 m
    expect(rollMetres(22, 160, 72)).toBeCloseTo(75.19, 2);
  });
});

/** Four-point rules as published by Cotton Incorporated (cottoninc.com, "defect classifications") after ASTM D5430. */
describe("four-point inspection", () => {
  it("gives points by length", () => {
    expect([76.2, 76.3, 152.4, 152.5, 228.6, 228.7].map(faultPoints)).toEqual([1, 2, 2, 3, 3, 4]);
  });
  it("never gives a yard more than four", () => {
    expect(cappedPoints([{ at: 10.2, points: 3 }, { at: 10.4, points: 3 }, { at: 20, points: 2 }])).toBe(6);
  });
  it("agrees with a published example", () => {
    // 30 points on 135 yd of 58 in cloth: 30 x 36 x 100 / (135 x 58) = 13.79
    expect(fourPointScore(30, 135 * 0.9144, 58)).toBeCloseTo(13.79, 2);
  });
});

describe("averages", () => {
  it("weights by quantity", () => {
    expect(weightedMean([{ v: 4, w: 100 }, { v: 5, w: 300 }])).toBe(4.75);
    expect(weightedMean([])).toBe(0);
  });
  it("measures spread", () => {
    // mean 5, squared differences 9+1+1+1+0+0+4+16 = 32, over 7, root 2.138, /5 = 42.76%
    expect(cvPct([2, 4, 4, 4, 5, 5, 7, 9])).toBeCloseTo(42.76, 2);
    expect(cvPct([4])).toBe(0);
  });
});
