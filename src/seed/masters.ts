import { execute, type AppDb, type Ctx } from "@/domain/core";
import { saveMaster } from "@/domain/masters/commands";
import { rupees, milli } from "@/engine/num";

type Values = Record<string, unknown>;

/** Posts masters through the same command the screens use. Returns a lookup from code to id. */
export function seedMasters(db: AppDb, ctx: Ctx): (code: string) => string {
  const ids = new Map<string, string>();
  const add = (master: string, values: Values): string => {
    const { out } = execute(db, saveMaster, { master, id: "", values }, ctx);
    ids.set(`${master}:${out.code}`, out.id);
    ids.set(out.code, out.id);
    return out.id;
  };
  const id = (code: string): string => {
    const v = ids.get(code) ?? db.all("parties").find((p) => p.code === code)?.id;
    if (!v) throw new Error(`Seed has no record with code ${code}`);
    return v;
  };

  for (const [code, name, decimals] of [
    ["kg", "Kilogram", 2], ["m", "Metre", 2], ["pcs", "Piece", 0], ["l", "Litre", 2], ["cone", "Cone", 0], ["doz", "Dozen", 0], ["t", "Tonne", 3],
  ] as const) add("uoms", { code, name, decimals });

  for (const [code, name] of [
    ["5201", "Cotton, not carded or combed"], ["5202", "Cotton waste"], ["5203", "Cotton, carded or combed"], ["5504", "Artificial staple fibres"], ["5205", "Cotton yarn, 85% or more cotton"],
    ["5208", "Woven cotton fabric, up to 200 GSM"], ["5209", "Woven cotton fabric, above 200 GSM"], ["6006", "Other knitted fabric"], ["6205", "Men's shirts, woven"],
    ["6109", "T-shirts, knitted"], ["6105", "Men's shirts, knitted"], ["6203", "Men's trousers"], ["6204", "Women's dresses"], ["6110", "Sweatshirts, knitted"], ["6302", "Bed linen"],
    ["3204", "Synthetic dyes"], ["2815", "Caustic soda"], ["2836", "Soda ash"], ["2847", "Hydrogen peroxide"], ["2833", "Sulphates"], ["3809", "Finishing agents"], ["3402", "Wetting agents"],
    ["3505", "Modified starches"], ["3905", "Polyvinyl alcohol"], ["9606", "Buttons"], ["5204", "Sewing thread"], ["5807", "Labels"], ["9607", "Zips"], ["4819", "Cartons"], ["3923", "Plastic packing"], ["8448", "Textile machine parts"],
  ] as const) add("hsn", { code, name, gstBp: 0, verified: false, source: "Rate to be checked against the CBIC schedule before billing is built" });

  for (const [code, name, days, adv] of [
    ["ADV", "Advance", 0, 10000], ["N15", "15 days", 15, 0], ["N30", "30 days", 30, 0], ["N45", "45 days", 45, 0], ["N60", "60 days", 60, 0], ["A30", "30% advance, balance 30 days", 30, 3000], ["LC30", "Letter of credit, 30 days", 30, 0], ["LC60", "Letter of credit, 60 days", 60, 0],
  ] as const) add("payTerms", { code, name, days, advanceBp: adv });

  for (const [code, name, symbol, rate] of [
    ["USD", "US dollar", "$", 88.5], ["EUR", "Euro", "€", 102.4], ["GBP", "Pound sterling", "£", 116.8], ["AED", "UAE dirham", "AED", 24.1],
  ] as const) add("currencies", { code, name, symbol, rate: rupees(rate) });

  for (const [code, name, sizes] of [
    ["ALPHA", "Alpha, XS to XXL", "XS, S, M, L, XL, XXL"], ["SHIRT", "Shirt collar, 38 to 46", "38, 39, 40, 41, 42, 44, 46"], ["WAIST", "Waist, 28 to 40", "28, 30, 32, 34, 36, 38, 40"], ["BED", "Bed sizes", "Single, Double, Queen, King"],
  ] as const) add("sizeSets", { code, name, sizes });

  /* ---------- materials ---------- */
  const it = (master: string, code: string, name: string, uom: string, hsn: string, rate: number, reorder: number, attrs: Values) =>
    add(master, { code, name, uom, hsnId: id(`hsn:${hsn}`), stdRate: rupees(rate), reorderLevel: milli(reorder), ...attrs });

  it("cotton", "CT-S6", "Shankar-6 cotton", "kg", "5201", 164, 120000, { staple: 29, micronaire: 4.1, strength: 29, trash: 3, moisture: 8, origin: "Gujarat" });
  it("cotton", "CT-MCU5", "MCU-5 cotton", "kg", "5201", 188, 60000, { staple: 32, micronaire: 3.7, strength: 31, trash: 2.8, moisture: 8, origin: "Tamil Nadu" });
  it("cotton", "CT-DCH32", "DCH-32 extra long cotton", "kg", "5201", 268, 25000, { staple: 35, micronaire: 3.3, strength: 34, trash: 3.2, moisture: 8, origin: "Karnataka" });
  it("cotton", "CT-J34", "J-34 cotton", "kg", "5201", 152, 40000, { staple: 27, micronaire: 4.4, strength: 27, trash: 4, moisture: 8, origin: "Punjab" });
  it("cotton", "FB-MOD", "Modal staple fibre 1.0D", "kg", "5504", 236, 10000, { staple: 39, micronaire: 0, strength: 34, trash: 0, moisture: 12, origin: "Imported" });
  it("cotton", "FB-ORG", "Organic cotton 29 mm", "kg", "5201", 198, 30000, { staple: 29, micronaire: 4, strength: 29, trash: 3, moisture: 8, origin: "Madhya Pradesh" });

  const mix = (code: string, name: string, rate: number, blend: string, staple: number, micMin: number, micMax: number, strength: number, trash: number, realisation: number) =>
    it("mixing", code, name, "kg", "5203", rate, 0, { blend, staple, micMin, micMax, strength, trash, realisation });
  mix("MX-FINE", "Combed fine mixing", 178, "60% MCU-5, 40% S-6", 30, 3.6, 4.1, 29, 3.2, 74.5);
  mix("MX-HOS", "Combed hosiery mixing", 164, "75% S-6, 25% J-34", 28, 3.9, 4.4, 28, 3.6, 76);
  mix("MX-CARD", "Carded mixing", 160, "60% S-6, 40% J-34", 27.5, 4, 4.5, 27, 4, 86);
  mix("MX-ORG", "Organic mixing", 200, "100% organic", 28.5, 3.8, 4.3, 28, 3.4, 76);
  mix("MX-MOD", "Cotton modal mixing", 208, "60% S-6, 40% modal", 30, 0, 0, 29, 2.4, 84);
  const wst = (code: string, name: string, rate: number, from: string, soft: string) => it("waste", code, name, "kg", "5202", rate, 0, { from, soft });
  wst("W-COMB", "Comber noil", 108, "spinning", "Soft");
  wst("W-FLAT", "Flat strips", 62, "spinning", "Soft");
  wst("W-DROP", "Blowroom and card droppings", 24, "spinning", "Droppings");
  wst("W-HARD-S", "Hard waste, spinning", 72, "spinning", "Hard");
  wst("W-HARD-W", "Hard waste, weaving", 64, "weaving", "Hard");
  wst("W-KNIT", "Knitting waste", 58, "knitting", "Hard");
  wst("W-CUT", "Cutting waste, cloth bits", 18, "garments", "Cut bits");
  wst("W-GREJ", "Rejected garments", 40, "garments", "Rejects");

  it("yarn", "Y-20KH", "20s combed hosiery", "kg", "5205", 262, 9000, { ne: 20, ply: 1, system: "Combed", blend: "100% cotton", tpi: 16, csp: 2900, use: "Knitting", mixing: "MX-HOS", making: 62 });
  it("yarn", "Y-30KH", "30s combed hosiery", "kg", "5205", 278, 15000, { ne: 30, ply: 1, system: "Combed", blend: "100% cotton", tpi: 19.2, csp: 2850, use: "Knitting", mixing: "MX-HOS", making: 78 });
  it("yarn", "Y-40CW", "40s combed compact warp", "kg", "5205", 318, 14000, { ne: 40, ply: 1, system: "Compact", blend: "100% cotton", tpi: 26.5, csp: 3100, use: "Warp", mixing: "MX-FINE", making: 100 });
  it("yarn", "Y-40CF", "40s combed weft", "kg", "5205", 304, 9000, { ne: 40, ply: 1, system: "Combed", blend: "100% cotton", tpi: 25, csp: 2950, use: "Weft", mixing: "MX-FINE", making: 94 });
  it("yarn", "Y-60CW", "60s combed compact warp", "kg", "5205", 392, 6000, { ne: 60, ply: 1, system: "Compact", blend: "100% cotton", tpi: 33, csp: 3000, use: "Warp", mixing: "MX-FINE", making: 150 });
  it("yarn", "Y-60CF", "60s combed weft", "kg", "5205", 376, 4000, { ne: 60, ply: 1, system: "Combed", blend: "100% cotton", tpi: 31, csp: 2850, use: "Weft", mixing: "MX-FINE", making: 140 });
  it("yarn", "Y-2-80", "2/80s combed gassed", "kg", "5205", 548, 2500, { ne: 80, ply: 2, system: "Combed", blend: "100% cotton", tpi: 36, csp: 2900, use: "Warp", mixing: "", making: 0 });
  it("yarn", "Y-20OE", "20s open end", "kg", "5205", 204, 6000, { ne: 20, ply: 1, system: "Open end", blend: "100% cotton", tpi: 19, csp: 2000, use: "Weft", mixing: "MX-CARD", making: 34 });
  it("yarn", "Y-16CD", "16s carded warp", "kg", "5205", 232, 5000, { ne: 16, ply: 1, system: "Carded", blend: "100% cotton", tpi: 17, csp: 2500, use: "Warp", mixing: "MX-CARD", making: 46 });
  it("yarn", "Y-30OR", "30s organic combed", "kg", "5205", 312, 5000, { ne: 30, ply: 1, system: "Combed", blend: "100% organic cotton", tpi: 19.2, csp: 2850, use: "Knitting", mixing: "MX-ORG", making: 80 });
  it("yarn", "Y-30CM", "30s cotton modal 60/40", "kg", "5205", 318, 3000, { ne: 30, ply: 1, system: "Combed", blend: "60% cotton, 40% modal", tpi: 19, csp: 2750, use: "Knitting", mixing: "MX-MOD", making: 84 });

  // Making cost of cloth: 8 paise a pick per inch for air-jet, 11 for the wide and dobby looms.
  const woven = (code: string, name: string, rate: number, hsn: string, structure: string, warpNe: number, weftNe: number, epi: number, ppi: number, widthIn: number, wc: number, fc: number) =>
    it("grey", code, name, "m", hsn, rate, 20000, { structure, warpNe, weftNe, epi, ppi, widthIn, warpCrimp: wc, weftCrimp: fc, gsmKnit: 0, loopMm: 0, making: Math.round(ppi * (widthIn > 80 || structure === "Dobby" ? 11 : 8)) / 100 });
  woven("G-POP40", "Poplin 40x40 132x72 63 in", 66, "5208", "Plain", 40, 40, 132, 72, 63, 8, 5);
  woven("G-POP60", "Fine poplin 60x60 165x104 63 in", 88, "5208", "Plain", 60, 60, 165, 104, 63, 8, 5);
  woven("G-CAM60", "Cambric 60x60 92x88 63 in", 62, "5208", "Plain", 60, 60, 92, 88, 63, 6, 5);
  woven("G-OXF40", "Oxford 40x20 110x50 63 in", 74, "5208", "Oxford", 40, 20, 110, 50, 63, 7, 5);
  woven("G-TWL16", "Twill 16x20 108x56 63 in", 98, "5209", "Twill 3/1", 16, 20, 108, 56, 63, 9, 4);
  woven("G-SAT60", "Satin 60x60 173x120 120 in", 168, "5208", "Satin", 60, 60, 173, 120, 120, 6, 4);
  woven("G-DOB80", "Dobby 2/80 shirting 100x80 63 in", 142, "5208", "Dobby", 40, 40, 100, 80, 63, 7, 5);
  const knit = (code: string, name: string, rate: number, structure: string, ne: number, gsm: number, widthIn: number, loopMm: number) =>
    it("grey", code, name, "kg", "6006", rate, 3000, { structure, warpNe: 0, weftNe: ne, epi: 0, ppi: 0, widthIn, warpCrimp: 0, weftCrimp: 0, gsmKnit: gsm, loopMm, making: structure === "Single jersey" ? 14 : 18 });
  knit("K-SJ160", "Single jersey 30s 160 GSM", 322, "Single jersey", 30, 160, 72, 2.8);
  knit("K-PQ220", "Pique 20s 220 GSM", 312, "Pique", 20, 220, 72, 2.95);
  knit("K-IL200", "Interlock 30s 200 GSM", 338, "Interlock", 30, 200, 68, 2.7);
  knit("K-RB210", "Rib 1x1 30s 210 GSM", 334, "Rib 1x1", 30, 210, 60, 2.75);
  knit("K-FL280", "Fleece 280 GSM", 346, "Fleece", 20, 280, 72, 3.1);
  knit("K-SJO160", "Organic jersey 30s 160 GSM", 358, "Single jersey", 30, 160, 72, 2.8);

  // Making cost of finished cloth is the process house's charge per metre or kg: pretreatment, dyeing or printing, finishing.
  const fin = (code: string, name: string, uom: string, hsn: string, rate: number, greyCode: string, finish: string, widthCm: number, gsm: number, sw: number, sf: number, making: number) =>
    it("finished", code, name, uom, hsn, rate, 8000, { greyCode, finish, widthCm, gsm, shrinkWarp: sw, shrinkWeft: sf, making });
  fin("F-POP40-RD", "Poplin 40s, reactive dyed, soft", "m", "5208", 118, "G-POP40", "Reactive dyed", 148, 122, -2.5, -2, 24);
  fin("F-POP40-BL", "Poplin 40s, bleached", "m", "5208", 102, "G-POP40", "Bleached", 148, 120, -2.5, -2, 14);
  fin("F-POP60-RD", "Fine poplin 60s, reactive dyed", "m", "5208", 148, "G-POP60", "Reactive dyed", 148, 118, -2, -2, 26);
  fin("F-CAM60-RP", "Cambric 60s, reactive print", "m", "5208", 132, "G-CAM60", "Reactive print", 147, 92, -3, -2.5, 34);
  fin("F-OXF40-RD", "Oxford, reactive dyed", "m", "5208", 136, "G-OXF40", "Reactive dyed", 148, 142, -2.5, -2, 26);
  fin("F-TWL16-VD", "Twill, vat dyed, peach", "m", "5209", 178, "G-TWL16", "Peach", 148, 238, -3, -2, 38);
  fin("F-SAT60-BL", "Satin 300 TC, bleached", "m", "5208", 246, "G-SAT60", "Bleached", 280, 118, -3, -3, 30);
  fin("F-DOB80-WF", "Dobby 2/80, wrinkle free", "m", "5208", 226, "G-DOB80", "Wrinkle free", 148, 116, -1.5, -1.5, 32);
  fin("F-SJ160-RD", "Single jersey 160, dyed", "kg", "6006", 468, "K-SJ160", "Reactive dyed", 180, 160, -5, -5, 86);
  fin("F-PQ220-RD", "Pique 220, dyed", "kg", "6006", 462, "K-PQ220", "Reactive dyed", 180, 220, -5, -5, 88);
  fin("F-FL280-RD", "Fleece 280, dyed, brushed", "kg", "6006", 496, "K-FL280", "Peach", 178, 280, -6, -5, 104);

  // Making cost of a garment is cut, make and trim per piece; trims themselves are costed at packing.
  const sty = (code: string, name: string, hsn: string, rate: number, category: string, fabricCode: string, sizeSet: string, consumption: number, smv: number, season: string, making: number) =>
    it("garment", code, name, "pcs", hsn, rate, 0, { category, fabricCode, sizeSet, consumption, smv, season, making });
  sty("ST-1042", "Men's poplin formal shirt", "6205", 512, "Shirt", "F-POP40-RD", "SHIRT", 1.62, 21.5, "SS27", 78);
  sty("ST-1058", "Men's oxford button-down shirt", "6205", 586, "Shirt", "F-OXF40-RD", "ALPHA", 1.68, 23.8, "SS27", 84);
  sty("ST-1063", "Men's dobby wrinkle-free shirt", "6205", 742, "Shirt", "F-DOB80-WF", "SHIRT", 1.64, 24.6, "AW27", 92);
  sty("ST-2011", "Crew neck T-shirt", "6109", 238, "T-shirt", "F-SJ160-RD", "ALPHA", 0.21, 7.4, "SS27", 26);
  sty("ST-2024", "Pique polo", "6105", 364, "Polo", "F-PQ220-RD", "ALPHA", 0.34, 14.2, "SS27", 42);
  sty("ST-2050", "Brushed fleece sweatshirt", "6110", 556, "Sweatshirt", "F-FL280-RD", "ALPHA", 0.52, 16.8, "AW27", 58);
  sty("ST-3007", "Chino trouser", "6203", 648, "Trouser", "F-TWL16-VD", "WAIST", 1.38, 28.4, "SS27", 96);
  sty("ST-4002", "Printed cambric dress", "6204", 692, "Dress", "F-CAM60-RP", "ALPHA", 2.2, 26, "SS27", 88);
  sty("ST-9001", "Satin bed set 300 TC", "6302", 1840, "Bed set", "F-SAT60-BL", "BED", 4.6, 18.5, "AW27", 140);

  const dye = (code: string, name: string, rate: number, cls: string, ci: string, strength: number) =>
    it("dye", code, name, "kg", "3204", rate, 200, { dyeClass: cls, ci, strength, zdhc: "Level 3" });
  dye("D-RY145", "Reactive Yellow 145", 420, "Reactive", "C.I. Reactive Yellow 145", 100);
  dye("D-RR195", "Reactive Red 195", 460, "Reactive", "C.I. Reactive Red 195", 100);
  dye("D-RB222", "Reactive Blue 222", 610, "Reactive", "C.I. Reactive Blue 222", 100);
  dye("D-RB19", "Reactive Blue 19", 780, "Reactive", "C.I. Reactive Blue 19", 100);
  dye("D-RBK5", "Reactive Black 5", 340, "Reactive", "C.I. Reactive Black 5", 133);
  dye("D-RO122", "Reactive Orange 122", 440, "Reactive", "C.I. Reactive Orange 122", 100);
  dye("D-VB1", "Vat Blue 1 (indigo)", 560, "Vat", "C.I. Vat Blue 1", 94);
  dye("D-VG1", "Vat Green 1", 1180, "Vat", "C.I. Vat Green 1", 100);
  dye("D-PB15", "Pigment Blue 15:3", 390, "Pigment", "C.I. Pigment Blue 15:3", 100);

  const chem = (code: string, name: string, hsn: string, rate: number, use: string, form: string, hazard: string, reorder = 2000) =>
    it("chemical", code, name, "kg", hsn, rate, reorder, { use, form, zdhc: "Level 3", hazard });
  chem("C-NAOH", "Caustic soda flakes", "2815", 46, "Pretreatment", "Flakes", "Corrosive", 8000);
  chem("C-H2O2", "Hydrogen peroxide 50%", "2847", 38, "Pretreatment", "Liquid", "Oxidiser", 6000);
  chem("C-SODA", "Soda ash, light", "2836", 34, "Dyeing", "Powder", "None", 9000);
  chem("C-GLAUB", "Glauber's salt", "2833", 14, "Dyeing", "Granules", "None", 15000);
  chem("C-WET", "Wetting agent", "3402", 92, "Pretreatment", "Liquid", "None");
  chem("C-SEQ", "Sequestering agent", "3402", 84, "Pretreatment", "Liquid", "None");
  chem("C-SOFT", "Silicone softener", "3809", 168, "Finishing", "Liquid", "None");
  chem("C-RESIN", "Low formaldehyde resin", "3809", 124, "Finishing", "Liquid", "None");
  chem("C-FIX", "Dye fixing agent", "3809", 136, "Dyeing", "Liquid", "None");
  chem("S-STARCH", "Modified starch", "3505", 58, "Sizing", "Powder", "None", 4000);
  chem("S-PVA", "PVA, partially hydrolysed", "3905", 172, "Sizing", "Granules", "None", 1500);

  const trim = (code: string, name: string, uom: string, hsn: string, rate: number, t: string, size: string, colour: string, reorder: number) =>
    it("trim", code, name, uom, hsn, rate, reorder, { trimType: t, size, colour });
  trim("T-BTN18", "Pearl button 18L", "pcs", "9606", 0.42, "Button", "18L", "White", 200000);
  trim("T-BTN16", "Pearl button 16L", "pcs", "9606", 0.38, "Button", "16L", "White", 60000);
  trim("T-THR120", "Core spun thread Tkt 120", "cone", "5204", 118, "Thread", "5000 m", "Assorted", 800);
  trim("T-LBLM", "Main woven label", "pcs", "5807", 0.85, "Label", "50 x 15 mm", "Navy", 80000);
  trim("T-LBLC", "Care label", "pcs", "5807", 0.32, "Label", "30 x 60 mm", "White", 80000);
  trim("T-ZIP7", "Nylon zip 7 in", "pcs", "9607", 6.4, "Zip", "7 in", "Khaki", 12000);
  trim("T-FUSE", "Fusible interlining", "m", "5208", 38, "Interlining", "112 cm", "White", 4000);
  trim("T-TAG", "Hang tag with string", "pcs", "4819", 1.2, "Tag", "90 x 50 mm", "Kraft", 60000);
  const pack = (code: string, name: string, uom: string, hsn: string, rate: number, t: string, size: string, reorder: number) =>
    it("packing", code, name, uom, hsn, rate, reorder, { packType: t, size });
  pack("P-CTN5", "Export carton, 5 ply", "pcs", "4819", 68, "Carton", "60 x 40 x 40 cm", 3000);
  pack("P-POLY", "Printed polybag", "pcs", "3923", 1.9, "Polybag", "12 x 16 in", 60000);
  pack("P-CONE", "Paper cone 5°57'", "pcs", "4819", 4.2, "Cone", "5°57'", 40000);
  pack("P-BALE", "Bale cloth", "m", "3923", 22, "Bale cloth", "150 cm", 3000);
  const spare = (code: string, name: string, rate: number, dept: string, critical: string, reorder: number) =>
    it("spare", code, name, "pcs", "8448", rate, reorder, { forDept: dept, critical });
  spare("SP-TRV", "Ring traveller 8/0", 0.6, "spinning", "Yes", 50000);
  spare("SP-TAPE", "Spindle tape", 64, "spinning", "Yes", 400);
  spare("SP-HEALD", "Heald wire", 1.1, "weaving", "Yes", 30000);
  spare("SP-REED", "Stainless reed, 132", 4200, "weaving", "Yes", 12);
  spare("SP-NOZ", "Relay nozzle", 860, "weaving", "Yes", 120);
  spare("SP-NDL", "Knitting needle, 28 gauge", 7.5, "knitting", "Yes", 8000);
  spare("SP-SNK", "Sinker, 28 gauge", 5.2, "knitting", "Yes", 6000);
  spare("SP-PIN", "Stenter pin plate", 145, "processing", "No", 300);
  spare("SP-SEAL", "Mechanical seal", 6800, "processing", "Yes", 10);
  spare("SP-MN14", "Sewing needle DBx1 #14", 2.4, "garments", "No", 8000);

  /* ---------- plant ---------- */
  const mc = (unit: string, dept: string, code: string, name: string, type: string, make: string, year: number, capacity: string, status = "running") =>
    add("machines", { code, name, unitId: unit, dept, type, make, year, capacity, status });
  const pad = (n: number) => String(n).padStart(2, "0");
  mc("unit_spn", "spinning", "BR-01", "Blowroom line 1", "Blowroom", "Trutzschler", 2019, "900 kg/h");
  for (let n = 1; n <= 14; n++) mc("unit_spn", "spinning", `CD-${pad(n)}`, `Card ${n}`, "Carding", "Trutzschler", n > 8 ? 2021 : 2016, "80 kg/h", n === 11 ? "maintenance" : "running");
  for (let n = 1; n <= 8; n++) mc("unit_spn", "spinning", `DF-${pad(n)}`, `Draw frame ${n}`, "Draw frame", "Rieter", 2018, "800 m/min");
  for (let n = 1; n <= 10; n++) mc("unit_spn", "spinning", `CB-${pad(n)}`, `Comber ${n}`, "Comber", "Rieter", 2019, "70 kg/h");
  for (let n = 1; n <= 5; n++) mc("unit_spn", "spinning", `SF-${pad(n)}`, `Speed frame ${n}`, "Speed frame", "Lakshmi", 2018, "192 spindles");
  for (let n = 1; n <= 21; n++) mc("unit_spn", "spinning", `RF-${pad(n)}`, `Ring frame ${n}`, "Ring frame", n > 12 ? "Toyota" : "Lakshmi", n > 12 ? 2021 : 2015, "1,200 spindles", n === 7 ? "maintenance" : "running");
  for (let n = 1; n <= 8; n++) mc("unit_spn", "spinning", `AC-${pad(n)}`, `Autoconer ${n}`, "Autoconer", "Saurer", 2020, "60 drums");
  mc("unit_wvg", "weaving", "WP-01", "Direct warper 1", "Warping", "Karl Mayer", 2018, "1,000 m/min");
  mc("unit_wvg", "weaving", "WP-02", "Sectional warper", "Warping", "Karl Mayer", 2020, "800 m/min");
  mc("unit_wvg", "weaving", "SZ-01", "Sizing machine 1", "Sizing", "Benninger", 2018, "14 cylinders");
  for (let n = 1; n <= 120; n++) {
    const air = n <= 96;
    mc("unit_wvg", "weaving", `L-${String(n).padStart(3, "0")}`, `Loom ${n}`, air ? "Air-jet loom" : "Rapier loom", air ? "Toyota" : "Picanol", air ? 2019 : 2021, air ? "800 rpm, 190 cm" : "500 rpm, 340 cm", n === 14 || n === 77 ? "maintenance" : n === 41 ? "stopped" : "running");
  }
  for (let n = 1; n <= 28; n++) mc("unit_knt", "knitting", `KM-${pad(n)}`, `Knitting machine ${n}`, n <= 18 ? "Single jersey" : n <= 24 ? "Interlock" : "Fleece", n <= 18 ? "Mayer" : "Terrot", 2017 + (n % 5), n <= 18 ? "26 in, 28 gauge, 78 feeders, 18 rpm" : n <= 24 ? "30 in, 24 gauge, 72 feeders, 17 rpm" : "30 in, 20 gauge, 60 feeders, 17 rpm", n === 20 ? "maintenance" : "running");
  for (const [code, name, type, make, cap] of [
    ["SG-01", "Singeing and desizing", "Pretreatment", "Osthoff", "90 m/min"], ["BL-01", "Continuous bleaching range", "Pretreatment", "Benninger", "80 m/min"], ["MR-01", "Mercerising range", "Pretreatment", "Benninger", "60 m/min"],
    ["CPB-01", "Cold pad batch 1", "Dyeing", "Kuesters", "45 m/min"], ["CPB-02", "Cold pad batch 2", "Dyeing", "Kuesters", "45 m/min"], ["JG-01", "Jigger 1", "Dyeing", "Yamuna", "1,000 m"], ["JG-02", "Jigger 2", "Dyeing", "Yamuna", "1,000 m"],
    ["SJ-01", "Soft flow 1", "Dyeing", "Thies", "600 kg"], ["SJ-02", "Soft flow 2", "Dyeing", "Thies", "600 kg"], ["SJ-03", "Soft flow 3", "Dyeing", "Thies", "300 kg"], ["RP-01", "Rotary printer", "Printing", "Stork", "12 colours"], ["ST-01", "Stenter 1", "Finishing", "Bruckner", "8 chambers"],
    ["ST-02", "Stenter 2", "Finishing", "Bruckner", "10 chambers"], ["SF-PRC", "Sanforiser", "Finishing", "Monforts", "60 m/min"],
  ] as const) mc("unit_prc", "processing", code, name, type, make, 2018, cap, code === "JG-02" ? "maintenance" : "running");
  for (let n = 1; n <= 18; n++) mc("unit_gmt", "garments", `LN-${pad(n)}`, `Sewing line ${n}`, n <= 8 ? "Shirt line" : n <= 14 ? "Knit line" : "Trouser line", "Juki", 2020, n <= 8 ? "42 operators" : "30 operators");

  for (const [dept, rows] of Object.entries({
    spinning: [["END", "End breaks", "Process"], ["DOFF", "Doffing delay", "Labour"], ["LAP", "Roller lapping", "Process"], ["RVG", "No roving", "Material"], ["MEC", "Mechanical fault", "Mechanical"], ["PWR", "Power failure", "Electrical"]],
    weaving: [["WRP", "Warp break", "Process"], ["WFT", "Weft break", "Process"], ["BMC", "Beam change", "Planned"], ["NOB", "No beam", "Material"], ["MEC", "Mechanical fault", "Mechanical"], ["PWR", "Power failure", "Electrical"]],
    knitting: [["YRN", "Yarn break", "Process"], ["NDL", "Needle change", "Mechanical"], ["QLT", "Quality change", "Planned"], ["NOY", "No yarn", "Material"], ["PWR", "Power failure", "Electrical"]],
    processing: [["SHD", "Shade correction", "Process"], ["NOF", "No fabric", "Material"], ["STM", "Low steam", "Electrical"], ["CLN", "Machine cleaning", "Planned"], ["MEC", "Mechanical fault", "Mechanical"]],
    garments: [["FED", "No cut parts", "Material"], ["STY", "Style change", "Planned"], ["ABS", "Absenteeism", "Labour"], ["MEC", "Machine fault", "Mechanical"], ["QLT", "Quality rework", "Process"]],
  })) for (const [c, name, group] of rows) add("stopReasons", { code: `${dept.slice(0, 3).toUpperCase()}-${c}`, name, dept, group });

  for (const [code, name, dept, severity, points] of [
    ["SLB", "Slub", "spinning", "minor", 1], ["NEP", "Neps", "spinning", "minor", 1], ["CV", "Count variation", "spinning", "major", 0], ["HRY", "High hairiness", "spinning", "major", 0],
    ["BRP", "Broken pick", "weaving", "major", 2], ["DBP", "Double pick", "weaving", "major", 2], ["MSE", "Missing end", "weaving", "major", 3], ["FLT", "Float", "weaving", "major", 3], ["STM", "Starting mark", "weaving", "minor", 2], ["REE", "Reed mark", "weaving", "minor", 1], ["OIL", "Oil stain", "weaving", "critical", 4],
    ["NDL", "Needle line", "knitting", "major", 3], ["HOL", "Hole", "knitting", "critical", 4], ["DRP", "Drop stitch", "knitting", "critical", 4], ["BAR", "Barre", "knitting", "major", 3],
    ["SHV", "Shade variation", "processing", "critical", 4], ["DYS", "Dye stain", "processing", "critical", 4], ["CRM", "Crease mark", "processing", "major", 3], ["BOW", "Bowing", "processing", "major", 2], ["PRM", "Misprint", "processing", "critical", 4],
    ["SKP", "Skipped stitch", "garments", "major", 0], ["PUC", "Puckering", "garments", "minor", 0], ["OPN", "Open seam", "garments", "critical", 0], ["MES", "Measurement out", "garments", "critical", 0], ["SPT", "Soil spot", "garments", "minor", 0],
  ] as const) add("defects", { code, name, dept, severity, points });

  for (const [code, name, family, hex, L, a, b, depth] of [
    ["SH-101", "Optic white", "White", "#f4f6fb", 9420, 180, -980, 0], ["SH-114", "Ivory", "White", "#f3ead8", 9230, 60, 980, 20], ["SH-205", "Mid grey", "Grey", "#9297a0", 6180, -20, -520, 90], ["SH-212", "Charcoal", "Grey", "#3c4048", 2720, 20, -460, 320],
    ["SH-301", "Sky", "Blue", "#a9c8e8", 7910, -380, -1980, 40], ["SH-318", "Indigo", "Blue", "#2f3f7f", 2860, 1480, -3820, 380], ["SH-322", "Navy", "Blue", "#1f2a4a", 1780, 420, -2060, 420], ["SH-331", "Teal", "Green", "#2f7f86", 4850, -2280, -920, 260],
    ["SH-402", "Madder rose", "Red", "#b24a63", 4560, 4320, 860, 240], ["SH-409", "Burgundy", "Red", "#6b1f34", 2380, 3480, 780, 400], ["SH-505", "Sage", "Green", "#8fa58b", 6580, -1240, 1180, 110], ["SH-511", "Olive", "Green", "#5d5f34", 3880, -520, 2280, 300],
    ["SH-603", "Mustard", "Yellow", "#d2a23a", 6980, 980, 5680, 180], ["SH-702", "Khaki", "Brown", "#b19a77", 6420, 380, 2180, 140], ["SH-805", "Lilac", "Violet", "#b9a7d3", 7080, 1420, -2080, 80], ["SH-901", "Jet black", "Black", "#15161a", 1080, 10, -160, 700],
  ] as const) add("shades", { code, name, family, hex, labL: L, labA: a, labB: b, depthBp: depth });

  for (const [code, name, dept] of [
    ["BLOW", "Blowroom", "spinning"], ["CARD", "Carding", "spinning"], ["DRAW1", "Breaker drawing", "spinning"], ["LAP", "Lap forming", "spinning"], ["COMB", "Combing", "spinning"], ["DRAW2", "Finisher drawing", "spinning"], ["SPEED", "Speed frame", "spinning"], ["RING", "Ring spinning", "spinning"], ["CONE", "Autoconing", "spinning"], ["PACKY", "Cone packing", "spinning"],
    ["WARP", "Warping", "weaving"], ["SIZE", "Sizing", "weaving"], ["DRIN", "Drawing in or knotting", "weaving"], ["WEAVE", "Weaving", "weaving"], ["GINSP", "Grey inspection", "weaving"], ["MEND", "Mending", "weaving"],
    ["KNIT", "Circular knitting", "knitting"], ["KINSP", "Knit inspection", "knitting"],
    ["SING", "Singeing", "processing"], ["DESZ", "Desizing", "processing"], ["SCBL", "Scouring and bleaching", "processing"], ["MERC", "Mercerising", "processing"], ["DYEC", "Cold pad batch dyeing", "processing"], ["DYES", "Soft flow dyeing", "processing"], ["PRINT", "Rotary printing", "processing"], ["WASH", "Washing off", "processing"], ["STEN", "Stentering", "processing"], ["SANF", "Sanforising", "processing"], ["COMP", "Compacting", "processing"], ["FINSP", "Finished inspection", "processing"],
    ["CUT", "Cutting", "garments"], ["FUSE", "Fusing", "garments"], ["SEW", "Sewing", "garments"], ["WASHG", "Garment wash", "garments"], ["TRIM", "Trimming and checking", "garments"], ["PRESS", "Pressing", "garments"], ["PACK", "Packing", "garments"],
  ] as const) add("processes", { code, name, dept, about: "" });
  for (const [code, name, dept, steps] of [
    ["R-CMB", "Combed ring yarn", "spinning", "BLOW CARD DRAW1 LAP COMB DRAW2 SPEED RING CONE PACKY"], ["R-CRD", "Carded ring yarn", "spinning", "BLOW CARD DRAW1 DRAW2 SPEED RING CONE PACKY"], ["R-WVN", "Woven grey", "weaving", "WARP SIZE DRIN WEAVE GINSP MEND"],
    ["R-KNT", "Knitted grey", "knitting", "KNIT KINSP"], ["R-WDY", "Woven, reactive dyed", "processing", "SING DESZ SCBL MERC DYEC WASH STEN SANF FINSP"], ["R-WPR", "Woven, reactive print", "processing", "SING DESZ SCBL MERC PRINT WASH STEN SANF FINSP"], ["R-KDY", "Knit, dyed", "processing", "SCBL DYES WASH STEN COMP FINSP"],
    ["R-SHT", "Woven shirt", "garments", "CUT FUSE SEW TRIM PRESS PACK"], ["R-TEE", "Knit top", "garments", "CUT SEW TRIM PRESS PACK"],
  ] as const) add("routes", { code, name, dept, processIds: steps.split(" ").map((s) => id(`processes:${s}`)) });

  return id;
}

