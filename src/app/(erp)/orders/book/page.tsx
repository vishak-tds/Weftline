"use client";

import { useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Plus } from "lucide-react";
import { fmtDay, nDays } from "@/engine/dates";
import { fmtMoneyShort, fmtQty } from "@/engine/num";
import { fmtCur } from "@/domain/money";
import { KIND_NAME, daysLeft, orderInr, orderQty, orderValue, uomOf } from "@/domain/sales/queries";
import { SALE_KINDS, type SalesOrder } from "@/domain/schema";
import { ButtonLink, Pill } from "@/ui/kit";
import { List, type Column } from "@/ui/list";
import { AreaPage, Chip } from "@/ui/page";
import { useParam } from "@/ui/parts";
import { useCan, useMe, useQuery } from "@/ui/provider";
import { Status, statusOptions, statusText } from "@/ui/status";

interface Shown {
  o: SalesOrder;
  party: string;
  goods: string;
  uom: string;
  waitingAmendment: boolean;
}
const VIEWS = [
  ["", "All"],
  ["open", "Open"],
  ["30", "Ship in 30 days"],
  ["late", "Late"],
] as const;

export default function OrderBookPage() {
  const { tenant, today } = useMe();
  const can = useCan();
  const router = useRouter();
  const params = useSearchParams();
  const [due, setDue] = useParam("due");
  const amendment = params.get("amendment") ?? "";
  const target = useQuery((r) => (amendment ? r.get("amendments", amendment)?.orderId : undefined), [amendment]);
  useEffect(() => {
    // An approval names the amendment; the order it belongs to is the page to show.
    if (target) router.replace(`/orders/book/${target}?view=changes`);
  }, [target, router]);
  const all = useQuery(
    (r) =>
      r
        .all("salesOrders")
        .filter((o) => o.tenantId === tenant.id)
        .map((o): Shown => ({ o, party: r.get("parties", o.partyId)?.name ?? "", uom: uomOf(r, o), goods: `${r.get("items", o.lines[0]?.itemId ?? "")?.name ?? ""}${o.lines.length > 1 ? ` and ${o.lines.length - 1} more` : ""}`, waitingAmendment: r.by("amendments", "order", o.id).some((a) => a.status === "waiting") }))
        .sort((a, b) => (a.o.number < b.o.number ? 1 : -1)),
    [tenant.id],
  );
  const rows = all.filter(({ o }) => {
    if (!due) return true;
    if (o.status !== "confirmed") return false;
    const left = daysLeft(o, today);
    return due === "late" ? left < 0 : due === "30" ? left >= 0 && left <= 30 : true;
  });
  const columns: Column<Shown>[] = [
    { key: "po", label: "Buyer's order", value: (s) => s.o.buyerPo },
    { key: "number", label: "Our number", value: (s) => s.o.number, roomy: true },
    { key: "party", label: "Buyer", value: (s) => s.party },
    { key: "goods", label: "Goods", value: (s) => s.goods, wideOnly: true },
    { key: "qty", label: "Quantity", right: true, value: (s) => orderQty(s.o) / 1000, cell: (s) => `${fmtQty(orderQty(s.o))} ${s.uom}` },
    { key: "value", label: "Value", right: true, value: (s) => orderValue(s.o) / 100, cell: (s) => fmtCur(orderValue(s.o), s.o.currency) },
    { key: "inr", label: "In rupees", right: true, value: (s) => orderInr(s.o) / 100, cell: (s) => fmtMoneyShort(orderInr(s.o)), wideOnly: true },
    { key: "ship", label: "Ship by", value: (s) => s.o.shipDate, cell: (s) => <ShipBy o={s.o} today={today} /> },
    {
      key: "status",
      label: "Status",
      value: (s) => `${statusText("order", s.o.status)}${s.waitingAmendment ? ", amendment waiting" : ""}`,
      cell: (s) => (
        // One pill only: a second would not fit the row.
        s.waitingAmendment ? <Pill tone="warn">Change waiting</Pill> : <Status of="order" value={s.o.status} />
      ),
    },
  ];
  return (
    <AreaPage
      area="orders"
      title="Order book"
      sub="Open an order to see its materials, samples, purchases and history in one place."
      access={{ module: "sales" }}
      tools={
        <>
          {VIEWS.map(([v, label]) => (
            <Chip key={v} on={due === v} onClick={() => setDue(v)}>
              {label}
            </Chip>
          ))}
          {can("sales", "create") && (
            <ButtonLink href="/orders/book/new" variant="dark">
              <Plus size={16} aria-hidden /> New order
            </ButtonLink>
          )}
        </>
      }
    >
      <List
        key={due}
        rows={rows}
        columns={columns}
        rowKey={(s) => s.o.id}
        rowLabel={(s) => s.o.buyerPo}
        onOpen={(s) => router.push(`/orders/book/${s.o.id}`)}
        searchHint="Search orders"
        filters={[
          { key: "status", label: "Status", options: statusOptions("order"), test: (s, v) => s.o.status === v },
          { key: "kind", label: "Kind", options: SALE_KINDS.map((k) => ({ value: k, label: KIND_NAME[k] })), test: (s, v) => s.o.kind === v },
        ]}
        exportName={can("sales", "export") ? "order-book" : undefined}
      />
    </AreaPage>
  );
}

function ShipBy({ o, today }: { o: SalesOrder; today: string }) {
  const left = daysLeft(o, today);
  if (o.status !== "confirmed" || left > 30) return <>{fmtDay(o.shipDate)}</>;
  return (
    <span className="inline-flex items-center gap-2">
      {fmtDay(o.shipDate)}
      <Pill tone={left < 0 ? "bad" : left <= 14 ? "warn" : "info"}>{left < 0 ? `${nDays(-left)} late` : left === 0 ? "Today" : nDays(left)}</Pill>
    </span>
  );
}
