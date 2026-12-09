/** Questions about plans and dates, capacity, material to buy, job work and order profit. */
import { DEPTS, DEPT_INFO } from "@/config/modules";
import { diffDays, fmtDayShort } from "@/engine/dates";
import { fmtMoneyShort, fmtPct, fmtQu, ratioBp } from "@/engine/num";
import { can, type R } from "@/domain/core";
import { profitsOf } from "@/domain/costing/queries";
import { INPUT_DAYS, itc04Period, jobsOf, partyStock } from "@/domain/jobwork/queries";
import { fmtLoad, weeklyLoad } from "@/domain/planning/capacity";
import { materialPlan } from "@/domain/planning/mrp";
import { planView, plansOf } from "@/domain/planning/tna";
import type { Ask, Intent } from "./types";

const n = (x: number, one: string, many = `${one}s`): string => `${x} ${x === 1 ? one : many}`;
const sees = (module: "planning" | "jobwork" | "costing") => ({ r, user }: Ask) => can(r, user.id, module, "view");
const party = (r: R, id: string): string => r.get("parties", id)?.name ?? "";
const views = (r: R, tenantId: string, today: string) => plansOf(r, tenantId).flatMap((p) => planView(r, p, today) ?? []);

export const PLAN: Intent[] = [
  {
    id: "behind-plan",
    example: "Which orders are behind plan?",
    words: /behind (the )?(plan|schedule)|at risk|replan|time.and.action|\bt ?& ?a\b|key dates?/i,
    allowed: sees("planning"),
    answer: ({ r, user, today }) => {
      const bad = views(r, user.tenantId, today).filter((v) => v.risk === "late" || v.risk === "risk");
      if (!bad.length) return { text: "Every planned order is on plan.", href: "/planning/tna", hrefLabel: "Open time and action" };
      const late = bad.filter((v) => v.risk === "late");
      return {
        text: `${n(late.length, "order has", "orders have")} a key date missed or a plan that runs past shipping; ${n(bad.length - late.length, "more is", "more are")} at risk.`,
        head: ["Order", "Buyer", "Ships", "Next task", "Spare days", "Status"],
        rows: bad.map((v) => [v.order.number, party(r, v.order.partyId), fmtDayShort(v.order.shipDate), v.next ? `${v.next.t.name}, ${fmtDayShort(v.next.t.planned)}` : "–", String(v.buffer), v.risk === "late" ? "Late" : "At risk"]),
        href: "/planning",
        hrefLabel: "Open planning",
      };
    },
  },
  {
    id: "capacity",
    example: "How full is the capacity this week?",
    words: /capacity|how full|\bload(ed)?\b|overload/i,
    allowed: sees("planning"),
    answer: ({ r, user, today }) => {
      const { depts } = weeklyLoad(r, user.tenantId, today, 4, undefined, materialPlan(r, user.tenantId, today));
      const rows = DEPTS.map((d) => {
        const w = depts[d][0]!;
        const peak = depts[d].reduce((a, x) => (x.cap && ratioBp(x.load, x.cap) > ratioBp(a.load, a.cap || 1) ? x : a), w);
        return { d, w, pct: w.cap ? ratioBp(w.load, w.cap) : 0, peak };
      });
      const top = rows.reduce((a, x) => (x.pct > a.pct ? x : a), rows[0]!);
      return {
        text: `${DEPT_INFO[top.d].name} is the fullest this week, at ${fmtPct(top.pct, 0)} of what its daily targets allow.${rows.some((x) => x.pct > 10_000) ? " Some departments are over capacity." : ""}`,
        head: ["Department", "This week", "Of capacity", "Fullest in four weeks"],
        rows: rows.map((x) => [DEPT_INFO[x.d].name, fmtLoad(x.d, x.w.load), x.w.cap ? fmtPct(x.pct, 0) : "No targets", x.peak.cap ? `${fmtPct(ratioBp(x.peak.load, x.peak.cap), 0)}, week of ${fmtDayShort(x.peak.start)}` : "–"]),
        href: "/planning/capacity",
        hrefLabel: "Open the capacity plan",
      };
    },
  },
  {
    id: "to-buy",
    example: "What does the material plan say to buy?",
    words: /material plan|\bmrp\b|buy for (the |open )?orders|goods to buy|still to buy/i,
    allowed: sees("planning"),
    answer: ({ r, user, today }) => {
      const buy = materialPlan(r, user.tenantId, today).filter((m) => m.toBuy > 0);
      if (!buy.length) return { text: "Open orders need nothing more bought: stock and goods on order cover them.", href: "/planning/materials", hrefLabel: "Open the material plan" };
      const late = buy.filter((m) => m.late);
      return {
        text: `${n(buy.length, "item is", "items are")} still to buy for open orders${late.length ? `; ${n(late.length, "is", "are")} already inside the supplier's lead time` : ""}.`,
        head: ["Item", "To buy", "First needed", "For orders"],
        rows: buy.slice(0, 12).map((m) => [m.item.name, fmtQu(m.toBuy, m.item.uom), m.needBy ? fmtDayShort(m.needBy) : "–", m.orders.map((o) => o.number).join(", ")]),
        href: "/planning/materials?show=buy",
        hrefLabel: "Open the material plan",
      };
    },
  },
  {
    id: "jobwork",
    example: "What is out with job workers?",
    words: /job ?work|job ?workers?|itc.?04|party goods|parties' goods/i,
    allowed: sees("jobwork"),
    answer: ({ r, user, today }) => {
      const stock = partyStock(r, user.tenantId, today);
      const out = stock.filter((s) => s.way === "out");
      const unbilled = jobsOf(r, user.tenantId, today).filter((j) => j.job.status === "open" && j.unbilled.length > 0);
      const half = itc04Period(today);
      const value = out.reduce((a, s) => a + s.value, 0);
      const oldest = out[0];
      return {
        text: `${out.length ? `${fmtMoneyShort(value)} of our goods is with job workers; the oldest went out ${n(oldest!.days, "day")} ago, with ${n(Math.max(0, INPUT_DAYS - oldest!.days), "day")} left of the year it may stay.` : "None of our goods is with a job worker."} ${unbilled.length ? `${n(unbilled.length, "job order has", "job orders have")} work back without a bill.` : "All work back is billed."} ITC-04 for ${half.label} is due ${fmtDayShort(half.due)}, in ${n(diffDays(half.due, today), "day")}.`,
        head: ["Whose", "Party", "Goods", "Lot", "Quantity", "Days"],
        rows: stock.map((s) => [s.way === "out" ? "Ours" : "Theirs", s.party?.name ?? "", s.item?.name ?? "", s.lot, fmtQu(s.qty, s.item?.uom), String(s.days)]),
        href: "/jobwork",
        hrefLabel: "Open job work",
      };
    },
  },
  {
    id: "order-profit",
    example: "Which orders are losing margin?",
    words: /profit|margin|losing money|cost variance|over (the )?cost/i,
    allowed: sees("costing"),
    answer: ({ r, user }) => {
      const all = profitsOf(r, user.tenantId);
      const sales = all.reduce((a, p) => a + p.sales, 0);
      const plan = all.reduce((a, p) => a + p.planProfit, 0);
      const now = all.reduce((a, p) => a + p.profit, 0);
      const worse = all.filter((p) => p.marginBp - p.planMarginBp <= -100).sort((a, b) => a.marginBp - a.planMarginBp - (b.marginBp - b.planMarginBp));
      return {
        text: `Open orders were planned at ${fmtPct(ratioBp(plan, sales))} margin and stand at ${fmtPct(ratioBp(now, sales))} on floor cost so far. ${worse.length ? `${n(worse.length, "order is", "orders are")} a point or more below plan.` : "No order is a point below plan."} Office costs, freight and interest come in with the books.`,
        head: ["Order", "Buyer", "Planned", "Now", "Made"],
        rows: (worse.length ? worse : all.slice().sort((a, b) => a.marginBp - b.marginBp).slice(0, 5)).map((p) => [p.order.number, party(r, p.order.partyId), fmtPct(p.planMarginBp), fmtPct(p.marginBp), fmtPct(p.doneBp, 0)]),
        href: "/costing",
        hrefLabel: "Open order profit",
      };
    },
  },
];
