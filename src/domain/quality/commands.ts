import { z } from "zod";
import { fmtQu } from "@/engine/num";
import { checkPeriod, command, groupNumber, must, newId, notFuture, notify, requireUnit, rule, zDay, zNonNeg, zPos, zText, type Ctx, type T } from "../core";
import { giveClaims, takeClaims } from "../inventory/commands";
import { balanceAt, drawPkgs } from "../inventory/packages";
import { freeAt } from "../inventory/queries";
import { postStock } from "../ledgers/stock";
import { placeFor } from "../org/places";
import type { AqlInspection, Certificate, Complaint, FabricTest, Hold, Ncr, QcCheck, QcPlan, Unit } from "../schema";

/* ---------- sampling by attributes ---------- */
/**
 * Single sampling, normal inspection, general level II, as the tables of ISO 2859-1 are usually reproduced.
 * Not checked against a licensed copy of the standard, so the screens say so.
 */
export const AQL_CODES: [code: string, upTo: number, sample: number][] = [
  ["A", 8, 2], ["B", 15, 3], ["C", 25, 5], ["D", 50, 8], ["E", 90, 13], ["F", 150, 20], ["G", 280, 32], ["H", 500, 50],
  ["J", 1200, 80], ["K", 3200, 125], ["L", 10_000, 200], ["M", 35_000, 315], ["N", 150_000, 500], ["P", 500_000, 800], ["Q", Number.MAX_SAFE_INTEGER, 1250],
];
/**
 * Accept and reject numbers by code letter. A code letter given as text is the table's arrow: use that letter's
 * plan, its sample size included.
 */
const PLANS: Record<number, Record<string, [number, number] | string>> = {
  250: { A: "C", B: "C", C: [0, 1], D: "C", E: [1, 2], F: [1, 2], G: [2, 3], H: [3, 4], J: [5, 6], K: [7, 8], L: [10, 11], M: [14, 15], N: [21, 22], P: "N", Q: "N" },
  400: { A: "B", B: [0, 1], C: "B", D: [1, 2], E: [1, 2], F: [2, 3], G: [3, 4], H: [5, 6], J: [7, 8], K: [10, 11], L: [14, 15], M: [21, 22], N: "M", P: "M", Q: "M" },
};
export const AQL_LEVELS = [250, 400] as const;
export interface AqlPlan {
  code: string;
  sample: number;
  ac: number;
  re: number;
}
/** The plan for a lot: code letter, pieces to draw, and how many faults it may have. */
export function aqlPlan(lot: number, aql: number): AqlPlan {
  const row = AQL_CODES.find(([, upTo]) => lot <= upTo) ?? AQL_CODES.at(-1)!;
  const table = PLANS[aql] ?? PLANS[250]!;
  let code = row[0];
  let cell = table[code]!;
  while (typeof cell === "string") {
    code = cell;
    cell = table[code]!;
  }
  const sample = AQL_CODES.find(([c]) => c === code)![2];
  // A lot smaller than the sample is looked at in full.
  return { code: row[0], sample: Math.min(sample, lot), ac: cell[0], re: cell[1] };
}

function unitOf(tx: T, ctx: Ctx, unitId: string): Unit {
  const u = tx.get("units", unitId);
  rule(u && u.tenantId === ctx.tenantId && u.dept !== "office", "Choose a production unit.", "unitId");
  requireUnit(tx, ctx, u.id);
  return u;
}

