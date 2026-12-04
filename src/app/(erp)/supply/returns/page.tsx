"use client";

import { Plus } from "lucide-react";
import { fmtDay } from "@/engine/dates";
import { fmtMoney0, fmtQu } from "@/engine/num";
import { returnGoods } from "@/domain/procurement/commands";
import type { PurchaseReturn } from "@/domain/schema";
import { MovesCard, VoucherCard } from "@/ui/docs";
import { Button, ButtonLink, Drawer } from "@/ui/kit";
import { FArea, FDate, FPick, FText, useForm } from "@/ui/fields";
import { NumInput, formKeys } from "@/ui/form";
import { List, type Column } from "@/ui/list";
import { AreaPage } from "@/ui/page";
import { Facts, FormError, History, Lines, useParam } from "@/ui/parts";
import { useCan, useMe, useQuery, useRun } from "@/ui/provider";

interface Shown {
  p: PurchaseReturn;
  party: string;
  grn: string;
  what: string;
  value: number;
}

export default function ReturnsPage() {
  const { tenant } = useMe();
  const can = useCan();
  const [id, setId] = useParam("id");
  const [fresh, setFresh] = useParam("new");
  const rows = useQuery(
    (r) =>
      r
        .all("purchaseReturns")
        .filter((p) => p.tenantId === tenant.id)
        .map((p): Shown => {
          const first = r.get("items", p.lines[0]?.itemId ?? "")?.name ?? "";
          return { p, party: r.get("parties", p.partyId)?.name ?? "", grn: r.get("grns", p.grnId)?.number ?? "", what: p.lines.length > 1 ? `${first} and ${p.lines.length - 1} more` : first, value: p.lines.reduce((a, l) => a + l.value, 0) };
        })
        .sort((a, b) => (a.p.number < b.p.number ? 1 : -1)),
    [tenant.id],
  );
  const columns: Column<Shown>[] = [
    { key: "number", label: "Return", value: (x) => x.p.number },
    { key: "date", label: "Date", value: (x) => x.p.date, cell: (x) => fmtDay(x.p.date) },
    { key: "party", label: "Supplier", value: (x) => x.party },
    { key: "what", label: "Goods", value: (x) => x.what },
    { key: "grn", label: "From receipt", value: (x) => x.grn, wideOnly: true },
    { key: "reason", label: "Reason", value: (x) => x.p.reason },
    { key: "value", label: "Taken off stock", right: true, value: (x) => x.value / 100, cell: (x) => (x.value ? fmtMoney0(x.value) : "Never taken in") },
  ];
  const open = rows.find((x) => x.p.id === id);
  return (
    <AreaPage
      area="supply"
      title="Returns to suppliers"
      sub="Rejected goods were never ours, so they leave without an accounting entry. Accepted goods come off stock and off what is owed."
      access={{ module: "inventory" }}
      tools={
        can("inventory", "post") && (
          <Button variant="dark" onClick={() => setFresh("1")}>
            <Plus size={16} aria-hidden /> Return goods
          </Button>
        )
      }
    >
      <List rows={rows} columns={columns} rowKey={(x) => x.p.id} rowLabel={(x) => x.p.number} onOpen={(x) => setId(x.p.id)} searchHint="Search returns" exportName={can("inventory", "export") ? "purchase-returns" : undefined} />
      <Drawer open={!!open} onClose={() => setId("")} width={700} title={open?.p.number ?? ""} sub={open?.party}>
        {open && <View x={open} />}
      </Drawer>
      <Drawer open={!!fresh && can("inventory", "post")} onClose={() => setFresh("")} width={700} title="Return goods">
        {fresh && <Form grnId={fresh === "1" ? "" : fresh} onDone={setId} />}
      </Drawer>
    </AreaPage>
  );
}

function View({ x }: { x: Shown }) {
  const { p } = x;
  const items = useQuery((r) => Object.fromEntries(p.lines.map((l) => [l.itemId, r.get("items", l.itemId)])), [p]);
  return (
    <div className="space-y-6">
      <Facts
        rows={[
          ["Date", fmtDay(p.date)],
          ["Vehicle", p.vehicle],
          ["From receipt", x.grn],
          ["Reason", p.reason],
        ]}
      />
      <ButtonLink small href={`/supply/receipts/${p.grnId}`}>
        Open {x.grn}
      </ButtonLink>
      <Lines label="Goods returned" head={["Item", "Quantity", "From"]} right={[1]} rows={p.lines.map((l, i) => ({ key: String(i), cells: [items[l.itemId]?.name, fmtQu(l.qty, items[l.itemId]?.uom), l.rejected ? "Rejected" : "Accepted stock"] }))} />
      <VoucherCard type="preturn" id={p.id} card={false} />
      <MovesCard type="preturn" id={p.id} card={false} />
      <div>
        <h3 className="mb-3 text-[15px] font-medium">History</h3>
        <History id={p.id} />
      </div>
    </div>
  );
}

