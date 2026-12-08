import { mulDiv, ratioBp, type Milli } from "@/engine/num";
import { cvPct, weightedMean } from "../textile/calc";
import type { R } from "../core";
import type { Fibre, Item, Pkg } from "../schema";

/** Processes that are recorded machine by machine, in the order the fibre passes through them. */
export const SPIN_STAGES = [
  { code: "BLOW", name: "Blowroom", type: "Blowroom" },
  { code: "CARD", name: "Carding", type: "Carding" },
  { code: "DRAW1", name: "Breaker drawing", type: "Draw frame" },
  { code: "COMB", name: "Combing", type: "Comber" },
  { code: "DRAW2", name: "Finisher drawing", type: "Draw frame" },
  { code: "SPEED", name: "Speed frame", type: "Speed frame" },
  { code: "RING", name: "Ring spinning", type: "Ring frame" },
  { code: "CONE", name: "Autoconing", type: "Autoconer" },
] as const;

/* ---------- fibre ---------- */
const hundredths = (v: unknown): number => Math.round(Number(v ?? 0) * 100);
/** What is known about a bale: its own test, else its lot's, else the variety's. */
export function fibreOf(r: R, itemId: string, lotId: string, pkg?: Pkg): Fibre {
  const item = r.get("items", itemId);
  const lot = r.get("lots", lotId);
  const read = (key: string, itemKey = key) => hundredths(pkg?.attrs[key] ?? lot?.attrs[key] ?? item?.attrs[itemKey]);
  return { staple: read("staple"), mic: read("mic", "micronaire"), strength: read("strength"), trash: read("trash") };
}
export interface PickedLine {
  itemId: string;
  lotId: string;
  bales: number;
  qty: Milli;
  pkgs: Pkg[];
}
const KEYS = ["staple", "mic", "strength", "trash"] as const;
const mean = (rows: { fibre: Fibre; w: number }[]): Fibre => Object.fromEntries(KEYS.map((k) => [k, Math.round(weightedMean(rows.map((x) => ({ v: x.fibre[k], w: x.w }))))])) as unknown as Fibre;

/** Average of the bales laid down, by weight, and how far micronaire spreads between them. */
export function laydownFibre(r: R, lines: PickedLine[]): { fibre: Fibre; micCvBp: number; byLine: Fibre[] } {
  const bales = lines.flatMap((l) => (l.pkgs.length ? l.pkgs.map((k) => ({ fibre: fibreOf(r, l.itemId, l.lotId, k), w: k.qty, line: l })) : Array.from({ length: l.bales }, () => ({ fibre: fibreOf(r, l.itemId, l.lotId), w: l.qty / l.bales, line: l }))));
  return {
    fibre: mean(bales),
    // Man-made fibre has no micronaire, so it is left out of the spread.
    micCvBp: Math.round(cvPct(bales.filter((b) => b.fibre.mic > 0).map((b) => b.fibre.mic)) * 100),
    byLine: lines.map((l) => mean(bales.filter((b) => b.line === l))),
  };
}

export interface Limit {
  key: keyof Fibre;
  name: string;
  unit: string;
  min?: number;
  max?: number;
}
export function limitsOf(mix: Item): Limit[] {
  const n = (k: string): number | undefined => (Number(mix.attrs[k] ?? 0) > 0 ? hundredths(mix.attrs[k]) : undefined);
  return [
    { key: "staple", name: "Staple length", unit: "mm", min: n("staple") },
    { key: "mic", name: "Micronaire", unit: "", min: n("micMin"), max: n("micMax") },
    { key: "strength", name: "Strength", unit: "g/tex", min: n("strength") },
    { key: "trash", name: "Trash", unit: "%", max: n("trash") },
  ];
}
export const outOf = (l: Limit, v: number): boolean => (l.min !== undefined && v < l.min) || (l.max !== undefined && v > l.max);
export const limitProblems = (mix: Item, f: Fibre): string[] => limitsOf(mix).filter((l) => outOf(l, f[l.key])).map((l) => `${l.name.toLowerCase()} ${(f[l.key] / 100).toFixed(2)}`);

/* ---------- laydown planner ---------- */
export interface Candidate {
  itemId: string;
  lotId: string;
  pkgId: string;
  qty: Milli;
  fibre: Fibre;
}
export interface Share {
  itemId: string;
  bales: number;
}
/**
 * Chooses bales for each fibre so the laydown keeps to a target. Lots are used in proportion to what is
 * left of them, so one laydown follows the last closely; then bales are swapped until micronaire is nearest.
 */
