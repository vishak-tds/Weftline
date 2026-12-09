"use client";

import Link from "next/link";
import { BadgePercent, Scale, TrendingDown, TriangleAlert } from "lucide-react";
import { fmtDayShort } from "@/engine/dates";
import { fmtMoney, fmtPct, fmtQu, mulDiv, perUnit, ratioBp } from "@/engine/num";
import { DEPTS, DEPT_INFO } from "@/config/modules";
import { makingTotal, profitsOf, type OrderProfit } from "@/domain/costing/queries";
import { ELEMENT_NAME } from "@/domain/costing/calc";
import { FigureTable, Legend, SERIES, useTableView } from "@/ui/charts";
import { Card, CardHead, Drawer, Pill, cx } from "@/ui/kit";
import { List, type Column } from "@/ui/list";
import { Figure } from "@/ui/make";
import { AreaPage } from "@/ui/page";
import { Facts, Lines, useParam } from "@/ui/parts";
import { useCan, useMe, useQuery } from "@/ui/provider";
import { Stat } from "@/ui/stats";

export default function ProfitPage() {
  return (
    <AreaPage area="costing" title="Order profit" sub="Every open order: the margin its cost sheet promised, against what it is costing on the floor, read from the production entries and the books, with the rest at plan." access={{ module: "costing" }}>
      <Profit />
    </AreaPage>
  );
}

const PLAN_FROM = { sheet: "Cost sheet", quote: "Quote", standard: "Standard rate" } as const;
/** A change of a point or more in margin is worth a look. */
const SLIP = 100;
const moved = (p: OrderProfit) => p.marginBp - p.planMarginBp;

