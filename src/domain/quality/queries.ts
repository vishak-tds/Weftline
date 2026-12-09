import { addDays, diffDays, type Day } from "@/engine/dates";
import { ratioBp, type BasisPoints } from "@/engine/num";
import { DEPTS, type Dept } from "@/config/modules";
import type { R } from "../core";
import { gradeSplit, inspectionsIn } from "../production/queries";
import type { AqlInspection, Certificate, Complaint, Hold, Ncr, QcPlan } from "../schema";

export const NCR_SOURCE: Record<Ncr["source"], string> = { inspection: "Inspection", complaint: "Buyer complaint", audit: "Audit", floor: "From the floor", supplier: "Supplier" };
export const COMPLAINT_KIND: Record<Complaint["category"], string> = { shade: "Shade", measurement: "Measurements", stitching: "Stitching", fabric: "Fabric fault", packing: "Packing", late: "Late delivery", other: "Other" };
export const STAGE_NAME = { incoming: "Incoming", process: "In process", final: "Final" } as const;

/** Whether a certificate still holds, and whether it ends within two months. */
export const certState = (c: Pick<Certificate, "validTo">, today: Day): "valid" | "soon" | "ended" => (c.validTo < today ? "ended" : diffDays(c.validTo, today) <= 60 ? "soon" : "valid");

const newest = <X extends { date: Day; number: string }>(rows: X[]): X[] => [...rows].sort((a, b) => (a.date === b.date ? (a.number < b.number ? 1 : -1) : a.date < b.date ? 1 : -1));
export const ncrsOf = (r: R, tenantId: string): Ncr[] => newest(r.all("ncrs").filter((x) => x.tenantId === tenantId));
export const holdsOf = (r: R, tenantId: string): Hold[] => newest(r.all("holds").filter((x) => x.tenantId === tenantId));
export const complaintsOf = (r: R, tenantId: string): Complaint[] => newest(r.all("complaints").filter((x) => x.tenantId === tenantId));
export const aqlsOf = (r: R, tenantId: string): AqlInspection[] => newest(r.all("aqls").filter((x) => x.tenantId === tenantId));
export const overdue = (x: Ncr, today: Day): boolean => x.status !== "closed" && x.dueOn < today;

/** First quality in each department that grades rolls, over a run of days. */
export function firstQuality(r: R, today: Day, days: number): { dept: Dept; rolls: number; bp: BasisPoints }[] {
  const from = addDays(today, -days);
  const to = addDays(today, -1);
  return DEPTS.filter((d) => d === "weaving" || d === "knitting" || d === "processing").map((dept) => {
    const rows = inspectionsIn(r, dept, from, to);
    return { dept, rolls: rows.length, bp: gradeSplit(rows).find((g) => g.grade === "A")?.shareBp ?? 0 };
  });
}
/** Final inspections passed at the first offer, in basis points. */
export function aqlPassRate(rows: AqlInspection[]): { lots: number; passed: number; bp: BasisPoints } {
  const passed = rows.filter((x) => x.result === "pass").length;
  return { lots: rows.length, passed, bp: ratioBp(passed, rows.length) };
}
/** Days an open report has been open, or took to close. */
export const ncrAge = (x: Ncr, today: Day): number => diffDays(x.closedOn || today, x.date);

/** Readings and limits are kept in hundredths. */
export const hundredths = (v: number): string => String(+(v / 100).toFixed(2));
export const limitText = (c: Pick<QcPlan["checks"][number], "min" | "max" | "unit">): string =>
  c.min !== undefined && c.max !== undefined ? `${hundredths(c.min)} to ${hundredths(c.max)} ${c.unit}` : c.min !== undefined ? `At least ${hundredths(c.min)} ${c.unit}` : c.max !== undefined ? `At most ${hundredths(c.max)} ${c.unit}` : "Noted only";
