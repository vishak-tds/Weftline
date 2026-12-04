"use client";

import { useRouter } from "next/navigation";
import { fmtDay } from "@/engine/dates";
import { fmtMoney0, fmtMoneyShort, fmtPct } from "@/engine/num";
import { fmtCur } from "@/domain/money";
import { SCORE_WEIGHTS, poValue, supplierScore, type Score } from "@/domain/procurement/queries";
import type { Party } from "@/domain/schema";
import { TickBar } from "@/ui/charts";
import { ButtonLink, Drawer, Pill } from "@/ui/kit";
import { List, type Column } from "@/ui/list";
import { AreaPage } from "@/ui/page";
import { Facts, Lines, useParam } from "@/ui/parts";
import { useCan, useMe, useQuery } from "@/ui/provider";
import { Status } from "@/ui/status";

interface Shown {
  p: Party;
  s?: Score;
  open: number;
}
const grade = (s?: Score) => (!s ? (["plain", "Not rated yet"] as const) : s.score >= 9000 ? (["good", "Very good"] as const) : s.score >= 7500 ? (["good", "Good"] as const) : s.score >= 6000 ? (["warn", "Watch"] as const) : (["bad", "Poor"] as const));

export default function SuppliersPage() {
  const { tenant } = useMe();
  const can = useCan();
  const [id, setId] = useParam("id");
  const rows = useQuery(
    (r) =>
      r
        .all("parties")
        .filter((p) => p.tenantId === tenant.id && p.kinds.includes("supplier") && p.status === "approved")
        .map((p): Shown => ({ p, s: supplierScore(r, p.id), open: r.by("purchaseOrders", "party", p.id).filter((o) => o.status === "open").length })),
    [tenant.id],
  );
  const columns: Column<Shown>[] = [
    { key: "name", label: "Supplier", value: (x) => x.p.name },
    { key: "place", label: "Place", value: (x) => x.p.city, wideOnly: true },
    { key: "score", label: "Rating", right: true, value: (x) => (x.s ? Math.round(x.s.score / 100) : -1), cell: (x) => (x.s ? Math.round(x.s.score / 100) : "–") },
    { key: "grade", label: "Standing", value: (x) => grade(x.s)[1], cell: (x) => <Pill tone={grade(x.s)[0]}>{grade(x.s)[1]}</Pill> },
    { key: "time", label: "On time", right: true, value: (x) => (x.s?.onTimeBp ?? -1) / 100, cell: (x) => (x.s ? fmtPct(x.s.onTimeBp, 0) : "–") },
    { key: "quality", label: "Accepted", right: true, value: (x) => (x.s?.qualityBp ?? -1) / 100, cell: (x) => (x.s ? fmtPct(x.s.qualityBp, 1) : "–") },
    { key: "full", label: "Complete", right: true, value: (x) => (x.s?.fullBp ?? -1) / 100, cell: (x) => (x.s ? fmtPct(x.s.fullBp, 0) : "–"), wideOnly: true },
    { key: "spend", label: "Bought", right: true, value: (x) => (x.s?.spend ?? 0) / 100, cell: (x) => fmtMoneyShort(x.s?.spend ?? 0) },
    { key: "open", label: "Open orders", right: true, value: (x) => x.open },
  ];
  const open = rows.find((x) => x.p.id === id);
  return (
    <AreaPage area="supply" title="Supplier rating" sub={`Worked out from receipts: ${SCORE_WEIGHTS.onTime} points for arriving on time, ${SCORE_WEIGHTS.quality} for goods accepted, ${SCORE_WEIGHTS.full} for complete orders.`} access={{ module: "procurement" }}>
      <List rows={rows} columns={columns} rowKey={(x) => x.p.id} rowLabel={(x) => x.p.name} onOpen={(x) => setId(x.p.id)} searchHint="Search suppliers" initialSort={{ key: "spend", dir: -1 }} filters={[{ key: "grade", label: "Standing", options: ["Very good", "Good", "Watch", "Poor", "Not rated yet"].map((g) => ({ value: g, label: g })), test: (x, v) => grade(x.s)[1] === v }]} exportName={can("procurement", "export") ? "supplier-rating" : undefined} />
      <Drawer open={!!open} onClose={() => setId("")} width={700} title={open?.p.name ?? ""} sub={open && [open.p.city, open.p.country].filter(Boolean).join(", ")}>
        {open && <View x={open} />}
      </Drawer>
    </AreaPage>
  );
}

function View({ x }: { x: Shown }) {
  const { p, s } = x;
  const can = useCan();
  const router = useRouter();
  const { orders, term, items } = useQuery(
    (r) => ({
      orders: [...r.by("purchaseOrders", "party", p.id)].sort((a, b) => (a.number < b.number ? 1 : -1)).slice(0, 12),
      term: r.get("payTerms", p.payTermId)?.name ?? "",
      items: Object.fromEntries(r.by("purchaseOrders", "party", p.id).flatMap((o) => o.lines.map((l) => [l.itemId, r.get("items", l.itemId)?.name ?? ""]))) as Record<string, string>,
    }),
    [p],
  );
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <Pill tone={grade(s)[0]}>{grade(s)[1]}</Pill>
        {can("masters") && (
          <ButtonLink small href={`/masters/parties?id=${p.id}`}>
            Open the master record
          </ButtonLink>
        )}
      </div>
      {s ? (
        <div className="space-y-4">
          <TickBar label={`Rating ${Math.round(s.score / 100)} of 100`} value={s.score} max={10_000} left="Rating" right={`${Math.round(s.score / 100)} of 100`} />
          <TickBar label="Arrived on time" value={s.onTimeBp} max={10_000} left={`On time${s.lateDays ? `, late ones by ${s.lateDays} days` : ""}`} right={fmtPct(s.onTimeBp, 0)} />
          <TickBar label="Accepted" value={s.qualityBp} max={10_000} left="Accepted on arrival" right={fmtPct(s.qualityBp, 1)} />
          <TickBar label="Complete orders" value={s.fullBp} max={10_000} left="Orders filled" right={fmtPct(s.fullBp, 0)} />
        </div>
      ) : (
        <p className="text-muted">Nothing has been received from this supplier yet, so there is no rating.</p>
      )}
      <Facts
        rows={[
          ["Bought", fmtMoney0(s?.spend ?? 0)],
          ["Receipts", s?.receipts ?? 0],
          ["Payment", term],
          ["Contact", p.contact],
        ]}
      />
      {Object.keys(items).length > 0 && <p className="rounded-[18px] bg-well px-4 py-3">Supplies {Object.values(items).slice(0, 6).join(", ")}.</p>}
      <div>
        <h3 className="mb-2 text-[15px] font-medium">Latest orders</h3>
        {orders.length === 0 ? <p className="text-muted">No orders yet.</p> : <Lines label="Orders" head={["Order", "Date", "Due", "Value", "Status"]} right={[3]} onRow={(id) => router.push(`/supply/orders/${id}`)} rows={orders.map((o) => ({ key: o.id, cells: [<span key="n" className="font-medium">{o.number}</span>, fmtDay(o.date), fmtDay(o.dueOn), fmtCur(poValue(o), o.currency), <Status key="s" of="po" value={o.status} />] }))} />}
      </div>
    </div>
  );
}
