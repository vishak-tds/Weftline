"use client";

import { useRouter } from "next/navigation";
import { Plus, Trash2 } from "lucide-react";
import { addDays, fmtDay } from "@/engine/dates";
import { fmtMoney0 } from "@/engine/num";
import { raiseRfq } from "@/domain/procurement/commands";
import { compareOffers } from "@/domain/procurement/queries";
import type { Rfq } from "@/domain/schema";
import { Button, Drawer, Field, Round } from "@/ui/kit";
import { FDate, FPick, useForm } from "@/ui/fields";
import { Choices, NumInput, formKeys } from "@/ui/form";
import { List, type Column } from "@/ui/list";
import { useOptions } from "@/ui/options";
import { AreaPage } from "@/ui/page";
import { FormError, Picker, useParam } from "@/ui/parts";
import { useCan, useMe, useQuery, useRun } from "@/ui/provider";
import { Status, statusOptions, statusText } from "@/ui/status";

interface Shown {
  q: Rfq;
  unit: string;
  what: string;
  offers: number;
  best: string;
  bestValue: number;
  to: string;
}

export default function RfqsPage() {
  const { tenant } = useMe();
  const can = useCan();
  const router = useRouter();
  const [fresh, setFresh] = useParam("new");
  const rows = useQuery(
    (r) =>
      r
        .all("rfqs")
        .filter((q) => q.tenantId === tenant.id)
        .map((q): Shown => {
          const { offers, best } = compareOffers(r, q);
          const first = r.get("items", q.lines[0]?.itemId ?? "")?.name ?? "";
          return { q, unit: r.get("units", q.unitId)?.name ?? "", what: q.lines.length > 1 ? `${first} and ${q.lines.length - 1} more` : first, offers: offers.length, best: best?.name ?? "", bestValue: best?.landed ?? 0, to: r.get("parties", q.awardedTo)?.name ?? "" };
        })
        .sort((a, b) => (a.q.number < b.q.number ? 1 : -1)),
    [tenant.id],
  );
  const columns: Column<Shown>[] = [
    { key: "number", label: "Request", value: (x) => x.q.number },
    { key: "what", label: "For", value: (x) => x.what },
    { key: "unit", label: "Unit", value: (x) => x.unit, wideOnly: true },
    { key: "reply", label: "Reply by", value: (x) => x.q.replyBy, cell: (x) => fmtDay(x.q.replyBy) },
    { key: "offers", label: "Offers", right: true, value: (x) => x.offers, cell: (x) => `${x.offers} of ${x.q.supplierIds.length}` },
    { key: "best", label: "Best offer", right: true, value: (x) => x.bestValue / 100, cell: (x) => (x.bestValue ? fmtMoney0(x.bestValue) : "–") },
    { key: "to", label: "Awarded to", value: (x) => x.to, cell: (x) => x.to || "–" },
    { key: "status", label: "Status", value: (x) => statusText("rfq", x.q.status), cell: (x) => <Status of="rfq" value={x.q.status} /> },
  ];
  return (
    <AreaPage
      area="supply"
      title="Supplier quotes"
      sub="Ask several suppliers, put their offers side by side, award the order."
      access={{ module: "procurement" }}
      tools={
        can("procurement", "edit") && (
          <Button variant="dark" onClick={() => setFresh("1")}>
            <Plus size={16} aria-hidden /> Ask for quotes
          </Button>
        )
      }
    >
      <List rows={rows} columns={columns} rowKey={(x) => x.q.id} rowLabel={(x) => x.q.number} onOpen={(x) => router.push(`/supply/rfqs/${x.q.id}`)} searchHint="Search requests" filters={[{ key: "status", label: "Status", options: statusOptions("rfq"), test: (x, v) => x.q.status === v }]} exportName={can("procurement", "export") ? "supplier-quotes" : undefined} />
      <Drawer open={!!fresh && can("procurement", "edit")} onClose={() => setFresh("")} width={760} title="Ask suppliers to quote">
        {fresh && <Form indentId={fresh === "1" ? "" : fresh} onDone={(id) => router.replace(`/supply/rfqs/${id}`)} />}
      </Drawer>
    </AreaPage>
  );
}