/* ---------- plans and checks ---------- */
const zPlanCheck = z.object({ name: zText("the check"), method: z.string(), unit: z.string(), min: z.number().int().optional(), max: z.number().int().optional(), every: z.string() });
export const saveQcPlan = command({
  name: "quality.plan",
  module: "quality",
  action: "edit",
  input: z.object({
    id: z.string(),
    code: zText("a code"),
    name: zText("a name"),
    stage: z.enum(["incoming", "process", "final"]),
    dept: z.string(),
    itemKind: z.string(),
    checks: z.array(zPlanCheck).min(1, "Add at least one check."),
    about: z.string(),
    active: z.boolean(),
  }),
  run: (tx, i, ctx): QcPlan => {
    i.checks.forEach((c, n) => rule(c.min === undefined || c.max === undefined || c.min <= c.max, "The lower limit is above the upper one.", `checks.${n}.min`));
    const code = i.code.trim().toUpperCase();
    const clash = tx.all("qcPlans").find((p) => p.tenantId === ctx.tenantId && p.code === code && p.id !== i.id);
    rule(!clash, `Plan ${code} already exists.`, "code");
    const row = { ...i, code, dept: i.dept as QcPlan["dept"], itemKind: i.itemKind as QcPlan["itemKind"] };
    if (i.id) return tx.update("qcPlans", must(tx, "qcPlans", i.id).id, row);
    return tx.insert("qcPlans", { ...row, id: newId(tx, "qcp"), tenantId: ctx.tenantId });
  },
  summary: (_i, o) => `Quality plan ${o.code} saved`,
  ref: (_i, o) => o.id,
});

export const recordCheck = command({
  name: "quality.check",
  module: "quality",
  action: "create",
  input: z.object({
    date: zDay,
    stage: z.enum(["incoming", "process"]),
    unitId: z.string().min(1, "Choose a unit."),
    planId: z.string().min(1, "Choose a plan."),
    refType: z.enum(["grn", "lot", "batch", "line", "pkg"]),
    refId: z.string(),
    itemId: z.string(),
    lotId: z.string(),
    sample: zPos,
    readings: z.array(z.number("Enter the reading.").int()),
    note: z.string(),
  }),
  run: (tx, i, ctx): QcCheck => {
    const unit = unitOf(tx, ctx, i.unitId);
    notFuture(i.date, ctx);
    const plan = must(tx, "qcPlans", i.planId);
    rule(plan.active, "That plan is no longer used.", "planId");
    rule(i.readings.length === plan.checks.length, "Enter every reading.", "readings");
    const readings = plan.checks.map((c, n) => {
      const value = i.readings[n]!;
      return { name: c.name, value, ok: (c.min === undefined || value >= c.min) && (c.max === undefined || value <= c.max) };
    });
    const result = readings.every((x) => x.ok) ? "pass" : "fail";
    const row = tx.insert("qcChecks", { ...i, id: newId(tx, "qcc"), tenantId: ctx.tenantId, number: groupNumber(tx, ctx, "qc", i.date), readings, result, by: ctx.userId });
    if (result === "fail") notify(tx, ctx, { roleId: "role_quality", tone: "warn", title: `${plan.name} failed at ${unit.name}`, body: readings.filter((x) => !x.ok).map((x) => x.name).join(", "), href: `/quality/checks?id=${row.id}` });
    return row;
  },
  summary: (_i, o) => `Check ${o.number}: ${o.result === "pass" ? "passed" : "failed"}`,
  ref: (_i, o) => o.id,
});

