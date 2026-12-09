/** Questions about the process house, the garment factory and quality. */
import { type Dept } from "@/config/modules";
import { addDays, diffDays, fmtDayShort } from "@/engine/dates";
import { fmtInt, fmtMoneyShort, fmtPct, fmtQu } from "@/engine/num";
import { can, type R } from "@/domain/core";
import { lineRows } from "@/domain/garments/queries";
import { batchRows, rightFirstTime } from "@/domain/processing/queries";
import { COMPLAINT_KIND, aqlPassRate, aqlsOf, certState, complaintsOf, holdsOf, ncrsOf, overdue } from "@/domain/quality/queries";
import type { Unit } from "@/domain/schema";
import type { Ask, Intent } from "./types";

const n = (x: number, one: string, many = `${one}s`): string => `${x} ${x === 1 ? one : many}`;
const unitsOf = (r: R, tenantId: string, dept: Dept): Unit[] => r.all("units").filter((u) => u.tenantId === tenantId && u.dept === dept && u.active);
const sees = (module: Dept | "quality") => ({ r, user }: Ask) => can(r, user.id, module, "view");
const who = (r: R, id: string): string => r.get("users", id)?.name ?? "";
const NCR_STATE = { open: "Open", action: "Being put right", verify: "To be checked", closed: "Closed" } as const;
const COMPLAINT_STATE = { open: "Open", investigating: "Looking into it", answered: "Answered", closed: "Closed" } as const;

/** Asked before the stock questions, which would take "hold" for goods kept for an order. */
export const FINISH_FIRST: Intent[] = [
  {
    id: "quality-holds",
    example: "What is on quality hold?",
    words: /quality hold|on (quality )?hold|quarantin|kept back/i,
    allowed: sees("quality"),
    answer: ({ r, user, today }) => {
      const held = holdsOf(r, user.tenantId).filter((h) => h.status === "held");
      if (!held.length) return { text: "Nothing is on quality hold.", href: "/quality/holds", hrefLabel: "Open holds" };
      const oldest = held.reduce((a, h) => (h.date < a.date ? h : a), held[0]!);
      return {
        text: `${n(held.length, "lot is", "lots are")} on quality hold and cannot be issued. The oldest has waited since ${fmtDayShort(oldest.date)}, ${n(diffDays(today, oldest.date), "day")}.`,
        head: ["Hold", "Goods", "Lot", "Quantity", "Why"],
        rows: held.map((h) => {
          const item = r.get("items", h.itemId);
          return [h.number, item?.name ?? "", r.get("lots", h.lotId)?.code ?? "", fmtQu(h.qty, item?.uom), h.reason];
        }),
        href: "/quality/holds",
        hrefLabel: "Open holds",
      };
    },
  },
];

