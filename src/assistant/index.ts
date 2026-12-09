/**
 * Answers questions by matching words to a fixed list of questions and running live queries.
 * It never guesses: a question it does not know is answered by saying so.
 */
import { DEPTS, DEPT_INFO, type Dept } from "@/config/modules";
import { fmtDay, fmtDayShort, type Day } from "@/engine/dates";
import { fmtInt, fmtMoneyShort, fmtPct, fmtQty, ratioBp } from "@/engine/num";
import { can, type R } from "@/domain/core";
import { onHand } from "@/domain/ledgers/stock";
import { EFF_FLOOR, REJECT_CEILING, deptSeries, lastFullDay, productionAlerts, stopTotals } from "@/domain/daily";
import { approvalsFor, cashPosition, groupSummary, stockByStage } from "@/domain/overview";
import { orderAlerts } from "@/domain/sales/alerts";
import { supplyAlerts } from "@/domain/procurement/alerts";
import { planAlerts } from "@/domain/planning/alerts";
import type { User } from "@/domain/schema";
import { FINISH, FINISH_FIRST } from "./finish";
import { FLOOR } from "./floor";
import { PLAN } from "./plan";
import { TRADE } from "./trade";
import type { Answer, Ask, Intent } from "./types";

export type { Answer } from "./types";

const RANK = { bad: 0, warn: 1, info: 2 } as const;
const name = (d: Dept): string => DEPT_INFO[d].name;
const qty = (d: Dept, q: number): string => `${fmtQty(q)} ${DEPT_INFO[d].uom}`;

function deptIn(text: string): Dept | undefined {
  const t = text.toLowerCase();
  if (/spin|yarn mill|ring frame/.test(t)) return "spinning";
  if (/weav|loom/.test(t)) return "weaving";
  if (/knit/.test(t)) return "knitting";
  if (/process|dye(ing|house)|print(ing)|finishing/.test(t)) return "processing";
  if (/garment|sewing|stitch|apparel/.test(t)) return "garments";
  return undefined;
}

