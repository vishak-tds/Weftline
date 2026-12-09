"use client";

import Link from "next/link";
import { fmtMoney, fmtPct, fmtQu } from "@/engine/num";
import { profitsOf, type OrderProfit } from "@/domain/costing/queries";
import { FigureTable, useTableView } from "@/ui/charts";
import { Card, CardHead, cx } from "@/ui/kit";
import { List, type Column } from "@/ui/list";
import { AreaPage } from "@/ui/page";
import { useCan, useMe, useQuery } from "@/ui/provider";

export default function VariancePage() {
  return (
    <AreaPage area="costing" title="Cost variance" sub="For the goods each order has finished: what the cost sheet allowed, against what they cost, split into material and making. Making is followed lot by lot, so cloth woven by a job worker carries its weaving charge." access={{ module: "costing" }}>
      <Variance />
    </AreaPage>
  );
}

interface Row {
  p: OrderProfit;
  buyer: string;
  matPlan: number;
  matAct: number;
  mkPlan: number;
  mkAct: number;
}
const diff = (plan: number, act: number) => act - plan;
const pctOf = (plan: number, act: number) => (plan ? Math.round(((act - plan) * 10_000) / plan) : 0);

function Variance() {
  const can = useCan();
  const { tenant } = useMe();
  const table = useTableView("variance");
  const rows = useQuery(
    (r) =>
      profitsOf(r, tenant.id)
        .filter((p) => p.variance.length > 0)
        .map((p): Row => {
          const m = p.variance.find((v) => v.element === "material");
          const k = p.variance.find((v) => v.element === "making");
          return { p, buyer: r.get("parties", p.order.partyId)?.name ?? "", matPlan: m?.plan ?? 0, matAct: m?.actual ?? 0, mkPlan: k?.plan ?? 0, mkAct: k?.actual ?? 0 };
        }),
    [tenant.id],
  );
  const total = (k: keyof Pick<Row, "matPlan" | "matAct" | "mkPlan" | "mkAct">) => rows.reduce((a, x) => a + x[k], 0);
  const sorted = [...rows].sort((a, b) => diff(b.matPlan + b.mkPlan, b.matAct + b.mkAct) - diff(a.matPlan + a.mkPlan, a.matAct + a.mkAct));
  const columns: Column<Row>[] = [
    { key: "order", label: "Order", value: (x) => x.p.order.number, cell: (x) => <Link href={`/costing?id=${x.p.order.id}`} className="underline underline-offset-2">{x.p.order.number}</Link> },
    { key: "buyer", label: "Buyer", value: (x) => x.buyer, roomy: true },
    { key: "made", label: "Finished", right: true, value: (x) => x.p.cost.finishedQty, cell: (x) => fmtQu(x.p.cost.finishedQty, x.p.item?.uom) },
    { key: "matPlan", label: "Material, plan", right: true, value: (x) => x.matPlan, cell: (x) => fmtMoney(x.matPlan), wideOnly: true },
    { key: "matAct", label: "Material, actual", right: true, value: (x) => x.matAct, cell: (x) => fmtMoney(x.matAct), wideOnly: true },
    { key: "mat", label: "Material", right: true, value: (x) => diff(x.matPlan, x.matAct), cell: (x) => <Over plan={x.matPlan} act={x.matAct} /> },
    { key: "mkPlan", label: "Making, plan", right: true, value: (x) => x.mkPlan, cell: (x) => fmtMoney(x.mkPlan), wideOnly: true },
    { key: "mkAct", label: "Making, actual", right: true, value: (x) => x.mkAct, cell: (x) => fmtMoney(x.mkAct), wideOnly: true },
    { key: "mk", label: "Making", right: true, value: (x) => diff(x.mkPlan, x.mkAct), cell: (x) => <Over plan={x.mkPlan} act={x.mkAct} /> },
  ];
  const top = Math.max(1, ...rows.map((x) => Math.abs(diff(x.matPlan + x.mkPlan, x.matAct + x.mkAct))));
  const planAll = total("matPlan") + total("mkPlan");
  const actAll = total("matAct") + total("mkAct");
  return (
    <div className="space-y-5">
      <Card>
        <CardHead title="Over and under plan, by order" sub={`On finished goods: plan ${fmtMoney(planAll)}, actual ${fmtMoney(actAll)}, ${actAll >= planAll ? `${fmtMoney(actAll - planAll)} over` : `${fmtMoney(planAll - actAll)} under`}. Material includes trims and packing.`} action={table.toggle} />
        {table.asTable ? (
          <FigureTable label="Variance by order" head={["Order", "Material", "Making", "Together"]} rows={sorted.map((x) => [x.p.order.number, words(x.matPlan, x.matAct), words(x.mkPlan, x.mkAct), words(x.matPlan + x.mkPlan, x.matAct + x.mkAct)])} />
        ) : (
          <>
            <ul aria-label="Variance by order" className="space-y-1">
              {sorted.map((x) => {
                const d = diff(x.matPlan + x.mkPlan, x.matAct + x.mkAct);
                const w = (Math.abs(d) / top) * 50;
                return (
                  <li key={x.p.order.id}>
                    <Link href={`/costing?id=${x.p.order.id}`} className="grid grid-cols-[minmax(6.5rem,9rem)_1fr] items-center gap-x-3 gap-y-0.5 rounded-lg px-1.5 py-1.5 hover:bg-well md:grid-cols-[minmax(7rem,9.5rem)_1fr_15rem]">
                      <span className="truncate text-[13.5px]">{x.p.order.number}</span>
                      <span className="relative h-4" aria-hidden>
                        <span className="absolute inset-y-0 left-1/2 w-px bg-line-2" />
                        <span className={cx("absolute top-0.5 bottom-0.5", d > 0 ? "left-1/2 rounded-r bg-bad" : "right-1/2 rounded-l bg-good")} style={{ width: `${Math.max(w, 0.4)}%` }} />
                      </span>
                      <span className="tnum col-start-2 text-[13px] text-muted md:col-start-3 md:text-right">{words(x.matPlan + x.mkPlan, x.matAct + x.mkAct)}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
            <p className="mt-2 text-[12.5px] text-muted">Under plan to the left of the centre line, over plan to the right. The longest bar is {fmtMoney(top)}.</p>
          </>
        )}
      </Card>
      <List rows={rows} columns={columns} rowKey={(x) => x.p.order.id} rowLabel={(x) => x.p.order.number} searchHint="Search orders" exportName={can("costing", "export") ? "cost-variance" : undefined} initialSort={{ key: "mat", dir: -1 }} />
    </div>
  );
}

const words = (plan: number, act: number) => {
  const d = act - plan;
  if (Math.abs(d) < 100) return "on plan";
  return `${fmtMoney(Math.abs(d))} ${d > 0 ? "over" : "under"} (${fmtPct(Math.abs(pctOf(plan, act)))})`;
};

function Over({ plan, act }: { plan: number; act: number }) {
  const d = act - plan;
  if (Math.abs(d) < 100) return <span className="text-muted">On plan</span>;
  return (
    <span className={cx("font-medium", d > 0 ? "text-bad-ink" : "text-good-ink")}>
      {fmtMoney(Math.abs(d))} {d > 0 ? "over" : "under"}
    </span>
  );
}
