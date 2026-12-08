/**
 * Textile arithmetic. Display calculations only: these return ordinary numbers and
 * are never posted to a ledger without being rounded into paise or thousandths first.
 */

/** 840 yd/lb in tex terms: 453.59237 g over 840 x 0.9144 m, per 1000 m. */
export const TEX_PER_NE = 453_592.37 / (840 * 0.9144);
const INCH_M = 0.0254;

export const neToTex = (ne: number): number => TEX_PER_NE / ne;
export const texToNe = (tex: number): number => TEX_PER_NE / tex;
export const neToNm = (ne: number): number => 1000 / neToTex(ne);
export const neToDenier = (ne: number): number => neToTex(ne) * 9;
/** Resultant count of a plied yarn: 2/40 -> 20. */
export const resultantNe = (ne: number, ply: number): number => ne / ply;

export interface WovenSpec {
  warpNe: number;
  weftNe: number;
  epi: number;
  ppi: number;
  /** Grey width in inches. */
  widthIn: number;
  /** Crimp as a percentage, e.g. 6 for 6%. */
  warpCrimp: number;
  weftCrimp: number;
}

/** Grams of warp yarn in one running metre of cloth. */
export const warpGramsPerMetre = (s: WovenSpec): number => (s.epi * s.widthIn * (1 + s.warpCrimp / 100) * neToTex(s.warpNe)) / 1000;

/** Grams of weft yarn in one running metre of cloth. */
export const weftGramsPerMetre = (s: WovenSpec): number =>
  ((s.ppi / INCH_M) * (s.widthIn * INCH_M) * (1 + s.weftCrimp / 100) * neToTex(s.weftNe)) / 1000;

export const wovenGramsPerMetre = (s: WovenSpec): number => warpGramsPerMetre(s) + weftGramsPerMetre(s);
export const wovenGsm = (s: WovenSpec): number => wovenGramsPerMetre(s) / (s.widthIn * INCH_M);

/** Peirce cover factor: warp + weft - product/28. 28 is full cover. */
export function coverFactor(s: WovenSpec): number {
  const kw = s.epi / Math.sqrt(s.warpNe);
  const kf = s.ppi / Math.sqrt(s.weftNe);
  return kw + kf - (kw * kf) / 28;
}

/** Metres an ideal loom weaves in an hour, times efficiency (percent). */
export const loomMetresPerHour = (rpm: number, ppi: number, effPct: number): number => ((rpm * 60) / (ppi / INCH_M)) * (effPct / 100);

/** Knit tightness factor: square root of tex over loop length in cm. */
export const tightnessFactor = (ne: number, loopMm: number): number => Math.sqrt(neToTex(ne)) / (loopMm / 10);

/** Grams per running metre of knit or finished cloth. */
export const gramsPerMetre = (gsm: number, widthCm: number): number => (gsm * widthCm) / 100;

/** Grams per spindle per shift at a given spindle speed, twist and efficiency. */
export function ringGramsPerSpindle(ne: number, rpm: number, tpi: number, hours: number, effPct: number): number {
  const inches = (rpm / tpi) * 60 * hours * (effPct / 100);
  return (inches * INCH_M * neToTex(ne)) / 1000;
}

/** Kilograms in a sheet of yarns: a warp set, a beam. */
export const yarnKg = (ends: number, metres: number, ne: number): number => (ends * metres * neToTex(ne)) / 1e6;
/** Metres of warp one kilogram holds, for a number of ends. */
export const metresPerKg = (ends: number, ne: number): number => 1e6 / (ends * neToTex(ne));
/** Cloth from a length of warp: the crimp is taken up in weaving. */
export const clothFromWarp = (warpMetres: number, warpCrimp: number): number => warpMetres / (1 + warpCrimp / 100);
/** Cloth woven by a number of picks. */
export const picksToMetres = (picks: number, ppi: number): number => picks / (ppi / INCH_M);
/** Picks a loom makes in a shift. */
export const loomPicks = (rpm: number, minutes: number, effPct: number): number => rpm * minutes * (effPct / 100);

/** Needles in a circular machine: the circumference in inches times the gauge. */
export const needleCount = (diaIn: number, gauge: number): number => Math.round((Math.PI * diaIn * gauge) / 2) * 2;
/** Kilograms an hour from a circular machine: each feeder lays one loop on each needle every turn. */
export const knitKgPerHour = (rpm: number, feeders: number, needles: number, loopMm: number, ne: number, effPct: number): number => (rpm * 60 * feeders * needles * (loopMm / 1000) * neToTex(ne) * (effPct / 100)) / 1e6;
/** Running metres in a roll of open-width cloth. */
export const rollMetres = (kg: number, gsm: number, widthIn: number): number => (kg * 1000) / (gsm * widthIn * INCH_M);

/** Four-point system: points for one fault by its length. Up to 3 in: 1, 6 in: 2, 9 in: 3, longer: 4. */
export const faultPoints = (sizeMm: number): number => (sizeMm <= 76.2 ? 1 : sizeMm <= 152.4 ? 2 : sizeMm <= 228.6 ? 3 : 4);
/** Four-point system: points counted in a roll. No yard can carry more than four. */
export function cappedPoints(faults: { at: number; points: number }[]): number {
  const yards = new Map<number, number>();
  for (const f of faults) {
    const y = Math.floor(f.at / 0.9144 + 1e-9);
    yards.set(y, Math.min(4, (yards.get(y) ?? 0) + f.points));
  }
  return [...yards.values()].reduce((a, b) => a + b, 0);
}

/** Average weighted by quantity. */
export const weightedMean = (rows: { v: number; w: number }[]): number => {
  const w = rows.reduce((a, x) => a + x.w, 0);
  return w === 0 ? 0 : rows.reduce((a, x) => a + x.v * x.w, 0) / w;
};
/** Spread as a percentage of the average (sample standard deviation). */
export function cvPct(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = xs.reduce((a, b) => a + b, 0) / xs.length;
  if (m === 0) return 0;
  return (Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1)) / m) * 100;
}

/** Four-point system: penalty points per 100 square yards. */
export const fourPointScore = (points: number, metres: number, widthIn: number): number => {
  const yards = metres / 0.9144;
  return (points * 3600) / (yards * widthIn);
};

/** CIE76 colour difference; inputs are plain L*a*b* numbers. */
export const deltaE76 = (a: [number, number, number], b: [number, number, number]): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** How a measured colour looks on screen: CIE L*a*b* (D65, 2°) to sRGB. Colours a screen cannot show are clipped. */
export function labToHex([L, a, b]: [number, number, number]): string {
  const fy = (L + 16) / 116;
  const f = (t: number): number => (t > 6 / 29 ? t ** 3 : 3 * (6 / 29) ** 2 * (t - 4 / 29));
  const x = 0.95047 * f(fy + a / 500);
  const y = f(fy);
  const z = 1.08883 * f(fy - b / 200);
  const rgb = [3.2404542 * x - 1.5371385 * y - 0.4985314 * z, -0.969266 * x + 1.8760108 * y + 0.041556 * z, 0.0556434 * x - 0.2040259 * y + 1.0572252 * z];
  return `#${rgb
    .map((c) => {
      const v = c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
      return Math.round(Math.min(1, Math.max(0, v)) * 255)
        .toString(16)
        .padStart(2, "0");
    })
    .join("")}`;
}
