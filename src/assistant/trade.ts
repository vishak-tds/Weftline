/** Questions about orders, buying and stock. */
import { diffDays, fmtDay, fmtDayShort, fmtMonth } from "@/engine/dates";
import { fmtMoneyShort, fmtPct, fmtQty, fmtQu, ratioBp } from "@/engine/num";
import { can, type R } from "@/domain/core";
import { countTotal } from "@/domain/inventory/commands";
import { PKG_NAME, findPkg, traceGraph } from "@/domain/inventory/packages";
import { AGE_BUCKETS, ITEM_KIND_NAME, ageing, openRes, orderCover } from "@/domain/inventory/queries";
import { findCode } from "@/domain/lookup";
import { contractProgress, openLines, poDoneBp, poOpenInr, supplierScore, supplyBoard, toReorder } from "@/domain/procurement/queries";
import { COVER_DAYS } from "@/domain/sales/alerts";
import { credit, daysLeft, orderInr, orderNeeds, partyBalances, salesBoard } from "@/domain/sales/queries";
import type { SalesOrder } from "@/domain/schema";
import { statusText } from "@/ui/status";
import type { Ask, Intent } from "./types";

const party = (r: R, id: string): string => r.get("parties", id)?.name ?? "";
const n = (x: number, one: string, many = `${one}s`): string => `${x} ${x === 1 ? one : many}`;
const sees = (module: "sales" | "pd" | "procurement" | "inventory") => ({ r, user }: Ask) => can(r, user.id, module, "view");
const openOrders = (r: R, tenantId: string): SalesOrder[] => r.all("salesOrders").filter((o) => o.tenantId === tenantId && o.status === "confirmed").sort((a, b) => (a.shipDate < b.shipDate ? -1 : 1));
const CODE = /\b(?=[a-z0-9/-]*\d)(?:[a-z]{2,5}(?:[/-][a-z0-9]+)+|[a-z]{2}\d{6})\b/i;

/** A buyer or supplier named in the question. */
function partyIn(r: R, tenantId: string, text: string) {
  const t = text.toLowerCase();
  return r.all("parties").find((p) => p.tenantId === tenantId && p.name.toLowerCase().split(/\s+/).some((w) => w.length > 4 && t.includes(w) && !["mills", "textiles", "cotton", "trading", "company", "fabrics", "limited", "private", "india", "supply", "stores", "traders"].includes(w)));
}