function Form({ grnId, onDone }: { grnId: string; onDone: (id: string) => void }) {
  const run = useRun();
  const { today, tenant } = useMe();
  const { grns, options, items } = useQuery(
    (r) => {
      const grns = r
        .all("grns")
        .filter((g) => g.tenantId === tenant.id && g.status === "posted")
        .sort((a, b) => Number(b.lines.some((l) => l.rejected > l.returned)) - Number(a.lines.some((l) => l.rejected > l.returned)) || (a.number < b.number ? 1 : -1));
      return { grns: new Map(grns.map((g) => [g.id, g])), options: grns.slice(0, 120).map((g) => ({ value: g.id, label: g.number, note: `${r.get("parties", g.partyId)?.name}${g.lines.some((l) => l.rejected > l.returned) ? ", has rejected goods" : ""}` })), items: Object.fromEntries(r.all("items").map((i) => [i.id, i])) };
    },
    [tenant.id],
  );
  const rowsOf = (id: string) => (grns.get(id)?.lines ?? []).flatMap((l) => [
    ...(l.rejected > l.returned ? [{ key: `${l.id}r`, grnLineId: l.id, itemId: l.itemId, rejected: true, left: l.rejected - l.returned, qty: (l.rejected - l.returned) as number | undefined }] : []),
    ...(l.qty - l.rejected > l.returnedGood ? [{ key: `${l.id}g`, grnLineId: l.id, itemId: l.itemId, rejected: false, left: l.qty - l.rejected - l.returnedGood, qty: undefined as number | undefined }] : []),
  ]);
  const reasonOf = (id: string) => grns.get(id)?.lines.find((l) => l.rejected > l.returned)?.reason ?? "";
  const form = useForm(() => ({ grnId: grns.has(grnId) ? grnId : "", date: today, reason: reasonOf(grnId), vehicle: "", rows: rowsOf(grnId) }));
  const { v, f, set, errors } = form;
  const save = () => {
    const lines = v.rows.filter((x) => (x.qty ?? 0) > 0);
    const res = run(returnGoods, { grnId: v.grnId, date: v.date, reason: v.reason, vehicle: v.vehicle, lines: lines.map((x) => ({ grnLineId: x.grnLineId, rejected: x.rejected, qty: x.qty! })) }, "Goods returned.");
    if (res.ok) return onDone(res.out.id);
    // Errors come back by the order the lines were sent in.
    const byKey: Record<string, string> = {};
    for (const [k, m] of Object.entries(res.fields)) {
      const n = /^lines\.(\d+)/.exec(k)?.[1];
      byKey[n !== undefined && lines[Number(n)] ? `rows.${lines[Number(n)]!.key}` : k] = m;
    }
    form.setErrors({ ...byKey, "": res.message });
  };
  return (
    <form noValidate onSubmit={(e) => (e.preventDefault(), save())} onKeyDown={formKeys(save)} className="space-y-5">
      <FormError message={errors[""]} />
      <FPick label="From receipt" required options={options} value={v.grnId} error={errors.grnId} onChange={(id) => set({ grnId: id, rows: rowsOf(id), reason: v.reason || reasonOf(id) })} />
      {v.rows.length > 0 && (
        <fieldset>
          <legend className="mb-2 text-[13px] font-medium">What is going back</legend>
          <div className="space-y-2">
            {v.rows.map((x) => {
              const it = items[x.itemId];
              return (
                <div key={x.key} className="grid grid-cols-[minmax(0,1fr)_150px] items-center gap-3 rounded-2xl bg-well px-4 py-2.5">
                  <p className="min-w-0">
                    <span className="block truncate">{it?.name}</span>
                    <span className="block text-[12.5px] text-muted">
                      {x.rejected ? "Rejected" : "Accepted"}, {fmtQu(x.left, it?.uom)} can go back
                    </span>
                    {errors[`rows.${x.key}`] && <span className="block text-[13px] text-bad-ink">{errors[`rows.${x.key}`]}</span>}
                  </p>
                  <NumInput aria-label={`${x.rejected ? "Rejected" : "Accepted"} ${it?.name} going back`} scale={1000} unit={it?.uom} value={x.qty} onChange={(qty) => set({ rows: v.rows.map((y) => (y.key === x.key ? { ...y, qty } : y)) })} />
                </div>
              );
            })}
          </div>
        </fieldset>
      )}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FDate label="Date" required max={today} {...f("date")} />
        <FText label="Vehicle" {...f("vehicle")} />
        <FArea label="Reason" required wide {...f("reason")} />
      </div>
      <Button variant="dark" type="submit">
        Return the goods
      </Button>
    </form>
  );
}