/* ---------- final inspection ---------- */
export const recordAql = command({
  name: "quality.aql",
  module: "quality",
  action: "create",
  input: z.object({
    date: zDay,
    unitId: z.string().min(1, "Choose a unit."),
    orderId: z.string().min(1, "Choose the order."),
    itemId: z.string().min(1, "Choose the style."),
    shadeId: z.string(),
    lotQty: zPos,
    cartons: zPos,
    aqlMajor: z.union([z.literal(250), z.literal(400)]),
    aqlMinor: z.union([z.literal(250), z.literal(400)]),
    found: z.array(z.object({ defectId: z.string().min(1, "Choose the fault."), level: z.enum(["critical", "major", "minor"]), count: zPos })),
    pkgIds: z.array(z.string()),
    inspector: zText("who inspected"),
    note: z.string(),
  }),
  run: (tx, i, ctx): AqlInspection => {
    unitOf(tx, ctx, i.unitId);
    notFuture(i.date, ctx);
    must(tx, "salesOrders", i.orderId);
    i.pkgIds.forEach((id, n) => rule(must(tx, "pkgs", id).kind === "carton", "Choose the cartons that were opened.", `pkgIds.${n}`));
    const major = aqlPlan(i.lotQty, i.aqlMajor);
    const minor = aqlPlan(i.lotQty, i.aqlMinor);
    const count = (level: string) => i.found.filter((f) => f.level === level).reduce((a, f) => a + f.count, 0);
    rule(count("critical") + count("major") + count("minor") <= Math.max(major.sample, minor.sample) * 3, "More faults than three a piece looks wrong.", "found");
    const pass = count("critical") === 0 && count("major") <= major.ac && count("minor") <= minor.ac;
    const row = tx.insert("aqls", { ...i, id: newId(tx, "aql"), tenantId: ctx.tenantId, number: groupNumber(tx, ctx, "aql", i.date), code: major.code, sample: Math.max(major.sample, minor.sample), result: pass ? "pass" : "fail", by: ctx.userId });
    if (!pass) notify(tx, ctx, { roleId: "role_garments", tone: "bad", title: `Final inspection ${row.number} failed`, body: `${must(tx, "salesOrders", i.orderId).number}: re-check the lot before it ships.`, href: `/quality/aql?id=${row.id}` });
    return row;
  },
  summary: (_i, o) => `Final inspection ${o.number}: ${o.result === "pass" ? "passed" : "failed"}`,
  ref: (_i, o) => o.id,
});

/* ---------- laboratory ---------- */
export const recordFabricTest = command({
  name: "quality.test",
  module: "quality",
  action: "create",
  input: z.object({
    date: zDay,
    unitId: z.string().min(1, "Choose a unit."),
    itemId: z.string().min(1, "Choose the cloth."),
    lotId: z.string(),
    batchId: z.string(),
    orderId: z.string(),
    results: z.array(z.object({ test: zText("the test"), method: z.string(), value: zText("the result"), need: z.string(), ok: z.boolean() })).min(1, "Add a test result."),
    lab: zText("the laboratory"),
    note: z.string(),
  }),
  run: (tx, i, ctx): FabricTest => {
    unitOf(tx, ctx, i.unitId);
    notFuture(i.date, ctx);
    if (i.batchId) rule(must(tx, "procBatches", i.batchId).itemId === i.itemId, "That batch is of another cloth.", "batchId");
    return tx.insert("fabricTests", { ...i, id: newId(tx, "ftt"), tenantId: ctx.tenantId, number: groupNumber(tx, ctx, "ftest", i.date), result: i.results.every((r) => r.ok) ? "pass" : "fail", by: ctx.userId });
  },
  summary: (_i, o) => `Test report ${o.number}: ${o.result === "pass" ? "passed" : "failed"}`,
  ref: (_i, o) => o.id,
});

