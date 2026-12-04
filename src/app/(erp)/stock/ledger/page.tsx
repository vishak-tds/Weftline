"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { BookOpen } from "lucide-react";
import { fmtDay, fmtDayShort } from "@/engine/dates";
import { fmtMoney, fmtMoneyShort, fmtQ, fmtQty } from "@/engine/num";
import { itemLedger, stockByItem } from "@/domain/inventory/queries";
import { OWN } from "@/domain/ledgers/stock";
import { LineChart, SERIES } from "@/ui/charts";
import { Card, CardHead, Empty } from "@/ui/kit";
import { docRef } from "@/ui/docs";
import { List, type Column } from "@/ui/list";
import { AreaPage } from "@/ui/page";
import { Picker } from "@/ui/parts";
import { useCan, useMe, useQuery } from "@/ui/provider";
import { MiniStat } from "@/ui/stats";

interface Shown {
  id: string;
  date: string;
  doc: string;
  href: string;
  reason: string;
  place: string;
  lot: string;
  owner: string;
  qty: number;
  value: number;
  balance: number;
  worth: number;
}

export default function LedgerPage() {
  const { tenant, today } = useMe();
  const can = useCan();
  const router = useRouter();
  const params = useSearchParams();
  const locationId = params.get("place") ?? "";
  const lotId = params.get("lot") ?? "";
  const go = (patch: Record<string, string>) => {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    router.replace(`/stock/ledger?${next.toString()}`, { scroll: false });
  };
  const { options, first } = useQuery(
    (r) => {
      const all = r.all("items").filter((i) => i.tenantId === tenant.id && r.by("stockMoves", "item", i.id).length > 0);
      const top = [...stockByItem(r, tenant.id, today)].sort((a, b) => b.value - a.value)[0]?.item.id ?? "";
      return { options: all.map((i) => ({ value: i.id, label: `${i.code} · ${i.name}`, note: i.uom })), first: top };
    },
    [tenant.id, today],
  );
  const itemId = params.get("item") || first;
  const { rows, item, places, lots, points } = useQuery(
    (r) => {
      const ledger = itemLedger(r, itemId, { locationId: locationId || undefined, lotId: lotId || undefined, ownerId: OWN });
      const all = r.by("stockMoves", "item", itemId);
      // One point a day: the balance at close.
      const close = new Map<string, number>();
      for (const x of ledger) close.set(x.m.date, x.balance);
      return {
        item: r.get("items", itemId),
        points: [...close],
        places: [...new Set(all.map((m) => m.locationId))].map((id) => ({ value: id, label: r.get("locations", id)?.name ?? "" })),
        lots: [...new Set(all.map((m) => m.lotId).filter(Boolean))].map((id) => ({ value: id, label: r.get("lots", id)?.code ?? "" })),
        rows: ledger
          .map((x): Shown => {
            const doc = docRef(r, x.m.docType, x.m.docId);
            return { id: x.m.id, date: x.m.date, doc: doc.label, href: doc.href, reason: x.m.reason, place: r.get("locations", x.m.locationId)?.name ?? "", lot: r.get("lots", x.m.lotId)?.code ?? "", owner: x.m.ownerId, qty: x.m.qty, value: x.m.value, balance: x.balance, worth: x.value };
          })
          .reverse(),
      };
    },
    [itemId, locationId, lotId],
  );
  const uom = item?.uom ?? "";
  const last = rows[0];
  const inQty = rows.filter((x) => x.qty > 0).reduce((a, x) => a + x.qty, 0);
  const outQty = rows.filter((x) => x.qty < 0).reduce((a, x) => a - x.qty, 0);
  const columns: Column<Shown>[] = [
    { key: "date", label: "Date", value: (x) => x.date, cell: (x) => fmtDay(x.date) },
    { key: "doc", label: "Document", value: (x) => x.doc },
    { key: "reason", label: "What happened", value: (x) => x.reason },
    { key: "place", label: "Store", value: (x) => x.place },
    { key: "lot", label: "Lot", value: (x) => x.lot, wideOnly: true },
    { key: "in", label: "In", right: true, value: (x) => Math.max(0, x.qty) / 1000, cell: (x) => (x.qty > 0 ? fmtQ(x.qty, uom) : "") },
    { key: "out", label: "Out", right: true, value: (x) => Math.max(0, -x.qty) / 1000, cell: (x) => (x.qty < 0 ? fmtQ(-x.qty, uom) : "") },
    { key: "balance", label: "Balance", right: true, value: (x) => x.balance / 1000, cell: (x) => fmtQ(x.balance, uom) },
    { key: "value", label: "Value", right: true, value: (x) => x.value / 100, cell: (x) => fmtMoney(x.value) },
  ];
  return (
    <AreaPage area="stock" title="Stock ledger" sub="Every movement of our own stock, with the running balance. Nothing here can be edited." access={{ module: "inventory" }}>
      <div className="space-y-4 md:space-y-5">
        <Card>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
            <Picker label="Item" value={itemId} options={options} onChange={(v) => go({ item: v, lot: "", place: "" })} />
            <Picker label="Store" value={locationId} options={places} placeholder="Every store" clearable onChange={(v) => go({ place: v })} />
            <Picker label="Lot" value={lotId} options={lots} placeholder="Every lot" clearable onChange={(v) => go({ lot: v })} />
          </div>
          <div className="mt-4 grid grid-cols-2 gap-2.5 md:grid-cols-4">
            <MiniStat label="Balance now" value={fmtQty(last?.balance ?? 0)} unit={uom} />
            <MiniStat label="Value now" value={fmtMoneyShort(last?.worth ?? 0)} />
            <MiniStat label="Came in" value={fmtQty(inQty)} unit={uom} />
            <MiniStat label="Went out" value={fmtQty(outQty)} unit={uom} />
          </div>
        </Card>
        {points.length > 1 && (
          <Card>
            <CardHead icon={<BookOpen />} title="Balance at close of day" sub={`${item?.name}, in ${uom}. Days without movement are left out.`} />
            <LineChart label={`Balance of ${item?.name}`} labels={points.map(([d]) => fmtDayShort(d))} series={[{ name: "Balance", color: SERIES[0], values: points.map(([, b]) => b / 1000) }]} fmt={(v) => (Math.abs(v) >= 10_000 ? `${Math.round(v / 1000)}k` : fmtQty(Math.round(v * 1000)))} />
          </Card>
        )}
        {rows.length === 0 ? (
          <div className="card">
            <Empty title="No movements">Choose another item or store.</Empty>
          </div>
        ) : (
          <List rows={rows} columns={columns} rowKey={(x) => x.id} rowLabel={(x) => `${fmtDay(x.date)} ${x.doc}`} onOpen={(x) => x.href && router.push(x.href)} searchHint="Search movements" filters={[{ key: "way", label: "Way", options: [{ value: "in", label: "In" }, { value: "out", label: "Out" }], test: (x, v) => (v === "in" ? x.qty > 0 : x.qty < 0) }]} exportName={can("inventory", "export") ? `ledger-${item?.code ?? "item"}` : undefined} />
        )}
      </div>
    </AreaPage>
  );
}
