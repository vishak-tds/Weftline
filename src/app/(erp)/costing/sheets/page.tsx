"use client";

import { useState } from "react";
import Link from "next/link";
import { Plus } from "lucide-react";
import { fmtDay, fmtDayShort } from "@/engine/dates";
import { fmtMoney, fmtPct, ratioBp, perUnit } from "@/engine/num";
import { approveCostSheet, saveCostSheet } from "@/domain/costing/commands";
import { COST_FIELDS, costLines, totalOf } from "@/domain/costing/calc";
import { costDefaults, costKindOf, sheetsOf } from "@/domain/costing/queries";
import { COST_KINDS, type CostKind, type CostSheet, type Item, type SalesOrder } from "@/domain/schema";
import { Button, Drawer } from "@/ui/kit";
import { FDate, FNum, FPick, FText, useForm } from "@/ui/fields";
import { formKeys } from "@/ui/form";
import { List, type Column } from "@/ui/list";
import { Figure } from "@/ui/make";
import { AreaPage } from "@/ui/page";
import { Facts, FormError, History, Lines, useParam, useSetParams } from "@/ui/parts";
import { useCan, useMe, useQuery, useRun } from "@/ui/provider";
import { Status, statusOptions, statusText } from "@/ui/status";

export default function SheetsPage() {
  return (
    <AreaPage area="costing" title="Cost sheets" sub="What one kilo, metre or piece should cost, worked out before the order is made. The approved sheet is the plan that order profit and variance compare against." access={{ module: "costing" }}>
      <Sheets />
    </AreaPage>
  );
}

export const KIND_NAME: Record<CostKind, string> = { yarn: "Yarn", fabric: "Woven fabric", knit: "Knitted fabric", garment: "Garment" };

interface Row {
  s: CostSheet;
  item?: Item;
  order?: SalesOrder;
}
function Sheets() {
  const can = useCan();
  const { tenant } = useMe();
  const [id, setId] = useParam("id");
  const [adding, setAdding] = useParam("new");
  const [fromId] = useParam("from");
  const setParams = useSetParams();
  const rows = useQuery(
    (r) =>
      sheetsOf(r, tenant.id)
        .map((s): Row => ({ s, item: r.get("items", s.itemId), order: s.orderId ? r.get("salesOrders", s.orderId) : undefined }))
        .sort((a, b) => (a.s.date === b.s.date ? b.s.number.localeCompare(a.s.number) : a.s.date < b.s.date ? 1 : -1)),
    [tenant.id],
  );
  const columns: Column<Row>[] = [
    { key: "number", label: "Sheet", value: (x) => x.s.number },
    { key: "date", label: "Date", value: (x) => x.s.date, cell: (x) => fmtDayShort(x.s.date), roomy: true },
    { key: "kind", label: "Kind", value: (x) => KIND_NAME[x.s.kind] },
    { key: "item", label: "Item", value: (x) => x.item?.name ?? "", cell: (x) => <span className="block max-md:min-w-[12rem]">{x.item?.name}</span> },
    { key: "order", label: "For", value: (x) => x.order?.number ?? "Standard", roomy: true },
    { key: "version", label: "Version", right: true, value: (x) => x.s.version, wideOnly: true },
    { key: "cost", label: "Cost a unit", right: true, value: (x) => x.s.cost, cell: (x) => `${fmtMoney(x.s.cost)} ${perUnit(x.item?.uom)}` },
    { key: "margin", label: "Margin", right: true, value: (x) => (x.s.price ? ratioBp(x.s.price - x.s.cost, x.s.price) : -99_999), cell: (x) => (x.s.price ? fmtPct(ratioBp(x.s.price - x.s.cost, x.s.price)) : "Not priced") },
    { key: "status", label: "Status", value: (x) => statusText("costsheet", x.s.status), cell: (x) => <Status of="costsheet" value={x.s.status} /> },
  ];
  const open = rows.find((x) => x.s.id === id);
  const copyOf = rows.find((x) => x.s.id === fromId)?.s;
  const closeNew = () => setParams({ new: "", from: "" });
  return (
    <>
      <List
        rows={rows}
        columns={columns}
        rowKey={(x) => x.s.id}
        rowLabel={(x) => x.s.number}
        onOpen={(x) => setId(x.s.id)}
        searchHint="Search cost sheets"
        filters={[
          { key: "kind", label: "Kind", options: COST_KINDS.map((k) => ({ value: k, label: KIND_NAME[k] })), test: (x, v) => x.s.kind === v },
          { key: "status", label: "Status", options: statusOptions("costsheet"), test: (x, v) => x.s.status === v },
        ]}
        exportName={can("costing", "export") ? "cost-sheets" : undefined}
        actions={
          can("costing", "create") && (
            <Button variant="dark" onClick={() => setAdding("1")}>
              <Plus size={16} aria-hidden /> New cost sheet
            </Button>
          )
        }
      />
      <Drawer open={!!open} onClose={() => setId("")} width={760} title={open ? `Cost sheet ${open.s.number}` : ""} sub={open ? `${open.item?.name}, version ${open.s.version}` : undefined}>
        {open && <One x={open} onCopy={() => setParams({ id: "", new: "1", from: open.s.id })} onEdit={() => setParams({ id: "", new: "edit", from: open.s.id })} />}
      </Drawer>
      <Drawer open={(adding === "1" || adding === "edit") && can("costing", "create")} onClose={closeNew} width={760} title={adding === "edit" && copyOf ? `Change ${copyOf.number}` : copyOf ? `New version of ${copyOf.number}` : "New cost sheet"}>
        {(adding === "1" || adding === "edit") && <SheetForm key={fromId} from={copyOf} edit={adding === "edit" && copyOf?.status === "draft"} onDone={(s) => setParams({ new: "", from: "", id: s })} />}
      </Drawer>
    </>
  );
}