interface Line {
  key: number;
  itemId: string;
  qty?: number;
  indentId: string;
  indentLineId: string;
}
function Form({ indentId, onDone }: { indentId: string; onDone: (id: string) => void }) {
  const run = useRun();
  const { today } = useMe();
  const opt = useOptions();
  const ref = useQuery(
    (r) => {
      const d = r.get("indents", indentId);
      // Suppliers who have sold these items before come first.
      const ids = new Set(d?.lines.map((l) => l.itemId));
      const before = new Set(r.all("purchaseOrders").filter((p) => p.lines.some((l) => ids.has(l.itemId))).map((p) => p.partyId));
      return { d, before, uom: Object.fromEntries(r.all("items").map((i) => [i.id, i.uom])) };
    },
    [indentId],
  );
  const form = useForm(() => ({
    unitId: ref.d?.unitId ?? opt.units[0]?.value ?? "",
    replyBy: addDays(today, 5),
    supplierIds: [...ref.before],
    lines: ref.d ? ref.d.lines.filter((l) => l.qty > l.ordered).map((l, n): Line => ({ key: n, itemId: l.itemId, qty: l.qty - l.ordered, indentId: ref.d!.id, indentLineId: l.id })) : ([{ key: 0, itemId: "", indentId: "", indentLineId: "" }] as Line[]),
  }));
  const { v, f, set, errors } = form;
  const suppliers = opt.parties("supplier");
  const chosen = [...suppliers].sort((a, b) => Number(ref.before.has(b.value)) - Number(ref.before.has(a.value)));
  const put = (key: number, p: Partial<Line>) => set({ lines: v.lines.map((l) => (l.key === key ? { ...l, ...p } : l)) });
  const save = () => {
    const res = run(raiseRfq, { unitId: v.unitId, replyBy: v.replyBy, supplierIds: v.supplierIds, lines: v.lines.map(({ key: _key, qty, ...l }) => ({ ...l, qty: qty ?? 0 })) }, "Request sent to the suppliers (simulated).");
    if (res.ok) onDone(res.out.id);
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <form noValidate onSubmit={(e) => (e.preventDefault(), save())} onKeyDown={formKeys(save)} className="space-y-5">
      <FormError message={errors[""]} />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FPick label="For unit" required options={opt.units} disabled={!!ref.d} {...f("unitId")} />
        <FDate label="Reply by" required min={today} {...f("replyBy")} />
      </div>
      <fieldset>
        <legend className="mb-2 text-[13px] font-medium">What to quote for</legend>
        <div className="space-y-3">
          {v.lines.map((l, n) => (
            <div key={l.key}>
              <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 sm:grid-cols-[minmax(0,1fr)_140px_auto]">
                <span className="col-span-2 min-w-0 sm:col-span-1">
                <Picker label={`Item ${n + 1}`} value={l.itemId} disabled={!!l.indentId} options={opt.items("cotton", "yarn", "grey", "finished", "dye", "chemical", "trim", "packing", "spare", "fuel")} onChange={(x) => put(l.key, { itemId: x })} />
                </span>
                <NumInput aria-label={`Quantity of item ${n + 1}`} scale={1000} unit={ref.uom[l.itemId]} value={l.qty} onChange={(qty) => put(l.key, { qty })} />
                <Round label={`Remove item ${n + 1}`} disabled={v.lines.length === 1} onClick={() => set({ lines: v.lines.filter((x) => x.key !== l.key) })}>
                  <Trash2 size={15} />
                </Round>
              </div>
              {(errors[`lines.${n}.itemId`] || errors[`lines.${n}.qty`]) && <p className="mt-1 text-[13px] text-bad-ink">{errors[`lines.${n}.itemId`] || errors[`lines.${n}.qty`]}</p>}
            </div>
          ))}
        </div>
        {!ref.d && (
          <Button small className="mt-3" onClick={() => set({ lines: [...v.lines, { key: Math.max(...v.lines.map((x) => x.key)) + 1, itemId: "", indentId: "", indentLineId: "" }] })}>
            <Plus size={14} aria-hidden /> Add an item
          </Button>
        )}
      </fieldset>
      <Field label="Suppliers to ask" required error={errors.supplierIds} hint={ref.before.size ? "Those who supplied these items before are chosen and listed first." : undefined}>
        {(p) => <Choices id={p.id} value={v.supplierIds} options={chosen} onChange={(supplierIds) => set({ supplierIds })} />}
      </Field>
      <Button variant="dark" type="submit">
        Send the request
      </Button>
      <p className="text-[12.5px] text-muted">The message to suppliers is simulated in this demo. Enter their offers when they reply.</p>
    </form>
  );
}
