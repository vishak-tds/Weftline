import { z } from "zod";
import { addDays, fmtDay } from "@/engine/dates";
import { command, groupNumber, must, newId, notify, requireParty, rule, zDay, zNonNeg, zPos, zText, type T } from "../core";
import { deltaE76 } from "../textile/calc";
import { SAMPLE_TYPES, type Design, type Sample, type SampleRound, type SampleType, type Shade, type TechPack } from "../schema";
import { weaveFaults } from "./weave";

export const SAMPLE_NAME: Record<SampleType, string> = { labdip: "Lab dip", strikeoff: "Print strike-off", handloom: "Handloom", fit: "Fit sample", pp: "Pre-production sample", shipment: "Shipment sample" };
/** Colour samples need a shade, garment samples need a size. */
export const COLOUR_TYPES: SampleType[] = ["labdip"];
export const DESIGN_TYPES: SampleType[] = ["strikeoff", "handloom"];
export const GARMENT_TYPES: SampleType[] = ["fit", "pp", "shipment"];

/* ---------- designs ---------- */
const zWeave = z.object({ shafts: z.number().int(), threading: z.array(z.number().int()), peg: z.array(z.string()), warp: z.array(z.string().regex(/^#[0-9a-f]{6}$/i)).min(1, "Choose a warp colour."), weft: z.array(z.string().regex(/^#[0-9a-f]{6}$/i)).min(1, "Choose a weft colour.") });

export const saveDesign = command({
  name: "pd.saveDesign",
  module: "pd",
  action: "create",
  input: z.object({
    id: z.string(),
    code: zText("a code"),
    name: zText("a name"),
    kind: z.enum(["weave", "print", "style"]),
    partyId: z.string(),
    itemId: z.string(),
    season: z.string(),
    tags: z.string(),
    colours: z.array(z.string().regex(/^#[0-9a-f]{6}$/i)).max(12, "Use at most 12 colours."),
    active: z.boolean(),
  }),
  run: (tx, i, ctx): Design => {
    const code = i.code.toUpperCase();
    const clash = tx.all("designs").find((d) => d.tenantId === ctx.tenantId && d.code === code && d.id !== i.id);
    rule(!clash, `Code ${code} is already used by ${clash?.name}.`, "code");
    if (i.partyId) requireParty(tx, ctx, i.partyId, ["customer"]);
    if (i.itemId) must(tx, "items", i.itemId);
    if (i.id) {
      const before = must(tx, "designs", i.id);
      rule(before.kind === i.kind, "The kind of design cannot change.", "kind");
      return tx.update("designs", i.id, { ...i, code });
    }
    return tx.insert("designs", { ...i, code, id: newId(tx, "dsn"), tenantId: ctx.tenantId, by: ctx.userId, createdOn: ctx.today });
  },
  summary: (i, o) => `${i.id ? "Changed" : "Added"} design ${o.code} ${o.name}`,
  ref: (_i, o) => o.id,
});

export const saveWeave = command({
  name: "pd.saveWeave",
  module: "pd",
  action: "edit",
  input: z.object({ id: z.string(), weave: zWeave }),
  run: (tx, i): Design => {
    const d = must(tx, "designs", i.id);
    rule(d.kind === "weave", "Only a woven design has a weave.");
    const faults = weaveFaults(i.weave);
    rule(faults.length === 0, faults[0] ?? "");
    return tx.update("designs", d.id, { weave: i.weave });
  },
  summary: (i, o) => `Weave of ${o.code}: ${i.weave.shafts} shafts, ${i.weave.threading.length} ends by ${i.weave.peg.length} picks`,
  ref: (i) => i.id,
});

/* ---------- samples ---------- */
export const requestSample = command({
  name: "pd.requestSample",
  module: "pd",
  action: "create",
  input: z.object({
    type: z.enum(SAMPLE_TYPES),
    partyId: z.string(),
    orderId: z.string(),
    itemId: z.string(),
    shadeId: z.string(),
    designId: z.string(),
    size: z.string(),
    dueOn: zDay,
    note: z.string(),
  }),
  run: (tx, i, ctx): Sample => {
    requireParty(tx, ctx, i.partyId, ["customer"]);
    const item = tx.get("items", i.itemId);
    rule(item && item.tenantId === ctx.tenantId, "Choose an item.", "itemId");
    rule(i.dueOn >= ctx.today, "The due date has passed.", "dueOn");
    if (i.orderId) rule(must(tx, "salesOrders", i.orderId).partyId === i.partyId, "That order is from another buyer.", "orderId");
    if (COLOUR_TYPES.includes(i.type)) rule(tx.get("shades", i.shadeId)?.tenantId === ctx.tenantId, "Choose the shade to match.", "shadeId");
    if (DESIGN_TYPES.includes(i.type)) rule(tx.get("designs", i.designId)?.tenantId === ctx.tenantId, "Choose the design.", "designId");
    if (GARMENT_TYPES.includes(i.type)) {
      rule(item.kind === "garment", "Choose a garment style.", "itemId");
      rule(i.size.trim() !== "", "Choose a size.", "size");
    }
    return tx.insert("samples", { ...i, id: newId(tx, "smp"), tenantId: ctx.tenantId, number: groupNumber(tx, ctx, "sample", ctx.today), date: ctx.today, status: "requested", rounds: [], by: ctx.userId });
  },
  summary: (i, o) => `Requested ${SAMPLE_NAME[i.type].toLowerCase()} ${o.number}`,
  ref: (_i, o) => o.id,
});

export const startSample = command({
  name: "pd.startSample",
  module: "pd",
  action: "edit",
  input: z.object({ id: z.string() }),
  run: (tx, i): Sample => {
    rule(must(tx, "samples", i.id).status === "requested", "Work has already started.");
    return tx.update("samples", i.id, { status: "working" });
  },
  summary: (_i, o) => `Started ${o.number}`,
  ref: (i) => i.id,
});

const zOption = z.object({
  code: zText("an option letter"),
  note: z.string(),
  lab: z.tuple([z.number().int(), z.number().int(), z.number().int()]).optional(),
  recipe: z.array(z.object({ itemId: z.string(), gpl: zPos })),
});
export const sendSample = command({
  name: "pd.sendSample",
  module: "pd",
  action: "edit",
  input: z.object({ id: z.string(), courier: z.string(), options: z.array(zOption).min(1, "Add at least one option.").max(6, "Send at most six options.") }),
  run: (tx, i, ctx): Sample => {
    const s = must(tx, "samples", i.id);
    rule(["requested", "working", "rejected"].includes(s.status), "This sample is already with the buyer or closed.");
    const codes = i.options.map((o) => o.code.toUpperCase());
    rule(new Set(codes).size === codes.length, "Two options have the same letter.", "options");
    i.options.forEach((o, n) => {
      if (s.type === "labdip") {
        rule(o.lab, "Enter the measured colour.", `options.${n}.lab`);
        rule(o.lab[0] >= 0 && o.lab[0] <= 10_000, "L* runs from 0 to 100.", `options.${n}.lab`);
      }
      for (const x of o.recipe) {
        const kind = must(tx, "items", x.itemId).kind;
        rule(kind === "dye" || kind === "chemical", "A recipe uses dyes and chemicals only.", `options.${n}.recipe`);
      }
    });
    const round: SampleRound = { round: s.rounds.length + 1, sentOn: ctx.today, courier: i.courier, options: i.options.map((o, n) => ({ ...o, code: codes[n]!, decision: "" })), decidedOn: "", comment: "", result: "" };
    return tx.update("samples", s.id, { status: "sent", rounds: [...s.rounds, round] });
  },
  summary: (_i, o) => `Sent ${o.number}, round ${o.rounds.length}, to the buyer`,
  ref: (i) => i.id,
});

export const decideSample = command({
  name: "pd.decideSample",
  module: "pd",
  action: "approve",
  input: z.object({ id: z.string(), approved: z.array(z.string()), comment: z.string() }),
  run: (tx, i, ctx): Sample => {
    const s = must(tx, "samples", i.id);
    rule(s.status === "sent", "This sample is not with the buyer.");
    const last = s.rounds[s.rounds.length - 1]!;
    for (const c of i.approved) rule(last.options.some((o) => o.code === c), `There is no option ${c}.`);
    const ok = i.approved.length > 0;
    rule(ok || i.comment.trim().length > 0, "Say what the buyer did not accept.", "comment");
    const done: SampleRound = { ...last, decidedOn: ctx.today, comment: i.comment.trim(), result: ok ? "approved" : "rejected", options: last.options.map((o) => ({ ...o, decision: i.approved.includes(o.code) ? "approved" : "rejected" })) };
    if (!ok) notify(tx, ctx, { roleId: "role_merch", tone: "warn", title: `${s.number} rejected by the buyer`, body: i.comment.trim(), href: `/orders/samples?id=${s.id}` });
    return tx.update("samples", s.id, { status: ok ? "approved" : "rejected", rounds: [...s.rounds.slice(0, -1), done] });
  },
  summary: (i, o) => `${o.number} ${o.status} by the buyer${i.approved.length ? `, option ${i.approved.join(", ")}` : ""}`,
  ref: (i) => i.id,
});

export const dropSample = command({
  name: "pd.dropSample",
  module: "pd",
  action: "cancel",
  input: z.object({ id: z.string(), reason: zText("why it is being dropped") }),
  run: (tx, i): Sample => {
    const s = must(tx, "samples", i.id);
    rule(!["approved", "dropped"].includes(s.status), `This sample is already ${s.status}.`);
    return tx.update("samples", s.id, { status: "dropped", note: s.note ? `${s.note}\nDropped: ${i.reason}` : `Dropped: ${i.reason}` });
  },
  summary: (i, o) => `Dropped ${o.number}: ${i.reason}`,
  ref: (i) => i.id,
});

/** Colour difference of a lab dip from its target shade. */
export const dipDelta = (shade: Pick<Shade, "labL" | "labA" | "labB">, lab: [number, number, number]): number => deltaE76([shade.labL / 100, shade.labA / 100, shade.labB / 100], [lab[0] / 100, lab[1] / 100, lab[2] / 100]);
/** Samples the buyer has held longer than this are chased. */
export const CHASE_DAYS = 7;
export const chaseFrom = (sentOn: string): string => addDays(sentOn, CHASE_DAYS);

/* ---------- tech packs ---------- */
const zPack = z.object({
  id: z.string(),
  itemId: z.string().min(1, "Choose a garment style."),
  partyId: z.string(),
  bom: z.array(z.object({ id: z.string(), itemId: z.string(), placement: z.string(), perPc: zPos, wastageBp: zNonNeg.max(5000, "Wastage cannot be more than 50%.") })),
  measures: z.array(z.object({ id: z.string(), point: zText("a measuring point"), tol: zNonNeg, bySize: z.record(z.string(), zNonNeg) })),
  ops: z.array(z.object({ id: z.string(), name: zText("an operation"), stitch: z.string(), spi: zNonNeg, smv: zNonNeg })),
  wash: z.string(),
  packing: z.string(),
});
const withIds = <X extends { id: string }>(rows: X[]): X[] => rows.map((r, n) => ({ ...r, id: `r${n + 1}` }));
const styleOf = (tx: T, tenantId: string, id: string) => {
  const it = tx.get("items", id);
  rule(it && it.tenantId === tenantId && it.kind === "garment", "Choose a garment style.", "itemId");
  return it;
};
export const saveTechPack = command({
  name: "pd.saveTechPack",
  module: "pd",
  action: "create",
  input: zPack,
  run: (tx, i, ctx): TechPack => {
    styleOf(tx, ctx.tenantId, i.itemId);
    if (i.partyId) requireParty(tx, ctx, i.partyId, ["customer"]);
    i.bom.forEach((b, n) => {
      const it = must(tx, "items", b.itemId);
      rule(["finished", "trim", "packing"].includes(it.kind), `${it.name} is not cloth, a trim or packing.`, `bom.${n}.itemId`);
    });
    const body = { ...i, bom: withIds(i.bom), measures: withIds(i.measures), ops: withIds(i.ops) };
    if (i.id) {
      rule(must(tx, "techPacks", i.id).status === "draft", "An issued tech pack is fixed. Start a new version.");
      return tx.update("techPacks", i.id, body);
    }
    const versions = tx.by("techPacks", "item", i.itemId);
    rule(!versions.some((v) => v.status === "draft"), "This style already has a draft tech pack.", "itemId");
    return tx.insert("techPacks", { ...body, id: newId(tx, "tp"), tenantId: ctx.tenantId, version: Math.max(0, ...versions.map((v) => v.version)) + 1, status: "draft", issuedOn: "", by: ctx.userId });
  },
  summary: (i, o, r) => `${i.id ? "Changed" : "Added"} tech pack ${r.get("items", o.itemId)?.code} version ${o.version}`,
  ref: (_i, o) => o.id,
});

export const issueTechPack = command({
  name: "pd.issueTechPack",
  module: "pd",
  action: "post",
  input: z.object({ id: z.string() }),
  run: (tx, i, ctx): TechPack => {
    const p = must(tx, "techPacks", i.id);
    rule(p.status === "draft", "This version is already issued.");
    const style = must(tx, "items", p.itemId);
    rule(p.bom.some((b) => must(tx, "items", b.itemId).kind === "finished"), "Add the cloth to the bill of materials.");
    rule(p.measures.length > 0, "Add the measurements.");
    rule(p.ops.length > 0, "Add the sewing operations.");
    const sizes = sizeNames(tx, ctx.tenantId, String(style.attrs.sizeSet ?? ""));
    for (const m of p.measures) for (const s of sizes) rule((m.bySize[s] ?? 0) > 0, `${m.point} has no measurement for size ${s}.`);
    notify(tx, ctx, { roleId: "role_garments", tone: "info", title: `Tech pack issued: ${style.code}`, body: `${style.name}, version ${p.version}, ${fmtDay(ctx.today)}`, href: `/orders/techpacks/${p.id}` });
    return tx.update("techPacks", p.id, { status: "issued", issuedOn: ctx.today });
  },
  summary: (_i, o, r) => `Issued tech pack ${r.get("items", o.itemId)?.code} version ${o.version}`,
  ref: (i) => i.id,
});
const sizeNames = (tx: T, tenantId: string, code: string): string[] =>
  (tx.all("sizeSets").find((s) => s.tenantId === tenantId && s.code === code)?.sizes ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

export const reviseTechPack = command({
  name: "pd.reviseTechPack",
  module: "pd",
  action: "create",
  input: z.object({ id: z.string() }),
  run: (tx, i, ctx): TechPack => {
    const p = must(tx, "techPacks", i.id);
    rule(p.status === "issued", "Change the draft instead.");
    const versions = tx.by("techPacks", "item", p.itemId);
    rule(!versions.some((v) => v.status === "draft"), "A newer draft already exists.");
    return tx.insert("techPacks", { ...p, id: newId(tx, "tp"), version: Math.max(...versions.map((v) => v.version)) + 1, status: "draft", issuedOn: "", by: ctx.userId });
  },
  summary: (_i, o, r) => `Started tech pack ${r.get("items", o.itemId)?.code} version ${o.version}`,
  ref: (_i, o) => o.id,
});
