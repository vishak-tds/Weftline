import { milli, type Milli } from "@/engine/num";
import { clothFromWarp, neToTex, picksToMetres, resultantNe, warpGramsPerMetre, weftGramsPerMetre, type WovenSpec } from "../textile/calc";
import type { Item } from "../schema";

const n = (v: unknown): number => Number(v ?? 0);
export const isWoven = (i: Item): boolean => i.kind === "grey" && n(i.attrs.epi) > 0;
export const isKnit = (i: Item): boolean => i.kind === "grey" && n(i.attrs.gsmKnit) > 0;
/** The construction of a woven cloth, from its master. */
export const sortSpec = (i: Item): WovenSpec => ({ warpNe: n(i.attrs.warpNe), weftNe: n(i.attrs.weftNe), epi: n(i.attrs.epi), ppi: n(i.attrs.ppi), widthIn: n(i.attrs.widthIn), warpCrimp: n(i.attrs.warpCrimp), weftCrimp: n(i.attrs.weftCrimp) });
export const endsOf = (i: Item): number => Math.round(n(i.attrs.epi) * n(i.attrs.widthIn));
/** Single-yarn equivalent: 2/80 is 40. */
export const countOf = (yarn: Item): number => resultantNe(n(yarn.attrs.ne), Math.max(1, n(yarn.attrs.ply)));

/** Weight of a warp sheet in thousandths of a kg. */
export const warpQty = (ends: number, metres: Milli, yarn: Item): Milli => Math.round((ends * metres * neToTex(countOf(yarn))) / 1e6);
/** Yarn inside a length of cloth, in thousandths of a kg. */
export const warpIn = (sort: Item, metres: Milli): Milli => Math.round((metres * warpGramsPerMetre(sortSpec(sort))) / 1000);
export const weftIn = (sort: Item, metres: Milli): Milli => Math.round((metres * weftGramsPerMetre(sortSpec(sort))) / 1000);
/** Cloth a weight of warp gives. */
export const clothOf = (sort: Item, warp: Milli): Milli => {
  const g = warpGramsPerMetre(sortSpec(sort));
  return g > 0 ? Math.round((warp / g) * 1000) : 0;
};
export const clothFromMetres = (sort: Item, warpMetres: Milli): Milli => Math.round(clothFromWarp(warpMetres, n(sort.attrs.warpCrimp)));
export const metresOf = (sort: Item, picks: number): Milli => milli(picksToMetres(picks, n(sort.attrs.ppi)));
