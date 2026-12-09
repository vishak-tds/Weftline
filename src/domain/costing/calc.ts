import { mulDiv, type Paise } from "@/engine/num";
import type { CostKind } from "../schema";

/**
 * Pre-cost calculators. Every input is a whole number in the unit its field names: paise, basis points, grams in
 * thousandths and so on, so a sheet gives the same answer every time it is opened.
 */
export interface CostField {
  key: string;
  label: string;
  /** Shown after the box. */
  unit: string;
  /** How many stored units make one shown unit: 100 for rupees held as paise. */
  scale: number;
  hint?: string;
}
export interface CostLine {
  key: string;
  label: string;
  basis: string;
  amount: Paise;
}

const rs = (key: string, label: string, unit: string, hint?: string): CostField => ({ key, label, unit, scale: 100, hint });
const pct = (key: string, label: string, hint?: string): CostField => ({ key, label, unit: "%", scale: 100, hint });

export const COST_FIELDS: Record<CostKind, CostField[]> = {
  yarn: [
    rs("cottonRate", "Mixing cost", "₹ a kg", "Weighted cost of the bales in the mixing"),
    pct("realisationBp", "Realisation", "Yarn made from 100 kg of cotton"),
    rs("wasteCredit", "Waste sold", "₹ a kg of yarn", "What the saleable waste brings back"),
    { key: "units", label: "Power", unit: "units a kg", scale: 1000 },
    rs("unitRate", "Power rate", "₹ a unit"),
    rs("wages", "Wages", "₹ a kg"),
    rs("stores", "Stores and spares", "₹ a kg"),
    rs("packing", "Cones and packing", "₹ a kg"),
    rs("overhead", "Overheads", "₹ a kg"),
  ],
  fabric: [
    { key: "warpGpm", label: "Warp weight", unit: "g a metre", scale: 1000 },
    { key: "weftGpm", label: "Weft weight", unit: "g a metre", scale: 1000 },
    rs("warpRate", "Warp yarn", "₹ a kg"),
    rs("weftRate", "Weft yarn", "₹ a kg"),
    pct("wasteBp", "Yarn waste in weaving"),
    { key: "ppi", label: "Picks", unit: "an inch", scale: 1 },
    { key: "pickRate", label: "Weaving charge", unit: "paise a pick an inch", scale: 100, hint: "What a metre costs to weave, for each pick an inch" },
    rs("sizing", "Warping and sizing", "₹ a metre"),
    pct("processLossBp", "Process loss", "Leave at 0 for grey cloth"),
    rs("process", "Processing", "₹ a metre", "Pretreatment, dyeing or printing and finishing; 0 for grey"),
    rs("overhead", "Overheads", "₹ a metre"),
  ],
  knit: [
    rs("yarnRate", "Yarn", "₹ a kg"),
    pct("wasteBp", "Knitting waste"),
    rs("knitting", "Knitting charge", "₹ a kg"),
    pct("processLossBp", "Process loss", "Leave at 0 for grey cloth"),
    rs("process", "Dyeing and finishing", "₹ a kg", "0 for grey"),
    rs("overhead", "Overheads", "₹ a kg"),
  ],
  garment: [
    { key: "consumption", label: "Fabric a piece", unit: "metres or kg", scale: 1000 },
    rs("fabricRate", "Fabric", "₹ a metre or kg"),
    pct("wastageBp", "Cutting wastage"),
    rs("trims", "Trims", "₹ a piece", "Buttons, labels, thread and the like"),
    { key: "smv", label: "Standard minutes", unit: "a piece", scale: 100 },
    rs("cpm", "Cost a minute", "₹", "The sewing floor's cost of one standard minute at full speed"),
    pct("effBp", "Line efficiency", "Share of standard minutes the line really makes"),
    rs("washing", "Washing", "₹ a piece"),
    rs("packing", "Packing", "₹ a piece", "Poly bag, carton share, tags"),
    pct("overheadBp", "Overheads", "On the cost above"),
    pct("commissionBp", "Agent's commission", "On the price"),
    pct("financeBp", "Finance and bank charges", "On the price"),
  ],
};

const n = (x: Record<string, number>, k: string): number => Math.trunc(x[k] ?? 0);
const kg = (grams: number, rate: Paise): Paise => mulDiv(grams, rate, 1_000_000);

