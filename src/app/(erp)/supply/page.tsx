"use client";

import { useRouter } from "next/navigation";
import { CalendarClock, ListPlus, PackageCheck, PackageX, ShoppingCart, TriangleAlert, Warehouse } from "lucide-react";
import { diffDays, fmtDay, fmtMonth } from "@/engine/dates";
import { fmtMoneyShort, fmtPct, fmtQty } from "@/engine/num";
import { supplyAlerts } from "@/domain/procurement/alerts";
import { poDoneBp, poOpenInr, supplierScore, supplyBoard, toReorder } from "@/domain/procurement/queries";
import { FigureTable, HBars, TickBar, TickHistogram, useTableView } from "@/ui/charts";
import { ButtonLink, Card, CardHead, Empty, RoundLink } from "@/ui/kit";
import { AreaPage } from "@/ui/page";
import { Lines } from "@/ui/parts";
import { useCan, useMe, useQuery } from "@/ui/provider";
import { AlertList, Stat } from "@/ui/stats";

export default function SupplyHub() {
  const { today, tenant } = useMe();
  const can = useCan();
  const router = useRouter();
  const table = useTableView("goods received by month");
  const { b, alerts, low, due, worst, party } = useQuery(
    (r) => {
      const b = supplyBoard(r, tenant.id, today);
      const due = r
        .by("purchaseOrders", "status", "open")
        .filter((p) => p.tenantId === tenant.id)
        .sort((x, y) => (x.dueOn < y.dueOn ? -1 : 1))
        .slice(0, 7);
      const worst = r
        .all("parties")
        .filter((p) => p.tenantId === tenant.id && p.kinds.includes("supplier"))
        .flatMap((p) => {
          const s = supplierScore(r, p.id);
          return s ? [{ p, s }] : [];
        })
        .sort((x, y) => y.s.spend - x.s.spend)
        .slice(0, 6);
      return { b, alerts: supplyAlerts(r, tenant.id, today), low: toReorder(r, tenant.id, today), due, worst, party: Object.fromEntries(r.all("parties").map((p) => [p.id, p.name])) };
    },
    [tenant.id, today],
  );
  return (
    <AreaPage
      area="supply"
      hub
      art="supply"
      title="Supply"
      sub={`${b.openPos} purchase orders worth ${fmtMoneyShort(b.openValue)} still to come. ${alerts.length === 0 ? "Nothing needs attention." : `${alerts.length} ${alerts.length === 1 ? "thing needs" : "things need"} attention.`}`}
      access={{ module: "procurement" }}
      tools={
        <>
          {can("procurement", "create") && <ButtonLink href="/supply/indents?new=1">New indent</ButtonLink>}
          {can("procurement", "post") && (
            <ButtonLink href="/supply/orders/new" variant="dark">
              New purchase order
            </ButtonLink>
          )}
        </>
      }
    >
      <div className="space-y-4 md:space-y-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 min-[87rem]:grid-cols-4">
          <Stat icon={<ShoppingCart />} title="Still to come" href="/supply/orders?show=open" hrefLabel="Open purchase orders" value={fmtMoneyShort(b.openValue)} unit={`${b.openPos} orders`} tone={b.late.length ? "bad" : "good"}>
            <TickBar label={`${b.late.length} of ${b.openPos} orders are late`} value={b.late.length} max={Math.max(1, b.openPos)} left={`${b.late.length} late`} right={`${b.dueWeek.length} due this week`} />
          </Stat>
          <Stat icon={<ListPlus />} title="Indents to buy" href="/supply/indents" hrefLabel="Open indents" value={String(b.indentsToBuy)} unit="approved">
            <TickBar label={`${b.indentsWaiting} indents wait for approval`} value={b.indentsToBuy} max={Math.max(1, b.indentsToBuy + b.indentsWaiting)} left={`${b.indentsWaiting} waiting for approval`} right={`${b.rfqsOpen} out for quotes`} />
          </Stat>
          <Stat icon={<PackageCheck />} title="Received, last 30 days" href="/supply/receipts" hrefLabel="Open goods receipts" value={fmtMoneyShort(b.received30)}>
            <TickBar label={`${b.atGate} vehicles inside`} value={b.atGate} max={Math.max(5, b.atGate)} left={`${b.atGate} ${b.atGate === 1 ? "vehicle" : "vehicles"} at the gate`} right="To be received" />
          </Stat>
          <Stat icon={<Warehouse />} title="Received, not billed" value={fmtMoneyShort(b.toBill)}>
            <p className="text-[13px] text-muted">Supplier bills are entered in Accounts, which comes with finance.</p>
          </Stat>
        </div>

        <div className="grid grid-cols-1 items-start gap-4 md:gap-5 lg:grid-cols-2">
          <div className="grid grid-cols-1 gap-4 md:gap-5">
            <Card>
              <CardHead icon={<TriangleAlert />} title="Needs attention" sub="Worst first" />
              <AlertList alerts={alerts.slice(0, 7)} />
            </Card>
            <Card>
              <CardHead icon={<PackageCheck />} title="Goods received, by month" sub="In crore rupees" action={table.toggle} />
              {b.byMonth.length === 0 ? (
                <Empty title="Nothing received yet" />
              ) : table.asTable ? (
                <FigureTable label="Goods received" head={["Month", "Value"]} rows={b.byMonth.map((m) => [fmtMonth(`${m.month}-01`), fmtMoneyShort(m.value)])} />
              ) : (
                <TickHistogram label="Goods received by month" fmt={(v) => (v / 1e9).toFixed(v >= 1e10 ? 0 : 1)} bars={b.byMonth.slice(-8).map((m) => ({ key: m.month, label: fmtMonth(`${m.month}-01`), value: m.value, tip: { title: fmtMonth(`${m.month}-01`), rows: [{ label: "Received", value: fmtMoneyShort(m.value) }] } }))} />
              )}
            </Card>
          </div>
          <div className="grid grid-cols-1 gap-4 md:gap-5">
            <Card>
              <CardHead icon={<Warehouse />} title="Under reorder level" sub="Free stock, less what is already on order or indented" action={<RoundLink href="/stock" label="Open stock on hand" />} />
              {low.length === 0 ? (
                <Empty title="Nothing to reorder">Every item is above its level or already on order.</Empty>
              ) : (
                <Lines label="Under reorder level" head={["Item", "Free", "Coming", "Level"]} right={[1, 2, 3]} onRow={can("procurement", "create") ? (id) => router.push(`/supply/indents?new=1&item=${id}`) : undefined} rows={low.slice(0, 6).map((x) => ({ key: x.item.id, note: x.item.code, cells: [x.item.name, `${fmtQty(x.free)} ${x.item.uom}`, x.coming ? fmtQty(x.coming) : "–", fmtQty(x.item.reorderLevel)] }))} />
              )}
            </Card>
            <Card>
              <CardHead icon={<PackageX />} title="Largest suppliers and their rating" sub="Bought so far; rating out of 100" action={<RoundLink href="/supply/suppliers" label="Open supplier rating" />} />
              <HBars label="Largest suppliers" rows={worst.map(({ p, s }) => ({ key: p.id, name: p.name, value: s.spend, text: fmtMoneyShort(s.spend), note: `${Math.round(s.score / 100)}`, href: `/supply/suppliers?id=${p.id}` }))} />
            </Card>
          </div>
        </div>
        <Card>
          <CardHead icon={<CalendarClock />} title="Next to arrive" action={<RoundLink href="/supply/orders" label="Open purchase orders" />} />
          <Lines
            label="Next to arrive"
            head={["Purchase order", "Supplier", "Due", "Days left", "Received", "To come"]}
            right={[3, 4, 5]}
            onRow={(id) => router.push(`/supply/orders/${id}`)}
            rows={due.map((p) => ({ key: p.id, cells: [<span key="n" className="font-medium">{p.number}</span>, party[p.partyId], fmtDay(p.dueOn), diffDays(p.dueOn, today) < 0 ? `${diffDays(today, p.dueOn)} late` : diffDays(p.dueOn, today), fmtPct(poDoneBp(p), 0), fmtMoneyShort(poOpenInr(p))] }))}
          />
        </Card>
      </div>
    </AreaPage>
  );
}
