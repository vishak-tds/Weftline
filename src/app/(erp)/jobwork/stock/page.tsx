"use client";

import Link from "next/link";
import { fmtDayShort, nDays } from "@/engine/dates";
import { fmtMoney, fmtQu } from "@/engine/num";
import { AGE_BUCKETS, INPUT_DAYS, bucketOf, partyStock, type PartyStock } from "@/domain/jobwork/queries";
import { FigureTable, HBars, useTableView } from "@/ui/charts";
import { Card, CardHead, Pill, Segmented } from "@/ui/kit";
import { List, type Column } from "@/ui/list";
import { AreaPage } from "@/ui/page";
import { useParam } from "@/ui/parts";
import { useCan, useMe, useQuery } from "@/ui/provider";

export default function PartyStockPage() {
  return (
    <AreaPage area="jobwork" title="Stock with others" sub="Our goods at job workers, which stay in our books at value, and parties' goods with us, which are counted but never valued. Goods sent out should come back within a year." access={{ module: "jobwork" }}>
      <Stock />
    </AreaPage>
  );
}

function Stock() {
  const can = useCan();
  const { tenant, today } = useMe();
  const [wayParam, setWay] = useParam("way");
  const way = wayParam === "in" ? "in" : "out";
  const table = useTableView("ageing");
  const all = useQuery((r) => partyStock(r, tenant.id, today), [tenant.id, today]);
  const rows = all.filter((x) => x.way === way);
  const buckets = AGE_BUCKETS.map(([name]) => {
    const mine = rows.filter((x) => bucketOf(x.days) === name);
    return { name, count: mine.length, value: mine.reduce((a, x) => a + x.value, 0), kg: mine.filter((x) => x.item?.uom === "kg").reduce((a, x) => a + x.qty, 0) };
  });
  const columns: Column<PartyStock>[] = [
    { key: "party", label: way === "out" ? "Job worker" : "Owner", value: (x) => x.party?.name ?? "" },
    { key: "item", label: "Goods", value: (x) => x.item?.name ?? "", cell: (x) => <span className="block max-md:min-w-[12rem]">{x.item?.name}</span> },
    { key: "lot", label: "Lot", value: (x) => x.lot, cell: (x) => <Link href={`/stock/trace?code=${encodeURIComponent(x.lot)}`} className="underline underline-offset-2">{x.lot}</Link> },
    { key: "where", label: "Where", value: (x) => x.location?.name ?? "", roomy: true },
    { key: "qty", label: "Quantity", right: true, value: (x) => x.qty, cell: (x) => fmtQu(x.qty, x.item?.uom) },
    ...(way === "out" ? [{ key: "value", label: "Value", right: true, value: (x: PartyStock) => x.value, cell: (x: PartyStock) => fmtMoney(x.value) }] : []),
    { key: "since", label: "Since", value: (x) => x.since, cell: (x) => (x.since ? fmtDayShort(x.since) : "–") },
    { key: "days", label: "Days", right: true, value: (x) => x.days },
    ...(way === "out"
      ? [{ key: "left", label: "Year ends in", value: (x: PartyStock) => x.daysLeft, cell: (x: PartyStock) => <Pill tone={x.daysLeft < 0 ? "bad" : x.daysLeft <= 60 ? "warn" : "good"}>{x.daysLeft < 0 ? `${nDays(-x.daysLeft)} over` : nDays(x.daysLeft)}</Pill> }]
      : []),
    { key: "jobs", label: "Job orders", value: (x) => x.jobs.join(", "), cell: (x) => x.jobs.join(", ") || "None", roomy: true },
  ];
  const value = rows.reduce((a, x) => a + x.value, 0);
  return (
    <div className="space-y-5">
      <Card>
        <CardHead
          title={way === "out" ? "Our goods at job workers" : "Parties' goods with us"}
          sub={way === "out" ? `${rows.length} ${rows.length === 1 ? "lot" : "lots"}, ${fmtMoney(value)} in our books. Inputs not back within ${INPUT_DAYS} days count as supplied by us on the day they went out (section 143).` : `${rows.length} ${rows.length === 1 ? "lot" : "lots"}, kept apart from our stock and not in our valuation.`}
          action={
            <div className="flex items-center gap-2">
              <Segmented label="Whose goods" value={way} onChange={(w) => setWay(w === "out" ? "" : w)} options={[{ value: "out", label: "Ours with others" }, { value: "in", label: "Theirs with us" }]} />
              {table.toggle}
            </div>
          }
        />
        {table.asTable ? (
          <FigureTable label="Age of goods" head={["Age", "Lots", way === "out" ? "Value" : "Kilos"]} rows={buckets.map((b) => [b.name, String(b.count), way === "out" ? fmtMoney(b.value) : fmtQu(b.kg, "kg")])} />
        ) : (
          <HBars label="Age of goods" rows={buckets.map((b) => ({ key: b.name, name: b.name, value: way === "out" ? b.value : b.count, text: way === "out" ? fmtMoney(b.value) : `${b.count} ${b.count === 1 ? "lot" : "lots"}`, note: way === "out" ? `${b.count} ${b.count === 1 ? "lot" : "lots"}` : undefined }))} />
        )}
      </Card>
      <List rows={rows} columns={columns} rowKey={(x) => `${x.lotId}${x.location?.id}${x.party?.id}`} rowLabel={(x) => `${x.item?.name}, lot ${x.lot}`} searchHint="Search goods" exportName={can("jobwork", "export") ? (way === "out" ? "goods-with-job-workers" : "party-goods-with-us") : undefined} />
    </div>
  );
}
