import { diffDays, fmtDay, type Day } from "@/engine/dates";
import { fmtMoneyShort, fmtQty } from "@/engine/num";
import type { R } from "../core";
import type { Alert } from "../daily";
import { orderCover } from "../inventory/queries";
import { CHASE_DAYS } from "../pd/commands";
import { daysLeft, orderInr, orderNeeds } from "./queries";

/** Days before shipping by which everything should be in hand or on order. */
export const COVER_DAYS = 45;
const RANK = { bad: 0, warn: 1, info: 2 } as const;

/** What on the sales side needs someone today, worst first. */
export function orderAlerts(r: R, tenantId: string, today: Day): Alert[] {
  const out: Alert[] = [];
  const party = (id: string) => r.get("parties", id)?.name ?? "";
  for (const o of r.all("salesOrders")) {
    if (o.tenantId !== tenantId) continue;
    if (o.status === "confirmed") {
      const left = daysLeft(o, today);
      if (left < 0) out.push({ id: `late.${o.id}`, tone: "bad", dept: "group", title: `${o.buyerPo} is ${-left} ${left === -1 ? "day" : "days"} late`, detail: `${party(o.partyId)}, ${fmtMoneyShort(orderInr(o))}, was due ${fmtDay(o.shipDate)}`, href: `/orders/book/${o.id}` });
      else if (left <= COVER_DAYS) {
        const short = orderCover(r, o.id, orderNeeds(r, o)).filter((c) => c.short > 0);
        if (short.length) {
          const i = r.get("items", short[0]!.itemId);
          out.push({ id: `short.${o.id}`, tone: left <= 20 ? "bad" : "warn", dept: "group", title: `${o.buyerPo} is short of material, ships in ${left} days`, detail: `${fmtQty(short[0]!.short)} ${i?.uom} ${i?.name}${short.length > 1 ? ` and ${short.length - 1} more` : ""}`, href: `/orders/book/${o.id}` });
        }
      }
    }
  }
  for (const s of r.all("samples")) {
    if (s.tenantId !== tenantId) continue;
    const last = s.rounds[s.rounds.length - 1];
    if (s.status === "sent" && last && diffDays(today, last.sentOn) > CHASE_DAYS) out.push({ id: `chase.${s.id}`, tone: "warn", dept: "group", title: `${s.number} has been with the buyer ${diffDays(today, last.sentOn)} days`, detail: `${party(s.partyId)}, round ${last.round}`, href: `/orders/samples?id=${s.id}` });
    else if ((s.status === "requested" || s.status === "working" || s.status === "rejected") && s.dueOn < today) out.push({ id: `sample.${s.id}`, tone: "warn", dept: "group", title: `${s.number} was due ${fmtDay(s.dueOn)}`, detail: `${party(s.partyId)}, not sent yet`, href: `/orders/samples?id=${s.id}` });
  }
  for (const q of r.all("quotes")) {
    if (q.tenantId !== tenantId || q.status !== "sent") continue;
    const left = diffDays(q.validTill, today);
    if (left <= 5) out.push({ id: `quote.${q.id}`, tone: left < 0 ? "warn" : "info", dept: "group", title: left < 0 ? `Quote ${q.number} ran out on ${fmtDay(q.validTill)}` : `Quote ${q.number} ends ${left === 0 ? "today" : `in ${left} ${left === 1 ? "day" : "days"}`}`, detail: `${party(q.partyId)}, no answer yet`, href: `/orders/quotes?id=${q.id}` });
  }
  return out.sort((a, b) => RANK[a.tone] - RANK[b.tone]);
}
