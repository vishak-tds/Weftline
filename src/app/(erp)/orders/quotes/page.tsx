"use client";

import { useMemo, useState } from "react";
import { Plus } from "lucide-react";
import { diffDays, fmtDay } from "@/engine/dates";
import { fmtMoneyShort, fmtPct, fmtQty } from "@/engine/num";
import { fmtCur, lineAmount, toInr } from "@/domain/money";
import { closeQuote, reviseQuote, sendQuote } from "@/domain/sales/commands";
import { KIND_NAME, MARGIN_FLOOR_BP, marginBp, quoteCost, quoteMargin, quoteValue } from "@/domain/sales/queries";
import { SALE_KINDS, type Quote } from "@/domain/schema";
import { quoteDoc } from "@/outputs/docs";
import { Button, ButtonLink, Drawer, Pill } from "@/ui/kit";
import { List, type Column } from "@/ui/list";
import { AreaPage } from "@/ui/page";
import { Facts, History, Lines, PdfButton, ReasonButton, useParam } from "@/ui/parts";
import { useCan, useMe, useQuery, useRun } from "@/ui/provider";
import { Status, statusOptions, statusText } from "@/ui/status";
import { toneAbove } from "@/ui/tone";
import { QuoteForm } from "./form";

interface Shown {
  q: Quote;
  party: string;
  inquiry: string;
  goods: string;
  margin: number;
}

export default function QuotesPage() {
  const { tenant, today } = useMe();
  const can = useCan();
  const [id, setId] = useParam("id");
  const [fresh, setFresh] = useParam("new");
  const [editing, setEditing] = useState("");
  const rows = useQuery(
    (r) =>
      r
        .all("quotes")
        .filter((q) => q.tenantId === tenant.id)
        .map((q): Shown => {
          const first = r.get("items", q.lines[0]?.itemId ?? "");
          return { q, party: r.get("parties", q.partyId)?.name ?? "", inquiry: r.get("inquiries", q.inquiryId)?.number ?? "", goods: `${first?.name ?? ""}${q.lines.length > 1 ? ` and ${q.lines.length - 1} more` : ""}`, margin: quoteMargin(q) };
        })
        .sort((a, b) => (a.q.number < b.q.number ? 1 : -1)),
    [tenant.id],
  );
  const columns: Column<Shown>[] = [
    { key: "number", label: "Quote", value: (s) => s.q.number, cell: (s) => `${s.q.number}${s.q.revision ? ` rev ${s.q.revision}` : ""}` },
    { key: "party", label: "Buyer", value: (s) => s.party },
    { key: "goods", label: "Goods", value: (s) => s.goods, wideOnly: true },
    { key: "value", label: "Value", right: true, value: (s) => quoteValue(s.q) / 100, cell: (s) => fmtCur(quoteValue(s.q), s.q.currency) },
    { key: "margin", label: "Margin", right: true, value: (s) => s.margin / 100, cell: (s) => <Margin bp={s.margin} /> },
    { key: "valid", label: "Valid till", value: (s) => s.q.validTill, cell: (s) => (s.q.status === "sent" && s.q.validTill < today ? <Pill tone="warn">{fmtDay(s.q.validTill)}, over</Pill> : fmtDay(s.q.validTill)) },
    { key: "status", label: "Status", value: (s) => statusText("quote", s.q.status), cell: (s) => <Status of="quote" value={s.q.status} /> },
  ];
  const open = rows.find((s) => s.q.id === id);
  const closeForm = () => {
    setEditing("");
    if (fresh) setFresh("");
  };
  return (
    <AreaPage
      area="orders"
      title="Quotes"
      sub={`Prices offered, with the cost behind them. A margin under ${fmtPct(MARGIN_FLOOR_BP, 0)} needs approval before it can be sent.`}
      access={{ module: "sales" }}
      tools={
        can("sales", "create") && (
          <Button variant="dark" onClick={() => setFresh("1")}>
            <Plus size={16} aria-hidden /> New quote
          </Button>
        )
      }
    >
      <List
        rows={rows}
        columns={columns}
        rowKey={(s) => s.q.id}
        rowLabel={(s) => s.q.number}
        onOpen={(s) => setId(s.q.id)}
        searchHint="Search quotes"
        filters={[
          { key: "status", label: "Status", options: statusOptions("quote"), test: (s, v) => s.q.status === v },
          { key: "kind", label: "Kind", options: SALE_KINDS.map((k) => ({ value: k, label: KIND_NAME[k] })), test: (s, v) => s.q.kind === v },
        ]}
        exportName={can("sales", "export") ? "quotes" : undefined}
      />
      <Drawer open={!!open && !editing} onClose={() => setId("")} width={820} title={open ? `${open.q.number}${open.q.revision ? `, revision ${open.q.revision}` : ""}` : ""} sub={open?.party}>
        {open && <View s={open} onEdit={() => setEditing(open.q.id)} />}
      </Drawer>
      <Drawer open={(!!fresh || !!editing) && can("sales", "create")} onClose={closeForm} width={980} title={editing ? `Change ${open?.q.number ?? "quote"}` : "New quote"}>
        {(fresh || editing) && (
          <QuoteForm
            key={editing || fresh}
            quoteId={editing}
            inquiryId={fresh === "1" ? "" : fresh}
            onDone={(x) => {
              setEditing("");
              setId(x);
            }}
          />
        )}
      </Drawer>
    </AreaPage>
  );
}

