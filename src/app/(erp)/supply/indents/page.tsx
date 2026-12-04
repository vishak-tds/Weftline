"use client";

import { useRouter } from "next/navigation";
import { Plus, Trash2 } from "lucide-react";
import { addDays, fmtDay } from "@/engine/dates";
import { fmtMoney0, fmtQ, fmtQu } from "@/engine/num";
import { orderCover } from "@/domain/inventory/queries";
import { lineAmount } from "@/domain/money";
import { cancelIndent, raiseIndent } from "@/domain/procurement/commands";
import { lastRate, openLines, toReorder } from "@/domain/procurement/queries";
import { orderNeeds } from "@/domain/sales/queries";
import type { Indent } from "@/domain/schema";
import { Button, ButtonLink, Drawer, Pill, Round } from "@/ui/kit";
import { FArea, FDate, FPick, useForm } from "@/ui/fields";
import { NumInput, formKeys } from "@/ui/form";
import { List, type Column } from "@/ui/list";
import { useOptions } from "@/ui/options";
import { AreaPage } from "@/ui/page";
import { Facts, FormError, History, Lines, Picker, ReasonButton, useParam } from "@/ui/parts";
import { useCan, useMe, useQuery, useRun } from "@/ui/provider";
import { Status, statusOptions, statusText } from "@/ui/status";

interface Shown {
  d: Indent;
  unit: string;
  by: string;
  what: string;
  worth: number;
  order: string;
}

export default function IndentsPage() {
  const { tenant, today } = useMe();
  const can = useCan();
  const [id, setId] = useParam("id");
  const [fresh, setFresh] = useParam("new");
  const [item] = useParam("item");
  const rows = useQuery(
    (r) =>
      r
        .all("indents")
        .filter((d) => d.tenantId === tenant.id)
        .map((d): Shown => {
          const first = r.get("items", d.lines[0]?.itemId ?? "")?.name ?? "";
          return { d, unit: r.get("units", d.unitId)?.name ?? "", by: r.get("users", d.by)?.name ?? "", what: d.lines.length > 1 ? `${first} and ${d.lines.length - 1} more` : first, worth: d.lines.reduce((a, l) => a + lineAmount(l.qty, r.get("items", l.itemId)?.stdRate ?? 0), 0), order: r.get("salesOrders", d.orderId)?.buyerPo ?? "" };
        })
        .sort((a, b) => (a.d.number < b.d.number ? 1 : -1)),
    [tenant.id],
  );
  const columns: Column<Shown>[] = [
    { key: "number", label: "Indent", value: (x) => x.d.number },
    { key: "what", label: "Needed", value: (x) => x.what },
    { key: "unit", label: "Unit", value: (x) => x.unit },
    { key: "order", label: "For order", value: (x) => x.order, wideOnly: true },
    { key: "need", label: "Needed by", value: (x) => x.d.needBy, cell: (x) => ((x.d.status === "waiting" || x.d.status === "approved") && x.d.needBy < today ? <Pill tone="warn">{fmtDay(x.d.needBy)}, past</Pill> : fmtDay(x.d.needBy)) },
    { key: "worth", label: "About", right: true, value: (x) => x.worth / 100, cell: (x) => fmtMoney0(x.worth) },
    { key: "status", label: "Status", value: (x) => statusText("indent", x.d.status), cell: (x) => <Status of="indent" value={x.d.status} /> },
  ];
  const open = rows.find((x) => x.d.id === id);
  return (
    <AreaPage
      area="supply"
      title="Indents"
      sub="What the units need bought. Approved lines go to suppliers for quotes or straight on a purchase order."
      access={{ module: "procurement" }}
      tools={
        can("procurement", "create") && (
          <Button variant="dark" onClick={() => setFresh("1")}>
            <Plus size={16} aria-hidden /> New indent
          </Button>
        )
      }
    >
      <List
        rows={rows}
        columns={columns}
        rowKey={(x) => x.d.id}
        rowLabel={(x) => x.d.number}
        onOpen={(x) => setId(x.d.id)}
        searchHint="Search indents"
        filters={[
          { key: "status", label: "Status", options: statusOptions("indent"), test: (x, v) => x.d.status === v },
          { key: "unit", label: "Unit", options: [...new Map(rows.map((x) => [x.d.unitId, x.unit]))].map(([value, label]) => ({ value, label })), test: (x, v) => x.d.unitId === v },
        ]}
        exportName={can("procurement", "export") ? "indents" : undefined}
      />
      <Drawer open={!!open} onClose={() => setId("")} width={700} title={open?.d.number ?? ""} sub={open && `${open.unit} · raised by ${open.by}`}>
        {open && <View x={open} />}
      </Drawer>
      <Drawer open={!!fresh && can("procurement", "create")} onClose={() => setFresh("")} width={760} title="New indent">
        {fresh && <Form orderId={fresh === "1" ? "" : fresh} itemId={item} onDone={setId} />}
      </Drawer>
    </AreaPage>
  );
}

