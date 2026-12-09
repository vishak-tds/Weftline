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

/**
 * CMC l:c colour difference (1984), the one textile shade passing uses (ISO 105-J03 works from it).
 * `std` is the standard, `bat` the batch; l = 2, c = 1 for acceptability.
 */
export function deltaECmc(std: [number, number, number], bat: [number, number, number], l = 2, c = 1): number {
  const [L1, a1, b1] = std;
  const [L2, a2, b2] = bat;
  const C1 = Math.hypot(a1, b1);
  const C2 = Math.hypot(a2, b2);
  const dL = L1 - L2;
  const dC = C1 - C2;
  const dH2 = Math.max(0, (a1 - a2) ** 2 + (b1 - b2) ** 2 - dC ** 2);
  const SL = L1 < 16 ? 0.511 : (0.040975 * L1) / (1 + 0.01765 * L1);
  const SC = (0.0638 * C1) / (1 + 0.0131 * C1) + 0.638;
  const H1 = ((Math.atan2(b1, a1) * 180) / Math.PI + 360) % 360;
  const rad = (d: number): number => (d * Math.PI) / 180;
  const T = H1 >= 164 && H1 <= 345 ? 0.56 + Math.abs(0.2 * Math.cos(rad(H1 + 168))) : 0.36 + Math.abs(0.4 * Math.cos(rad(H1 + 35)));
  const F = Math.sqrt(C1 ** 4 / (C1 ** 4 + 1900));
  const SH = SC * (F * T + 1 - F);
  return Math.sqrt((dL / (l * SL)) ** 2 + (dC / (c * SC)) ** 2 + dH2 / SH ** 2);
}
/** Which way a batch is off its standard, in words a dyer uses. */
export function shadeWords(std: [number, number, number], bat: [number, number, number]): string[] {
  const out: string[] = [];
  const dL = bat[0] - std[0];
  const C1 = Math.hypot(std[1], std[2]);
  const C2 = Math.hypot(bat[1], bat[2]);
  if (Math.abs(dL) >= 0.3) out.push(dL > 0 ? "lighter" : "darker");
  if (Math.abs(C2 - C1) >= 0.3) out.push(C2 > C1 ? "brighter" : "duller");
  const da = bat[1] - std[1];
  const db = bat[2] - std[2];
  if (Math.abs(da) >= 0.3) out.push(da > 0 ? "redder" : "greener");
  if (Math.abs(db) >= 0.3) out.push(db > 0 ? "yellower" : "bluer");
  return out.length ? out : ["on shade"];
}
/**
 * Shade band in the 5-5-5 way: lightness, red-green and yellow-blue each put in steps from the standard,
 * 5 being on it. Rolls with the same band can be cut into one garment.
 */
export function shadeBand(std: [number, number, number], bat: [number, number, number], step = 0.4): string {
  const digit = (d: number): number => Math.min(9, Math.max(1, 5 + Math.round(d / step)));
  return `${digit(bat[0] - std[0])}-${digit(bat[1] - std[1])}-${digit(bat[2] - std[2])}`;
}
