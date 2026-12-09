import { DEPTS, DEPT_INFO } from "@/config/modules";
import { fmtInt } from "@/engine/num";
import type { Item, ItemKind, Master, TableName } from "../schema";
import type { R } from "../core";
import * as calc from "../textile/calc";

export interface Option {
  value: string;
  label: string;
}
interface FieldBase {
  key: string;
  label: string;
  required?: boolean;
  hint?: string;
  unit?: string;
  /** Stored inside `attrs` instead of on the row. */
  attr?: boolean;
  /** Shown as a column in the list. */
  list?: boolean;
  section?: string;
  wide?: boolean;
  /** Whole number stored this many times larger than it is typed and shown. */
  scale?: number;
}
export type Field = FieldBase &
  (
    | { type: "text" | "textarea" | "int" | "dec" | "milli" | "money" | "percent" | "bool" | "hex" }
    | { type: "select" | "multi"; options: Option[] }
    /** "ref" stores an id, "refs" an ordered list of ids, "codeRef" the other record's code. */
    | { type: "ref" | "refs" | "codeRef"; table: TableName; where?: (row: Master) => boolean }
  );

export interface MasterDef {
  id: string;
  table: TableName;
  title: string;
  singular: string;
  about: string;
  group: "Trade" | "Materials" | "Plant" | "Technical" | "Commercial";
  icon: string;
  idPrefix: string;
  kind?: ItemKind;
  fields: Field[];
  /** Worked-out figures shown beside the form and on the record. */
  derived?: (values: Record<string, unknown>) => { label: string; value: string; note?: string }[];
}

const opts = (...v: string[]): Option[] => v.map((x) => ({ value: x, label: x }));
const deptOptions: Option[] = DEPTS.map((d) => ({ value: d, label: DEPT_INFO[d].name }));
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const fixed = (n: number, dp: number): string => (Number.isFinite(n) && n > 0 ? n.toFixed(dp) : "–");

const itemBase: Field[] = [
  { key: "code", label: "Code", type: "text", required: true, list: true, section: "Identity" },
  { key: "name", label: "Name", type: "text", required: true, list: true, section: "Identity", wide: true },
  { key: "uom", label: "Unit", type: "codeRef", table: "uoms", required: true, list: true, section: "Identity" },
  { key: "hsnId", label: "HSN", type: "ref", table: "hsn", required: true, section: "Commercial" },
  { key: "stdRate", label: "Standard rate", type: "money", section: "Commercial", list: true, hint: "For planning and demo valuation" },
  { key: "reorderLevel", label: "Reorder level", type: "milli", section: "Commercial" },
];
const kindIs =
  (...kinds: ItemKind[]) =>
  (row: Master): boolean =>
    kinds.includes((row as Item).kind);
const attr = (f: Omit<FieldBase, "attr" | "section"> & Record<string, unknown>): Field => ({ section: "Specification", ...f, attr: true }) as unknown as Field;

const item = (
  d: Pick<MasterDef, "id" | "title" | "singular" | "about" | "icon"> & { kind: ItemKind; fields: Field[]; derived?: MasterDef["derived"] },
): MasterDef => ({ table: "items", group: "Materials", idPrefix: "item", ...d, fields: [...itemBase.slice(0, 3), ...d.fields, ...itemBase.slice(3)] });