function View({ x }: { x: Shown }) {
  const { d } = x;
  const run = useRun();
  const can = useCan();
  const router = useRouter();
  const { items, pos, rfqs } = useQuery(
    (r) => ({
      items: Object.fromEntries(d.lines.map((l) => [l.itemId, r.get("items", l.itemId)])),
      pos: r.all("purchaseOrders").filter((p) => p.lines.some((l) => l.indentId === d.id)),
      rfqs: r.all("rfqs").filter((q) => q.lines.some((l) => l.indentId === d.id)),
    }),
    [d],
  );
  const toBuy = d.status === "approved" && openLines(d) > 0;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <Status of="indent" value={d.status} />
        <span className="flex-1" />
        {d.status === "waiting" && can("overview", "approve") && (
          <ButtonLink small href="/approvals?view=waiting">
            Open approvals
          </ButtonLink>
        )}
        {toBuy && can("procurement", "edit") && (
          <ButtonLink small href={`/supply/rfqs?new=${d.id}`}>
            Ask for quotes
          </ButtonLink>
        )}
        {toBuy && can("procurement", "post") && (
          <ButtonLink small variant="dark" href={`/supply/orders/new?indent=${d.id}`}>
            Make a purchase order
          </ButtonLink>
        )}
        {(d.status === "waiting" || d.status === "approved") && can("procurement", "create") && <ReasonButton small label="Cancel" title={`Cancel ${d.number}?`} confirm="Cancel the indent" done="Indent cancelled." onRun={(reason) => run(cancelIndent, { id: d.id, reason })} />}
      </div>
      <Facts
        rows={[
          ["Needed by", fmtDay(d.needBy)],
          ["Raised", fmtDay(d.date)],
          ["About", fmtMoney0(x.worth)],
          ["For order", x.order || "General stock"],
        ]}
      />
      <p className="rounded-[18px] bg-well px-4 py-3 whitespace-pre-line">{d.reason}</p>
      <Lines label="Indent lines" head={["Item", "Wanted", "Ordered", "Left"]} right={[1, 2, 3]} rows={d.lines.map((l) => ({ key: l.id, note: l.note || items[l.itemId]?.code, cells: [items[l.itemId]?.name, fmtQu(l.qty, items[l.itemId]?.uom), fmtQ(l.ordered, items[l.itemId]?.uom), fmtQ(Math.max(0, l.qty - l.ordered), items[l.itemId]?.uom)] }))} />
      {rfqs.length > 0 && <Lines label="Quotes asked for" head={["Quotes asked for", "Status"]} onRow={(k) => router.push(`/supply/rfqs/${k}`)} rows={rfqs.map((q) => ({ key: q.id, cells: [q.number, <Status key="s" of="rfq" value={q.status} />] }))} />}
      {pos.length > 0 && <Lines label="Purchase orders" head={["Purchase order", "Status"]} onRow={(k) => router.push(`/supply/orders/${k}`)} rows={pos.map((p) => ({ key: p.id, cells: [p.number, <Status key="s" of="po" value={p.status} />] }))} />}
      <div>
        <h3 className="mb-3 text-[15px] font-medium">History</h3>
        <History id={d.id} />
      </div>
    </div>
  );
}

