"use client";

import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { addDays, fmtDay } from "@/engine/dates";
import { fmtQty } from "@/engine/num";
import { fmtCur } from "@/domain/money";
import { loseInquiry, saveInquiry } from "@/domain/sales/commands";
import { KIND_NAME, makerEntity } from "@/domain/sales/queries";
import { SALE_KINDS, type Inquiry, type SaleKind } from "@/domain/schema";
import { Button, ButtonLink, Drawer, Empty } from "@/ui/kit";
import { FArea, FDate, FNum, FPick, FSelect, FText, useForm } from "@/ui/fields";
import { formKeys } from "@/ui/form";
import { List, type Column } from "@/ui/list";
import { useOptions } from "@/ui/options";
import { AreaPage } from "@/ui/page";
import { Facts, FormError, History, Lines, ReasonButton, useParam } from "@/ui/parts";
import { useCan, useMe, useQuery, useRun } from "@/ui/provider";
import { Status, statusOptions, statusText } from "@/ui/status";

const SOURCES = ["Buyer visit", "Email", "Trade fair", "Agent", "Repeat order", "Website"];
interface Shown {
  q: Inquiry;
  party: string;
  uom: string;
  quotes: { id: string; number: string; status: string }[];
}

export default function InquiriesPage() {
  const { tenant } = useMe();
  const can = useCan();
  const [id, setId] = useParam("id");
  const [fresh, setFresh] = useParam("new");
  const rows = useQuery(
    (r) =>
      r
        .all("inquiries")
        .filter((q) => q.tenantId === tenant.id)
        .map((q): Shown => ({ q, party: r.get("parties", q.partyId)?.name ?? "", uom: r.get("items", q.itemId)?.uom ?? (q.kind === "garment" ? "pcs" : q.kind === "yarn" ? "kg" : "m"), quotes: r.by("quotes", "inquiry", q.id).map((x) => ({ id: x.id, number: x.number, status: x.status })) }))
        .sort((a, b) => (a.q.number < b.q.number ? 1 : -1)),
    [tenant.id],
  );
  const columns: Column<Shown>[] = [
    { key: "number", label: "Inquiry", value: (s) => s.q.number },
    { key: "title", label: "Asked for", value: (s) => s.q.title },
    { key: "party", label: "Buyer", value: (s) => s.party },
    { key: "kind", label: "Kind", value: (s) => KIND_NAME[s.q.kind], wideOnly: true },
    { key: "qty", label: "Quantity", right: true, value: (s) => s.q.qty / 1000, cell: (s) => `${fmtQty(s.q.qty)} ${s.uom}` },
    { key: "rate", label: "Target price", right: true, value: (s) => s.q.targetRate / 100, cell: (s) => (s.q.targetRate ? fmtCur(s.q.targetRate, s.q.currency) : "–") },
    { key: "need", label: "Needed by", value: (s) => s.q.needBy, cell: (s) => fmtDay(s.q.needBy) },
    { key: "status", label: "Status", value: (s) => statusText("inquiry", s.q.status), cell: (s) => <Status of="inquiry" value={s.q.status} /> },
  ];
  const open = rows.find((s) => s.q.id === id);
  return (
    <AreaPage
      area="orders"
      title="Inquiries"
      sub="What buyers have asked for, until it is quoted, won or lost."
      access={{ module: "sales" }}
      tools={
        can("sales", "create") && (
          <Button variant="dark" onClick={() => setFresh("1")}>
            <Plus size={16} aria-hidden /> New inquiry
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
        searchHint="Search inquiries"
        filters={[
          { key: "status", label: "Status", options: statusOptions("inquiry"), test: (s, v) => s.q.status === v },
          { key: "kind", label: "Kind", options: SALE_KINDS.map((k) => ({ value: k, label: KIND_NAME[k] })), test: (s, v) => s.q.kind === v },
        ]}
        exportName={can("sales", "export") ? "inquiries" : undefined}
      />
      <Drawer open={!!open} onClose={() => setId("")} title={open?.q.title ?? ""} sub={open && `${open.q.number} · ${open.party}`} width={640}>
        {open && <View s={open} />}
      </Drawer>
      <Drawer open={fresh === "1" && can("sales", "create")} onClose={() => setFresh("")} title="New inquiry" width={640}>
        {fresh === "1" && <Form onDone={(x) => setId(x)} />}
      </Drawer>
    </AreaPage>
  );
}

function View({ s }: { s: Shown }) {
  const { q } = s;
  const run = useRun();
  const can = useCan();
  const router = useRouter();
  const live = q.status === "open" || q.status === "quoted";
  const agent = useQuery((r) => r.get("parties", q.agentId)?.name ?? "", [q.agentId]);
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <Status of="inquiry" value={q.status} />
        {live && can("sales", "create") && (
          <ButtonLink small variant="dark" href={`/orders/quotes?new=${q.id}`}>
            Make a quote
          </ButtonLink>
        )}
        {live && can("sales", "edit") && <ReasonButton small label="Mark as lost" title={`${q.number} was lost?`} text="Its open quotes are closed too." confirm="Mark as lost" done={`${q.number} marked as lost.`} onRun={(reason) => run(loseInquiry, { id: q.id, reason })} />}
      </div>
      <Facts
        rows={[
          ["Kind", KIND_NAME[q.kind]],
          ["Quantity", `${fmtQty(q.qty)} ${s.uom}`],
          ["Target price", q.targetRate ? fmtCur(q.targetRate, q.currency) : "Not given"],
          ["Needed by", fmtDay(q.needBy)],
          ["Came by", q.source],
          ["Agent", agent],
          ["Received", fmtDay(q.date)],
          ...(q.lostReason ? ([["Why it was lost", q.lostReason]] as [string, string][]) : []),
        ]}
      />
      {q.note && <p className="rounded-[18px] bg-well px-4 py-3 whitespace-pre-line">{q.note}</p>}
      <div>
        <h3 className="mb-2 text-[15px] font-medium">Quotes</h3>
        {s.quotes.length === 0 ? (
          <p className="text-muted">No quote has been made yet.</p>
        ) : (
          <Lines label="Quotes" head={["Quote", "Status"]} onRow={(id) => router.push(`/orders/quotes?id=${id}`)} rows={s.quotes.map((x) => ({ key: x.id, cells: [x.number, <Status key="s" of="quote" value={x.status} />] }))} />
        )}
      </div>
      <div>
        <h3 className="mb-3 text-[15px] font-medium">History</h3>
        <History id={q.id} />
      </div>
    </div>
  );
}

function Form({ onDone }: { onDone: (id: string) => void }) {
  const run = useRun();
  const { today, tenant } = useMe();
  const opt = useOptions();
  const start = useQuery((r) => makerEntity(r, tenant.id, "garment"), [tenant.id]);
  const maker = useQuery((r) => Object.fromEntries(SALE_KINDS.map((k) => [k, makerEntity(r, tenant.id, k)])), [tenant.id]);
  const currencyOf = useQuery((r) => Object.fromEntries(r.all("parties").map((p) => [p.id, p.currency])), []);
  const form = useForm({ entityId: start, partyId: "", agentId: "", kind: "garment" as SaleKind, itemId: "", title: "", qty: undefined as number | undefined, currency: "USD", targetRate: undefined as number | undefined, needBy: addDays(today, 90), source: SOURCES[0]!, note: "" });
  const { v, f, set, errors } = form;
  const items = opt.items(v.kind);
  const save = () => {
    const res = run(saveInquiry, { ...v, id: "", qty: v.qty ?? 0, targetRate: v.targetRate ?? 0, title: v.title || (items.find((i) => i.value === v.itemId)?.label ?? "") }, "Inquiry saved.");
    if (res.ok) onDone(res.out.id);
    else form.setErrors({ ...res.fields, "": res.message });
  };
  if (opt.parties("customer").length === 0) return <Empty title="No customers yet">Add a customer under Masters first.</Empty>;
  return (
    <form noValidate onSubmit={(e) => (e.preventDefault(), save())} onKeyDown={formKeys(save)} className="space-y-5">
      <FormError message={errors[""]} />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FPick label="Buyer" required options={opt.parties("customer")} value={v.partyId} error={errors.partyId} onChange={(partyId) => set({ partyId, currency: currencyOf[partyId] ?? v.currency })} />
        <FPick label="Agent" options={opt.parties("agent")} clearable placeholder="None" {...f("agentId")} />
        <FSelect label="Kind of goods" required options={SALE_KINDS.map((k) => ({ value: k, label: KIND_NAME[k] }))} value={v.kind} onChange={(k) => set({ kind: k as SaleKind, itemId: "", entityId: maker[k] ?? v.entityId })} />
        <FPick label="Item" hint="Leave empty if it is new" options={items} clearable {...f("itemId")} />
        <FText label="What the buyer asked for" required={!v.itemId} wide {...f("title")} hint="Left empty, the item's name is used" />
        <FNum label="Quantity" required scale={1000} unit={v.kind === "garment" ? "pcs" : v.kind === "yarn" ? "kg" : "m / kg"} {...f("qty")} />
        <FDate label="Needed by" required min={today} {...f("needBy")} />
        <FSelect label="Currency" options={opt.currencies} {...f("currency")} />
        <FNum label="Target price" scale={100} unit={v.currency} {...f("targetRate")} />
        <FSelect label="Came by" options={SOURCES.map((s) => ({ value: s, label: s }))} {...f("source")} />
        <FSelect label="Our company" options={opt.entities} {...f("entityId")} />
        <FArea label="Note" wide {...f("note")} />
      </div>
      <Button variant="dark" type="submit">
        Save inquiry
      </Button>
    </form>
  );
}
