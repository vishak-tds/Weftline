"use client";

import Link from "next/link";
import { fmtMoney, fmtQu } from "@/engine/num";
import { stockValuation } from "@/domain/costing/queries";
import { partyStock } from "@/domain/jobwork/queries";
import { Card, CardHead, Pill } from "@/ui/kit";
import { AreaPage } from "@/ui/page";
import { Lines } from "@/ui/parts";
import { useMe, useQuery } from "@/ui/provider";

export default function ValuationPage() {
  return (
    <AreaPage area="costing" title="Stock valuation" sub="Our stock at the value it carries lot by lot, beside the inventory accounts in the books. They should be equal: every stock movement posts its accounting entry in the same step." access={{ module: "costing" }}>
      <Valuation />
    </AreaPage>
  );
}

function Valuation() {
  const { tenant, today } = useMe();
  const x = useQuery(
    (r) => {
      const v = stockValuation(r, tenant.id);
      const entities = [...new Set(v.rows.map((row) => row.entityId))].map((id) => ({ id, name: r.get("entities", id)?.name ?? id }));
      return { ...v, entities, theirs: partyStock(r, tenant.id, today).filter((p) => p.way === "in") };
    },
    [tenant.id, today],
  );
  const value = x.rows.reduce((a, r) => a + r.value, 0);
  const books = x.rows.reduce((a, r) => a + r.books, 0);
  const off = x.rows.filter((r) => r.value !== r.books);
  return (
    <div className="space-y-5">
      <Card>
        <CardHead title={off.length ? `${off.length} ${off.length === 1 ? "account differs" : "accounts differ"} from the books` : "Stock equals the books"} sub={`Stock ${fmtMoney(value)}, books ${fmtMoney(books)}.`} />
        <p className="flex flex-wrap items-center gap-2 text-[13.5px]">
          {off.length ? <Pill tone="bad">Differs</Pill> : <Pill tone="good">Equal</Pill>}
          {off.length ? "Look for a stock movement posted without its entry, or an entry made by hand to an inventory account." : "Every inventory account matches the stock behind it, to the paisa."}
        </p>
      </Card>
      {x.entities.map((e) => {
        const mine = x.rows.filter((r) => r.entityId === e.id);
        return (
          <Card key={e.id}>
            <CardHead title={e.name} sub="Valued at running average cost for each item and lot, after every receipt and making entry." />
            <Lines
              label={`Stock valuation, ${e.name}`}
              head={["Account", "Stock lines", "Stock value", "In the books", "Difference"]}
              right={[1, 2, 3, 4]}
              rows={mine.map((r) => ({ key: r.key, cells: [r.account, String(r.qtyRows), fmtMoney(r.value), fmtMoney(r.books), r.value === r.books ? "None" : fmtMoney(r.value - r.books)] }))}
              foot={["Total", String(mine.reduce((a, r) => a + r.qtyRows, 0)), fmtMoney(mine.reduce((a, r) => a + r.value, 0)), fmtMoney(mine.reduce((a, r) => a + r.books, 0)), fmtMoney(mine.reduce((a, r) => a + r.value - r.books, 0))]}
            />
          </Card>
        );
      })}
      <Card>
        <CardHead title="Parties' goods with us" sub="Counted, never valued: they belong to the party." />
        {x.theirs.length === 0 ? (
          <p className="text-muted">None.</p>
        ) : (
          <Lines
            label="Parties' goods with us"
            head={["Owner", "Goods", "Lot", "Quantity", "Why it is here"]}
            right={[3]}
            rows={x.theirs.map((p) => ({ key: `${p.lotId}${p.location?.id}${p.party?.id}`, cells: [p.party?.name ?? "", p.item?.name ?? "", p.lot, fmtQu(p.qty, p.item?.uom), p.jobs.length ? `Job work, ${p.jobs.join(", ")}` : "Their stock, kept in our store"] }))}
          />
        )}
        <p className="mt-2 text-[13px] text-muted">
          Kept out of the figures above.{" "}
          <Link href="/jobwork/stock?way=in" className="underline underline-offset-2">
            Stock with others
          </Link>
        </p>
      </Card>
    </div>
  );
}
