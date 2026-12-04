"use client";

import { useRouter } from "next/navigation";
import { Plus, Trash2 } from "lucide-react";
import { addDays } from "@/engine/dates";
import { fmtMoney, fmtMoneyShort } from "@/engine/num";
import { fmtCur, lineAmount, toInr } from "@/domain/money";
import { raisePo } from "@/domain/procurement/commands";
import { lastRate } from "@/domain/procurement/queries";
import { Button, ButtonLink, Card, CardHead, Round } from "@/ui/kit";
import { FArea, FDate, FNum, FPick, FSelect, useForm } from "@/ui/fields";
import { NumInput, formKeys } from "@/ui/form";
import { useOptions } from "@/ui/options";
import { AreaPage } from "@/ui/page";
import { FormError, Picker, useParam } from "@/ui/parts";
import { useMe, useQuery, useRun } from "@/ui/provider";

interface Line {
  key: number;
  itemId: string;
  qty?: number;
  rate?: number;
  indentId: string;
  indentLineId: string;
}

export default function NewPoPage() {
  const [indentId] = useParam("indent");
  return (
    <AreaPage area="supply" tab="/supply/orders" eyebrow="Purchase order" title="New purchase order" sub="Orders over the approval limit wait for a yes before they go to the supplier." access={{ module: "procurement", action: "post" }}>
      <Form key={indentId} indentId={indentId} />
    </AreaPage>
  );
}