export const INTENTS: Intent[] = [
  ...FINISH_FIRST,
  ...PLAN,
  ...TRADE,
  ...FLOOR,
  ...FINISH,
  {
    id: "stock-item",
    example: "How much 40s combed yarn do we have?",
    words: /^(?!.*(power|kwh|electric|energy|cash|bank|reject|lost|produc|approv)).*(how much|on hand|stock of|do we have|balance of)/i,
    answer: ({ r, user, text }) => {
      const tokens = text.toLowerCase().match(/[a-z0-9/]+/g) ?? [];
      const skip = new Set(["how", "much", "do", "we", "have", "of", "stock", "on", "hand", "is", "there", "the", "in", "balance", "what", "our", "cash", "fabric", "yarn", "cotton"]);
      const want = tokens.filter((t) => !skip.has(t));
      const scored = r
        .all("items")
        .filter((i) => i.tenantId === user.tenantId)
        .map((i) => {
          const hay = `${i.code} ${i.name}`.toLowerCase();
          return { i, score: want.filter((w) => hay.includes(w)).length + tokens.filter((t) => ["yarn", "cotton", "fabric"].includes(t) && hay.includes(t)).length * 0.5 };
        })
        .filter((x) => x.score >= Math.max(1, want.length * 0.6))
        .sort((a, b) => b.score - a.score)
        .slice(0, 5);
      if (want.length === 0 || scored.length === 0) return { text: "I could not match that to an item. Try its code or part of its name.", href: "/masters", hrefLabel: "Open masters" };
      const rows = scored.map(({ i }) => {
        const h = onHand(r, i.id);
        return [i.name, `${fmtQty(h.qty)} ${i.uom}`, fmtMoneyShort(h.value)];
      });
      return { text: scored.length === 1 ? `${scored[0]!.i.name}: ${rows[0]![1]} in stock, worth ${rows[0]![2]}.` : "These items match.", head: ["Item", "On hand", "Value"], rows };
    },
  },
  {
    id: "approvals",
    example: "What is waiting for my approval?",
    words: /approv|waiting for me|sign.?off/i,
    answer: ({ r, user }) => {
      const list = approvalsFor(r, user);
      if (list.length === 0) return { text: "Nothing is waiting for you.", href: "/approvals", hrefLabel: "Open approvals" };
      return { text: `${list.length} ${list.length === 1 ? "request is" : "requests are"} waiting for you.`, head: ["Request", "Value"], rows: list.map((a) => [a.title, a.amount ? fmtMoneyShort(a.amount) : "–"]), href: "/approvals", hrefLabel: "Open approvals" };
    },
  },
  {
    id: "cash",
    example: "What is our cash position?",
    words: /cash|bank balance|liquid|debtor|creditor|receivable|payable/i,
    allowed: ({ r, user }) => can(r, user.id, "accounts", "view"),
    answer: ({ r, user }) => {
      const c = cashPosition(r, user.tenantId);
      return {
        text: `Cash and bank stand at ${fmtMoneyShort(c.cash + c.bank + c.fx)}, against ${fmtMoneyShort(c.cashCredit + c.packingCredit)} of cash and packing credit used.`,
        head: ["Account", "Balance"],
        rows: [
          ["Current account", fmtMoneyShort(c.bank)],
          ["Foreign currency account", fmtMoneyShort(c.fx)],
          ["Cash in hand", fmtMoneyShort(c.cash)],
          ["Trade debtors", fmtMoneyShort(c.debtors)],
          ["Trade creditors", fmtMoneyShort(c.creditors)],
        ],
      };
    },
  },
  {
    id: "stock",
    example: "What is our stock worth by stage?",
    words: /stock|inventory/i,
    answer: ({ r, user }) => {
      const s = stockByStage(r, user.tenantId);
      const total = s.reduce((a, x) => a + x.value, 0);
      return { text: `Own stock is worth ${fmtMoneyShort(total)}.`, head: ["Stage", "Value", "Share"], rows: s.map((x) => [x.name, fmtMoneyShort(x.value), fmtPct(ratioBp(x.value, total))]) };
    },
  },
  {
    id: "stops",
    example: "Why are we losing time in weaving?",
    words: /stop|losing time|lost time|downtime|why.*(low|down|loss)/i,
    answer: ({ r, today, dept }) => {
      const list = dept ? [dept] : DEPTS;
      const rows = list.flatMap((d) => {
        const day = lastFullDay(r, d, today);
        return stopTotals(r, d, day, day)
          .slice(0, dept ? 6 : 1)
          .map((s) => (dept ? [s.name, `${fmtInt(s.minutes)} min`, fmtPct(s.shareBp)] : [name(d), s.name, `${fmtInt(s.minutes)} min`]));
      });
      return { text: dept ? `Minutes lost in ${name(dept).toLowerCase()} on ${fmtDayShort(lastFullDay(r, dept, today))}, biggest first.` : "The biggest stop in each department on its last full day.", head: dept ? ["Reason", "Minutes", "Share"] : ["Department", "Reason", "Minutes"], rows, href: dept ? `/hub/${dept}` : "/daily", hrefLabel: "Open details" };
    },
  },
  {
    id: "efficiency",
    example: "Which department has the lowest efficiency?",
    words: /efficien|lowest|worst|best/i,
    answer: ({ r, today, dept }) => {
      if (dept) {
        const s = deptSeries(r, dept, lastFullDay(r, dept, today), 7);
        const last = s[s.length - 1]!;
        return { text: `${name(dept)} ran at ${fmtPct(last.effBp)} on ${fmtDay(last.date)}. The floor is ${fmtPct(EFF_FLOOR[dept], 0)}.`, head: ["Day", "Efficiency"], rows: s.map((d) => [fmtDayShort(d.date), fmtPct(d.effBp)]), href: `/hub/${dept}`, hrefLabel: `Open ${name(dept).toLowerCase()}` };
      }
      const all = groupSummary(r, today, 1).sort((a, b) => a.now.effBp - EFF_FLOOR[a.dept] - (b.now.effBp - EFF_FLOOR[b.dept]));
      const low = all[0]!;
      const gap = low.now.effBp - EFF_FLOOR[low.dept];
      return { text: `${low.name} is furthest ${gap < 0 ? "below" : "down towards"} its floor: ${fmtPct(low.now.effBp)} against ${fmtPct(EFF_FLOOR[low.dept], 0)}. Departments are ranked by the gap, because their normal levels differ.`, head: ["Department", "Efficiency", "Floor"], rows: all.map((x) => [x.name, fmtPct(x.now.effBp), fmtPct(EFF_FLOOR[x.dept], 0)]), href: `/hub/${low.dept}`, hrefLabel: `Open ${low.name.toLowerCase()}` };
    },
  },
  {
    id: "rejects",
    example: "How are rejects this week?",
    words: /reject|quality|seconds|defect/i,
    answer: ({ r, today, dept }) => {
      const list = dept ? [dept] : DEPTS;
      const rows = list.map((d) => {
        const s = deptSeries(r, d, lastFullDay(r, d, today), 7);
        const rej = s.reduce((a, x) => a + x.reject, 0);
        const q = s.reduce((a, x) => a + x.qty, 0);
        return [name(d), fmtPct(ratioBp(rej, q), 2), fmtPct(REJECT_CEILING[d], 2)];
      });
      return { text: "Rejects over the last seven days, as a share of output.", head: ["Department", "Rejects", "Ceiling"], rows };
    },
  },
  {
    id: "power",
    example: "How much power did each unit use?",
    words: /power|kwh|electric|energy/i,
    answer: ({ r, today }) => {
      const rows = groupSummary(r, today, 1).map((x) => [x.name, `${fmtQty(x.now.powerKwh)} kWh`, `${(x.now.powerKwh / Math.max(1, x.now.qty)).toFixed(2)} kWh/${DEPT_INFO[x.dept].uom}`]);
      return { text: "Power on each department's last full day.", head: ["Department", "Power", "Per unit made"], rows };
    },
  },
  {
    id: "machines",
    example: "Which machines are down?",
    words: /machine|breakdown|maintenance/i,
    answer: ({ r, user }) => {
      const all = r.all("machines").filter((m) => m.tenantId === user.tenantId && m.active);
      const down = all.filter((m) => m.status !== "running");
      return { text: `${all.length - down.length} of ${all.length} machines are running.`, head: ["Machine", "Unit", "State"], rows: down.map((m) => [`${m.code} ${m.name}`, r.get("units", m.unitId)?.name ?? "", m.status === "maintenance" ? "In maintenance" : "Stopped"]), href: "/masters/machines", hrefLabel: "Open machines" };
    },
  },
  {
    id: "alerts",
    example: "What needs attention today?",
    words: /attention|alert|problem|issue|wrong|summary|brief/i,
    answer: ({ r, user, today }) => {
      const a = [...productionAlerts(r, today), ...(can(r, user.id, "sales", "view") ? orderAlerts(r, user.tenantId, today) : []), ...(can(r, user.id, "procurement", "view") ? supplyAlerts(r, user.tenantId, today) : []), ...planAlerts(r, user.tenantId, today, { planning: can(r, user.id, "planning", "view"), jobwork: can(r, user.id, "jobwork", "view") })].sort((x, z) => RANK[x.tone] - RANK[z.tone]);
      return a.length ? { text: `${a.length} ${a.length === 1 ? "thing needs" : "things need"} attention.`, head: ["What", "Detail"], rows: a.slice(0, 12).map((x) => [x.title, x.detail]) } : { text: "Nothing is outside its limits today." };
    },
  },
  {
    id: "production",
    example: "How was production yesterday?",
    words: /produc|output|made|target|yesterday|how did|how is/i,
    answer: ({ r, today, dept }) => {
      if (dept) {
        const s = deptSeries(r, dept, lastFullDay(r, dept, today), 7);
        const last = s[s.length - 1]!;
        return { text: `${name(dept)} made ${qty(dept, last.qty)} on ${fmtDay(last.date)}, ${fmtPct(ratioBp(last.qty, last.target))} of target.`, head: ["Day", "Output", "Of target"], rows: s.map((d) => [fmtDayShort(d.date), qty(dept, d.qty), fmtPct(ratioBp(d.qty, d.target))]), href: `/hub/${dept}`, hrefLabel: `Open ${name(dept).toLowerCase()}` };
      }
      const all = groupSummary(r, today, 1);
      const met = all.filter((x) => x.targetBp >= 10_000).length;
      return { text: `${met} of ${all.length} departments met target on their last full day.`, head: ["Department", "Output", "Of target"], rows: all.map((x) => [x.name, qty(x.dept, x.now.qty), fmtPct(x.targetBp)]), href: "/daily", hrefLabel: "Open daily reports" };
    },
  },
];

export const STARTERS = ["How was production yesterday?", "How big is our order book?", "What needs attention today?", "What should we reorder?"];

export function ask(r: R, user: User, today: Day, text: string, now = `${today}T12:00`): Answer {
  const dept = deptIn(text);
  const a: Ask = { r, user, today, now, dept, text };
  const hit = INTENTS.find((i) => i.words.test(text)) ?? (dept ? INTENTS.find((i) => i.id === "production") : undefined);
  if (!hit) return { known: false, text: "I do not have an answer for that yet. I can answer questions like these.", follow: STARTERS };
  if (hit.allowed && !hit.allowed(a)) return { known: true, text: "Your role does not include that information.", follow: STARTERS.slice(0, 2) };
  const follow = INTENTS.filter((i) => i.id !== hit.id && i.id !== "stock-item")
    .map((i) => i.example)
    .slice(0, 2);
  return { ...hit.answer(a), follow, known: true };
}