function Margin({ bp }: { bp: number }) {
  return <Pill tone={toneAbove(bp, 1200, 1200 - MARGIN_FLOOR_BP)}>{fmtPct(bp)}</Pill>;
}

function View({ s, onEdit }: { s: Shown; onEdit: () => void }) {
  const { q } = s;
  const run = useRun();
  const can = useCan();
  const { today } = useMe();
  const { items, term, agent, orders } = useQuery(
    (r) => ({
      items: Object.fromEntries(q.lines.map((l) => [l.itemId, r.get("items", l.itemId)])),
      term: r.get("payTerms", q.payTermId)?.name ?? "",
      agent: r.get("parties", q.agentId)?.name ?? "",
      orders: r.by("salesOrders", "quote", q.id).map((o) => ({ id: o.id, number: o.number })),
    }),
    [q],
  );
  const edit = can("sales", "edit");
  const total = quoteValue(q);
  const left = useMemo(() => diffDays(q.validTill, today), [q.validTill, today]);
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <Status of="quote" value={q.status} />
        <Margin bp={s.margin} />
        <span className="flex-1" />
        {q.status === "draft" && can("sales", "create") && (
          <Button small onClick={onEdit}>
            Change
          </Button>
        )}
        {q.status === "draft" && can("sales", "post") && (
          <Button small variant="dark" onClick={() => run(sendQuote, { id: q.id }, s.margin < MARGIN_FLOOR_BP ? "Sent for approval: the margin is under the floor." : "Marked as sent.")}>
            Send to buyer
          </Button>
        )}
        {(q.status === "sent" || q.status === "lost") && edit && (
          <Button small onClick={() => run(reviseQuote, { id: q.id }, "Open for changes.")}>
            Revise
          </Button>
        )}
        {q.status === "sent" && can("sales", "create") && (
          <ButtonLink small variant="dark" href={`/orders/book/new?quote=${q.id}`}>
            Make the order
          </ButtonLink>
        )}
        {(q.status === "sent" || q.status === "draft") && edit && <ReasonButton small label="Not taken" title={`Close ${q.number}?`} confirm="Close the quote" done="Quote closed." onRun={(reason) => run(closeQuote, { id: q.id, reason })} />}
        <PdfButton small make={(r) => quoteDoc(r, q.id)} />
      </div>
      {q.status === "waiting" && <p className="rounded-[18px] bg-warn-bg px-4 py-3 text-warn-ink">The margin is {fmtPct(s.margin)}, under the floor of {fmtPct(MARGIN_FLOOR_BP, 0)}. It goes to the buyer once it is approved.</p>}
      <Facts
        cols={3}
        rows={[
          ["Value", `${fmtCur(total, q.currency)}`],
          ["In rupees", fmtMoneyShort(toInr(total, q.fx))],
          ["Valid till", `${fmtDay(q.validTill)}${q.status === "sent" ? (left < 0 ? ", over" : `, ${left} days left`) : ""}`],
          ["Payment", term],
          ["Delivery", q.incoterm],
          ["Agent", agent],
          ["Inquiry", s.inquiry],
          ["Date", fmtDay(q.date)],
          ["Orders", orders.length ? orders.map((o) => o.number).join(", ") : "None yet"],
        ]}
      />
      <Lines
        label="Quote lines"
        head={["Goods", "Quantity", "Rate", "Amount", "Cost each", "Margin"]}
        right={[1, 2, 3, 4, 5]}
        rows={q.lines.map((l) => {
          const it = items[l.itemId];
          const cost = quoteCost(l);
          return { key: l.id, note: l.note || `${it?.code}`, cells: [it?.name, `${fmtQty(l.qty)} ${it?.uom}`, fmtCur(l.rate, q.currency), fmtCur(lineAmount(l.qty, l.rate), q.currency), fmtCur(cost, "INR"), fmtPct(marginBp(toInr(l.rate, q.fx), cost))] };
        })}
        foot={["Total", "", "", fmtCur(total, q.currency), "", fmtPct(s.margin)]}
      />
      <div>
        <h3 className="mb-2 text-[15px] font-medium">Cost for one unit, in rupees</h3>
        <Lines label="Cost build-up" head={["Goods", "Material", "Making", "Trims", "Overhead", "Cost"]} right={[1, 2, 3, 4, 5]} rows={q.lines.map((l) => ({ key: l.id, cells: [items[l.itemId]?.code, ...[l.material, l.making, l.trims, l.overhead, quoteCost(l)].map((x) => fmtCur(x, "INR"))] }))} />
      </div>
      {q.note && <p className="rounded-[18px] bg-well px-4 py-3 whitespace-pre-line">{q.note}</p>}
      <div>
        <h3 className="mb-3 text-[15px] font-medium">History</h3>
        <History id={q.id} />
      </div>
    </div>
  );
}