function One({ x, onCopy, onEdit }: { x: Row; onCopy: () => void; onEdit: () => void }) {
  const can = useCan();
  const run = useRun();
  const s = x.s;
  const margin = s.price ? s.price - s.cost : 0;
  const fields = COST_FIELDS[s.kind];
  const others = useQuery((r) => sheetsOf(r, s.tenantId).filter((o) => o.itemId === s.itemId && o.orderId === s.orderId && o.id !== s.id).sort((a, b) => b.version - a.version), [s.id]);
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <Status of="costsheet" value={s.status} />
        <span className="flex-1" />
        {s.status === "draft" && can("costing", "create") && (
          <Button small onClick={onEdit}>
            Change
          </Button>
        )}
        {can("costing", "create") && (
          <Button small onClick={onCopy}>
            New version
          </Button>
        )}
        {s.status === "draft" && can("costing", "approve") && (
          <Button small variant="dark" onClick={() => run(approveCostSheet, { id: s.id }, others.some((o) => o.status === "approved") ? `${s.number} approved; the sheet before it is retired.` : `${s.number} approved.`)}>
            Approve
          </Button>
        )}
      </div>
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
        <Figure label="Cost a unit" value={fmtMoney(s.cost)} note={`${perUnit(x.item?.uom)}`} />
        <Figure label="Price" value={s.price ? fmtMoney(s.price) : "Not priced"} note={x.order ? `On ${x.order.number}` : "Standard rate"} />
        <Figure label="Margin" value={s.price ? fmtPct(ratioBp(margin, s.price)) : "–"} note={s.price ? `${fmtMoney(margin)} ${perUnit(x.item?.uom)}` : undefined} />
      </div>
      <section aria-label="Cost lines">
        <h3 className="mb-2 text-[15px] font-medium">How the cost is made up</h3>
        <Lines label="Cost lines" head={["Line", "Worked out from", "Amount"]} right={[2]} rows={s.lines.map((l, n) => ({ key: `${l.key}${n}`, cells: [l.label, <span key="b" className="block max-md:min-w-[12rem]">{l.basis}</span>, fmtMoney(l.amount)] }))} foot={["Cost a unit", "", fmtMoney(s.cost)]} />
      </section>
      <section aria-label="What it was given">
        <h3 className="mb-2 text-[15px] font-medium">What it was given</h3>
        <Facts cols={2} rows={fields.map((f) => [f.label, withUnit(fmtIn(s.inputs[f.key] ?? 0, f.scale), f.unit)] as [string, string])} />
      </section>
      <Facts
        cols={2}
        rows={[
          ["Date", fmtDay(s.date)],
          ["For", x.order ? <Link key="o" href={`/orders/book/${x.order.id}`} className="underline underline-offset-2">{x.order.number}</Link> : "Standard, any order"],
          ["Other versions", others.length ? others.map((o) => `${o.version} (${statusText("costsheet", o.status).toLowerCase()})`).join(", ") : "None"],
          ["Note", s.note || "–"],
        ]}
      />
      <History id={s.id} />
    </div>
  );
}

const fmtIn = (v: number, scale: number): string => (scale === 1 ? String(v) : (v / scale).toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: String(scale).length - 1 }));
const dpOf = (scale: number) => String(scale).length - 1;
/** "₹136 a metre", "3%", "23.8 a piece". */
const withUnit = (v: string, unit: string): string => (unit === "%" ? `${v}%` : unit.startsWith("₹") ? `₹${v}${unit.slice(1)}` : `${v} ${unit}`);