/* ---------- non-conformance and corrective action ---------- */
export const NCR_FLOW: Ncr["status"][] = ["open", "action", "verify", "closed"];
export const raiseNcr = command({
  name: "quality.ncr",
  module: "quality",
  action: "create",
  input: z.object({
    date: zDay,
    unitId: z.string().min(1, "Choose a unit."),
    source: z.enum(["inspection", "complaint", "audit", "floor", "supplier"]),
    refId: z.string(),
    what: zText("what is wrong"),
    qty: z.string(),
    severity: z.enum(["minor", "major", "critical"]),
    containment: z.string(),
    ownerId: z.string().min(1, "Choose who answers for it."),
    dueOn: zDay,
  }),
  run: (tx, i, ctx): Ncr => {
    const unit = unitOf(tx, ctx, i.unitId);
    notFuture(i.date, ctx);
    rule(i.dueOn >= i.date, "The due date is before the report.", "dueOn");
    const owner = must(tx, "users", i.ownerId);
    rule(owner.active, "That person no longer works here.", "ownerId");
    const row = tx.insert("ncrs", { ...i, id: newId(tx, "ncr"), tenantId: ctx.tenantId, number: groupNumber(tx, ctx, "ncr", i.date), dept: unit.dept === "office" ? "" : unit.dept, cause: "", correction: "", corrective: "", preventive: "", status: "open", closedOn: "", verifiedBy: "", by: ctx.userId });
    notify(tx, ctx, { roleId: owner.roleId, tone: i.severity === "critical" ? "bad" : "warn", title: `Non-conformance ${row.number} for ${owner.name}`, body: i.what, href: `/quality/ncr?id=${row.id}` });
    return row;
  },
  summary: (_i, o) => `Non-conformance ${o.number} raised`,
  ref: (_i, o) => o.id,
});
export const answerNcr = command({
  name: "quality.ncrAnswer",
  module: "quality",
  action: "edit",
  input: z.object({ id: z.string(), containment: z.string(), cause: zText("the root cause"), correction: zText("what was put right"), corrective: zText("what stops it happening again"), preventive: z.string() }),
  run: (tx, i, ctx): Ncr => {
    const x = must(tx, "ncrs", i.id);
    unitOf(tx, ctx, x.unitId);
    rule(x.status === "open" || x.status === "action", "This report is with quality for checking.");
    return tx.update("ncrs", x.id, { ...i, status: "verify" });
  },
  summary: (_i, o) => `Non-conformance ${o.number} answered, waiting for checking`,
  ref: (i) => i.id,
});
export const startNcr = command({
  name: "quality.ncrStart",
  module: "quality",
  action: "edit",
  input: z.object({ id: z.string() }),
  run: (tx, i, ctx): Ncr => {
    const x = must(tx, "ncrs", i.id);
    unitOf(tx, ctx, x.unitId);
    rule(x.status === "open", "Work on this report has already started.");
    return tx.update("ncrs", x.id, { status: "action" });
  },
  summary: (_i, o) => `Work started on ${o.number}`,
  ref: (i) => i.id,
});
/** Quality checks the action worked before the report closes; if not, it goes back. */
export const verifyNcr = command({
  name: "quality.ncrVerify",
  module: "quality",
  action: "approve",
  input: z.object({ id: z.string(), date: zDay, effective: z.boolean(), note: z.string() }),
  run: (tx, i, ctx): Ncr => {
    const x = must(tx, "ncrs", i.id);
    rule(x.status === "verify", "Nothing to check yet: the cause and action are not in.");
    notFuture(i.date, ctx);
    rule(i.date >= x.date, "The check cannot come before the report.", "date");
    rule(x.ownerId !== ctx.userId, "Someone other than the owner checks the action.");
    if (!i.effective) {
      rule(i.note.trim(), "Say what is still wrong.", "note");
      return tx.update("ncrs", x.id, { status: "action", corrective: `${x.corrective}\nNot effective on ${i.date}: ${i.note.trim()}` });
    }
    return tx.update("ncrs", x.id, { status: "closed", closedOn: i.date, verifiedBy: ctx.userId });
  },
  summary: (i, o) => (i.effective ? `Non-conformance ${o.number} closed` : `Non-conformance ${o.number} sent back`),
  ref: (i) => i.id,
});

