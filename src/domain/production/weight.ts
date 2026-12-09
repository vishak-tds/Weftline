import type { Milli } from "@/engine/num";
import { gramsPerMetre, wovenGramsPerMetre } from "../textile/calc";
import { isWoven, sortSpec } from "../weaving/calc";
import type { Item } from "../schema";

/** Grams in one running metre of a cloth, from its construction or its finished weight and width. Zero when not known. */
export function metreGrams(item: Item): number {
  if (isWoven(item)) return wovenGramsPerMetre(sortSpec(item));
  const gsm = Number(item.attrs.gsm ?? item.attrs.gsmKnit ?? 0);
  const widthCm = Number(item.attrs.widthCm ?? 0) || Number(item.attrs.widthIn ?? 0) * 2.54;
  return gsm > 0 && widthCm > 0 ? gramsPerMetre(gsm, widthCm) : 0;
}
/** Weight of a quantity, in thousandths of a kg. Goods counted in pieces have no weight of their own here. */
export function weighOf(item: Item, qty: Milli): Milli {
  if (item.uom === "kg") return qty;
  if (item.uom === "m") return Math.round((qty * metreGrams(item)) / 1000);
  return 0;
}
/** Metres in a weight of cloth. */
export function metresIn(item: Item, kg: Milli): Milli {
  const g = metreGrams(item);
  return g > 0 ? Math.round((kg / g) * 1000) : 0;
}
