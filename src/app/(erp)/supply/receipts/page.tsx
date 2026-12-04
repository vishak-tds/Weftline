"use client";

import { useRouter } from "next/navigation";
import { PackagePlus } from "lucide-react";
import { fmtDay } from "@/engine/dates";
import { fmtMoney0 } from "@/engine/num";
import type { Grn } from "@/domain/schema";
import { ButtonLink, Pill } from "@/ui/kit";
import { List, type Column } from "@/ui/list";
import { AreaPage } from "@/ui/page";
import { useCan, useMe, useQuery } from "@/ui/provider";
import { Status, statusOptions, statusText } from "@/ui/status";

interface Shown {
  g: Grn;
  party: string;
  unit: string;
  po: string;
  what: string;
  value: number;
  rejected: boolean;
  waiting: boolean;
}

export default function ReceiptsPage() {
  const { tenant } = useMe();
  const can = useCan();
  const router = useRouter();
  const { rows, inside } = useQuery(
    (r) => ({
      rows: r
        .all("grns")
        .filter((g) => g.tenantId === tenant.id)
        .map((g): Shown => {
          const first = r.get("items", g.lines[0]?.itemId ?? "")?.name ?? "";
          return { g, party: r.get("parties", g.partyId)?.name ?? "", unit: r.get("units", g.unitId)?.name ?? "", po: r.get("purchaseOrders", g.poId)?.number ?? "", what: g.lines.length > 1 ? `${first} and ${g.lines.length - 1} more` : first, value: g.lines.reduce((a, l) => a + l.value, 0), rejected: g.lines.some((l) => l.rejected > 0), waiting: g.lines.some((l) => l.rejected - l.returned > 0) };
        })
        .sort((a, b) => (a.g.number < b.g.number ? 1 : -1)),
      inside: r.by("gateEntries", "status", "inside").filter((g) => g.tenantId === tenant.id).length,
    }),
    [tenant.id],
  );
  const columns: Column<Shown>[] = [
    { key: "number", label: "Receipt", value: (x) => x.g.number },
    { key: "date", label: "Date", value: (x) => x.g.date, cell: (x) => fmtDay(x.g.date) },
    { key: "party", label: "Supplier", value: (x) => x.party },
    { key: "what", label: "Goods", value: (x) => x.what },
    { key: "po", label: "Order", value: (x) => x.po, wideOnly: true },
    { key: "value", label: "Value", right: true, value: (x) => x.value / 100, cell: (x) => fmtMoney0(x.value) },
    { key: "rejected", label: "Rejected", value: (x) => (x.waiting ? "To go back" : x.rejected ? "Sent back" : "None"), cell: (x) => (x.g.status === "cancelled" ? "–" : x.waiting ? <Pill tone="warn">To go back</Pill> : x.rejected ? <Pill>Sent back</Pill> : "None") },
    { key: "status", label: "Status", value: (x) => statusText("grn", x.g.status), cell: (x) => <Status of="grn" value={x.g.status} /> },
  ];
  return (
    <AreaPage
      area="supply"
      title="Goods receipts"
      sub="Each receipt posts stock and the accounting entry in one step."
      access={{ module: "inventory" }}
      tools={
        can("inventory", "post") && (
          <ButtonLink href="/supply/receipts/new" variant="dark">
            <PackagePlus size={16} aria-hidden /> Receive goods{inside > 0 ? ` (${inside} waiting)` : ""}
          </ButtonLink>
        )
      }
    >
      <List
        rows={rows}
        columns={columns}
        rowKey={(x) => x.g.id}
        rowLabel={(x) => x.g.number}
        onOpen={(x) => router.push(`/supply/receipts/${x.g.id}`)}
        searchHint="Search receipts"
        filters={[
          { key: "status", label: "Status", options: statusOptions("grn"), test: (x, v) => x.g.status === v },
          { key: "rejected", label: "Rejected", options: [{ value: "back", label: "To go back" }], test: (x) => x.waiting },
          { key: "unit", label: "Unit", options: [...new Map(rows.map((x) => [x.g.unitId, x.unit]))].map(([value, label]) => ({ value, label })), test: (x, v) => x.g.unitId === v },
        ]}
        exportName={can("inventory", "export") ? "goods-receipts" : undefined}
      />
    </AreaPage>
  );
}