/* ---------- holds ---------- */
export const placeHold = command({
  name: "quality.hold",
  module: "quality",
  action: "create",
  input: z.object({
    date: zDay,
    itemId: z.string().min(1, "Choose the item."),
    lotId: z.string().min(1, "Choose the lot."),
    fromId: z.string().min(1, "Choose where it is."),
    qty: zPos,
    pkgIds: z.array(z.string()),
    reason: zText("why it is held"),
    ncrId: z.string(),
  }),
  run: (tx, i, ctx): Hold => {
    const from = must(tx, "locations", i.fromId);
    const unit = unitOf(tx, ctx, from.unitId);
    notFuture(i.date, ctx);
    checkPeriod(tx, unit.entityId, i.date);
    rule(from.use !== "hold", "These goods are already on hold.", "fromId");
    const hold = placeFor(tx, unit.id, "hold");
    const item = must(tx, "items", i.itemId);
    const at = { itemId: i.itemId, lotId: i.lotId, locationId: from.id };
    const here = balanceAt(tx, at);
    rule(here >= i.qty, `Not enough ${item.name} in ${from.name}: ${fmtQu(here, item.uom)} there.`, "qty");
    // Suspect goods are held whichever order they were kept for. The orders lose their claim while the goods are
    // held, and get it back if quality releases them.
    const claims = takeClaims(tx, at, i.qty - freeAt(tx, at, here));
    const id = newId(tx, "hld");
    const number = groupNumber(tx, ctx, "hold", i.date);
    const pkgIds = drawPkgs(tx, ctx, at, i.qty, { pkgIds: i.pkgIds, moveTo: hold.id }).map((d) => d.pkgId);
    const value = -postStock(tx, ctx, { ...at, date: i.date, qty: -i.qty, docType: "hold", docId: id, reason: `Hold ${number}` });
    postStock(tx, ctx, { ...at, locationId: hold.id, date: i.date, qty: i.qty, value, docType: "hold", docId: id, reason: `Hold ${number}` });
    if (i.ncrId) must(tx, "ncrs", i.ncrId);
    return tx.insert("holds", { ...i, id, tenantId: ctx.tenantId, number, unitId: unit.id, holdId: hold.id, pkgIds, claims, status: "held", decidedOn: "", decidedBy: "", decision: "", by: ctx.userId });
  },
  summary: (_i, o, r) => `Hold ${o.number}: ${fmtQu(o.qty, r.get("items", o.itemId)?.uom)} of ${r.get("items", o.itemId)?.name}`,
  ref: (_i, o) => o.id,
});
/** Released goods go back where they came from; rejected goods go to the waste yard to be sold as seconds. */
export const decideHold = command({
  name: "quality.holdDecide",
  module: "quality",
  action: "approve",
  input: z.object({ id: z.string(), date: zDay, release: z.boolean(), decision: zText("the decision") }),
  run: (tx, i, ctx): Hold => {
    const h = must(tx, "holds", i.id);
    rule(h.status === "held", "This hold has been decided.");
    const unit = unitOf(tx, ctx, h.unitId);
    notFuture(i.date, ctx);
    rule(i.date >= h.date, "The decision cannot come before the hold.", "date");
    checkPeriod(tx, unit.entityId, i.date);
    const to = i.release ? must(tx, "locations", h.fromId) : placeFor(tx, unit.id, "waste");
    const at = { itemId: h.itemId, lotId: h.lotId, locationId: h.holdId };
    const here = h.pkgIds.filter((id) => tx.get("pkgs", id)?.status === "open" && tx.get("pkgs", id)?.locationId === h.holdId);
    drawPkgs(tx, ctx, at, h.qty, { pkgIds: here, moveTo: to.id });
    const reason = `Hold ${h.number} ${i.release ? "released" : "rejected"}`;
    const value = -postStock(tx, ctx, { ...at, date: i.date, qty: -h.qty, docType: "hold", docId: h.id, reason });
    postStock(tx, ctx, { ...at, locationId: to.id, date: i.date, qty: h.qty, value, docType: "hold", docId: h.id, reason });
    if (i.release) giveClaims(tx, ctx, { ...at, locationId: to.id }, h.claims, i.date);
    return tx.update("holds", h.id, { status: i.release ? "released" : "rejected", decidedOn: i.date, decidedBy: ctx.userId, decision: i.decision });
  },
  summary: (i, o) => `Hold ${o.number} ${i.release ? "released" : "rejected"}`,
  ref: (i) => i.id,
});

/* ---------- certificates ---------- */
export const saveCertificate = command({
  name: "quality.certificate",
  module: "quality",
  action: "edit",
  input: z.object({
    id: z.string(),
    kind: z.enum(["site", "product"]),
    standard: zText("the standard"),
    issuer: zText("who issued it"),
    number: zText("the certificate number"),
    scope: z.string(),
    unitIds: z.array(z.string()),
    orderId: z.string(),
    lotIds: z.array(z.string()),
    validFrom: zDay,
    validTo: zDay,
    note: z.string(),
  }),
  run: (tx, i, ctx): Certificate => {
    rule(i.validTo >= i.validFrom, "It ends before it starts.", "validTo");
    rule(i.kind === "product" || i.unitIds.length > 0, "Choose the units it covers.", "unitIds");
    if (i.id) return tx.update("certs", must(tx, "certs", i.id).id, { ...i, by: ctx.userId });
    return tx.insert("certs", { ...i, id: newId(tx, "crt"), tenantId: ctx.tenantId, by: ctx.userId });
  },
  summary: (_i, o) => `${o.standard} certificate ${o.number} saved`,
  ref: (_i, o) => o.id,
});

