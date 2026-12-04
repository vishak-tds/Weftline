"use client";

import { useState } from "react";
import { Hourglass } from "lucide-react";
import { fmtDay } from "@/engine/dates";
import { fmtMoney0, fmtMoneyShort, fmtPct, fmtQty } from "@/engine/num";
import { AGE_BUCKETS, ITEM_KIND_NAME, ageBucket, ageing, stockRows, type StockRow } from "@/domain/inventory/queries";
import { OWN } from "@/domain/ledgers/stock";
import type { ItemKind } from "@/domain/schema";
import { Button, Card, CardHead, Empty, cx } from "@/ui/kit";
import { List, type Column } from "@/ui/list";
import { AreaPage } from "@/ui/page";
import { useCan, useMe, useQuery } from "@/ui/provider";

/** One hue, light to dark: how much of the row's value sits in that age. */
const SHADES = ["#f4f7fc", "#dfe9f8", "#c3d7f2", "#9fbfe9", "#79a5df"] as const;
const shade = (part: number): string => SHADES[part <= 0 ? 0 : part < 0.1 ? 1 : part < 0.3 ? 2 : part < 0.6 ? 3 : 4];

export default function AgeingPage() {
  const { tenant, today } = useMe();
  const can = useCan();
  const [cell, setCell] = useState<{ kind: ItemKind; n: number } | null>(null);
  const { table, lots } = useQuery((r) => ({ table: ageing(r, tenant.id, today), lots: stockRows(r, tenant.id, today).filter((s) => s.ownerId === OWN).sort((a, b) => b.age - a.age || b.value - a.value) }), [tenant.id, today]);
  const total = table.reduce((a, x) => a + x.total, 0);
  const sums = AGE_BUCKETS.map((_, n) => table.reduce((a, x) => a + (x.values[n] ?? 0), 0));
  const old = (sums[3] ?? 0) + (sums[4] ?? 0);
  const shown = cell ? lots.filter((s) => s.item.kind === cell.kind && ageBucket(s.age) === cell.n) : lots;
  const columns: Column<StockRow>[] = [
    { key: "age", label: "Days", right: true, value: (s) => s.age },
    { key: "item", label: "Item", value: (s) => `${s.item.code} ${s.item.name}`, cell: (s) => s.item.name },
    { key: "lot", label: "Lot", value: (s) => s.lot?.code ?? "", cell: (s) => s.lot?.code ?? "–" },
    { key: "since", label: "Since", value: (s) => s.lot?.createdOn ?? "", cell: (s) => (s.lot ? fmtDay(s.lot.createdOn) : "–") },
    { key: "place", label: "Store", value: (s) => s.location.name },
    { key: "qty", label: "Quantity", right: true, value: (s) => s.qty / 1000, cell: (s) => `${fmtQty(s.qty, 0)} ${s.item.uom}` },
    { key: "value", label: "Value", right: true, value: (s) => s.value / 100, cell: (s) => fmtMoney0(s.value) },
  ];
  return (
    <AreaPage area="stock" title="Stock ageing" sub={total ? `${fmtPct(Math.round((old * 10_000) / total), 1)} of our stock value, ${fmtMoneyShort(old)}, is over 90 days old.` : undefined} access={{ module: "inventory" }}>
      <div className="space-y-4 md:space-y-5">
        <Card>
          <CardHead icon={<Hourglass />} title="Value by age" sub="Counted from the day each lot was received or made. Choose a figure to see its lots." />
          {table.length === 0 ? (
            <Empty title="No stock" />
          ) : (
            <div className="-mx-1 overflow-x-auto px-1" tabIndex={0} role="region" aria-label="Value by age">
              <table className="w-full min-w-[760px] border-separate border-spacing-[3px]">
                <thead>
                  <tr className="text-[13px] text-muted">
                    <th className="py-1.5 text-left font-normal">Kind</th>
                    {AGE_BUCKETS.map((b) => (
                      <th key={b.label} className="py-1.5 text-right font-normal">
                        {b.label}
                      </th>
                    ))}
                    <th className="py-1.5 text-right font-normal">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {table.map((x) => (
                    <tr key={x.kind}>
                      <th className="pr-3 text-left font-normal whitespace-nowrap">{ITEM_KIND_NAME[x.kind]}</th>
                      {x.values.map((v, n) => {
                        const on = cell?.kind === x.kind && cell.n === n;
                        return (
                          <td key={n} className="p-0">
                            {v === 0 ? (
                              <span className="block h-11 rounded-xl bg-[#f7f9fc] px-3 text-right leading-[44px] text-muted">–</span>
                            ) : (
                              <button type="button" aria-pressed={on} onClick={() => setCell(on ? null : { kind: x.kind, n })} className={cx("tnum h-11 w-full rounded-xl px-3 text-right text-ink", on ? "outline-2 outline-deep" : "hover:outline-2 hover:outline-mid")} style={{ background: shade(v / x.total) }}>
                                {fmtMoneyShort(v)}
                              </button>
                            )}
                          </td>
                        );
                      })}
                      <td className="tnum pl-3 text-right font-medium whitespace-nowrap">{fmtMoneyShort(x.total)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="font-semibold">
                    <th className="pt-2 text-left font-semibold">All</th>
                    {sums.map((v, n) => (
                      <td key={n} className="tnum px-3 pt-2 text-right">
                        {v ? fmtMoneyShort(v) : "–"}
                      </td>
                    ))}
                    <td className="tnum pt-2 text-right">{fmtMoneyShort(total)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
          <p className="mt-3 text-[13px] text-muted">A darker cell holds a larger part of its row. Opening stock counts from the day it was brought into the system. Production starts using stock up as its modules are added.</p>
        </Card>
        {cell && (
          <p className="flex flex-wrap items-center gap-3 px-1">
            Showing {ITEM_KIND_NAME[cell.kind].toLowerCase()}, {AGE_BUCKETS[cell.n]!.label.toLowerCase()}.
            <Button small onClick={() => setCell(null)}>
              Show all
            </Button>
          </p>
        )}
        <List rows={shown} columns={columns} rowKey={(s) => s.id} rowLabel={(s) => `${s.item.name} ${s.lot?.code ?? ""}`} searchHint="Search lots" exportName={can("inventory", "export") ? "stock-ageing" : undefined} />
      </div>
    </AreaPage>
  );
}
