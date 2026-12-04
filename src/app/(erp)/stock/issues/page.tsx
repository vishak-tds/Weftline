"use client";

import { Plus } from "lucide-react";
import { fmtDay } from "@/engine/dates";
import { fmtMoney, fmtMoney0, fmtQu } from "@/engine/num";
import { PURPOSES, issueStock } from "@/domain/inventory/commands";
import { openRes } from "@/domain/inventory/queries";
import type { StockIssue } from "@/domain/schema";
import { MovesCard, VoucherCard } from "@/ui/docs";
import { Button, ButtonLink, Drawer } from "@/ui/kit";
import { FArea, FDate, FPick, FSelect, useForm } from "@/ui/fields";
import { formKeys } from "@/ui/form";
import { List, type Column } from "@/ui/list";
import { useOptions } from "@/ui/options";
import { AreaPage } from "@/ui/page";
import { Facts, FormError, History, Lines, useParam } from "@/ui/parts";
import { useCan, useMe, useQuery, useRun } from "@/ui/provider";
import { StockLines, blank, toLines, type LineDraft } from "../lines";

type Purpose = keyof typeof PURPOSES;
const PURPOSE_OPTIONS = Object.entries(PURPOSES).map(([value, label]) => ({ value, label }));
interface Shown {
  s: StockIssue;
  place: string;
  unit: string;
  what: string;
  order: string;
  value: number;
}

export default function IssuesPage() {
  const { tenant } = useMe();
  const can = useCan();
  const [id, setId] = useParam("id");
  const [fresh, setFresh] = useParam("new");
  const rows = useQuery(
    (r) =>
      r
        .all("stockIssues")
        .filter((s) => s.tenantId === tenant.id)
        .map((s): Shown => {
          const first = r.get("items", s.lines[0]?.itemId ?? "")?.name ?? "";
          return { s, place: r.get("locations", s.locationId)?.name ?? "", unit: r.get("units", s.unitId)?.name ?? "", what: s.lines.length > 1 ? `${first} and ${s.lines.length - 1} more` : first, order: r.get("salesOrders", s.orderId)?.buyerPo ?? "", value: s.lines.reduce((a, l) => a + l.value, 0) };
        })
        .sort((a, b) => (a.s.number < b.s.number ? 1 : -1)),
    [tenant.id],
  );
  const columns: Column<Shown>[] = [
    { key: "number", label: "Issue", value: (x) => x.s.number },
    { key: "date", label: "Date", value: (x) => x.s.date, cell: (x) => fmtDay(x.s.date) },
    { key: "what", label: "Goods", value: (x) => x.what },
    { key: "place", label: "Store", value: (x) => x.place },
    { key: "purpose", label: "Purpose", value: (x) => PURPOSES[x.s.purpose] },
    { key: "order", label: "For order", value: (x) => x.order, cell: (x) => x.order || "–" },
    { key: "value", label: "Value", right: true, value: (x) => x.value / 100, cell: (x) => fmtMoney0(x.value) },
  ];
  const open = rows.find((x) => x.s.id === id);
  return (
    <AreaPage
      area="stock"
      title="Issues"
      sub="Stock given out for production, maintenance or sampling. The value moves from stock to cost at the average rate."
      access={{ module: "inventory" }}
      tools={
        can("inventory", "create") && (
          <Button variant="dark" onClick={() => setFresh("1")}>
            <Plus size={16} aria-hidden /> Issue stock
          </Button>
        )
      }
    >
      <List
        rows={rows}
        columns={columns}
        rowKey={(x) => x.s.id}
        rowLabel={(x) => x.s.number}
        onOpen={(x) => setId(x.s.id)}
        searchHint="Search issues"
        filters={[
          { key: "purpose", label: "Purpose", options: PURPOSE_OPTIONS, test: (x, v) => x.s.purpose === v },
          { key: "unit", label: "Unit", options: [...new Map(rows.map((x) => [x.s.unitId, x.unit]))].map(([value, label]) => ({ value, label })), test: (x, v) => x.s.unitId === v },
        ]}
        exportName={can("inventory", "export") ? "stock-issues" : undefined}
      />
      <Drawer open={!!open} onClose={() => setId("")} width={700} title={open?.s.number ?? ""} sub={open?.place}>
        {open && <View x={open} />}
      </Drawer>
      <Drawer open={!!fresh && can("inventory", "create")} onClose={() => setFresh("")} width={720} title="Issue stock">
        {fresh && <Form orderId={fresh === "1" ? "" : fresh} onDone={setId} />}
      </Drawer>
    </AreaPage>
  );
}

