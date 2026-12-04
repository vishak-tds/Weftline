"use client";

import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { addDays, diffDays, fmtDay, nDays } from "@/engine/dates";
import { fmtPct } from "@/engine/num";
import { fmtCur } from "@/domain/money";
import { isLate, poDoneBp, poInr, poValue } from "@/domain/procurement/queries";
import type { PurchaseOrder } from "@/domain/schema";
import { ButtonLink, Pill, Segmented } from "@/ui/kit";
import { List, type Column } from "@/ui/list";
import { AreaPage } from "@/ui/page";
import { useParam } from "@/ui/parts";
import { useCan, useMe, useQuery } from "@/ui/provider";
import { Status, statusOptions, statusText } from "@/ui/status";

interface Shown {
  p: PurchaseOrder;
  party: string;
  unit: string;
  what: string;
  order: string;
}
type Show = "all" | "open" | "late" | "week";

export default function PurchaseOrdersPage() {
  const { tenant, today } = useMe();
  const can = useCan();
  const router = useRouter();
  const [show, setShow] = useParam("show");
  const all = useQuery(
    (r) =>
      r
        .all("purchaseOrders")
        .filter((p) => p.tenantId === tenant.id)
        .map((p): Shown => {
          const first = r.get("items", p.lines[0]?.itemId ?? "")?.name ?? "";
          return { p, party: r.get("parties", p.partyId)?.name ?? "", unit: r.get("units", p.unitId)?.name ?? "", what: p.lines.length > 1 ? `${first} and ${p.lines.length - 1} more` : first, order: r.get("salesOrders", p.orderId)?.buyerPo ?? "" };
        })
        .sort((a, b) => (a.p.number < b.p.number ? 1 : -1)),
    [tenant.id],
  );
  const view = (["open", "late", "week"].includes(show) ? show : "all") as Show;
  const rows = all.filter(({ p }) => view === "all" || (view === "open" ? p.status === "open" || p.status === "waiting" : view === "late" ? isLate(p, today) : p.status === "open" && p.dueOn >= today && p.dueOn <= addDays(today, 7)));
  const columns: Column<Shown>[] = [
    { key: "number", label: "Order", value: (x) => x.p.number },
    { key: "party", label: "Supplier", value: (x) => x.party },
    { key: "what", label: "Goods", value: (x) => x.what },
    { key: "unit", label: "Unit", value: (x) => x.unit, wideOnly: true },
    { key: "due", label: "Due", value: (x) => x.p.dueOn, cell: (x) => (isLate(x.p, today) ? <Pill tone="bad">{fmtDay(x.p.dueOn)}, {nDays(diffDays(today, x.p.dueOn))} late</Pill> : fmtDay(x.p.dueOn)) },
    { key: "value", label: "Value", right: true, value: (x) => poInr(x.p) / 100, cell: (x) => fmtCur(poValue(x.p), x.p.currency) },
    { key: "done", label: "Received", right: true, value: (x) => poDoneBp(x.p) / 100, cell: (x) => fmtPct(poDoneBp(x.p), 0) },
    { key: "status", label: "Status", value: (x) => statusText("po", x.p.status), cell: (x) => <Status of="po" value={x.p.status} /> },
  ];
  return (
    <AreaPage
      area="supply"
      title="Purchase orders"
      sub="What has been ordered, what has come in, and what is late."
      access={{ module: "procurement" }}
      tools={
        can("procurement", "post") && (
          <ButtonLink href="/supply/orders/new" variant="dark">
            <Plus size={16} aria-hidden /> New purchase order
          </ButtonLink>
        )
      }
    >
      <List
        rows={rows}
        columns={columns}
        rowKey={(x) => x.p.id}
        rowLabel={(x) => x.p.number}
        onOpen={(x) => router.push(`/supply/orders/${x.p.id}`)}
        searchHint="Search orders"
        filters={[
          { key: "status", label: "Status", options: statusOptions("po"), test: (x, v) => x.p.status === v },
          { key: "unit", label: "Unit", options: [...new Map(all.map((x) => [x.p.unitId, x.unit]))].map(([value, label]) => ({ value, label })), test: (x, v) => x.p.unitId === v },
        ]}
        actions={
          <Segmented
            label="Show"
            value={view}
            onChange={(v) => setShow(v === "all" ? "" : v)}
            options={[
              { value: "all", label: "All" },
              { value: "open", label: "Open" },
              { value: "week", label: "Due in 7 days" },
              { value: "late", label: "Late" },
            ]}
          />
        }
        exportName={can("procurement", "export") ? "purchase-orders" : undefined}
      />
    </AreaPage>
  );
}