export const FINISH: Intent[] = [
  {
    id: "shade-waits",
    example: "Which batches are waiting on the shade?",
    words: /shade|top.?up|\bstrip(ped)?\b|dye batch/i,
    allowed: sees("processing"),
    answer: ({ r, user, today }) => {
      const rows = unitsOf(r, user.tenantId, "processing").flatMap((u) => batchRows(r, u.id));
      const waiting = rows.filter((x) => /^(Shade check|Top-up|Strip)/.test(x.waits));
      const rft = rightFirstTime(rows.filter((x) => x.b.date >= addDays(today, -30)).map((x) => x.b));
      const first = rft.checked ? ` Over 30 days ${fmtPct(rft.bp, 0)} of ${n(rft.checked, "batch", "batches")} passed at the first check.` : "";
      if (!waiting.length) return { text: `No batch is waiting on its shade.${first}`, href: "/processing/shade", hrefLabel: "Open the shade panel" };
      return {
        text: `${n(waiting.length, "batch is", "batches are")} waiting on the shade.${first}`,
        head: ["Batch", "Cloth", "Shade", "Waiting for", "Last ΔE"],
        rows: waiting.map((x) => [x.b.number, x.item?.name ?? "", x.shade?.code ?? "", x.waits, x.b.checks.length ? (x.b.checks.at(-1)!.de / 100).toFixed(2) : "–"]),
        href: "/processing/batches",
        hrefLabel: "Open batches",
      };
    },
  },
  {
    id: "sewing-lines",
    example: "How are the sewing lines doing today?",
    words: /sewing lines?|\blines?\b.*(behind|doing|target|today)|hourly board|\bdhu\b/i,
    allowed: sees("garments"),
    answer: ({ r, user, today, now }) => {
      const rows = unitsOf(r, user.tenantId, "garments").flatMap((u) => lineRows(r, u.id, today, now)).filter((x) => x.day && x.made > 0);
      if (!rows.length) return { text: "No sewing line has entered an hour yet today.", href: "/garments/hourly", hrefLabel: "Open the hourly board" };
      const made = rows.reduce((a, x) => a + x.made, 0);
      const target = rows.reduce((a, x) => a + x.target, 0);
      const behind = rows.filter((x) => x.target > 0).sort((a, b) => a.made / a.target - b.made / b.target)[0];
      return {
        text: `${n(rows.length, "line has", "lines have")} made ${fmtInt(made)} pieces today against ${fmtInt(target)} for the hours entered.${behind ? ` ${behind.line.code} is furthest behind, ${fmtInt(behind.made)} against ${fmtInt(behind.target)}.` : ""}`,
        head: ["Line", "Style", "Made", "Target so far", "Efficiency", "Faults per 100"],
        rows: rows.map((x) => [x.line.code, r.get("items", x.day!.itemId)?.name ?? "", fmtInt(x.made), fmtInt(x.target), fmtPct(x.effBp, 0), (x.dhu / 100).toFixed(1)]),
        href: "/garments/hourly",
        hrefLabel: "Open the hourly board",
      };
    },
  },
  {
    id: "ncr-open",
    example: "Which quality reports are overdue?",
    words: /\bncrs?\b|non.?conform|corrective|\bcapa\b|quality reports?/i,
    allowed: sees("quality"),
    answer: ({ r, user, today }) => {
      const open = ncrsOf(r, user.tenantId).filter((x) => x.status !== "closed");
      if (!open.length) return { text: "Every quality report is closed.", href: "/quality/ncr", hrefLabel: "Open reports" };
      const late = open.filter((x) => overdue(x, today));
      return {
        text: `${n(open.length, "report is", "reports are")} open; ${late.length ? `${n(late.length, "is", "are")} past the due date.` : "none is past its due date."}`,
        head: ["Report", "What", "Owner", "Due", "Now"],
        rows: [...late, ...open.filter((x) => !overdue(x, today))].map((x) => [x.number, x.what, who(r, x.ownerId), `${fmtDayShort(x.dueOn)}${overdue(x, today) ? ", late" : ""}`, NCR_STATE[x.status]]),
        href: "/quality/ncr",
        hrefLabel: "Open reports",
      };
    },
  },
  {
    id: "aql",
    example: "How are the AQL audits going?",
    words: /\baql\b|final audits?|final inspection/i,
    allowed: sees("quality"),
    answer: ({ r, user, today }) => {
      const rows = aqlsOf(r, user.tenantId).filter((x) => x.date >= addDays(today, -30));
      if (!rows.length) return { text: "No garment lot has had its final inspection in the last 30 days.", href: "/quality/aql", hrefLabel: "Open final inspection" };
      const rate = aqlPassRate(rows);
      return {
        text: `${rate.passed} of ${n(rate.lots, "lot")} passed final inspection in the last 30 days, ${fmtPct(rate.bp, 0)}. A failed lot is sorted and offered again.`,
        head: ["Inspection", "Day", "Order", "Style", "Pieces drawn", "Result"],
        rows: rows.map((x) => [x.number, fmtDayShort(x.date), r.get("salesOrders", x.orderId)?.number ?? "", r.get("items", x.itemId)?.name ?? "", fmtInt(x.sample), x.result === "pass" ? "Passed" : "Failed"]),
        href: "/quality/aql",
        hrefLabel: "Open final inspection",
      };
    },
  },
  {
    id: "certificates",
    example: "Which certificates end soon?",
    words: /certif|\bgots\b|oeko/i,
    allowed: sees("quality"),
    answer: ({ r, user, today }) => {
      const all = r.all("certs").filter((c) => c.tenantId === user.tenantId);
      const due = all.filter((c) => certState(c, today) !== "valid").sort((a, b) => (a.validTo < b.validTo ? -1 : 1));
      if (!due.length) return { text: `All ${n(all.length, "certificate")} run for more than two months.`, href: "/quality/certificates", hrefLabel: "Open certificates" };
      const ended = due.filter((c) => certState(c, today) === "ended").length;
      return {
        text: `${n(due.length - ended, "certificate ends", "certificates end")} within two months${ended ? ` and ${n(ended, "has", "have")} ended` : ""}.`,
        head: ["Standard", "Number", "Covers", "Ends", "Now"],
        rows: due.map((c) => [c.standard, c.number, c.scope, fmtDayShort(c.validTo), certState(c, today) === "ended" ? "Ended" : "Ends soon"]),
        href: "/quality/certificates",
        hrefLabel: "Open certificates",
      };
    },
  },
  {
    id: "complaints",
    example: "What are buyers complaining about?",
    words: /complain|buyer claims?/i,
    allowed: sees("quality"),
    answer: ({ r, user }) => {
      const open = complaintsOf(r, user.tenantId).filter((x) => x.status !== "closed");
      if (!open.length) return { text: "No buyer complaint is open.", href: "/quality/complaints", hrefLabel: "Open complaints" };
      const claimed = open.reduce((a, x) => a + x.claim, 0);
      return {
        text: `${n(open.length, "complaint is", "complaints are")} open${claimed ? `, with ${fmtMoneyShort(claimed)} claimed` : ""}.`,
        head: ["Complaint", "Buyer", "About", "What", "Now"],
        rows: open.map((x) => [x.number, r.get("parties", x.partyId)?.name ?? "", COMPLAINT_KIND[x.category], x.what, COMPLAINT_STATE[x.status]]),
        href: "/quality/complaints",
        hrefLabel: "Open complaints",
      };
    },
  },
];