/** Works out the cost of one unit, line by line. `price` is only used for lines charged on the price. */
export function costLines(kind: CostKind, x: Record<string, number>, price: Paise = 0): CostLine[] {
  if (kind === "yarn") {
    const real = Math.max(1, n(x, "realisationBp"));
    return [
      { key: "material", label: "Cotton", basis: `${n(x, "realisationBp") / 100}% realisation`, amount: mulDiv(n(x, "cottonRate"), 10_000, real) },
      { key: "waste", label: "Waste sold", basis: "Credit", amount: -n(x, "wasteCredit") },
      { key: "making", label: "Power", basis: `${n(x, "units") / 1000} units at ₹${n(x, "unitRate") / 100}`, amount: mulDiv(n(x, "units"), n(x, "unitRate"), 1000) },
      { key: "making", label: "Wages", basis: "A kg", amount: n(x, "wages") },
      { key: "making", label: "Stores and spares", basis: "A kg", amount: n(x, "stores") },
      { key: "packing", label: "Cones and packing", basis: "A kg", amount: n(x, "packing") },
      { key: "overhead", label: "Overheads", basis: "A kg", amount: n(x, "overhead") },
    ];
  }
  if (kind === "fabric") {
    const waste = 10_000 + n(x, "wasteBp");
    const warp = kg(mulDiv(n(x, "warpGpm"), waste, 10_000), n(x, "warpRate"));
    const weft = kg(mulDiv(n(x, "weftGpm"), waste, 10_000), n(x, "weftRate"));
    const weave = mulDiv(n(x, "ppi"), n(x, "pickRate"), 100);
    const grey = warp + weft + weave + n(x, "sizing");
    const lossBp = n(x, "processLossBp");
    const lines: CostLine[] = [
      { key: "material", label: "Warp yarn", basis: `${n(x, "warpGpm") / 1000} g plus ${n(x, "wasteBp") / 100}% waste`, amount: warp },
      { key: "material", label: "Weft yarn", basis: `${n(x, "weftGpm") / 1000} g plus ${n(x, "wasteBp") / 100}% waste`, amount: weft },
      { key: "making", label: "Weaving", basis: `${n(x, "ppi")} picks at ${n(x, "pickRate") / 100} paise`, amount: weave },
      { key: "making", label: "Warping and sizing", basis: "A metre", amount: n(x, "sizing") },
    ];
    if (lossBp > 0 || n(x, "process") > 0) {
      lines.push({ key: "material", label: "Process loss", basis: `${lossBp / 100}% of the grey`, amount: mulDiv(grey, lossBp, 10_000) });
      lines.push({ key: "making", label: "Processing", basis: "A metre", amount: n(x, "process") });
    }
    lines.push({ key: "overhead", label: "Overheads", basis: "A metre", amount: n(x, "overhead") });
    return lines;
  }
  if (kind === "knit") {
    const yarn = mulDiv(n(x, "yarnRate"), 10_000 + n(x, "wasteBp"), 10_000);
    const grey = yarn + n(x, "knitting");
    const lossBp = n(x, "processLossBp");
    const lines: CostLine[] = [
      { key: "material", label: "Yarn", basis: `Plus ${n(x, "wasteBp") / 100}% waste`, amount: yarn },
      { key: "making", label: "Knitting", basis: "A kg", amount: n(x, "knitting") },
    ];
    if (lossBp > 0 || n(x, "process") > 0) {
      lines.push({ key: "material", label: "Process loss", basis: `${lossBp / 100}% of the grey`, amount: mulDiv(grey, lossBp, 10_000) });
      lines.push({ key: "making", label: "Dyeing and finishing", basis: "A kg", amount: n(x, "process") });
    }
    lines.push({ key: "overhead", label: "Overheads", basis: "A kg", amount: n(x, "overhead") });
    return lines;
  }
  const fabric = mulDiv(mulDiv(n(x, "consumption"), 10_000 + n(x, "wastageBp"), 10_000), n(x, "fabricRate"), 1000);
  const eff = Math.max(1, n(x, "effBp"));
  const cm = mulDiv(mulDiv(n(x, "smv"), n(x, "cpm"), 100), 10_000, eff);
  const base = fabric + n(x, "trims") + cm + n(x, "washing") + n(x, "packing");
  return [
    { key: "material", label: "Fabric", basis: `${n(x, "consumption") / 1000} a piece at ₹${(n(x, "fabricRate") / 100).toFixed(2)}, plus ${n(x, "wastageBp") / 100}% wastage`, amount: fabric },
    { key: "trims", label: "Trims", basis: "A piece", amount: n(x, "trims") },
    { key: "making", label: "Cut and make", basis: `${n(x, "smv") / 100} minutes at ${n(x, "effBp") / 100}% efficiency`, amount: cm },
    { key: "making", label: "Washing", basis: "A piece", amount: n(x, "washing") },
    { key: "packing", label: "Packing", basis: "A piece", amount: n(x, "packing") },
    { key: "overhead", label: "Overheads", basis: `${n(x, "overheadBp") / 100}% of cost`, amount: mulDiv(base, n(x, "overheadBp"), 10_000) },
    { key: "commission", label: "Agent's commission", basis: `${n(x, "commissionBp") / 100}% of price`, amount: mulDiv(price, n(x, "commissionBp"), 10_000) },
    { key: "finance", label: "Finance and bank charges", basis: `${n(x, "financeBp") / 100}% of price`, amount: mulDiv(price, n(x, "financeBp"), 10_000) },
  ];
}
export const totalOf = (lines: CostLine[]): Paise => lines.reduce((a, l) => a + l.amount, 0);
/** The cost elements variance is shown by. */
export const ELEMENTS = ["material", "trims", "making", "packing", "overhead"] as const;
export type Element = (typeof ELEMENTS)[number];
export const ELEMENT_NAME: Record<Element, string> = { material: "Material", trims: "Trims", making: "Making", packing: "Packing", overhead: "Overheads" };
/** A sheet's lines folded into elements. Waste credit counts against material; commission and finance stay out. */
export function byElement(lines: Pick<CostLine, "key" | "amount">[]): Record<Element, Paise> {
  const out = { material: 0, trims: 0, making: 0, packing: 0, overhead: 0 } as Record<Element, Paise>;
  for (const l of lines) {
    const k = l.key === "waste" ? "material" : l.key;
    if (k in out) out[k as Element] += l.amount;
  }
  return out;
}