interface Line {
  key: number;
  itemId: string;
  qty?: number;
  note: string;
}
function Form({ orderId, itemId, onDone }: { orderId: string; itemId: string; onDone: (id: string) => void }) {
  const run = useRun();
  const { today, tenant } = useMe();
  const opt = useOptions();
  const ref = useQuery(
    (r) => {
      const o = r.get("salesOrders", orderId);
      const short = o ? orderCover(r, o.id, orderNeeds(r, o)).filter((c) => c.short > 0) : [];
      const kinds = new Set(short.map((c) => r.get("items", c.itemId)?.kind));
      const unit = r.all("units").find((u) => u.tenantId === tenant.id && u.active && u.dept === (kinds.has("cotton") ? "spinning" : kinds.has("dye") || kinds.has("chemical") ? "processing" : "garments"));
      const low = toReorder(r, tenant.id, today);
      return { order: o, short, unitId: unit?.id ?? "", low: low.map((x) => ({ itemId: x.item.id, name: x.item.name, suggest: x.suggest })) };
    },
    [orderId, tenant.id, today],
  );
  const items = useQuery((r) => Object.fromEntries(r.all("items").map((i) => [i.id, { uom: i.uom, rate: lastRate(r, i.id)?.rate ?? i.stdRate }])), []);
  const form = useForm(() => {
    const low = ref.low.find((x) => x.itemId === itemId);
    const lines: Line[] = ref.short.length ? ref.short.map((c, n) => ({ key: n, itemId: c.itemId, qty: Math.ceil(c.short / 1000) * 1000, note: "" })) : [{ key: 0, itemId, qty: low?.suggest, note: "" }];
    return { unitId: ref.unitId && opt.units.some((u) => u.value === ref.unitId) ? ref.unitId : (opt.units[0]?.value ?? ""), orderId, needBy: addDays(today, 14), reason: ref.order ? `Material for ${ref.order.buyerPo}` : low ? "Under the reorder level" : "", lines };
  });
  const { v, f, set, errors } = form;
  const put = (key: number, p: Partial<Line>) => set({ lines: v.lines.map((l) => (l.key === key ? { ...l, ...p } : l)) });
  const about = v.lines.reduce((a, l) => a + lineAmount(l.qty ?? 0, items[l.itemId]?.rate ?? 0), 0);
  const save = () => {
    const res = run(raiseIndent, { unitId: v.unitId, orderId: v.orderId, needBy: v.needBy, reason: v.reason, lines: v.lines.filter((l) => l.itemId || l.qty).map((l) => ({ itemId: l.itemId, qty: l.qty ?? 0, note: l.note })) }, "Indent raised.");
    if (res.ok) onDone(res.out.id);
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <form noValidate onSubmit={(e) => (e.preventDefault(), save())} onKeyDown={formKeys(save)} className="space-y-5">
      <FormError message={errors[""]} />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <FPick label="For unit" required options={opt.units} {...f("unitId")} />
        <FPick label="For order" clearable placeholder="General stock" options={opt.openOrders} {...f("orderId")} />
        <FDate label="Needed by" required min={today} {...f("needBy")} />
      </div>
      <fieldset>
        <legend className="mb-2 text-[13px] font-medium">What is needed</legend>
        <div className="space-y-3">
          {v.lines.map((l, n) => (
            <div key={l.key}>
              <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 md:grid-cols-[minmax(0,2fr)_140px_minmax(0,1fr)_auto]">
                <Picker label={`Item ${n + 1}`} value={l.itemId} options={opt.items("cotton", "yarn", "grey", "finished", "dye", "chemical", "trim", "packing", "spare", "fuel")} onChange={(x) => put(l.key, { itemId: x })} aria-invalid={errors[`lines.${n}.itemId`] ? true : undefined} />
                <span className="md:order-last">
                  <Round label={`Remove item ${n + 1}`} disabled={v.lines.length === 1} onClick={() => set({ lines: v.lines.filter((x) => x.key !== l.key) })}>
                    <Trash2 size={15} />
                  </Round>
                </span>
                <div className="col-span-2 grid grid-cols-2 gap-2 md:contents">
                  <NumInput aria-label={`Quantity of item ${n + 1}`} scale={1000} unit={items[l.itemId]?.uom} value={l.qty} onChange={(qty) => put(l.key, { qty })} aria-invalid={errors[`lines.${n}.qty`] ? true : undefined} />
                <input className="input" aria-label={`Note for item ${n + 1}`} placeholder="Note" value={l.note} onChange={(e) => put(l.key, { note: e.target.value })} />
                </div>
              </div>
              {(errors[`lines.${n}.itemId`] || errors[`lines.${n}.qty`]) && <p className="mt-1 text-[13px] text-bad-ink">{errors[`lines.${n}.itemId`] || errors[`lines.${n}.qty`]}</p>}
            </div>
          ))}
        </div>
        <Button small className="mt-3" onClick={() => set({ lines: [...v.lines, { key: Math.max(...v.lines.map((x) => x.key)) + 1, itemId: "", note: "" }] })}>
          <Plus size={14} aria-hidden /> Add an item
        </Button>
      </fieldset>
      <FArea label="Why it is needed" required {...f("reason")} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-muted">
          About <span className="tnum font-medium text-ink">{fmtMoney0(about)}</span> at the last price paid
        </p>
        <Button variant="dark" type="submit">
          Raise indent
        </Button>
      </div>
    </form>
  );
}
