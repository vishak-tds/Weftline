import { addDays, diffDays, fmtDay, fmtMonth, type Day } from "@/engine/dates";
import { fmtMoneyShort, fmtQty } from "@/engine/num";
import type { R } from "../core";
import type { Alert } from "../daily";
import { compareOffers, contractProgress, poOpenInr, supplyBoard, toReorder } from "./queries";

const RANK = { bad: 0, warn: 1, info: 2 } as const;
const days = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;

/** What on the buying side needs someone today, worst first. */
export function supplyAlerts(r: R, tenantId: string, today: Day): Alert[] {
  const out: Alert[] = [];
  const party = (id: string) => r.get("parties", id)?.name ?? "";
  const b = supplyBoard(r, tenantId, today);
  for (const p of b.late) {
    const late = diffDays(today, p.dueOn);
    out.push({ id: `po.${p.id}`, tone: late > 7 ? "bad" : "warn", dept: "group", title: `${p.number} is ${days(late)} late`, detail: `${party(p.partyId)}, ${fmtMoneyShort(poOpenInr(p))} still to come`, href: `/supply/orders/${p.id}` });
  }
  for (const g of r.by("gateEntries", "status", "inside")) {
    if (g.tenantId !== tenantId) continue;
    const waited = diffDays(today, g.date);
    out.push({ id: `gate.${g.id}`, tone: waited > 0 ? "warn" : "info", dept: "group", title: `${g.vehicle} is inside, waiting to be received`, detail: `${party(g.partyId)}, came ${waited === 0 ? "today" : `${days(waited)} ago`}`, href: `/supply/gate?id=${g.id}` });
  }
  for (const x of b.rejected) {
    const old = diffDays(today, x.grn.date);
    const item = r.get("items", x.itemId);
    out.push({ id: `rej.${x.grn.id}.${x.itemId}`, tone: old > 15 ? "bad" : "warn", dept: "group", title: `${fmtQty(x.qty)} ${item?.uom}${item?.uom === "cone" && x.qty !== 1000 ? "s" : ""} rejected and still here`, detail: `${item?.name}, ${x.grn.number}, ${x.reason}`, href: `/supply/receipts/${x.grn.id}` });
  }
  for (const x of toReorder(r, tenantId, today)) out.push({ id: `low.${x.item.id}`, tone: x.free <= 0 ? "bad" : "warn", dept: "group", title: `${x.item.name} is under its reorder level`, detail: `${fmtQty(x.free)} ${x.item.uom} free, level ${fmtQty(x.item.reorderLevel)}${x.coming > 0 ? `, ${fmtQty(x.coming)} coming` : ", nothing on order"}`, href: `/supply/indents?new=1&item=${x.item.id}` });
  for (const q of r.all("rfqs")) {
    if (q.tenantId !== tenantId || q.status !== "open") continue;
    const n = compareOffers(r, q).offers.length;
    if (n === q.supplierIds.length) out.push({ id: `rfq.${q.id}`, tone: "info", dept: "group", title: `${q.number}: all ${n} offers are in`, detail: "Ready to compare and award", href: `/supply/rfqs/${q.id}` });
    else if (q.replyBy < today) out.push({ id: `rfq.${q.id}`, tone: "warn", dept: "group", title: `${q.number}: ${n} of ${q.supplierIds.length} offers came in time`, detail: `Replies were due ${fmtDay(q.replyBy)}`, href: `/supply/rfqs/${q.id}` });
  }
  for (const c of r.all("contracts")) {
    if (c.tenantId !== tenantId || c.status !== "open") continue;
    const due = c.deliveries.filter((d) => d.month < today.slice(0, 7)).reduce((a, d) => a + d.bales, 0);
    const behind = due - contractProgress(r, c).calledBales;
    const last = addDays(`${today.slice(0, 7)}-01`, -1);
    if (behind > 0) out.push({ id: `cct.${c.id}`, tone: "warn", dept: "group", title: `${c.number}: ${behind} bales not called off`, detail: `Agreed for delivery by ${fmtMonth(last)}, ${party(c.partyId)}`, href: `/supply/contracts?id=${c.id}` });
  }
  return out.sort((a, z) => RANK[a.tone] - RANK[z.tone]);
}
