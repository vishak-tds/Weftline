import type { Weave } from "../schema";

/** Weave arithmetic. A design is a threading, a peg plan and two colour orders; everything else is worked out. */
export const MAX_SHAFTS = 24;
export const MAX_REPEAT = 200;

/** True where the warp end is on top: [pick][end]. */
export function drawdown(w: Weave): boolean[][] {
  return w.peg.map((row) => w.threading.map((s) => row[s] === "1"));
}

export interface Floats {
  /** Longest run of one thread passing over the others, on either face. */
  warp: number;
  weft: number;
}
/** Longest run of equal values in a ring. A ring of one value never interlaces: Infinity. */
function longestRun(ring: boolean[]): number {
  const n = ring.length;
  const start = ring.findIndex((v, i) => v !== ring[(i + n - 1) % n]);
  if (start < 0) return Infinity;
  let best = 0;
  let run = 0;
  for (let k = 0; k < n; k++) {
    run = k > 0 && ring[(start + k) % n] === ring[(start + k - 1) % n] ? run + 1 : 1;
    best = Math.max(best, run);
  }
  return best;
}
export function floats(w: Weave): Floats {
  const d = drawdown(w);
  const warp = w.threading.map((_, e) => longestRun(d.map((row) => row[e]!)));
  const weft = d.map((row) => longestRun(row));
  return { warp: Math.max(0, ...warp), weft: Math.max(0, ...weft) };
}

/** Share of the surface showing warp, 0 to 1. Half is a balanced face. */
export function warpFace(w: Weave): number {
  const d = drawdown(w);
  const total = d.length * w.threading.length;
  return total === 0 ? 0 : d.reduce((a, row) => a + row.filter(Boolean).length, 0) / total;
}
/** Crossings per thread in the repeat, against plain weave. 1 is as firm as plain, lower is looser. */
export function firmness(w: Weave): number {
  const d = drawdown(w);
  const picks = d.length;
  const ends = w.threading.length;
  if (picks < 2 || ends < 2) return 0;
  let crossings = 0;
  for (let p = 0; p < picks; p++) for (let e = 0; e < ends; e++) if (d[p]![e] !== d[(p + 1) % picks]![e]) crossings++;
  return crossings / (picks * ends);
}

/** Different lifts used, in the order they first appear: the treadles, and which one each pick uses. */
export function treadling(w: Weave): { tieUp: string[]; order: number[] } {
  const tieUp: string[] = [];
  const order = w.peg.map((row) => {
    let i = tieUp.indexOf(row);
    if (i < 0) i = tieUp.push(row) - 1;
    return i;
  });
  return { tieUp, order };
}

/** Everything that would stop the cloth holding together or the loom weaving it. */
export function weaveFaults(w: Weave): string[] {
  const out: string[] = [];
  if (w.shafts < 2 || w.shafts > MAX_SHAFTS) out.push(`Use 2 to ${MAX_SHAFTS} shafts.`);
  if (w.threading.length < 2 || w.threading.length > MAX_REPEAT) out.push(`The threading needs 2 to ${MAX_REPEAT} ends.`);
  if (w.peg.length < 2 || w.peg.length > MAX_REPEAT) out.push(`The peg plan needs 2 to ${MAX_REPEAT} picks.`);
  if (w.threading.some((s) => !Number.isInteger(s) || s < 0 || s >= w.shafts)) out.push("An end is drawn on a shaft that does not exist.");
  if (w.peg.some((r) => r.length !== w.shafts || /[^01]/.test(r))) out.push("The peg plan does not match the number of shafts.");
  if (out.length) return out;
  const unused = Array.from({ length: w.shafts }, (_, s) => s).filter((s) => !w.threading.includes(s));
  if (unused.length) out.push(`No end is drawn on shaft ${unused.map((s) => s + 1).join(", ")}.`);
  const d = drawdown(w);
  const loose = w.threading.map((_, e) => e).filter((e) => d.every((row) => row[e]) || d.every((row) => !row[e]));
  if (loose.length) out.push(`End ${list(loose)} never interlaces, so it would lie loose.`);
  const slack = d.map((_, p) => p).filter((p) => d[p]!.every(Boolean) || d[p]!.every((x) => !x));
  if (slack.length) out.push(`Pick ${list(slack)} lifts ${d[slack[0]!]![0] ? "every" : "no"} shaft, so it would lie loose.`);
  return out;
}
const list = (xs: number[]): string => `${xs.slice(0, 6).map((x) => x + 1).join(", ")}${xs.length > 6 ? " and more" : ""}`;