export const TRADE: Intent[] = [
  {
    id: "code",
    example: "Where is BW-27-10442?",
    words: CODE,
    answer: ({ r, user, text, today }) => {
      const code = text.match(CODE)![0];
      const hit = findCode(r, user.tenantId, code);
      if (!hit) return { text: `Nothing has the code ${code.toUpperCase()}.`, href: "/stock/scan", hrefLabel: "Open scan" };
      if (!can(r, user.id, hit.module, "view")) return { text: "Your role does not include that information." };
      const o = r.get("salesOrders", hit.id);
      if (o) {
        const left = daysLeft(o, today);
        const cover = orderCover(r, o.id, orderNeeds(r, o));
        const short = cover.filter((c) => c.short > 0);
        return {
          text: `${o.buyerPo} for ${party(r, o.partyId)} is ${statusText("order", o.status).toLowerCase()}, worth ${fmtMoneyShort(orderInr(o))}, and ships ${fmtDay(o.shipDate)}${left < 0 ? `, ${n(-left, "day")} ago` : `, in ${n(left, "day")}`}. ${short.length ? `${n(short.length, "material is", "materials are")} short.` : "All its materials are held, issued or on order."}`,
          head: ["Material", "Needed", "Held", "On order", "Short"],
          rows: cover.slice(0, 8).map((c) => [r.get("items", c.itemId)?.name ?? "", fmtQty(c.need), fmtQty(c.reserved), fmtQty(c.onOrder), c.short ? fmtQty(c.short) : "–"]),
          href: hit.href,
          hrefLabel: "Open the order",
        };
      }
      const p = r.get("purchaseOrders", hit.id);
      if (p) return { text: `${p.number} from ${party(r, p.partyId)} is ${statusText("po", p.status).toLowerCase()}, ${fmtPct(poDoneBp(p), 0)} received, due ${fmtDay(p.dueOn)}. ${fmtMoneyShort(poOpenInr(p))} is still to come.`, href: hit.href, hrefLabel: "Open the order" };
      const k = findPkg(r, user.tenantId, code);
      if (k) {
        const g = traceGraph(r, k.id);
        const bales = g.pkgs.filter((x) => x.kind === "bale" && x.id !== k.id).length;
        const cartons = g.pkgs.filter((x) => x.kind === "carton" && x.id !== k.id).length;
        return { text: `${PKG_NAME[k.kind]} ${k.code} holds ${fmtQu(k.qty, r.get("items", k.itemId)?.uom)} of ${r.get("items", k.itemId)?.name}. ${k.status === "open" ? `It is in ${r.get("locations", k.locationId)?.name}.` : `It is ${statusText("pkg", k.status).toLowerCase()}.`}${bales ? ` It comes from ${n(bales, "bale")}.` : ""}${cartons ? ` It is packed in ${n(cartons, "carton")}.` : ""}`, href: hit.href, hrefLabel: "Open the trace" };
      }
      const m = r.get("machines", hit.id);
      if (m) {
        const stop = r.by("stops", "machine", m.id).find((s) => !s.to);
        const bd = r.by("breakdowns", "machine", m.id).find((b) => b.status !== "closed");
        const state = bd ? `broken down since ${fmtDayShort(bd.openedAt.slice(0, 10))}, ${bd.status === "open" ? "not taken up yet" : "being repaired"}: ${bd.what}` : stop ? `standing since ${fmtDayShort(stop.from.slice(0, 10))} ${stop.from.slice(11, 16)}, ${r.get("stopReasons", stop.reasonId)?.name.toLowerCase() ?? ""}` : m.status === "maintenance" ? "in maintenance" : "running";
        return { text: `${m.code}, ${m.name} in ${r.get("units", m.unitId)?.name ?? ""}, is ${state}.`, href: bd ? `/make/breakdowns?id=${bd.id}` : hit.href, hrefLabel: bd ? "Open the breakdown" : "Open the machine" };
      }
      return { text: `${hit.kind}: ${hit.title}${hit.note ? `, ${hit.note}` : ""}.`, href: hit.href, hrefLabel: "Open it" };
    },
  },
  {
    id: "supplier-score",
    example: "Who is our best supplier?",
    words: /(best|worst|rating|score|rank|reliab|perform).*(supplier|vendor)|(supplier|vendor).*(best|worst|rating|score|rank|reliab|perform)/i,
    allowed: sees("procurement"),
    answer: ({ r, user, text }) => {
      const worst = /worst|poor/i.test(text);
      const rows = r
        .all("parties")
        .filter((p) => p.tenantId === user.tenantId && p.kinds.includes("supplier"))
        .flatMap((p) => {
          const s = supplierScore(r, p.id);
          return s && s.receipts >= 3 ? [{ p, s }] : [];
        })
        .sort((a, b) => (worst ? a.s.score - b.s.score : b.s.score - a.s.score))
        .slice(0, 6);
      if (!rows.length) return { text: "No supplier has three receipts yet, so there is nothing to rank." };
      return { text: `${rows[0]!.p.name} scores ${worst ? "lowest" : "highest"}, at ${fmtPct(rows[0]!.s.score, 0)}. Only suppliers with three or more receipts are ranked.`, head: ["Supplier", "On time", "Accepted", "Score"], rows: rows.map(({ p, s }) => [p.name, fmtPct(s.onTimeBp, 0), fmtPct(s.qualityBp, 1), fmtPct(s.score, 0)]), href: "/supply/suppliers", hrefLabel: "Open suppliers" };
    },
  },
  {
    id: "po-late",
    example: "Which purchase orders are late?",
    words: /(purchase|supplier|vendor|incoming).*(late|delay|overdue|due)|(late|delay|overdue).*(purchase|supplier|vendor|deliver)/i,
    allowed: sees("procurement"),
    answer: ({ r, user, today }) => {
      const late = supplyBoard(r, user.tenantId, today).late;
      if (!late.length) return { text: "No purchase order is late.", href: "/supply/orders", hrefLabel: "Open purchase orders" };
      return { text: `${n(late.length, "purchase order is", "purchase orders are")} late.`, head: ["Order", "Supplier", "Days late", "To come"], rows: late.map((p) => [p.number, party(r, p.partyId), String(diffDays(today, p.dueOn)), fmtMoneyShort(poOpenInr(p))]), href: "/supply/orders?show=late", hrefLabel: "Open late orders" };
    },
  },
  {
    id: "reorder",
    example: "What should we reorder?",
    words: /re-?order|running (low|out)|low (on )?stock|below.*level|need to buy/i,
    allowed: sees("inventory"),
    answer: ({ r, user, today }) => {
      const low = toReorder(r, user.tenantId, today);
      if (!low.length) return { text: "Nothing is under its reorder level." };
      return { text: `${n(low.length, "item is", "items are")} under the reorder level.`, head: ["Item", "Free", "Level", "Coming"], rows: low.slice(0, 8).map((x) => [x.item.name, `${fmtQty(x.free)} ${x.item.uom}`, fmtQty(x.item.reorderLevel), fmtQty(x.coming)]), href: "/supply/indents?new=1", hrefLabel: "Raise an indent" };
    },
  },
  {
    id: "indents",
    example: "Which indents still have to be bought?",
    words: /indent|requisition/i,
    allowed: sees("procurement"),
    answer: ({ r, user }) => {
      const rows = r.all("indents").filter((i) => i.tenantId === user.tenantId && (i.status === "waiting" || (i.status === "approved" && openLines(i) > 0)));
      return { text: `${n(rows.filter((i) => i.status === "approved").length, "indent is", "indents are")} approved and to be bought, ${rows.filter((i) => i.status === "waiting").length} waiting for approval.`, head: ["Indent", "Unit", "Needed by", "State"], rows: rows.slice(0, 10).map((i) => [i.number, r.get("units", i.unitId)?.name ?? "", fmtDay(i.needBy), statusText("indent", i.status)]), href: "/supply/indents", hrefLabel: "Open indents" };
    },
  },
  {
    id: "contracts",
    example: "How are the cotton contracts going?",
    words: /contract/i,
    allowed: sees("procurement"),
    answer: ({ r, user }) => {
      const rows = r.all("contracts").filter((c) => c.tenantId === user.tenantId && (c.status === "open" || c.status === "waiting"));
      return { text: `${n(rows.length, "cotton contract is", "cotton contracts are")} running.`, head: ["Contract", "Seller", "Bales", "Called off", "Arrived"], rows: rows.map((c) => { const p = contractProgress(r, c); return [c.number, party(r, c.partyId), String(c.bales), `${p.calledBales}`, fmtPct(ratioBp(p.arrived, c.qty), 0)]; }), href: "/supply/contracts", hrefLabel: "Open contracts" };
    },
  },
  {
    id: "passes",
    example: "Which gate passes are late coming back?",
    words: /gate ?pass|returnable/i,
    allowed: sees("inventory"),
    answer: ({ r, user, today }) => {
      const out = r.all("gatePasses").filter((g) => g.tenantId === user.tenantId && g.status === "out" && g.returnable);
      const late = out.filter((g) => g.backBy < today);
      return { text: `${n(out.length, "returnable pass is", "returnable passes are")} out and ${late.length} ${late.length === 1 ? "is" : "are"} late.`, head: ["Gate pass", "With", "Back by"], rows: out.map((g) => [g.number, party(r, g.partyId), `${fmtDayShort(g.backBy)}${g.backBy < today ? ", late" : ""}`]), href: "/stock/passes", hrefLabel: "Open gate passes" };
    },
  },
  {
    id: "gate",
    example: "Which vehicles are at the gate?",
    words: /\bgate\b|vehicle|truck|lorry/i,
    allowed: sees("procurement"),
    answer: ({ r, user }) => {
      const in_ = r.by("gateEntries", "status", "inside").filter((g) => g.tenantId === user.tenantId);
      if (!in_.length) return { text: "No vehicle is waiting to be received.", href: "/supply/gate", hrefLabel: "Open the gate" };
      return { text: `${n(in_.length, "vehicle is", "vehicles are")} inside, waiting to be received.`, head: ["Vehicle", "From", "Goods order"], rows: in_.map((g) => [g.vehicle, party(r, g.partyId), r.get("purchaseOrders", g.poId)?.number ?? ""]), href: "/supply/gate", hrefLabel: "Open the gate" };
    },
  },
  {
    id: "short",
    example: "Which orders are short of material?",
    words: /short(age|fall)?\b|missing material/i,
    allowed: sees("sales"),
    answer: ({ r, user, today }) => {
      const rows = openOrders(r, user.tenantId)
        .filter((o) => daysLeft(o, today) <= COVER_DAYS)
        .flatMap((o) => orderCover(r, o.id, orderNeeds(r, o)).filter((c) => c.short > 0).map((c) => [o.buyerPo, r.get("items", c.itemId)?.name ?? "", `${fmtQty(c.short)} ${r.get("items", c.itemId)?.uom}`, fmtDayShort(o.shipDate)]));
      return rows.length ? { text: `Orders shipping in the next ${COVER_DAYS} days are short of ${n(rows.length, "material")}.`, head: ["Order", "Material", "Short", "Ships"], rows: rows.slice(0, 10), href: "/orders", hrefLabel: "Open orders" } : { text: `Every order shipping in the next ${COVER_DAYS} days has its material held or on order.` };
    },
  },
  {
    id: "orders-late",
    example: "Which orders are late?",
    words: /orders?.*(late|delay|overdue)|(late|delay|overdue).*orders?/i,
    allowed: sees("sales"),
    answer: ({ r, user, today }) => {
      const late = openOrders(r, user.tenantId).filter((o) => daysLeft(o, today) < 0);
      if (!late.length) return { text: "No open order is past its ship date.", href: "/orders/book", hrefLabel: "Open the order book" };
      return { text: `${n(late.length, "order is", "orders are")} past the ship date.`, head: ["Order", "Buyer", "Was due", "Value"], rows: late.map((o) => [o.buyerPo, party(r, o.partyId), fmtDayShort(o.shipDate), fmtMoneyShort(orderInr(o))]), href: "/orders/book", hrefLabel: "Open the order book" };
    },
  },
  {
    id: "ships",
    example: "What ships in the next 30 days?",
    words: /\bship|dispatch/i,
    allowed: sees("sales"),
    answer: ({ r, user, today }) => {
      const rows = openOrders(r, user.tenantId).filter((o) => daysLeft(o, today) >= 0 && daysLeft(o, today) <= 30);
      return { text: rows.length ? `${n(rows.length, "order ships", "orders ship")} in the next 30 days, worth ${fmtMoneyShort(rows.reduce((a, o) => a + orderInr(o), 0))}.` : "No order ships in the next 30 days.", head: ["Order", "Buyer", "Ships", "Value"], rows: rows.slice(0, 10).map((o) => [o.buyerPo, party(r, o.partyId), fmtDayShort(o.shipDate), fmtMoneyShort(orderInr(o))]), href: "/orders/book", hrefLabel: "Open the order book" };
    },
  },
  {
    id: "credit",
    example: "Which buyers are over their credit limit?",
    words: /credit limit|over.*(limit|credit)|buyer.*credit/i,
    allowed: sees("sales"),
    answer: ({ r, user }) => {
      const owed = partyBalances(r, user.tenantId, "debtors");
      const rows = r
        .all("parties")
        .filter((p) => p.tenantId === user.tenantId && p.kinds.includes("customer") && p.creditLimit > 0)
        .map((p) => ({ p, c: credit(r, p.id, { owed }) }))
        .sort((a, b) => b.c.usedBp - a.c.usedBp);
      const over = rows.filter((x) => x.c.room < 0);
      return { text: over.length ? `${n(over.length, "buyer is", "buyers are")} over the limit, counting dues and open orders.` : "No buyer is over the limit. These use most of it.", head: ["Buyer", "Limit", "Used", "Part used"], rows: (over.length ? over : rows).slice(0, 6).map(({ p, c }) => [p.name, fmtMoneyShort(c.limit), fmtMoneyShort(c.used), fmtPct(c.usedBp, 0)]), href: "/orders/book", hrefLabel: "Open the order book" };
    },
  },
  {
    id: "samples",
    example: "Which samples are with buyers?",
    words: /sample|lab ?dip|strike.?off/i,
    allowed: sees("pd"),
    answer: ({ r, user, today }) => {
      const rows = r
        .all("samples")
        .filter((s) => s.tenantId === user.tenantId && s.status === "sent")
        .map((s) => ({ s, days: diffDays(today, s.rounds[s.rounds.length - 1]?.sentOn ?? s.date) }))
        .sort((a, b) => b.days - a.days);
      return { text: rows.length ? `${n(rows.length, "sample is", "samples are")} with buyers. The oldest has waited ${n(rows[0]!.days, "day")}.` : "No sample is with a buyer.", head: ["Sample", "Buyer", "Days"], rows: rows.slice(0, 8).map(({ s, days }) => [s.number, party(r, s.partyId), String(days)]), href: "/orders/samples", hrefLabel: "Open samples" };
    },
  },
  {
    id: "quotes",
    example: "Which quotes are with buyers?",
    words: /quot(e|ation)|win rate/i,
    allowed: sees("sales"),
    answer: ({ r, user, today }) => {
      const b = salesBoard(r, user.tenantId, today);
      const rows = r.all("quotes").filter((q) => q.tenantId === user.tenantId && q.status === "sent").sort((a, c) => (a.validTill < c.validTill ? -1 : 1));
      return { text: `${n(b.quotesOut, "quote is", "quotes are")} with buyers, worth ${fmtMoneyShort(b.quotesValue)}. We win ${fmtPct(b.winBp, 0)} of the inquiries that are decided.`, head: ["Quote", "Buyer", "Valid till"], rows: rows.slice(0, 8).map((q) => [q.number, party(r, q.partyId), fmtDayShort(q.validTill)]), href: "/orders/quotes", hrefLabel: "Open quotes" };
    },
  },
  {
    id: "transit",
    example: "What is on the way between units?",
    words: /transit|on the way|transfer/i,
    allowed: sees("inventory"),
    answer: ({ r, user, today }) => {
      const rows = r.all("transfers").filter((t) => t.tenantId === user.tenantId && t.status === "sent");
      return { text: rows.length ? `${n(rows.length, "transfer is", "transfers are")} on the way.` : "Nothing is on the way between units.", head: ["Transfer", "From", "To", "Days"], rows: rows.map((t) => [t.number, r.get("locations", t.fromId)?.name ?? "", r.get("locations", t.toId)?.name ?? "", String(diffDays(today, t.date))]), href: "/stock/transfers", hrefLabel: "Open transfers" };
    },
  },
  {
    id: "held",
    example: "What stock is held for orders?",
    words: /\bheld\b|reserv|\bhold/i,
    allowed: sees("inventory"),
    answer: ({ r, user }) => {
      const m = new Map<string, number>();
      for (const v of r.all("reservations")) if (v.tenantId === user.tenantId && openRes(v) > 0) m.set(v.orderId, (m.get(v.orderId) ?? 0) + 1);
      const rows = [...m].map(([id, lines]) => [r.get("salesOrders", id)?.buyerPo ?? "", party(r, r.get("salesOrders", id)?.partyId ?? ""), n(lines, "line")]);
      return { text: rows.length ? `Stock is held for ${n(rows.length, "order")}.` : "No stock is held.", head: ["Order", "Buyer", "Held"], rows: rows.slice(0, 10), href: "/stock/held", hrefLabel: "Open held stock" };
    },
  },
  {
    id: "count",
    example: "How did the last stock count go?",
    words: /stock.?(count|take)|physical/i,
    allowed: sees("inventory"),
    answer: ({ r, user }) => {
      const rows = r.all("stockCounts").filter((c) => c.tenantId === user.tenantId && c.status !== "cancelled").sort((a, b) => (a.number < b.number ? 1 : -1));
      const done = rows.find((c) => c.status === "posted" || c.status === "waiting");
      const t = done && countTotal(done);
      return { text: done && t ? `${done.number} of ${r.get("locations", done.locationId)?.name} found ${n(t.lines, "line that differs", "lines that differ")}: short ${fmtMoneyShort(t.short)}, over ${fmtMoneyShort(t.over)}.` : "No count is finished yet.", head: ["Count", "Store", "Date", "State"], rows: rows.slice(0, 6).map((c) => [c.number, r.get("locations", c.locationId)?.name ?? "", fmtDayShort(c.date), statusText("count", c.status)]), href: "/stock/counts", hrefLabel: "Open counts" };
    },
  },
  {
    id: "ageing",
    example: "How old is our stock?",
    words: /\bold(est|er)?\b|\bag(e|eing)\b|slow.?moving|dead stock/i,
    allowed: sees("inventory"),
    answer: ({ r, user, today }) => {
      const rows = ageing(r, user.tenantId, today);
      const total = rows.reduce((a, x) => a + x.total, 0);
      const old = rows.reduce((a, x) => a + x.values[3]! + x.values[4]!, 0);
      return { text: `${fmtPct(ratioBp(old, total), 1)} of our stock value, ${fmtMoneyShort(old)}, is over 90 days old.`, head: ["Kind", ...AGE_BUCKETS.slice(3).map((b) => b.label), "Total"], rows: rows.slice(0, 8).map((x) => [ITEM_KIND_NAME[x.kind], fmtMoneyShort(x.values[3]!), fmtMoneyShort(x.values[4]!), fmtMoneyShort(x.total)]), href: "/stock/ageing", hrefLabel: "Open ageing" };
    },
  },
  {
    id: "buyer",
    example: "What has Brightwater ordered?",
    words: /\bordered\b|orders? (from|of|by|for)\b|what has .* (bought|order)/i,
    allowed: sees("sales"),
    answer: ({ r, user, text }) => {
      const p = partyIn(r, user.tenantId, text);
      if (!p) return { text: "I could not match that to a buyer. Try part of the name.", href: "/orders/book", hrefLabel: "Open the order book" };
      const rows = openOrders(r, user.tenantId).filter((o) => o.partyId === p.id);
      return { text: `${p.name} has ${n(rows.length, "open order")}, worth ${fmtMoneyShort(rows.reduce((a, o) => a + orderInr(o), 0))}.`, head: ["Order", "Ships", "Value"], rows: rows.slice(0, 10).map((o) => [o.buyerPo, fmtDayShort(o.shipDate), fmtMoneyShort(orderInr(o))]), href: "/orders/book", hrefLabel: "Open the order book" };
    },
  },
  {
    id: "book",
    example: "How big is our order book?",
    words: /order ?book|orders? in hand|open orders|how many orders|booked/i,
    allowed: sees("sales"),
    answer: ({ r, user, today }) => {
      const b = salesBoard(r, user.tenantId, today);
      return { text: `${n(b.open, "order is", "orders are")} open, worth ${fmtMoneyShort(b.openValue)}. ${b.due30} ship in the next 30 days and ${b.late} ${b.late === 1 ? "is" : "are"} late.`, head: ["Ships in", "Orders", "Value"], rows: b.byMonth.map((m) => [fmtMonth(`${m.month}-01`), String(m.orders), fmtMoneyShort(m.value)]), href: "/orders", hrefLabel: "Open orders" };
    },
  },
];