function SheetForm({ from, edit, onDone }: { from?: CostSheet; edit: boolean; onDone: (id: string) => void }) {
  const run = useRun();
  const { today, tenant } = useMe();
  const form = useForm({ itemId: from?.itemId ?? "", orderId: from?.orderId ?? "", date: today, price: from?.price as number | undefined, note: edit ? (from?.note ?? "") : "" });
  const [inputs, setInputs] = useState<Record<string, number | undefined>>(from?.inputs ?? {});
  const x = useQuery(
    (r) => {
      const items = r.all("items").filter((i) => i.tenantId === tenant.id && i.active && costKindOf(i) !== "");
      const item = r.get("items", form.v.itemId);
      const orders = item ? r.all("salesOrders").filter((o) => o.tenantId === tenant.id && o.status !== "cancelled" && o.lines.some((l) => l.itemId === item.id)) : [];
      return { items, item, orders };
    },
    [tenant.id, form.v.itemId],
  );
  const kind = x.item ? costKindOf(x.item) : "";
  const fill = useQuery((r) => (itemId: string, orderId: string) => {
    const item = r.get("items", itemId);
    const d = item ? costDefaults(r, tenant.id, item, orderId ? r.get("salesOrders", orderId) : undefined) : undefined;
    if (d) {
      setInputs(d.inputs);
      form.set({ itemId, orderId, price: d.price });
    } else form.set({ itemId, orderId });
  }, [tenant.id]);
  const whole = Object.fromEntries(Object.entries(inputs).map(([k, v]) => [k, v ?? 0]));
  const lines = kind ? costLines(kind, whole, form.v.price ?? 0) : [];
  const cost = totalOf(lines);
  const save = () => {
    if (!kind) return form.setErrors({ itemId: "Choose an item that can be costed." });
    const res = run(saveCostSheet, { id: edit && from ? from.id : "", date: form.v.date, kind, itemId: form.v.itemId, orderId: form.v.orderId, inputs: whole, price: form.v.price ?? 0, note: form.v.note }, edit ? "Cost sheet changed." : "Cost sheet saved as a draft.");
    if (res.ok) onDone(res.out.id);
    else form.setErrors({ ...res.fields, "": res.message });
  };
  const locked = !!from;
  return (
    <div className="space-y-5" onKeyDown={formKeys(save)}>
      <div className="grid grid-cols-2 gap-3">
        <FPick label="Item" required disabled={locked} options={x.items.map((i) => ({ value: i.id, label: i.name, note: i.code }))} {...form.f("itemId")} onChange={(itemId) => fill(itemId, "")} />
        <FPick label="For order" clearable disabled={locked} placeholder="Standard, any order" options={x.orders.map((o) => ({ value: o.id, label: o.number, note: o.buyerPo }))} {...form.f("orderId")} onChange={(orderId) => fill(form.v.itemId, orderId)} />
        <FDate label="Date" required max={today} {...form.f("date")} />
        <FNum label="Price" unit={`₹ ${perUnit(x.item?.uom)}`} dp={2} scale={100} hint="From the order; leave empty if not priced" {...form.f("price")} />
      </div>
      {kind ? (
        <>
          <p className="text-[13.5px] text-muted">
            {KIND_NAME[kind]} calculator. {from ? "Starts from the sheet it copies." : "Starts from the item's masters, its tech pack and the order's price: change anything."}
          </p>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {COST_FIELDS[kind].map((f) => (
              <FNum key={f.key} label={f.label} unit={f.unit} hint={f.hint} scale={f.scale === 1 ? undefined : f.scale} dp={dpOf(f.scale)} value={inputs[f.key]} error={form.errors[`inputs.${f.key}`]} onChange={(v) => setInputs({ ...inputs, [f.key]: v })} />
            ))}
          </div>
          <Lines label="Cost worked out" head={["Line", "Worked out from", "Amount"]} right={[2]} rows={lines.map((l, n) => ({ key: `${l.key}${n}`, cells: [l.label, <span key="b" className="block max-md:min-w-[12rem]">{l.basis}</span>, fmtMoney(l.amount)] }))} foot={["Cost a unit", form.v.price ? `Margin ${fmtPct(ratioBp((form.v.price ?? 0) - cost, form.v.price ?? 1))}` : "", fmtMoney(cost)]} />
        </>
      ) : (
        <p className="text-[13.5px] text-muted">Choose an item: yarn, woven or knitted fabric, or a garment.</p>
      )}
      <FText label="Note" {...form.f("note")} />
      <FormError message={form.errors[""] ?? form.errors.inputs} />
      <div className="flex justify-end">
        <Button variant="dark" onClick={save}>
          {edit ? "Save changes" : "Save draft"}
        </Button>
      </div>
    </div>
  );
}