/* ---------- ready-made weaves ---------- */
const straight = (n: number): number[] => Array.from({ length: n }, (_, i) => i);
const pegFrom = (shafts: number, picks: number, up: (pick: number, shaft: number) => boolean): string[] => Array.from({ length: picks }, (_, p) => Array.from({ length: shafts }, (_, s) => (up(p, s) ? "1" : "0")).join(""));
/** Over `a`, under `b`, moving one shaft a pick. */
const twill = (a: number, b: number): Pick<Weave, "shafts" | "threading" | "peg"> => {
  const n = a + b;
  return { shafts: n, threading: straight(n), peg: pegFrom(n, n, (p, s) => (((s - p) % n) + n) % n < a) };
};
/** Warp satin of `n` shafts with a step that shares no factor with `n`. */
const satin = (n: number, step: number): Pick<Weave, "shafts" | "threading" | "peg"> => ({ shafts: n, threading: straight(n), peg: pegFrom(n, n, (p, s) => s !== (p * step) % n) });
const point = (n: number): number[] => [...straight(n), ...straight(n).slice(1, -1).reverse()];

export const PRESETS: { id: string; name: string; make: () => Pick<Weave, "shafts" | "threading" | "peg"> }[] = [
  { id: "plain", name: "Plain", make: () => ({ shafts: 2, threading: [0, 1], peg: ["10", "01"] }) },
  { id: "twill21", name: "Twill 2/1", make: () => twill(2, 1) },
  { id: "twill22", name: "Twill 2/2", make: () => twill(2, 2) },
  { id: "twill31", name: "Twill 3/1", make: () => twill(3, 1) },
  { id: "basket", name: "Basket 2/2", make: () => ({ shafts: 4, threading: [0, 1, 2, 3], peg: ["1100", "1100", "0011", "0011"] }) },
  { id: "oxford", name: "Oxford 2/1", make: () => ({ shafts: 4, threading: [0, 1, 2, 3], peg: ["1100", "0011"] }) },
  { id: "satin5", name: "Satin, 5 shaft", make: () => satin(5, 2) },
  { id: "satin8", name: "Satin, 8 shaft", make: () => satin(8, 3) },
  { id: "herringbone", name: "Herringbone 2/2", make: () => ({ ...twill(2, 2), threading: [0, 1, 2, 3, 0, 1, 2, 3, 1, 0, 3, 2, 1, 0, 3, 2] }) },
  { id: "diamond", name: "Diamond dobby", make: () => ({ shafts: 8, threading: point(8), peg: [...pegFrom(8, 8, (p, s) => [0, 1, 4].includes((((s - p) % 8) + 8) % 8)), ...pegFrom(8, 8, (p, s) => [0, 1, 4].includes((((s - p) % 8) + 8) % 8)).slice(1, -1).reverse()] }) },
];
export const preset = (id: string): Pick<Weave, "shafts" | "threading" | "peg"> => (PRESETS.find((p) => p.id === id) ?? PRESETS[0]!).make();

/** A colour order such as "8 #1f4e9e, 2 #ffffff" written out thread by thread. */
export const expandColours = (runs: [string, number][]): string[] => runs.flatMap(([hex, n]) => Array.from({ length: n }, () => hex));
export function colourRuns(cs: string[]): [string, number][] {
  const out: [string, number][] = [];
  for (const c of cs) {
    const last = out[out.length - 1];
    if (last && last[0] === c) last[1]++;
    else out.push([c, 1]);
  }
  return out;
}
/** Which colour shows at a crossing. */
export function faceColour(w: Weave, pick: number, end: number): string {
  const up = w.peg[pick % w.peg.length]?.[w.threading[end % w.threading.length] ?? 0] === "1";
  const cs = up ? w.warp : w.weft;
  return cs[(up ? end : pick) % Math.max(1, cs.length)] ?? "#cccccc";
}
/** Threads before both the weave and the colours start again. */
export const fullRepeat = (w: Weave): { ends: number; picks: number } => ({ ends: lcm(w.threading.length, w.warp.length || 1), picks: lcm(w.peg.length, w.weft.length || 1) });
const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
const lcm = (a: number, b: number): number => (a * b) / gcd(a, b);