function View({ x }: { x: Shown }) {
  const can = useCan();
  const { s } = x;
  const { items, lots, by } = useQuery((r) => ({ items: Object.fromEntries(s.lines.map((l) => [l.itemId, r.get("items", l.itemId)])), lots: Object.fromEntries(s.lines.map((l) => [l.lotId, r.get("lots", l.lotId)?.code ?? ""])), by: r.get("users", s.by)?.name ?? "" }), [s]);
  return (
    <div className="space-y-6">
      <Facts
        rows={[
          ["Date", fmtDay(s.date)],
          ["Purpose", PURPOSES[s.purpose]],
          ["Issued by", by],
          ...(x.order ? [["For order", x.order] as [string, string]] : []),
          ["Value", fmtMoney0(x.value)],
        ]}
      />
      {x.order && can("sales") && (
        <ButtonLink small href={`/orders/book/${s.orderId}?view=materials`}>
          Open order {x.order}
        </ButtonLink>
      )}
      {s.note && <p className="rounded-[18px] bg-well px-4 py-3 whitespace-pre-line">{s.note}</p>}
      <Lines label="Goods issued" head={["Item", "Lot", "Quantity", "Value"]} right={[2, 3]} rows={s.lines.map((l, i) => ({ key: String(i), note: items[l.itemId]?.code, cells: [items[l.itemId]?.name, lots[l.lotId], fmtQu(l.qty, items[l.itemId]?.uom), fmtMoney(l.value)] }))} />
      <VoucherCard type="issue" id={s.id} card={false} />
      <MovesCard type="issue" id={s.id} card={false} />
      <div>
        <h3 className="mb-3 text-[15px] font-medium">History</h3>
        <History id={s.id} />
      </div>
    </div>
  );
}

function Form({ orderId, onDone }: { orderId: string; onDone: (id: string) => void }) {
  const run = useRun();
  const { today } = useMe();
  const opt = useOptions();
  // What is held for the order, store by store: the store holding most lines is offered first.
  const held = useQuery((r) => {
    const m = new Map<string, LineDraft[]>();
    for (const v of orderId ? r.by("reservations", "order", orderId) : []) {
      const n = openRes(v);
      if (n <= 0) continue;
      const rows = m.get(v.locationId) ?? [];
      const same = rows.find((l) => l.itemId === v.itemId && l.lotId === v.lotId);
      if (same) same.qty = (same.qty ?? 0) + n;
      else rows.push({ key: rows.length, itemId: v.itemId, lotId: v.lotId, qty: n, pkgIds: [] });
      m.set(v.locationId, rows);
    }
    return m;
  }, [orderId]);
  const inScope = new Set(opt.locations.map((l) => l.value));
  const first = [...held].filter(([id]) => inScope.has(id)).sort((a, b) => b[1].length - a[1].length)[0];
  const form = useForm(() => ({ date: today, locationId: first?.[0] ?? "", purpose: "production" as Purpose, orderId, note: "", lines: first?.[1] ?? [blank(0)] }));
  const { v, f, set, errors } = form;
  const save = () => {
    const res = run(issueStock, { date: v.date, locationId: v.locationId, purpose: v.purpose, orderId: v.orderId, note: v.note, lines: toLines(v.lines) }, "Issued.");
    if (res.ok) onDone(res.out.id);
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <form noValidate onSubmit={(e) => (e.preventDefault(), save())} onKeyDown={formKeys(save)} className="space-y-5">
      <FormError message={errors[""]} />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FPick label="From store" required options={opt.locations} value={v.locationId} error={errors.locationId} onChange={(locationId) => set({ locationId, lines: (v.orderId === orderId && held.get(locationId)) || [blank(0)] })} />
        <FSelect label="Purpose" options={PURPOSE_OPTIONS} {...f("purpose")} onChange={(p) => set({ purpose: p as Purpose })} />
        <FPick label="For order" clearable placeholder="None" options={opt.openOrders} hint="Stock held for this order may be used" {...f("orderId")} />
        <FDate label="Date" required max={today} {...f("date")} />
      </div>
      <StockLines locationId={v.locationId} orderId={v.orderId} lines={v.lines} errors={errors} onChange={(lines) => set({ lines })} />
      <FArea label="Note" {...f("note")} />
      <Button variant="dark" type="submit">
        Issue
      </Button>
    </form>
  );
}