/** Trading partners. All names are invented. */
export function seedParties(db: AppDb, admin: Ctx, id: (code: string) => string): void {
  const add = (ctx: Ctx, code: string, name: string, kinds: string[], city: string, state: string, stateCode: string, country: string, currency: string, term: string, limitLakh: number, contact: string) =>
    execute(
      db,
      saveMaster,
      {
        master: "parties",
        id: "",
        values: {
          code, name, kinds, city, state, stateCode, country, currency, contact,
          email: `${contact.split(" ")[0]!.toLowerCase()}@${code.toLowerCase().replace(/\W/g, "")}.example`,
          gstin: "", pan: "", payTermId: id(term), creditLimit: rupees(limitLakh * 100000),
        },
      },
      ctx,
    ).out.id;
  const rows: [string, string, string[], string, string, string, string, string, string, number, string][] = [
    ["C-HALDEN", "Halden & Rowe Clothing", ["customer"], "Manchester", "England", "96", "United Kingdom", "GBP", "LC60", 2600, "Oliver Trent"],
    ["C-NORDVA", "Nordvale Apparel AB", ["customer"], "Gothenburg", "Västra Götaland", "96", "Sweden", "EUR", "LC30", 2200, "Elin Forsberg"],
    ["C-BRIGHT", "Brightwater Outfitters Inc.", ["customer"], "Portland", "Oregon", "96", "United States", "USD", "LC60", 3200, "Dana Whitlock"],
    ["C-MAISON", "Maison Verrel", ["customer"], "Lyon", "Rhône", "96", "France", "EUR", "LC60", 1800, "Camille Aubert"],
    ["C-DUNEST", "Dunestar Trading LLC", ["customer"], "Dubai", "Dubai", "96", "United Arab Emirates", "AED", "A30", 1000, "Yusuf Rahmani"],
    ["C-SAHYA", "Sahyadri Shirtings", ["customer"], "Mumbai", "Maharashtra", "27", "India", "INR", "N45", 2400, "Anil Joglekar"],
    ["C-VARUNA", "Varunika Fashions", ["customer"], "Bengaluru", "Karnataka", "29", "India", "INR", "N30", 1000, "Shwetha Gowda"],
    ["C-PEARLK", "Pearlkraft Knitwear", ["customer"], "Ludhiana", "Punjab", "03", "India", "INR", "N45", 900, "Harleen Sodhi"],
    ["C-KALINK", "Kalinka Home Textiles", ["customer"], "Panipat", "Haryana", "06", "India", "INR", "N60", 1300, "Vikas Dahiya"],
    ["S-GINLEY", "Ginleaf Cotton Traders", ["supplier"], "Rajkot", "Gujarat", "24", "India", "INR", "N15", 0, "Bhavesh Vora"],
    ["S-KAPASV", "Kapasvani Ginning Co.", ["supplier"], "Guntur", "Andhra Pradesh", "37", "India", "INR", "ADV", 0, "Ramana Rao"],
    ["S-WHITEF", "Whitefield Organic Fibres", ["supplier"], "Indore", "Madhya Pradesh", "23", "India", "INR", "N15", 0, "Swati Jain"],
    ["S-ALPINF", "Alpin Fibre GmbH", ["supplier"], "Linz", "Upper Austria", "96", "Austria", "EUR", "LC30", 0, "Markus Ebner"],
    ["S-CHROMA", "Chromavale Dyestuffs", ["supplier"], "Vapi", "Gujarat", "24", "India", "INR", "N45", 0, "Ketan Desai"],
    ["S-SOLVEN", "Solvenka Chemicals", ["supplier"], "Ankleshwar", "Gujarat", "24", "India", "INR", "N45", 0, "Jignesh Shah"],
    ["S-BUTTON", "Buttonhouse Trims", ["supplier"], "Chennai", "Tamil Nadu", "33", "India", "INR", "N30", 0, "Revathi Mani"],
    ["S-CARTON", "Cartonworks Packaging", ["supplier"], "Coimbatore", "Tamil Nadu", "33", "India", "INR", "N30", 0, "Prakash Samy"],
    ["S-REEDCO", "Reedcraft Spares", ["supplier"], "Surat", "Gujarat", "24", "India", "INR", "N30", 0, "Nilesh Lad"],
    ["S-VARNIK", "Varnikala Colour House", ["supplier"], "Ahmedabad", "Gujarat", "24", "India", "INR", "N60", 0, "Hiral Parikh"],
    ["S-ZARIVA", "Zarivale Trims", ["supplier"], "Tiruppur", "Tamil Nadu", "33", "India", "INR", "N15", 0, "Fathima Noor"],
    ["S-BOXVAL", "Boxvalley Corrugators", ["supplier"], "Erode", "Tamil Nadu", "33", "India", "INR", "N45", 0, "Kumaravel P"],
    ["S-LOOMFT", "Loomfitter Industrial Spares", ["supplier"], "Ahmedabad", "Gujarat", "24", "India", "INR", "N30", 0, "Devang Soni"],
    ["J-PADMAW", "Padmasali Weaving Works", ["jobworker"], "Somanur", "Tamil Nadu", "33", "India", "INR", "N15", 0, "Murugan K"],
    ["J-THREAD", "Threadline Embroidery", ["jobworker"], "Tiruppur", "Tamil Nadu", "33", "India", "INR", "N15", 0, "Asma Begum"],
    ["J-CLEARW", "Clearwash Garment Laundry", ["jobworker"], "Tiruppur", "Tamil Nadu", "33", "India", "INR", "N15", 0, "David Raj"],
    ["J-SUNBLE", "Sunbleach Processors", ["jobworker", "customer"], "Erode", "Tamil Nadu", "33", "India", "INR", "N30", 400, "Gowri Shankar"],
    ["A-INDUSA", "Indusa Agencies", ["agent"], "Mumbai", "Maharashtra", "27", "India", "INR", "N30", 0, "Percy Mistry"],
    ["A-HARBOR", "Harbour Sourcing Ltd", ["agent"], "London", "England", "96", "United Kingdom", "GBP", "N30", 0, "Grace Adeyemi"],
    ["T-KOVAIR", "Kovai Roadlines", ["transporter"], "Coimbatore", "Tamil Nadu", "33", "India", "INR", "N15", 0, "Senthil V"],
    ["T-PORTWY", "Portway Shipping Agents", ["transporter"], "Thoothukudi", "Tamil Nadu", "33", "India", "INR", "N15", 0, "Anthony Pereira"],
  ];
  for (const [code, name, kinds, city, state, sc, country, cur, term, lim, contact] of rows) add(admin, code, name, kinds, city, state, sc, country, cur, term, lim, contact);
}
