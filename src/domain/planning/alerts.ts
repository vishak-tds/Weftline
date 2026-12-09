import { diffDays, fmtDayShort, type Day } from "@/engine/dates";
import { fmtQu } from "@/engine/num";
import type { R } from "../core";
import type { Alert } from "../daily";
import { jobsOf } from "../jobwork/queries";
import { materialPlan } from "./mrp";
import { planView, plansOf } from "./tna";

const days = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;

/** Plans, material and job work that need someone today, worst first. */
export function planAlerts(r: R, tenantId: string, today: Day, opts: { planning: boolean; jobwork: boolean }): Alert[] {
  const out: Alert[] = [];
  if (opts.planning) {
    for (const p of plansOf(r, tenantId)) {
      const v = planView(r, p, today);
      if (!v || v.risk !== "late") continue;
      if (v.buffer < 0) out.push({ id: `plan.${p.id}`, tone: "bad", dept: "group", title: `${v.order.number} now ends ${days(-v.buffer)} after its ship date`, detail: `${r.get("parties", v.order.partyId)?.name ?? ""}, ships ${fmtDayShort(v.order.shipDate)}`, href: `/planning/tna?id=${p.id}` });
      else {
        const t = v.tasks.find((x) => x.state === "late" && x.t.critical) ?? v.tasks.find((x) => x.state === "late");
        if (t) out.push({ id: `plan.${p.id}`, tone: "warn", dept: "group", title: `${v.order.number}: ${t.t.name}, ${days(diffDays(today, t.t.planned))} late`, detail: `Was due ${fmtDayShort(t.t.planned)}, ${days(v.buffer)} to spare before shipping`, href: `/planning/tna?id=${p.id}` });
      }
    }
    for (const m of materialPlan(r, tenantId, today)) {
      if (!m.late || m.toBuy <= 0) continue;
      out.push({ id: `buy.${m.item.id}`, tone: m.needBy < today ? "bad" : "warn", dept: "group", title: `Buy ${fmtQu(m.toBuy, m.item.uom)} of ${m.item.name} now`, detail: `Needed ${fmtDayShort(m.needBy)}, inside the supplier's lead time`, href: `/planning/materials?id=${m.item.id}` });
    }
  }
  if (opts.jobwork) {
    for (const j of jobsOf(r, tenantId, today)) {
      if (j.job.status !== "open") continue;
      if (j.job.way === "out" && j.left > 0 && j.daysLeft <= 60) out.push({ id: `job.year.${j.job.id}`, tone: j.daysLeft <= 15 ? "bad" : "warn", dept: "group", title: `${j.job.number}: goods must come back in ${days(Math.max(0, j.daysLeft))}`, detail: `${fmtQu(j.left, j.send?.uom)} still with ${j.party?.name ?? ""}`, href: `/jobwork/orders?id=${j.job.id}` });
      else if (j.left > 0 && j.job.dueOn < today) out.push({ id: `job.due.${j.job.id}`, tone: "warn", dept: "group", title: `${j.job.number} was due back ${fmtDayShort(j.job.dueOn)}`, detail: `${fmtQu(j.left, j.send?.uom)} still ${j.job.way === "out" ? `with ${j.party?.name ?? ""}` : "here"}`, href: `/jobwork/orders?id=${j.job.id}` });
      const old = j.unbilled.filter((m) => diffDays(today, m.date) > 7);
      if (old.length) out.push({ id: `job.bill.${j.job.id}`, tone: "info", dept: "group", title: `${j.job.number}: work back ${days(diffDays(today, old[0]!.date))} without a bill`, detail: `${old.length} ${old.length === 1 ? "challan" : "challans"}, ${j.party?.name ?? ""}`, href: `/jobwork/orders?id=${j.job.id}` });
    }
  }
  const rank = { bad: 0, warn: 1, info: 2 } as const;
  return out.sort((a, b) => rank[a.tone] - rank[b.tone]);
}