export function planBales(pool: Candidate[], shares: Share[], targetMic: number): Candidate[] {
  const out: Candidate[] = [];
  for (const s of shares) {
    const mine = pool.filter((c) => c.itemId === s.itemId);
    const byLot = new Map<string, Candidate[]>();
    for (const c of mine) byLot.set(c.lotId, [...(byLot.get(c.lotId) ?? []), c]);
    const lots = [...byLot.values()];
    const want = Math.min(s.bales, mine.length);
    const raw = lots.map((l) => (want * l.length) / mine.length);
    const take = raw.map(Math.floor);
    let left = want - take.reduce((a, b) => a + b, 0);
    for (const n of raw.map((x, n) => ({ n, f: x - Math.floor(x) })).sort((a, b) => b.f - a.f || a.n - b.n).map((x) => x.n)) {
      if (left <= 0) break;
      if (take[n]! < lots[n]!.length) {
        take[n]!++;
        left--;
      }
    }
    lots.forEach((l, n) => out.push(...l.slice(0, take[n])));
  }
  return nearest(out, pool, targetMic);
}
function nearest(chosen: Candidate[], pool: Candidate[], target: number): Candidate[] {
  if (target <= 0) return chosen;
  const out = [...chosen];
  const spare = new Map<string, Candidate[]>();
  const used = new Set(out.map((c) => c.pkgId));
  for (const c of pool) if (!used.has(c.pkgId) && c.pkgId) spare.set(c.lotId, [...(spare.get(c.lotId) ?? []), c]);
  const w = out.reduce((a, c) => a + c.qty, 0);
  let sum = out.reduce((a, c) => a + c.fibre.mic * c.qty, 0);
  for (let round = 0; round < 24; round++) {
    const gap = target * w - sum;
    if (Math.abs(gap) < w * 0.2) break;
    let best: { at: number; with: Candidate; gap: number } | undefined;
    out.forEach((c, at) => {
      for (const x of spare.get(c.lotId) ?? []) {
        const g = Math.abs(gap - (x.fibre.mic * x.qty - c.fibre.mic * c.qty));
        if (g < Math.abs(gap) && (!best || g < best.gap)) best = { at, with: x, gap: g };
      }
    });
    if (!best) break;
    const { at, with: x } = best as { at: number; with: Candidate };
    const c = out[at]!;
    sum += x.fibre.mic * x.qty - c.fibre.mic * c.qty;
    out[at] = x;
    spare.set(c.lotId, [...(spare.get(c.lotId) ?? []).filter((k) => k !== x), c]);
  }
  return out;
}

/* ---------- laboratory ---------- */
export interface Reading {
  key: string;
  name: string;
  unit: string;
  stages: ("sliver" | "roving" | "yarn")[];
}
export const READINGS: Reading[] = [
  { key: "ne", name: "Count", unit: "Ne", stages: ["yarn"] },
  { key: "hank", name: "Hank", unit: "Ne", stages: ["sliver", "roving"] },
  { key: "cvCount", name: "Count variation", unit: "%", stages: ["sliver", "roving", "yarn"] },
  { key: "csp", name: "Count strength product", unit: "", stages: ["yarn"] },
  { key: "u", name: "Unevenness U", unit: "%", stages: ["sliver", "roving", "yarn"] },
  { key: "thin", name: "Thin places", unit: "per km", stages: ["yarn"] },
  { key: "thick", name: "Thick places", unit: "per km", stages: ["yarn"] },
  { key: "neps", name: "Neps", unit: "per km", stages: ["yarn"] },
  { key: "hair", name: "Hairiness", unit: "", stages: ["yarn"] },
];
type Verdict = "ok" | "watch" | "out";
/** Upper limits of this house: good up to the first, out above the second. Not a published standard. */
const CEILING: Record<string, [number, number]> = { "sliver.cvCount": [1.5, 2.2], "roving.cvCount": [1.8, 2.5], "yarn.cvCount": [1.6, 2.2], "sliver.u": [3.2, 3.8], "roving.u": [4, 4.6], "yarn.u": [11, 12] };
export interface Judged {
  key: string;
  verdict: Verdict;
  limit: string;
}
export function judge(stage: "sliver" | "roving" | "yarn", values: Record<string, number>, yarn?: Item): { result: Verdict; rows: Judged[] } {
  const rows: Judged[] = [];
  for (const [key, raw] of Object.entries(values)) {
    const v = raw / 100;
    const c = CEILING[`${stage}.${key}`];
    if (c) rows.push({ key, verdict: v <= c[0] ? "ok" : v <= c[1] ? "watch" : "out", limit: `up to ${c[0]}` });
    else if (key === "ne" && yarn) {
      const target = Number(yarn.attrs.ne);
      const off = Math.abs(v - target) / target;
      rows.push({ key, verdict: off <= 0.015 ? "ok" : off <= 0.025 ? "watch" : "out", limit: `${target} ± 1.5%` });
    } else if (key === "csp" && Number(yarn?.attrs.csp ?? 0) > 0) {
      const target = Number(yarn!.attrs.csp);
      rows.push({ key, verdict: v >= target ? "ok" : v >= target * 0.97 ? "watch" : "out", limit: `at least ${target}` });
    }
  }
  const has = (x: Verdict) => rows.some((r) => r.verdict === x);
  return { result: has("out") ? "out" : has("watch") ? "watch" : "ok", rows };
}

/* ---------- yield ---------- */
export interface Yield {
  laid: Milli;
  packed: Milli;
  waste: Milli;
  loss: Milli;
  /** Yarn from the fibre that has been used up. */
  realisationBp: number;
}
export const yieldOf = (packed: Milli, waste: Milli, loss: Milli, laid: Milli): Yield => ({ laid, packed, waste, loss, realisationBp: ratioBp(packed, packed + waste + loss) });
/** Grams a spindle gives in a shift, in tenths. */
export const gramsPerSpindle = (kg: Milli, spindles: number): number => (spindles > 0 ? mulDiv(kg, 10, spindles) : 0);
