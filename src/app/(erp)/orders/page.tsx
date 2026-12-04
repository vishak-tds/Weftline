"use client";

import { CalendarClock, Handshake, MessageSquare, ShoppingBag, Truck, TriangleAlert, Users } from "lucide-react";
import { fmtDay, fmtMonth } from "@/engine/dates";
import { fmtMoneyShort, fmtPct, ratioBp } from "@/engine/num";
import { KIND_NAME, daysLeft, orderInr, salesBoard } from "@/domain/sales/queries";
import { orderAlerts } from "@/domain/sales/alerts";
import { FigureTable, HBars, TickBar, TickHistogram, useTableView } from "@/ui/charts";
import { ButtonLink, Card, CardHead, Empty, RoundLink } from "@/ui/kit";
import { Lines } from "@/ui/parts";
import { AreaPage } from "@/ui/page";
import { useCan, useMe, useQuery } from "@/ui/provider";
import { AlertList, Change, Stat } from "@/ui/stats";
import { useRouter } from "next/navigation";

export default function OrdersHub() {
  const { today, tenant } = useMe();
  const can = useCan();
  const router = useRouter();
  const table = useTableView("shipments by month");
  const { b, alerts, next } = useQuery(
    (r) => {
      const next = r
        .by("salesOrders", "status", "confirmed")
        .filter((o) => o.tenantId === tenant.id)
        .sort((a, b) => (a.shipDate < b.shipDate ? -1 : 1))
        .slice(0, 7)
        .map((o) => ({ o, party: r.get("parties", o.partyId)?.name ?? "" }));
      return { b: salesBoard(r, tenant.id, today), alerts: orderAlerts(r, tenant.id, today), next };
    },
    [tenant.id, today],
  );
  return (
    <AreaPage
      area="orders"
      hub
      art="orders"
      title="Orders"
      sub={`${b.open} open orders worth ${fmtMoneyShort(b.openValue)}. ${alerts.length === 0 ? "Nothing needs attention." : `${alerts.length} ${alerts.length === 1 ? "thing needs" : "things need"} attention.`}`}
      access={{ module: "sales" }}
      tools={
        can("sales", "create") && (
          <>
            <ButtonLink href="/orders/inquiries?new=1">New inquiry</ButtonLink>
            <ButtonLink href="/orders/book/new" variant="dark">
              New order
            </ButtonLink>
          </>
        )
      }
    >
      <div className="space-y-4 md:space-y-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 min-[87rem]:grid-cols-4">
          <Stat icon={<ShoppingBag />} title="Open order book" href="/orders/book" hrefLabel="Open the order book" value={fmtMoneyShort(b.openValue)} unit={`${b.open} orders`}>
            <TickBar label={`${b.waiting} orders wait for approval`} value={b.open} max={b.open + b.waiting} left="Confirmed" right={`${b.waiting} waiting for approval`} />
          </Stat>
          <Stat icon={<Truck />} title="Ship within 30 days" href="/orders/book?due=30" hrefLabel="Open orders due in 30 days" value={`${b.due30}`} unit="orders" tone={b.late > 0 ? "bad" : "good"}>
            <TickBar label={`${b.late} orders are late`} value={b.due30} max={Math.max(1, b.open)} left={`${b.late} late`} right={`of ${b.open} open`} />
          </Stat>
          <Stat icon={<CalendarClock />} title="Booked this month" value={fmtMoneyShort(b.bookedMonth)} note={<Change now={b.bookedMonth} before={b.bookedBefore} text={`${fmtMoneyShort(b.bookedBefore)} last month`} />}>
            <TickBar label="Booked this month against last month" value={b.bookedMonth} max={Math.max(b.bookedMonth, b.bookedBefore, 1)} goal={b.bookedBefore} left="This month so far" right="Mark is last month" />
          </Stat>
          <Stat icon={<MessageSquare />} title="Quotes with buyers" href="/orders/quotes" hrefLabel="Open quotes" value={`${b.quotesOut}`} unit={fmtMoneyShort(b.quotesValue)}>
            <TickBar label={`${fmtPct(b.winBp, 0)} of decided inquiries won`} value={b.winBp} max={10_000} left="Inquiries won" right={`${fmtPct(b.winBp, 0)} of ${b.decided} decided`} />
          </Stat>
        </div>

        <div className="grid grid-cols-1 items-start gap-4 md:gap-5 lg:grid-cols-2">
          <div className="grid grid-cols-1 gap-4 md:gap-5">
            <Card>
              <CardHead icon={<TriangleAlert />} title="Needs attention" sub="Worst first" />
              <AlertList alerts={alerts.slice(0, 6)} />
            </Card>
            <Card>
              <CardHead icon={<Truck />} title="Value to ship, by month" sub="Open orders, in crore rupees" action={table.toggle} />
              {b.byMonth.length === 0 ? (
                <Empty title="No open orders" />
              ) : table.asTable ? (
                <FigureTable label="Value to ship" head={["Month", "Orders", "Value"]} rows={b.byMonth.map((m) => [fmtMonth(`${m.month}-01`), String(m.orders), fmtMoneyShort(m.value)])} />
              ) : (
                <TickHistogram
                  label="Value to ship by month"
                  fmt={(v) => (v / 1e9).toFixed(v >= 1e10 ? 0 : 1)}
                  bars={b.byMonth.map((m) => ({ key: m.month, label: fmtMonth(`${m.month}-01`), value: m.value, tip: { title: fmtMonth(`${m.month}-01`), rows: [{ label: "Orders", value: String(m.orders) }, { label: "Value", value: fmtMoneyShort(m.value) }] } }))}
                />
              )}
            </Card>
          </div>
          <div className="grid grid-cols-1 gap-4 md:gap-5">
            <Card>
              <CardHead icon={<Users />} title="Open orders by buyer" action={<RoundLink href="/orders/customers" label="Open customers and credit" />} />
              <HBars label="Open orders by buyer" rows={b.byBuyer.slice(0, 6).map((x) => ({ key: x.partyId, name: x.name, value: x.value, text: fmtMoneyShort(x.value), note: `${x.orders}`, href: `/orders/customers?id=${x.partyId}` }))} />
            </Card>
            <Card>
              <CardHead icon={<Handshake />} title="What is on order" sub="Share of the open order book" />
              <HBars label="Open orders by kind" rows={b.byKind.map((k) => ({ key: k.kind, name: KIND_NAME[k.kind], value: k.value, text: fmtMoneyShort(k.value), note: fmtPct(ratioBp(k.value, b.openValue), 0) }))} />
            </Card>
          </div>
        </div>
        <Card>
          <CardHead icon={<CalendarClock />} title="Next to ship" action={<RoundLink href="/orders/book" label="Open the order book" />} />
          <Lines
            label="Next to ship"
            head={["Buyer's order", "Buyer", "Ship by", "Days left", "Value"]}
            right={[3, 4]}
            onRow={(id) => router.push(`/orders/book/${id}`)}
            rows={next.map(({ o, party }) => ({ key: o.id, note: o.number, cells: [<span key="po" className="font-medium">{o.buyerPo}</span>, party, fmtDay(o.shipDate), daysLeft(o, today), fmtMoneyShort(orderInr(o))] }))}
          />
        </Card>
      </div>
    </AreaPage>
  );
}
