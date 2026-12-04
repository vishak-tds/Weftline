"use client";

import { useRouter } from "next/navigation";
import { fmtDay } from "@/engine/dates";
import { fmtMoney0, fmtMoneyShort, fmtPct } from "@/engine/num";
import { fmtCur } from "@/domain/money";
import { commissionOf, credit, orderInr, orderValue, partyBalances, type Credit } from "@/domain/sales/queries";
import type { Party } from "@/domain/schema";
import { TickBar } from "@/ui/charts";
import { ButtonLink, Drawer, Pill, Segmented } from "@/ui/kit";
import { List, type Column } from "@/ui/list";
import { AreaPage } from "@/ui/page";
import { Facts, Lines, useParam } from "@/ui/parts";
import { useCan, useMe, useQuery } from "@/ui/provider";
import { Status } from "@/ui/status";

interface Shown {
  p: Party;
  c: Credit;
  orders: number;
  term: string;
}
interface AgentRow {
  p: Party;
  orders: number;
  value: number;
  commission: number;
}
const creditWord = (c: Credit) => (c.limit === 0 ? "No limit set" : c.used > c.limit ? "Over the limit" : c.usedBp > 9000 ? "Close to the limit" : "Inside the limit");
const creditTone = (c: Credit) => (c.limit === 0 ? "plain" : c.used > c.limit ? "bad" : c.usedBp > 9000 ? "warn" : "good") as "plain" | "bad" | "warn" | "good";

export default function CustomersPage() {
  const { tenant } = useMe();
  const can = useCan();
  const [id, setId] = useParam("id");
  const [view, setView] = useParam("view");
  const { rows, agents } = useQuery(
    (r) => {
      const owed = partyBalances(r, tenant.id, "debtors");
      const mine = r.all("parties").filter((p) => p.tenantId === tenant.id && p.status !== "pending");
      const open = r.by("salesOrders", "status", "confirmed").filter((o) => o.tenantId === tenant.id);
      return {
        rows: mine.filter((p) => p.kinds.includes("customer")).map((p): Shown => ({ p, c: credit(r, p.id, { owed }), orders: open.filter((o) => o.partyId === p.id).length, term: r.get("payTerms", p.payTermId)?.name ?? "" })),
        agents: mine
          .filter((p) => p.kinds.includes("agent"))
          .map((p): AgentRow => {
            const os = open.filter((o) => o.agentId === p.id);
            return { p, orders: os.length, value: os.reduce((a, o) => a + orderInr(o), 0), commission: os.reduce((a, o) => a + commissionOf(o), 0) };
          }),
      };
    },
    [tenant.id],
  );
  const columns: Column<Shown>[] = [
    { key: "name", label: "Customer", value: (s) => s.p.name },
    { key: "place", label: "Place", value: (s) => [s.p.city, s.p.country].filter(Boolean).join(", "), wideOnly: true },
    { key: "orders", label: "Open orders", right: true, value: (s) => s.orders },
    { key: "open", label: "On order", right: true, value: (s) => s.c.open / 100, cell: (s) => fmtMoneyShort(s.c.open) },
    { key: "owed", label: "Owed", right: true, value: (s) => s.c.owed / 100, cell: (s) => fmtMoneyShort(s.c.owed) },
    { key: "limit", label: "Limit", right: true, value: (s) => s.c.limit / 100, cell: (s) => fmtMoneyShort(s.c.limit) },
    { key: "used", label: "Used", right: true, value: (s) => s.c.usedBp / 100, cell: (s) => fmtPct(s.c.usedBp, 0) },
    { key: "state", label: "Credit", value: (s) => creditWord(s.c), cell: (s) => <Pill tone={creditTone(s.c)}>{creditWord(s.c)}</Pill> },
  ];
  const agentCols: Column<AgentRow>[] = [
    { key: "name", label: "Agent", value: (s) => s.p.name },
    { key: "place", label: "Place", value: (s) => [s.p.city, s.p.country].filter(Boolean).join(", ") },
    { key: "orders", label: "Open orders", right: true, value: (s) => s.orders },
    { key: "value", label: "Order value", right: true, value: (s) => s.value / 100, cell: (s) => fmtMoneyShort(s.value) },
    { key: "commission", label: "Commission to come", right: true, value: (s) => s.commission / 100, cell: (s) => fmtMoney0(s.commission) },
  ];
  const open = rows.find((s) => s.p.id === id);
  return (
    <AreaPage
      area="orders"
      title="Customers and credit"
      sub="Credit used is what the buyer owes in the books plus every open order."
      access={{ module: "sales" }}
      tools={
        <Segmented
          label="Show"
          value={view === "agents" ? "agents" : "customers"}
          onChange={(v) => setView(v === "agents" ? "agents" : "")}
          options={[
            { value: "customers", label: "Customers" },
            { value: "agents", label: "Agents" },
          ]}
        />
      }
    >
      {view === "agents" ? (
        <List rows={agents} columns={agentCols} rowKey={(s) => s.p.id} rowLabel={(s) => s.p.name} searchHint="Search agents" exportName={can("sales", "export") ? "agents" : undefined} />
      ) : (
        <List rows={rows} columns={columns} rowKey={(s) => s.p.id} rowLabel={(s) => s.p.name} onOpen={(s) => setId(s.p.id)} searchHint="Search customers" initialSort={{ key: "used", dir: -1 }} exportName={can("sales", "export") ? "customers-credit" : undefined} />
      )}
      <Drawer open={!!open} onClose={() => setId("")} title={open?.p.name ?? ""} sub={open && [open.p.city, open.p.country].filter(Boolean).join(", ")} width={680}>
        {open && <View s={open} />}
      </Drawer>
    </AreaPage>
  );
}

function View({ s }: { s: Shown }) {
  const router = useRouter();
  const can = useCan();
  const orders = useQuery((r) => [...r.by("salesOrders", "party", s.p.id)].sort((a, b) => (a.number < b.number ? 1 : -1)), [s.p.id]);
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <Pill tone={creditTone(s.c)}>{creditWord(s.c)}</Pill>
        {can("masters") && (
          <ButtonLink small href={`/masters/parties?id=${s.p.id}`}>
            Open the master record
          </ButtonLink>
        )}
      </div>
      <TickBar label={`${fmtMoneyShort(s.c.used)} of ${fmtMoneyShort(s.c.limit)} used`} value={s.c.used} max={Math.max(s.c.limit, s.c.used, 1)} goal={s.c.limit} left={`${fmtMoneyShort(s.c.used)} used`} right={`Limit ${fmtMoneyShort(s.c.limit)}`} />
      <Facts
        rows={[
          ["Owed in the books", fmtMoney0(s.c.owed)],
          ["Open orders", fmtMoney0(s.c.open)],
          ["Room left", s.c.room >= 0 ? fmtMoney0(s.c.room) : `Over by ${fmtMoney0(-s.c.room)}`],
          ["Payment", s.term],
          ["Contact", s.p.contact],
          ["Currency", s.p.currency],
        ]}
      />
      <div>
        <h3 className="mb-2 text-[15px] font-medium">Orders</h3>
        {orders.length === 0 ? <p className="text-muted">No orders yet.</p> : <Lines label="Orders" head={["Buyer's order", "Ship by", "Value", "Status"]} right={[2]} onRow={(id) => router.push(`/orders/book/${id}`)} rows={orders.map((o) => ({ key: o.id, note: o.number, cells: [<span key="n" className="font-medium">{o.buyerPo}</span>, fmtDay(o.shipDate), fmtCur(orderValue(o), o.currency), <Status key="s" of="order" value={o.status} />] }))} />}
      </div>
    </div>
  );
}