function Form({ indentId }: { indentId: string }) {
  const run = useRun();
  const router = useRouter();
  const { today, tenant } = useMe();
  const opt = useOptions();
  const ref = useQuery(
    (r) => {
      const d = r.get("indents", indentId);
      const live = d && d.status === "approved" ? d : undefined;
      return {
        indent: live,
        items: Object.fromEntries(r.all("items").map((i) => [i.id, { uom: i.uom, last: lastRate(r, i.id) }])),
        parties: Object.fromEntries(r.all("parties").map((p) => [p.id, { currency: p.currency, term: p.payTermId, name: p.name }])),
        fx: Object.fromEntries([["INR", 100], ...r.all("currencies").map((c) => [c.code, c.rate])]) as Record<string, number>,
        // Approved indent lines that still have to be bought.
        indents: r
          .all("indents")
          .filter((x) => x.tenantId === tenant.id && x.status === "approved" && x.lines.some((l) => l.qty > l.ordered))
          .map((x) => ({ value: x.id, label: x.number, note: r.get("units", x.unitId)?.name })),
        openIndents: new Map(r.all("indents").map((x) => [x.id, x])),
      };
    },
    [indentId, tenant.id],
  );
  const fromIndent = (id: string, start: number): Line[] => {
    const d = ref.openIndents.get(id);
    return d ? d.lines.filter((l) => l.qty > l.ordered).map((l, n) => ({ key: start + n, itemId: l.itemId, qty: l.qty - l.ordered, rate: ref.items[l.itemId]?.last?.rate, indentId: d.id, indentLineId: l.id })) : [];
  };
  const form = useForm(() => {
    const lines = ref.indent ? fromIndent(ref.indent.id, 0) : [];
    const partyId = lines.map((l) => ref.items[l.itemId]?.last?.partyId).find(Boolean) ?? "";
    return { unitId: ref.indent?.unitId ?? opt.units[0]?.value ?? "", partyId, payTermId: ref.parties[partyId]?.term ?? "", dueOn: ref.indent && ref.indent.needBy > today ? ref.indent.needBy : addDays(today, 14), freight: undefined as number | undefined, orderId: ref.indent?.orderId ?? "", note: "", lines: lines.length ? lines : ([{ key: 0, itemId: "", indentId: "", indentLineId: "" }] as Line[]) };
  });
  const { v, f, set, errors } = form;
  const cur = ref.parties[v.partyId]?.currency ?? "INR";
  const fx = ref.fx[cur] ?? 100;
  const goods = v.lines.reduce((a, l) => a + lineAmount(l.qty ?? 0, l.rate ?? 0), 0);
  const total = goods + (v.freight ?? 0);
  const put = (key: number, p: Partial<Line>) => set({ lines: v.lines.map((l) => (l.key === key ? { ...l, ...p } : l)) });
  const nextKey = () => Math.max(...v.lines.map((x) => x.key)) + 1;
  const free = ref.indents.filter((x) => !v.lines.some((l) => l.indentId === x.value));
  const addIndent = (id: string) => {
    const kept = v.lines.filter((l) => l.itemId);
    const used = new Set(kept.map((l) => l.itemId));
    const more = fromIndent(id, nextKey()).filter((l) => !used.has(l.itemId));
    set({ lines: [...kept, ...more], unitId: kept.length ? v.unitId : (ref.openIndents.get(id)?.unitId ?? v.unitId), orderId: v.orderId || (ref.openIndents.get(id)?.orderId ?? "") });
  };
  const save = () => {
    const res = run(raisePo, { unitId: v.unitId, partyId: v.partyId, payTermId: v.payTermId, dueOn: v.dueOn, freight: v.freight ?? 0, orderId: v.orderId, note: v.note, lines: v.lines.filter((l) => l.itemId || l.qty).map((l) => ({ itemId: l.itemId, qty: l.qty ?? 0, rate: l.rate ?? 0, indentId: l.indentId, indentLineId: l.indentLineId })) }, "Purchase order made.");
    if (res.ok) router.push(`/supply/orders/${res.out.id}`);
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <form noValidate onSubmit={(e) => (e.preventDefault(), save())} onKeyDown={formKeys(save)} className="grid grid-cols-1 items-start gap-4 md:gap-5 xl:grid-cols-[minmax(0,1fr)_320px]">
      <div className="min-w-0 space-y-4 md:space-y-5">
        <FormError message={errors[""]} />
        <Card>
          <CardHead title="Supplier and delivery" />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <FPick label="Supplier" required options={opt.parties("supplier")} value={v.partyId} error={errors.partyId} onChange={(partyId) => set({ partyId, payTermId: ref.parties[partyId]?.term ?? v.payTermId })} />
            <FPick label="Deliver to" required options={opt.units} {...f("unitId")} />
            <FDate label="Deliver by" required min={today} {...f("dueOn")} />
            <FSelect label="Payment" required empty="Choose" options={opt.terms} {...f("payTermId")} />
            <FNum label="Freight, whole order" scale={100} unit={cur} {...f("freight")} />
            <FPick label="For sales order" clearable placeholder="General stock" options={opt.openOrders} hint="Held for it as soon as it arrives" {...f("orderId")} />
          </div>
        </Card>
        <Card>
          <CardHead
            title="Goods"
            action={
              free.length > 0 && (
                <span className="w-56">
                  <Picker label="Add an indent" value="" options={free} placeholder="Add an indent" onChange={addIndent} />
                </span>
              )
            }
          />
          <div className="space-y-3">
            {v.lines.map((l, n) => {
              const it = ref.items[l.itemId];
              const err = errors[`lines.${n}.itemId`] ?? errors[`lines.${n}.qty`] ?? errors[`lines.${n}.rate`];
              const indent = ref.openIndents.get(l.indentId);
              return (
                <div key={l.key} className="rounded-2xl bg-well p-3">
                  <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 md:grid-cols-[minmax(0,2fr)_140px_150px_130px_auto] md:items-center">
                    <span className="min-w-0">
                      <Picker label={`Item ${n + 1}`} value={l.itemId} disabled={!!l.indentId} options={opt.items("cotton", "yarn", "grey", "finished", "dye", "chemical", "trim", "packing", "spare", "fuel")} onChange={(itemId) => put(l.key, { itemId, rate: l.rate ?? ref.items[itemId]?.last?.rate })} />
                    </span>
                    <span className="md:order-last">
                      <Round label={`Remove item ${n + 1}`} disabled={v.lines.length === 1} onClick={() => set({ lines: v.lines.filter((x) => x.key !== l.key) })}>
                        <Trash2 size={15} />
                      </Round>
                    </span>
                    <div className="col-span-2 grid grid-cols-2 gap-2 md:contents">
                      <NumInput aria-label={`Quantity of item ${n + 1}`} scale={1000} unit={it?.uom} value={l.qty} onChange={(qty) => put(l.key, { qty })} />
                    <NumInput aria-label={`Rate of item ${n + 1}`} scale={100} unit={`/${it?.uom ?? ""}`} value={l.rate} onChange={(rate) => put(l.key, { rate })} />
                    </div>
                    <span className="tnum col-span-2 self-center pr-2 text-right font-medium md:col-span-1">{fmtCur(lineAmount(l.qty ?? 0, l.rate ?? 0), cur)}</span>
                  </div>
                  <p className="mt-1.5 text-[12.5px] text-muted">
                    {indent ? `From indent ${indent.number}. ` : ""}
                    {it?.last ? `Last paid ${fmtMoney(it.last.rate)} to ${ref.parties[it.last.partyId]?.name}.` : l.itemId ? "Not bought before." : ""}
                  </p>
                  {err && <p className="mt-1 text-[13px] text-bad-ink">{err}</p>}
                </div>
              );
            })}
          </div>
          <Button small className="mt-3" onClick={() => set({ lines: [...v.lines, { key: nextKey(), itemId: "", indentId: "", indentLineId: "" }] })}>
            <Plus size={14} aria-hidden /> Add an item
          </Button>
        </Card>
        <Card>
          <FArea label="Note to the supplier" {...f("note")} />
        </Card>
      </div>
      <Card className="xl:sticky xl:top-5">
        <CardHead title="This order" />
        <dl className="space-y-3">
          {[
            ["Goods", fmtCur(goods, cur)],
            ["Freight", fmtCur(v.freight ?? 0, cur)],
            ["Total", fmtCur(total, cur)],
            ...(cur === "INR" ? [] : [["In rupees", `${fmtMoneyShort(toInr(total, fx))} at ${fmtMoney(fx)}, demo rate`]]),
          ].map(([k, x]) => (
            <div key={k} className="flex items-center justify-between gap-3">
              <dt className="text-muted">{k}</dt>
              <dd className="tnum text-right font-medium">{x}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 text-[12.5px] text-muted">Taxes are added on the supplier&apos;s bill.</p>
        <div className="mt-6 flex gap-2">
          <Button variant="dark" type="submit" className="flex-1">
            Make the order
          </Button>
          <ButtonLink href="/supply/orders">Cancel</ButtonLink>
        </div>
        <p className="mt-3 hidden text-[12.5px] text-muted md:block">Enter moves to the next field. Ctrl+S saves.</p>
      </Card>
    </form>
  );
}