export const MASTERS: MasterDef[] = [
  {
    id: "parties",
    table: "parties",
    title: "Parties",
    singular: "party",
    about: "Customers, suppliers, job workers, agents, transporters and banks in one place. A new party waits for approval before it can be used.",
    group: "Trade",
    icon: "handshake",
    idPrefix: "party",
    fields: [
      { key: "code", label: "Code", type: "text", required: true, list: true, section: "Identity" },
      { key: "name", label: "Name", type: "text", required: true, list: true, section: "Identity", wide: true },
      {
        key: "kinds",
        label: "Roles",
        type: "multi",
        required: true,
        list: true,
        section: "Identity",
        wide: true,
        options: [
          { value: "customer", label: "Customer" },
          { value: "supplier", label: "Supplier" },
          { value: "jobworker", label: "Job worker" },
          { value: "agent", label: "Agent" },
          { value: "transporter", label: "Transporter" },
          { value: "bank", label: "Bank" },
        ],
      },
      { key: "contact", label: "Contact person", type: "text", section: "Contact" },
      { key: "email", label: "Email", type: "text", section: "Contact" },
      { key: "city", label: "City", type: "text", required: true, list: true, section: "Contact" },
      { key: "state", label: "State or region", type: "text", section: "Contact" },
      { key: "stateCode", label: "GST state code", type: "text", section: "Tax", hint: "Two digits; 96 for overseas" },
      { key: "country", label: "Country", type: "text", required: true, list: true, section: "Contact" },
      { key: "gstin", label: "GSTIN", type: "text", section: "Tax" },
      { key: "pan", label: "PAN", type: "text", section: "Tax" },
      { key: "currency", label: "Currency", type: "select", options: opts("INR", "USD", "EUR", "GBP", "AED"), required: true, section: "Terms" },
      { key: "payTermId", label: "Payment term", type: "ref", table: "payTerms", required: true, section: "Terms" },
      { key: "creditLimit", label: "Credit limit", type: "money", section: "Terms" },
    ],
  },
  item({
    id: "cotton",
    kind: "cotton",
    title: "Cotton and fibre",
    singular: "fibre",
    about: "Cotton varieties and other fibres with the HVI range you buy to.",
    icon: "cloud",
    fields: [
      attr({ key: "staple", label: "Staple length", type: "dec", unit: "mm", list: true }),
      attr({ key: "micronaire", label: "Micronaire", type: "dec", list: true }),
      attr({ key: "strength", label: "Strength", type: "dec", unit: "g/tex", list: true }),
      attr({ key: "trash", label: "Trash", type: "dec", unit: "%" }),
      attr({ key: "moisture", label: "Moisture", type: "dec", unit: "%" }),
      attr({ key: "origin", label: "Origin", type: "text" }),
    ],
  }),
  item({
    id: "mixing",
    kind: "mixing",
    title: "Mixings",
    singular: "mixing",
    about: "Fibre blends on the spinning floor, with the limits every laydown has to keep.",
    icon: "blend",
    fields: [
      attr({ key: "staple", label: "Staple length, at least", type: "dec", unit: "mm", list: true }),
      attr({ key: "micMin", label: "Micronaire, from", type: "dec", list: true }),
      attr({ key: "micMax", label: "Micronaire, to", type: "dec", list: true }),
      attr({ key: "strength", label: "Strength, at least", type: "dec", unit: "g/tex" }),
      attr({ key: "trash", label: "Trash, at most", type: "dec", unit: "%" }),
      attr({ key: "realisation", label: "Yarn realisation", type: "dec", unit: "%", list: true, hint: "Yarn expected from 100 kg of fibre" }),
      attr({ key: "blend", label: "Blend", type: "text", wide: true }),
    ],
  }),
  item({
    id: "yarn",
    kind: "yarn",
    title: "Yarns",
    singular: "yarn",
    about: "Counts, blends and twist. Tex, metric count and denier are worked out from the English count.",
    icon: "disc-3",
    fields: [
      attr({ key: "ne", label: "Count", type: "dec", unit: "Ne", required: true, list: true }),
      attr({ key: "ply", label: "Ply", type: "int", required: true, list: true }),
      attr({ key: "system", label: "System", type: "select", options: opts("Combed", "Carded", "Compact", "Open end", "Vortex"), list: true }),
      attr({ key: "blend", label: "Blend", type: "text", list: true }),
      attr({ key: "tpi", label: "Twist", type: "dec", unit: "TPI" }),
      attr({ key: "csp", label: "CSP target", type: "int" }),
      attr({ key: "use", label: "End use", type: "select", options: opts("Warp", "Weft", "Knitting", "Sewing") }),
      attr({ key: "mixing", label: "Spun from", type: "codeRef", table: "items", where: kindIs("mixing") }),
      attr({ key: "making", label: "Making cost", type: "dec", unit: "₹/kg", hint: "Wages, power and normal waste, added to the fibre" }),
    ],
    derived: (v) => {
      const ne = num(v.ne);
      const ply = Math.max(1, num(v.ply));
      const res = ne > 0 ? calc.resultantNe(ne, ply) : 0;
      return [
        { label: "Resultant count", value: res > 0 ? `${fixed(res, 1)} Ne` : "–" },
        { label: "Linear density", value: res > 0 ? `${fixed(calc.neToTex(res), 2)} tex` : "–" },
        { label: "Metric count", value: res > 0 ? `${fixed(calc.neToNm(res), 1)} Nm` : "–" },
        { label: "Denier", value: res > 0 ? fixed(calc.neToDenier(res), 0) : "–" },
        { label: "Length per kg", value: res > 0 ? `${fmtInt(Math.round(calc.neToNm(res) * 1000))} m` : "–" },
      ];
    },
  }),
  item({
    id: "grey",
    kind: "grey",
    title: "Grey fabrics",
    singular: "grey fabric",
    about: "Woven and knitted constructions. Weight, GSM and cover come from the construction, so a typing slip shows up at once.",
    icon: "grid-3x3",
    fields: [
      attr({ key: "structure", label: "Structure", type: "select", options: opts("Plain", "Twill 2/1", "Twill 3/1", "Satin", "Oxford", "Dobby", "Single jersey", "Pique", "Interlock", "Rib 1x1", "Fleece"), required: true, list: true }),
      attr({ key: "warpNe", label: "Warp count", type: "dec", unit: "Ne", list: true }),
      attr({ key: "weftNe", label: "Weft count", type: "dec", unit: "Ne", hint: "For knits, the yarn count" }),
      attr({ key: "epi", label: "Ends per inch", type: "int", list: true }),
      attr({ key: "ppi", label: "Picks per inch", type: "int", list: true }),
      attr({ key: "widthIn", label: "Grey width", type: "dec", unit: "in", required: true, list: true }),
      attr({ key: "warpCrimp", label: "Warp crimp", type: "dec", unit: "%" }),
      attr({ key: "weftCrimp", label: "Weft crimp", type: "dec", unit: "%" }),
      attr({ key: "gsmKnit", label: "Knit GSM", type: "int", hint: "Knits only" }),
      attr({ key: "loopMm", label: "Loop length", type: "dec", unit: "mm", hint: "Knits only" }),
      attr({ key: "making", label: "Making cost", type: "dec", unit: "₹", hint: "Per metre woven or kg knitted, added to the yarn" }),
    ],
    derived: (v) => {
      const s = {
        warpNe: num(v.warpNe),
        weftNe: num(v.weftNe),
        epi: num(v.epi),
        ppi: num(v.ppi),
        widthIn: num(v.widthIn),
        warpCrimp: num(v.warpCrimp),
        weftCrimp: num(v.weftCrimp),
      };
      if (num(v.gsmKnit) > 0) {
        const w = s.widthIn * 2.54;
        return [
          { label: "Grams per metre", value: `${fixed(calc.gramsPerMetre(num(v.gsmKnit), w), 0)} g` },
          { label: "Tightness factor", value: s.weftNe > 0 && num(v.loopMm) > 0 ? fixed(calc.tightnessFactor(s.weftNe, num(v.loopMm)), 2) : "–" },
          { label: "Metres per kg", value: s.widthIn > 0 ? fixed(1000 / calc.gramsPerMetre(num(v.gsmKnit), w), 2) : "–" },
        ];
      }
      const ok = s.warpNe > 0 && s.weftNe > 0 && s.epi > 0 && s.ppi > 0 && s.widthIn > 0;
      return [
        { label: "Warp", value: ok ? `${fixed(calc.warpGramsPerMetre(s), 1)} g/m` : "–" },
        { label: "Weft", value: ok ? `${fixed(calc.weftGramsPerMetre(s), 1)} g/m` : "–" },
        { label: "GSM", value: ok ? fixed(calc.wovenGsm(s), 0) : "–" },
        { label: "Cover factor", value: ok ? fixed(calc.coverFactor(s), 1) : "–", note: "28 is full cover" },
        { label: "Total ends", value: ok ? fmtInt(Math.round(s.epi * s.widthIn)) : "–" },
      ];
    },
  }),
  item({
    id: "finished",
    kind: "finished",
    title: "Finished fabrics",
    singular: "finished fabric",
    about: "Dyed, printed and finished qualities, each made from a grey quality.",
    icon: "palette",
    fields: [
      attr({ key: "greyCode", label: "Made from", type: "codeRef", table: "items", where: kindIs("grey"), list: true }),
      attr({ key: "finish", label: "Finish", type: "select", options: opts("Bleached", "Reactive dyed", "Vat dyed", "Pigment print", "Reactive print", "Peach", "Soft silicone", "Wrinkle free"), required: true, list: true }),
      attr({ key: "widthCm", label: "Finished width", type: "dec", unit: "cm", list: true }),
      attr({ key: "gsm", label: "GSM", type: "int", list: true }),
      attr({ key: "shrinkWarp", label: "Shrinkage, warp", type: "dec", unit: "%" }),
      attr({ key: "shrinkWeft", label: "Shrinkage, weft", type: "dec", unit: "%" }),
      attr({ key: "making", label: "Making cost", type: "dec", unit: "₹", hint: "Per metre or kg finished, added to the grey" }),
    ],
    derived: (v) => [
      { label: "Grams per metre", value: num(v.gsm) > 0 && num(v.widthCm) > 0 ? `${fixed(calc.gramsPerMetre(num(v.gsm), num(v.widthCm)), 0)} g` : "–" },
      { label: "Metres per kg", value: num(v.gsm) > 0 && num(v.widthCm) > 0 ? fixed(1000 / calc.gramsPerMetre(num(v.gsm), num(v.widthCm)), 2) : "–" },
    ],
  }),
  item({
    id: "garment",
    kind: "garment",
    title: "Garment styles",
    singular: "style",
    about: "Styles with fabric consumption and sewing time.",
    icon: "shirt",
    fields: [
      attr({ key: "category", label: "Category", type: "select", options: opts("Shirt", "T-shirt", "Polo", "Trouser", "Dress", "Sweatshirt", "Bed set"), required: true, list: true }),
      attr({ key: "fabricCode", label: "Main fabric", type: "codeRef", table: "items", where: kindIs("finished", "grey"), list: true }),
      attr({ key: "sizeSet", label: "Size set", type: "codeRef", table: "sizeSets", list: true }),
      attr({ key: "consumption", label: "Fabric per piece", type: "dec", unit: "m or kg" }),
      attr({ key: "smv", label: "SMV", type: "dec", unit: "min", list: true }),
      attr({ key: "season", label: "Season", type: "text" }),
      attr({ key: "making", label: "Making cost", type: "dec", unit: "₹/pc", hint: "Cut, make and trim; a tenth is added at cutting, the rest at packing" }),
    ],
    derived: (v) => [
      { label: "Pieces per operator per shift", value: num(v.smv) > 0 ? fixed((480 / num(v.smv)) * 0.6, 1) : "–", note: "480 min at 60% efficiency" },
      { label: "Line of 30 per shift", value: num(v.smv) > 0 ? fixed(((480 * 30) / num(v.smv)) * 0.6, 0) : "–", note: "at 60% efficiency" },
    ],
  }),
  item({
    id: "dye",
    kind: "dye",
    title: "Dyes",
    singular: "dye",
    about: "Dyestuffs by class and strength.",
    icon: "droplet",
    fields: [
      attr({ key: "dyeClass", label: "Class", type: "select", options: opts("Reactive", "Vat", "Disperse", "Pigment", "Sulphur"), required: true, list: true }),
      attr({ key: "ci", label: "Colour index", type: "text", list: true }),
      attr({ key: "strength", label: "Strength", type: "dec", unit: "%", list: true }),
      attr({ key: "zdhc", label: "ZDHC level", type: "select", options: opts("Level 1", "Level 2", "Level 3", "Not listed"), list: true }),
    ],
  }),
  item({
    id: "chemical",
    kind: "chemical",
    title: "Chemicals and sizing",
    singular: "chemical",
    about: "Process chemicals, auxiliaries and sizing materials.",
    icon: "flask-conical",
    fields: [
      attr({ key: "use", label: "Use", type: "select", options: opts("Pretreatment", "Dyeing", "Finishing", "Printing", "Sizing", "Effluent"), required: true, list: true }),
      attr({ key: "form", label: "Form", type: "select", options: opts("Liquid", "Powder", "Flakes", "Granules"), list: true }),
      attr({ key: "zdhc", label: "ZDHC level", type: "select", options: opts("Level 1", "Level 2", "Level 3", "Not listed"), list: true }),
      attr({ key: "hazard", label: "Hazard", type: "select", options: opts("None", "Corrosive", "Oxidiser", "Flammable"), list: true }),
    ],
  }),
  item({
    id: "trim",
    kind: "trim",
    title: "Trims",
    singular: "trim",
    about: "Buttons, threads, labels and other garment trims.",
    icon: "circle-dot",
    fields: [
      attr({ key: "trimType", label: "Type", type: "select", options: opts("Button", "Thread", "Label", "Zip", "Interlining", "Elastic", "Tag"), required: true, list: true }),
      attr({ key: "size", label: "Size", type: "text", list: true }),
      attr({ key: "colour", label: "Colour", type: "text", list: true }),
    ],
  }),
  item({
    id: "packing",
    kind: "packing",
    title: "Packing material",
    singular: "packing item",
    about: "Cartons, polybags, cones and bale cloth.",
    icon: "package",
    fields: [
      attr({ key: "packType", label: "Type", type: "select", options: opts("Carton", "Polybag", "Cone", "Bale cloth", "Tape", "Hanger"), required: true, list: true }),
      attr({ key: "size", label: "Size", type: "text", list: true }),
    ],
  }),
  item({
    id: "spare",
    kind: "spare",
    title: "Spares",
    singular: "spare",
    about: "Maintenance spares and consumables.",
    icon: "wrench",
    fields: [
      attr({ key: "forDept", label: "Department", type: "select", options: deptOptions, required: true, list: true }),
      attr({ key: "critical", label: "Critical", type: "select", options: opts("Yes", "No"), list: true }),
    ],
  }),
  item({
    id: "waste",
    kind: "waste",
    title: "Waste",
    singular: "waste",
    about: "Waste that is weighed, kept and sold.",
    icon: "recycle",
    fields: [attr({ key: "from", label: "Comes from", type: "select", options: deptOptions, required: true, list: true }), attr({ key: "soft", label: "Type", type: "select", options: opts("Soft", "Hard", "Droppings", "Cut bits", "Rejects"), list: true })],
  }),
  {
    id: "machines",
    table: "machines",
    title: "Machines",
    singular: "machine",
    about: "Every production machine by unit, with make, year and state.",
    group: "Plant",
    icon: "cog",
    idPrefix: "mc",
    fields: [
      { key: "code", label: "Code", type: "text", required: true, list: true, section: "Identity" },
      { key: "name", label: "Name", type: "text", required: true, list: true, section: "Identity", wide: true },
      { key: "unitId", label: "Unit", type: "ref", table: "units", required: true, list: true, section: "Identity" },
      { key: "dept", label: "Department", type: "select", options: deptOptions, required: true, section: "Identity" },
      { key: "type", label: "Type", type: "text", required: true, list: true, section: "Specification" },
      { key: "make", label: "Make", type: "text", list: true, section: "Specification" },
      { key: "year", label: "Year", type: "int", list: true, section: "Specification" },
      { key: "capacity", label: "Capacity", type: "text", list: true, section: "Specification" },
      {
        key: "status",
        label: "State",
        type: "select",
        required: true,
        list: true,
        section: "Specification",
        options: [
          { value: "running", label: "Running" },
          { value: "stopped", label: "Stopped" },
          { value: "maintenance", label: "In maintenance" },
        ],
      },
    ],
  },
  {
    id: "stopReasons",
    table: "stopReasons",
    title: "Stop reasons",
    singular: "stop reason",
    about: "Why machines stop. Used by daily reports and floor entry.",
    group: "Plant",
    icon: "octagon-pause",
    idPrefix: "stp",
    fields: [
      { key: "code", label: "Code", type: "text", required: true, list: true },
      { key: "name", label: "Reason", type: "text", required: true, list: true, wide: true },
      { key: "dept", label: "Department", type: "select", options: deptOptions, required: true, list: true },
      { key: "group", label: "Group", type: "select", options: opts("Process", "Mechanical", "Electrical", "Material", "Labour", "Planned"), required: true, list: true },
    ],
  },
  {
    id: "defects",
    table: "defects",
    title: "Defects",
    singular: "defect",
    about: "Defect library with severity and four-point penalty.",
    group: "Technical",
    icon: "scan-search",
    idPrefix: "def",
    fields: [
      { key: "code", label: "Code", type: "text", required: true, list: true },
      { key: "name", label: "Defect", type: "text", required: true, list: true, wide: true },
      { key: "dept", label: "Department", type: "select", options: deptOptions, required: true, list: true },
      {
        key: "severity",
        label: "Severity",
        type: "select",
        required: true,
        list: true,
        options: [
          { value: "minor", label: "Minor" },
          { value: "major", label: "Major" },
          { value: "critical", label: "Critical" },
        ],
      },
      { key: "points", label: "Points", type: "int", list: true, hint: "Four-point penalty, 1 to 4" },
    ],
  },
  {
    id: "shades",
    table: "shades",
    title: "Shades",
    singular: "shade",
    about: "Shade library with standard L*a*b* values. Batches are matched against these.",
    group: "Technical",
    icon: "swatch-book",
    idPrefix: "shd",
    fields: [
      { key: "code", label: "Code", type: "text", required: true, list: true },
      { key: "name", label: "Shade", type: "text", required: true, list: true, wide: true },
      { key: "family", label: "Family", type: "select", options: opts("White", "Grey", "Blue", "Red", "Green", "Yellow", "Brown", "Violet", "Black"), required: true, list: true },
      { key: "hex", label: "Screen colour", type: "hex", required: true, list: true },
      { key: "labL", label: "L*", type: "int", scale: 100, list: true },
      { key: "labA", label: "a*", type: "int", scale: 100, list: true },
      { key: "labB", label: "b*", type: "int", scale: 100, list: true },
      { key: "depthBp", label: "Depth on weight of fabric", type: "percent" },
    ],
  },
  {
    id: "processes",
    table: "processes",
    title: "Processes",
    singular: "process",
    about: "Single steps that routes are built from.",
    group: "Technical",
    icon: "workflow",
    idPrefix: "prc",
    fields: [
      { key: "code", label: "Code", type: "text", required: true, list: true },
      { key: "name", label: "Process", type: "text", required: true, list: true, wide: true },
      { key: "dept", label: "Department", type: "select", options: deptOptions, required: true, list: true },
      { key: "about", label: "Notes", type: "textarea", wide: true },
    ],
  },
  {
    id: "routes",
    table: "routes",
    title: "Routes",
    singular: "route",
    about: "Ordered process steps for a product.",
    group: "Technical",
    icon: "route",
    idPrefix: "rte",
    fields: [
      { key: "code", label: "Code", type: "text", required: true, list: true },
      { key: "name", label: "Route", type: "text", required: true, list: true, wide: true },
      { key: "dept", label: "Department", type: "select", options: deptOptions, required: true, list: true },
      { key: "processIds", label: "Steps, in order", type: "refs", table: "processes", required: true, wide: true, list: true },
    ],
  },
  {
    id: "hsn",
    table: "hsn",
    title: "HSN and tax",
    singular: "HSN code",
    about: "Tax classification. A rate stays marked not verified until it is checked against an official source.",
    group: "Commercial",
    icon: "receipt-indian-rupee",
    idPrefix: "hsn",
    fields: [
      { key: "code", label: "HSN", type: "text", required: true, list: true },
      { key: "name", label: "Description", type: "text", required: true, list: true, wide: true },
      { key: "gstBp", label: "GST rate", type: "percent", list: true },
      { key: "verified", label: "Rate verified", type: "bool", list: true },
      { key: "source", label: "Source and date checked", type: "text", wide: true },
    ],
  },
  {
    id: "payTerms",
    table: "payTerms",
    title: "Payment terms",
    singular: "payment term",
    about: "Credit days and advance share used on orders and bills.",
    group: "Commercial",
    icon: "calendar-clock",
    idPrefix: "pt",
    fields: [
      { key: "code", label: "Code", type: "text", required: true, list: true },
      { key: "name", label: "Term", type: "text", required: true, list: true, wide: true },
      { key: "days", label: "Credit days", type: "int", list: true },
      { key: "advanceBp", label: "Advance", type: "percent", list: true },
    ],
  },
  {
    id: "currencies",
    table: "currencies",
    title: "Currencies",
    singular: "currency",
    about: "Rates locked into quotes, orders and purchase orders when they are made. These are demo figures, not market rates.",
    group: "Commercial",
    icon: "coins",
    idPrefix: "cur",
    fields: [
      { key: "code", label: "Code", type: "text", required: true, list: true },
      { key: "name", label: "Currency", type: "text", required: true, list: true, wide: true },
      { key: "symbol", label: "Symbol", type: "text", list: true },
      { key: "rate", label: "Rate for one unit", type: "money", required: true, list: true, hint: "In rupees" },
    ],
  },
  {
    id: "sizeSets",
    table: "sizeSets",
    title: "Size sets",
    singular: "size set",
    about: "Sizes offered together, in order.",
    group: "Commercial",
    icon: "ruler",
    idPrefix: "szs",
    fields: [
      { key: "code", label: "Code", type: "text", required: true, list: true },
      { key: "name", label: "Name", type: "text", required: true, list: true, wide: true },
      { key: "sizes", label: "Sizes", type: "text", required: true, list: true, wide: true, hint: "Separate with commas" },
    ],
  },
  {
    id: "uoms",
    table: "uoms",
    title: "Units of measure",
    singular: "unit",
    about: "Units and how many decimals each is shown with.",
    group: "Commercial",
    icon: "scale",
    idPrefix: "uom",
    fields: [
      { key: "code", label: "Code", type: "text", required: true, list: true },
      { key: "name", label: "Unit", type: "text", required: true, list: true, wide: true },
      { key: "decimals", label: "Decimals", type: "int", list: true },
    ],
  },
  {
    id: "accounts",
    table: "accounts",
    title: "Chart of accounts",
    singular: "account",
    about: "Ledger accounts. Accounts with a posting key receive automatic entries and cannot change type.",
    group: "Commercial",
    icon: "book-open",
    idPrefix: "acc",
    fields: [
      { key: "code", label: "Code", type: "text", required: true, list: true },
      { key: "name", label: "Account", type: "text", required: true, list: true, wide: true },
      {
        key: "type",
        label: "Type",
        type: "select",
        required: true,
        list: true,
        options: [
          { value: "asset", label: "Asset" },
          { value: "liability", label: "Liability" },
          { value: "equity", label: "Equity" },
          { value: "income", label: "Income" },
          { value: "expense", label: "Expense" },
        ],
      },
      { key: "group", label: "Group", type: "text", required: true, list: true },
      { key: "key", label: "Posting key", type: "text", hint: "Leave empty for ordinary accounts" },
    ],
  },
];

export const masterDef = (id: string): MasterDef | undefined => MASTERS.find((m) => m.id === id);

export function masterRows(r: R, def: MasterDef, tenantId: string): Master[] {
  const rows = def.kind ? (r.by("items", "kind", def.kind) as Master[]) : (r.all(def.table) as unknown as Master[]);
  return rows.filter((x) => x.tenantId === tenantId);
}

/** Flat values for the form: attrs are lifted to the top level. */
export function formValues(row: Master): Record<string, unknown> {
  const { attrs, ...rest } = row as unknown as Item & Record<string, unknown>;
  return { ...rest, ...(attrs ?? {}) };
}