function Profit() {
  const can = useCan();
  const { tenant } = useMe();
  const [id, setId] = useParam("id");
  const chart = useTableView("margins");
  const rows = useQuery((r) => profitsOf(r, tenant.id).map((p) => ({ p, buyer: r.get("parties", p.order.partyId)?.name ?? "" })), [tenant.id]);
  const sales = rows.reduce((a, x) => a + x.p.sales, 0);
  const plan = rows.reduce((a, x) => a + x.p.planProfit, 0);
  const est = rows.reduce((a, x) => a + x.p.profit, 0);
  const worse = rows.filter((x) => moved(x.p) <= -SLIP);
  const losing = rows.filter((x) => x.p.profit < 0);
  const started = rows.filter((x) => x.p.cost.finishedQty > 0 || x.p.cost.wip > 0).sort((a, b) => moved(a.p) - moved(b.p));
  const columns: Column<(typeof rows)[number]>[] = [
    { key: "order", label: "Order", value: (x) => x.p.order.number },
    { key: "buyer", label: "Buyer", value: (x) => x.buyer },
    { key: "item", label: "Goods", value: (x) => x.p.item?.name ?? "", roomy: true },
    { key: "sales", label: "Order value", right: true, value: (x) => x.p.sales, cell: (x) => fmtMoney(x.p.sales) },
    { key: "plan", label: "Planned margin", right: true, value: (x) => x.p.planMarginBp, cell: (x) => fmtPct(x.p.planMarginBp) },
    { key: "est", label: "Margin now", right: true, value: (x) => x.p.marginBp, cell: (x) => fmtPct(x.p.marginBp) },
    { key: "moved", label: "Change", right: true, value: (x) => moved(x.p), cell: (x) => <Change bp={moved(x.p)} /> },
    { key: "done", label: "Made", right: true, value: (x) => x.p.doneBp, cell: (x) => fmtPct(x.p.doneBp, 0), wideOnly: true },
  ];
  const open = rows.find((x) => x.p.order.id === id);
  const top = Math.max(1000, ...started.map((x) => Math.max(x.p.planMarginBp, x.p.marginBp)));
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 2xl:grid-cols-4">
        <Stat icon={<BadgePercent />} title="Planned margin" value={fmtPct(ratioBp(plan, sales))} note={`${fmtMoney(plan)} on ${fmtMoney(sales)} of open orders`} />
        <Stat icon={<Scale />} title="Margin now" value={fmtPct(ratioBp(est, sales))} tone={est < plan - sales / 100 ? "warn" : "good"} note={`${fmtMoney(est - plan)} against plan`} />
        <Stat icon={<TrendingDown />} title="Orders slipping" value={String(worse.length)} tone={worse.length ? "warn" : "good"} note={worse.length ? `A point or more below plan, worst ${worse.sort((a, b) => moved(a.p) - moved(b.p))[0]!.p.order.number}` : "None a point below plan"} />
        <Stat icon={<TriangleAlert />} title="Orders losing money" value={String(losing.length)} tone={losing.length ? "bad" : "good"} note={losing.length ? losing.map((x) => x.p.order.number).join(", ") : "Every order still makes money"} />
      </div>
      <Card>
        <CardHead title="Plan against now, orders under way" sub="Each order's planned margin beside its margin now. Orders not started are at plan and left out." action={chart.toggle} />
        {chart.asTable ? (
          <FigureTable label="Margin, planned and now" head={["Order", "Buyer", "Planned", "Now", "Change"]} rows={started.map((x) => [x.p.order.number, x.buyer, fmtPct(x.p.planMarginBp), fmtPct(x.p.marginBp), `${moved(x.p) >= 0 ? "+" : "−"}${fmtPct(Math.abs(moved(x.p)))}`])} />
        ) : (
          <>
            <Legend items={[{ name: "Planned", color: SERIES[1] }, { name: "Now", color: SERIES[0] }]} />
            <ul aria-label="Margin, planned and now" className="mt-3 space-y-1">
              {started.map((x) => {
                const a = (Math.max(0, x.p.planMarginBp) / top) * 100;
                const b = (Math.max(0, x.p.marginBp) / top) * 100;
                return (
                  <li key={x.p.order.id}>
                    <Link href={`/costing?id=${x.p.order.id}`} className="grid grid-cols-[minmax(7rem,9.5rem)_1fr_auto] items-center gap-3 rounded-lg px-1.5 py-1.5 hover:bg-well">
                      <span className="truncate text-[13.5px]">{x.p.order.number}</span>
                      <span className="relative h-5" aria-hidden>
                        <span className="absolute inset-x-0 top-1/2 h-px bg-line" />
                        <span className="absolute top-1/2 h-[2px] -translate-y-1/2 bg-line-2" style={{ left: `${Math.min(a, b)}%`, width: `${Math.abs(a - b)}%` }} />
                        <span className="absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 bg-card" style={{ left: `${a}%`, borderColor: SERIES[1] }} />
                        <span className="absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-card" style={{ left: `${b}%`, background: SERIES[0] }} />
                      </span>
                      <span className="tnum w-[10.5rem] text-right text-[13px]">
                        {fmtPct(x.p.planMarginBp)} to {fmtPct(x.p.marginBp)} <Change bp={moved(x.p)} />
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
            <p className="mt-2 text-[12.5px] text-muted">The scale runs from 0% to {fmtPct(top, 0)}.</p>
          </>
        )}
      </Card>
      <List rows={rows} columns={columns} rowKey={(x) => x.p.order.id} rowLabel={(x) => x.p.order.number} onOpen={(x) => setId(x.p.order.id)} searchHint="Search orders" exportName={can("costing", "export") ? "order-profit" : undefined} initialSort={{ key: "moved", dir: 1 }} filters={[{ key: "kind", label: "Kind", options: ["yarn", "grey", "finished", "garment"].map((k) => ({ value: k, label: k[0]!.toUpperCase() + k.slice(1) })), test: (x, v) => x.p.order.kind === v }]} />
      <Drawer open={!!open} onClose={() => setId("")} width={820} title={open ? `Profit on ${open.p.order.number}` : ""} sub={open ? `${open.buyer}, ${open.p.item?.name}, ships ${fmtDayShort(open.p.order.shipDate)}` : undefined}>
        {open && <One p={open.p} />}
      </Drawer>
    </div>
  );
}

function Change({ bp }: { bp: number }) {
  if (Math.abs(bp) < 5) return <span className="text-muted">no change</span>;
  return <span className={cx("font-medium", bp < 0 ? "text-bad-ink" : "text-good-ink")}>{`${bp > 0 ? "+" : "−"}${fmtPct(Math.abs(bp))}`}</span>;
}

/** A cost against its plan, in words: over is bad, under is good. */
function Over({ plan, act }: { plan: number; act: number }) {
  const d = act - plan;
  if (Math.abs(d) < 100) return <span className="text-muted">On plan</span>;
  const bp = plan ? Math.round((Math.abs(d) * 10_000) / plan) : 0;
  return <span className={cx("font-medium", d > 0 ? "text-bad-ink" : "text-good-ink")}>{`${fmtMoney(Math.abs(d))} ${d > 0 ? "over" : "under"} (${fmtPct(bp)})`}</span>;
}

function One({ p }: { p: OrderProfit }) {
  const c = p.cost;
  const uom = p.item?.uom;
  const left = Math.max(0, p.qty - c.finishedQty);
  const rest = Math.max(c.wip, mulDiv(left, p.planFloorUnit, 1000));
  const making = makingTotal(c);
  const sheet = useQuery((r) => (p.sheet ? r.get("costSheets", p.sheet.id) : undefined), [p.sheet?.id]);
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        {p.profit < 0 ? <Pill tone="bad">Losing money</Pill> : moved(p) <= -SLIP ? <Pill tone="warn">Below plan</Pill> : <Pill tone="good">On plan or better</Pill>}
        <span className="text-[13.5px] text-muted">
          {fmtPct(p.doneBp, 0)} made. Plan from the {PLAN_FROM[p.planFrom].toLowerCase()}
          {sheet ? (
            <>
              {" "}
              <Link href={`/costing/sheets?id=${sheet.id}`} className="underline underline-offset-2">
                {sheet.number}
              </Link>
            </>
          ) : null}
          .
        </span>
      </div>
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <Figure label="Order value" value={fmtMoney(p.sales)} note={fmtQu(p.qty, uom)} />
        <Figure label="Planned profit" value={fmtMoney(p.planProfit)} note={fmtPct(p.planMarginBp)} />
        <Figure label="Profit now" value={fmtMoney(p.profit)} note={fmtPct(p.marginBp)} />
        <Figure label="Floor cost a unit" value={c.finishedQty ? fmtMoney(p.actualUnit) : "–"} note={`Plan ${fmtMoney(p.planFloorUnit)}`} />
      </div>
      <section aria-label="Profit now">
        <h3 className="mb-2 text-[15px] font-medium">How the profit now is made up</h3>
        <Lines
          label="Profit now"
          head={["Part", "Amount", "Where it comes from"]}
          right={[1]}
          rows={[
            { key: "s", cells: ["Order value", fmtMoney(p.sales), "The order, in rupees at its rate"] },
            { key: "f", cells: ["Finished goods", `−${fmtMoney(c.finished)}`, `${fmtQu(c.finishedQty, uom)} made, at their value in the books`] },
            { key: "l", cells: ["Loss written off", `−${fmtMoney(c.loss)}`, "Beyond the normal waste, on the order's entries"] },
            { key: "w", cells: ["Still to finish", `−${fmtMoney(rest)}`, c.wip >= mulDiv(left, p.planFloorUnit, 1000) ? "Work in progress, at its value in the books" : `${fmtQu(left, uom)} at the plan's floor cost`] },
            { key: "o", cells: ["Overheads and finance", `−${fmtMoney(p.overheads)}`, "At the plan's rate: the floor does not book these"] },
            { key: "c", cells: ["Agent's commission", `−${fmtMoney(p.commission)}`, "On the order value"] },
          ]}
          foot={["Profit now", fmtMoney(p.profit), fmtPct(p.marginBp)]}
        />
      </section>
      <section aria-label="Against the books">
        <h3 className="mb-2 text-[15px] font-medium">Against the books</h3>
        <p className="mb-2 text-[13.5px] text-muted">
          Every making entry for the order balances: what went in plus making equals what came out plus waste plus loss. So the order&apos;s cost adds up to the same figure both ways, and every rupee of making is on the entries&apos; vouchers.
        </p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Lines label="Went in" head={["Went in", "Amount"]} right={[1]} rows={[{ key: "m", cells: ["Material from stock", fmtMoney(c.material)] }, ...DEPTS.filter((d) => c.making[d]).map((d) => ({ key: d, cells: [`Making, ${DEPT_INFO[d].name.toLowerCase()}`, fmtMoney(c.making[d])] })), ...(c.jobwork ? [{ key: "j", cells: ["Job work charges", fmtMoney(c.jobwork)] }] : [])]} foot={["Total", fmtMoney(c.material + making)]} />
          <Lines label="Came out" head={["Came out", "Amount"]} right={[1]} rows={[{ key: "f", cells: ["Finished goods", fmtMoney(c.finished)] }, { key: "w", cells: ["Work in progress", fmtMoney(c.wip)] }, { key: "s", cells: ["Saleable waste", fmtMoney(c.waste)] }, { key: "l", cells: ["Loss written off", fmtMoney(c.loss)] }]} foot={["Total", fmtMoney(c.finished + c.wip + c.waste + c.loss)]} />
        </div>
        <p className="mt-2 text-[12.5px] text-muted">{c.prods.length} making entries. Differences of a few paise come from rounding on each entry.</p>
      </section>
      {p.variance.length > 0 && (
        <section aria-label="Variance">
          <h3 className="mb-2 text-[15px] font-medium">Finished goods: plan against actual</h3>
          <Lines
            label="Variance"
            head={["Element", "Plan", "Actual", "Difference"]}
            right={[1, 2, 3]}
            rows={p.variance.map((v) => ({ key: v.element, cells: [v.element === "material" ? "Material, trims and packing" : ELEMENT_NAME[v.element], fmtMoney(v.plan), fmtMoney(v.actual), <Over key="d" plan={v.plan} act={v.actual} />] }))}
          />
          <p className="mt-2 text-[12.5px] text-muted">Plan is the cost sheet for the {fmtQu(c.finishedQty, uom)} made. Making is followed lot by lot through every step, so it includes making done upstream for this order.</p>
        </section>
      )}
      <Facts
        cols={2}
        rows={[
          ["Order", <Link key="o" href={`/orders/book/${p.order.id}`} className="underline underline-offset-2">{p.order.number}</Link>],
          ["Planned cost", `${fmtMoney(p.planCost)}, ${fmtMoney(p.planUnit)} ${perUnit(uom)}`],
        ]}
      />
    </div>
  );
}