/* ---------- complaints ---------- */
export const logComplaint = command({
  name: "quality.complaint",
  module: "quality",
  action: "create",
  input: z.object({
    date: zDay,
    partyId: z.string().min(1, "Choose the buyer."),
    orderId: z.string(),
    itemId: z.string(),
    category: z.enum(["shade", "measurement", "stitching", "fabric", "packing", "late", "other"]),
    what: zText("what the buyer says"),
    qty: zNonNeg,
    severity: z.enum(["minor", "major", "critical"]),
    claim: zNonNeg,
    currency: z.string().min(3),
  }),
  run: (tx, i, ctx): Complaint => {
    notFuture(i.date, ctx);
    const party = must(tx, "parties", i.partyId);
    rule(party.kinds.includes("customer"), "Choose a buyer.", "partyId");
    if (i.orderId) rule(must(tx, "salesOrders", i.orderId).partyId === party.id, "That order is from another buyer.", "orderId");
    const row = tx.insert("complaints", { ...i, id: newId(tx, "cmp"), tenantId: ctx.tenantId, number: groupNumber(tx, ctx, "complaint", i.date), status: "open", ncrId: "", answer: "", settled: 0, closedOn: "", by: ctx.userId });
    notify(tx, ctx, { roleId: "role_quality", tone: i.severity === "minor" ? "warn" : "bad", title: `Complaint ${row.number} from ${party.name}`, body: i.what, href: `/quality/complaints?id=${row.id}` });
    return row;
  },
  summary: (_i, o) => `Complaint ${o.number} logged`,
  ref: (_i, o) => o.id,
});
export const answerComplaint = command({
  name: "quality.complaintAnswer",
  module: "quality",
  action: "edit",
  input: z.object({ id: z.string(), ncrId: z.string(), answer: zText("the answer to the buyer") }),
  run: (tx, i): Complaint => {
    const x = must(tx, "complaints", i.id);
    rule(x.status !== "closed", "This complaint is closed.");
    if (i.ncrId) must(tx, "ncrs", i.ncrId);
    return tx.update("complaints", x.id, { ncrId: i.ncrId, answer: i.answer, status: "answered" });
  },
  summary: (_i, o) => `Complaint ${o.number} answered`,
  ref: (i) => i.id,
});
export const linkComplaint = command({
  name: "quality.complaintLink",
  module: "quality",
  action: "edit",
  input: z.object({ id: z.string(), ncrId: z.string().min(1, "Choose the report.") }),
  run: (tx, i): Complaint => {
    const x = must(tx, "complaints", i.id);
    rule(x.status === "open" || x.status === "investigating", "This complaint has been answered.");
    must(tx, "ncrs", i.ncrId);
    return tx.update("complaints", x.id, { ncrId: i.ncrId, status: "investigating" });
  },
  summary: (_i, o) => `Complaint ${o.number} under investigation`,
  ref: (i) => i.id,
});
export const closeComplaint = command({
  name: "quality.complaintClose",
  module: "quality",
  action: "approve",
  input: z.object({ id: z.string(), date: zDay, settled: zNonNeg }),
  run: (tx, i, ctx): Complaint => {
    const x = must(tx, "complaints", i.id);
    rule(x.status === "answered", "Answer the buyer before closing.");
    notFuture(i.date, ctx);
    rule(i.settled <= x.claim || x.claim === 0, "More is settled than was claimed.", "settled");
    return tx.update("complaints", x.id, { status: "closed", settled: i.settled, closedOn: i.date });
  },
  summary: (_i, o) => `Complaint ${o.number} closed`,
  ref: (i) => i.id,
});
