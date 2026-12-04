"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, Trash2 } from "lucide-react";
import { addDays, fmtDay, fmtMonth } from "@/engine/dates";
import { fmtInt, fmtMoney, fmtMoney0, fmtMoneyShort, fmtPct, fmtQty, ratioBp } from "@/engine/num";
import { callOff, saveContract } from "@/domain/procurement/commands";
import { candyToKg, contractProgress, contractValue, settleCotton } from "@/domain/procurement/queries";
import type { CottonContract } from "@/domain/schema";
import { contractDoc } from "@/outputs/docs";
import { TickBar } from "@/ui/charts";
import { Button, Drawer, Pill, Round } from "@/ui/kit";
import { FDate, FNum, FPick, FSelect, FText, useForm } from "@/ui/fields";
import { NumInput, formKeys } from "@/ui/form";
import { List, type Column } from "@/ui/list";
import { useOptions } from "@/ui/options";
import { AreaPage } from "@/ui/page";
import { Facts, FormError, History, Lines, PdfButton, useParam } from "@/ui/parts";
import { useCan, useMe, useQuery, useRun } from "@/ui/provider";
import { Status, statusOptions, statusText } from "@/ui/status";

interface Shown {
  c: CottonContract;
  party: string;
  item: string;
  unit: string;
  called: number;
  arrived: number;
}

export default function ContractsPage() {
  const { tenant } = useMe();
  const can = useCan();
  const [id, setId] = useParam("id");
  const [fresh, setFresh] = useParam("new");
  const rows = useQuery(
    (r) =>
      r
        .all("contracts")
        .filter((c) => c.tenantId === tenant.id)
        .map((c): Shown => {
          const p = contractProgress(r, c);
          return { c, party: r.get("parties", c.partyId)?.name ?? "", item: r.get("items", c.itemId)?.name ?? "", unit: r.get("units", c.unitId)?.name ?? "", called: p.calledBales, arrived: p.arrived };
        })
        .sort((a, b) => (a.c.number < b.c.number ? 1 : -1)),
    [tenant.id],
  );
  const columns: Column<Shown>[] = [
    { key: "number", label: "Contract", value: (x) => x.c.number },
    { key: "party", label: "Supplier", value: (x) => x.party },
    { key: "item", label: "Cotton", value: (x) => x.item },
    { key: "station", label: "Station", value: (x) => x.c.station, wideOnly: true },
    { key: "bales", label: "Bales", right: true, value: (x) => x.c.bales, cell: (x) => fmtInt(x.c.bales) },
    { key: "rate", label: "Candy rate", right: true, value: (x) => x.c.candyRate / 100, cell: (x) => fmtMoney0(x.c.candyRate) },
    { key: "called", label: "Called off", right: true, value: (x) => x.called, cell: (x) => `${fmtInt(x.called)} (${fmtPct(ratioBp(x.called, x.c.bales), 0)})` },
    { key: "value", label: "Value", right: true, value: (x) => contractValue(x.c) / 100, cell: (x) => fmtMoneyShort(contractValue(x.c)) },
    { key: "status", label: "Status", value: (x) => statusText("contract", x.c.status), cell: (x) => <Status of="contract" value={x.c.status} /> },
  ];
  const open = rows.find((x) => x.c.id === id);
  return (
    <AreaPage
      area="supply"
      title="Cotton contracts"
      sub="Candy rate, agreed quality and monthly deliveries. Each call-off becomes a purchase order."
      access={{ module: "procurement" }}
      tools={
        can("procurement", "post") && (
          <Button variant="dark" onClick={() => setFresh("1")}>
            <Plus size={16} aria-hidden /> New contract
          </Button>
        )
      }
    >
      <List rows={rows} columns={columns} rowKey={(x) => x.c.id} rowLabel={(x) => x.c.number} onOpen={(x) => setId(x.c.id)} searchHint="Search contracts" filters={[{ key: "status", label: "Status", options: statusOptions("contract"), test: (x, v) => x.c.status === v }]} exportName={can("procurement", "export") ? "cotton-contracts" : undefined} />
      <Drawer open={!!open} onClose={() => setId("")} width={760} title={open?.c.number ?? ""} sub={open && `${open.party} · ${open.item}, ${open.c.station}`}>
        {open && <View key={open.c.id} x={open} />}
      </Drawer>
      <Drawer open={fresh === "1" && can("procurement", "post")} onClose={() => setFresh("")} width={720} title="New cotton contract">
        {fresh === "1" && <Form onDone={setId} />}
      </Drawer>
    </AreaPage>
  );
}

const num = (v: string | number | undefined): number => Number(v ?? 0);
function View({ x }: { x: Shown }) {
  const { c } = x;
  const can = useCan();
  const router = useRouter();
  const [calling, setCalling] = useState(false);
  const { pos, arrivals, term } = useQuery(
    (r) => {
      const pos = [...r.by("purchaseOrders", "contract", c.id)].sort((a, b) => (a.number < b.number ? -1 : 1));
      const arrivals = pos.flatMap((p) =>
        r
          .by("grns", "po", p.id)
          .filter((g) => g.status === "posted")
          .flatMap((g) =>
            g.lines.map((l) => {
              const lot = r.get("lots", l.lotId);
              const a = lot?.attrs ?? {};
              const hvi = { staple: num(a.staple), mic: num(a.mic), strength: num(a.strength), trash: num(a.trash), moisture: num(a.moisture) };
              return { id: `${g.id}.${l.id}`, grnId: g.id, number: g.number, date: g.date, lot: lot?.code ?? "", qty: l.qty, hvi, tested: hvi.staple > 0, s: settleCotton(c.spec, hvi, l.qty) };
            }),
          ),
      );
      return { pos, arrivals, term: r.get("payTerms", c.payTermId)?.name ?? "" };
    },
    [c],
  );
  const left = c.bales - x.called;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <Status of="contract" value={c.status} />
        <span className="flex-1" />
        <PdfButton small label="Contract" make={(r) => contractDoc(r, c.id)} />
        {c.status === "open" && left > 0 && can("procurement", "post") && !calling && (
          <Button small variant="dark" onClick={() => setCalling(true)}>
            Call off bales
          </Button>
        )}
      </div>
      {calling && <CallOff c={c} left={left} onDone={(id) => (id ? router.push(`/supply/orders/${id}`) : setCalling(false))} />}
      <TickBar label={`${x.called} of ${c.bales} bales called off`} value={x.called} max={c.bales} left={`${fmtInt(x.called)} bales called off`} right={`${fmtInt(left)} left of ${fmtInt(c.bales)}`} />
      <Facts
        cols={3}
        rows={[
          ["Candy rate", fmtMoney0(c.candyRate)],
          ["Per kg", fmtMoney(candyToKg(c.candyRate))],
          ["Weight", `${fmtQty(c.qty)} kg`],
          ["Value", fmtMoney0(contractValue(c))],
          ["Crop year", c.cropYear],
          ["Payment", term],
        ]}
      />
      <div>
        <h3 className="mb-2 text-[15px] font-medium">Agreed quality</h3>
        <Facts
          cols={3}
          rows={[
            ["Staple, at least", `${c.spec.staple} mm`],
            ["Micronaire", `${c.spec.micMin} to ${c.spec.micMax}`],
            ["Strength, at least", `${c.spec.strength} g/tex`],
            ["Trash, at most", `${c.spec.trash}%`],
            ["Moisture, at most", `${c.spec.moisture}%`],
            ["Unit", x.unit],
          ]}
        />
      </div>
      <div>
        <h3 className="mb-2 text-[15px] font-medium">Deliveries agreed</h3>
        <Lines label="Deliveries agreed" head={["Month", "Bales"]} right={[1]} rows={c.deliveries.map((d) => ({ key: d.month, cells: [fmtMonth(`${d.month}-01`), d.bales] }))} />
      </div>
      {pos.length > 0 && (
        <div>
          <h3 className="mb-2 text-[15px] font-medium">Call-offs</h3>
          <Lines label="Call-offs" head={["Order", "Due", "Weight", "Status"]} right={[2]} onRow={(id) => router.push(`/supply/orders/${id}`)} rows={pos.map((p) => ({ key: p.id, cells: [<span key="n" className="font-medium">{p.number}</span>, fmtDay(p.dueOn), `${fmtQty(p.lines[0]!.qty)} kg`, <Status key="s" of="po" value={p.status} />] }))} />
        </div>
      )}
      {arrivals.length > 0 && (
        <div>
          <h3 className="mb-2 text-[15px] font-medium">What arrived, against the contract</h3>
          <Lines
            label="Arrivals against the contract"
            head={["Lot", "Staple", "Mic", "Strength", "Trash", "Moisture", "Result"]}
            right={[1, 2, 3, 4, 5]}
            onRow={can("inventory") ? (id) => router.push(`/supply/receipts/${id.split(".")[0]}`) : undefined}
            rows={arrivals.map((a) => ({
              key: a.id,
              note: `${fmtQty(a.qty)} kg, ${fmtDay(a.date)}`,
              cells: [
                a.lot,
                ...(a.tested ? [a.hvi.staple, a.hvi.mic, a.hvi.strength, `${a.hvi.trash}%`, `${a.hvi.moisture}%`] : ["–", "–", "–", "–", "–"]),
                !a.tested ? <Pill key="r">Not tested</Pill> : a.s.faults.length === 0 ? <Pill key="r" tone="good">Within contract</Pill> : <span key="r"><Pill tone="warn">{a.s.allowance ? `Claim ${fmtQty(a.s.allowance)} kg` : "Outside"}</Pill><span className="mt-1 block text-[12.5px] whitespace-normal text-muted">{a.s.faults.join(". ")}</span></span>,
              ],
            }))}
          />
          <p className="mt-2 text-[12.5px] text-muted">A claim takes trash and moisture over the limit off the weight, kilogram for kilogram. It is settled on the supplier&apos;s bill.</p>
        </div>
      )}
      <div>
        <h3 className="mb-3 text-[15px] font-medium">History</h3>
        <History id={c.id} />
      </div>
    </div>
  );
}

function CallOff({ c, left, onDone }: { c: CottonContract; left: number; onDone: (id?: string) => void }) {
  const run = useRun();
  const { today } = useMe();
  const form = useForm({ bales: Math.min(100, left) as number | undefined, dueOn: addDays(today, 10), freight: undefined as number | undefined });
  const { v, f, errors } = form;
  const save = () => {
    const res = run(callOff, { contractId: c.id, bales: v.bales ?? 0, dueOn: v.dueOn, freight: v.freight ?? 0 }, "Called off. The purchase order is made.");
    if (res.ok) onDone(res.out.id);
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <form noValidate onSubmit={(e) => (e.preventDefault(), save())} onKeyDown={formKeys(save)} className="space-y-4 rounded-[20px] border border-line p-4" aria-label="Call off bales">
      <FormError message={errors.bales || errors.dueOn ? undefined : errors[""]} />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <FNum label="Bales" required unit={`of ${left}`} {...f("bales")} />
        <FDate label="Deliver by" required min={today} {...f("dueOn")} />
        <FNum label="Freight" scale={100} unit="₹" {...f("freight")} />
      </div>
      <p className="text-muted">
        About {fmtQty(Math.round((c.qty * (v.bales ?? 0)) / c.bales))} kg, {fmtMoneyShort(Math.round((contractValue(c) * (v.bales ?? 0)) / c.bales))}. The rate and quality are the contract&apos;s, so no new approval is needed.
      </p>
      <div className="flex justify-end gap-2">
        <Button onClick={() => onDone()}>Go back</Button>
        <Button variant="dark" type="submit">
          Make the order
        </Button>
      </div>
    </form>
  );
}

function Form({ onDone }: { onDone: (id: string) => void }) {
  const run = useRun();
  const { today } = useMe();
  const opt = useOptions();
  const { spin, specs } = useQuery((r) => ({ spin: r.all("units").find((u) => u.dept === "spinning" && u.active)?.id ?? "", specs: Object.fromEntries(r.all("items").filter((i) => i.kind === "cotton").map((i) => [i.id, i.attrs])) }), []);
  const month = today.slice(0, 7);
  const nextMonth = addDays(`${month}-28`, 5).slice(0, 7);
  const form = useForm({
    unitId: spin,
    partyId: "",
    itemId: "",
    station: "",
    cropYear: `${today.slice(0, 4)}-${String(Number(today.slice(2, 4)) + 1).padStart(2, "0")}`,
    bales: 100 as number | undefined,
    perBale: 170_000 as number | undefined,
    candyRate: undefined as number | undefined,
    payTermId: "",
    staple: 28.5 as number | undefined,
    micMin: 3.8 as number | undefined,
    micMax: 4.6 as number | undefined,
    strength: 28 as number | undefined,
    trash: 3.5 as number | undefined,
    moisture: 8.5 as number | undefined,
    deliveries: [{ key: 0, month: nextMonth, bales: 100 as number | undefined }],
  });
  const { v, f, set, errors } = form;
  const qty = (v.bales ?? 0) * (v.perBale ?? 0);
  const value = contractValue({ qty, candyRate: v.candyRate ?? 0 });
  const save = () => {
    const res = run(
      saveContract,
      { unitId: v.unitId, partyId: v.partyId, itemId: v.itemId, station: v.station, cropYear: v.cropYear, bales: v.bales ?? 0, qty, candyRate: v.candyRate ?? 0, spec: { staple: v.staple ?? 0, micMin: v.micMin ?? 0, micMax: v.micMax ?? 0, strength: v.strength ?? 0, trash: v.trash ?? 0, moisture: v.moisture ?? 0 }, deliveries: v.deliveries.map((d) => ({ month: d.month, bales: d.bales ?? 0 })), payTermId: v.payTermId },
      "Contract saved.",
    );
    if (res.ok) onDone(res.out.id);
    else form.setErrors({ ...res.fields, "": res.message });
  };
  const months = Array.from({ length: 8 }, (_, i) => {
    const d = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 + i, 1)).toISOString().slice(0, 7);
    return { value: d, label: fmtMonth(`${d}-01`) };
  });
  return (
    <form noValidate onSubmit={(e) => (e.preventDefault(), save())} onKeyDown={formKeys(save)} className="space-y-5">
      <FormError message={errors[""]} />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FPick label="Supplier" required options={opt.parties("supplier")} {...f("partyId")} />
        <FPick
          label="Cotton"
          required
          options={opt.items("cotton")}
          value={v.itemId}
          error={errors.itemId}
          onChange={(itemId) => {
            const a = specs[itemId] ?? {};
            const staple = num(a.staple);
            const mic = num(a.mic);
            set({ itemId, ...(staple ? { staple } : {}), ...(mic ? { micMin: Math.round((mic - 0.4) * 10) / 10, micMax: Math.round((mic + 0.4) * 10) / 10 } : {}), ...(num(a.strength) ? { strength: num(a.strength) } : {}) });
          }}
        />
        <FText label="Station" required {...f("station")} />
        <FText label="Crop year" required {...f("cropYear")} />
        <FNum label="Bales" required value={v.bales} error={errors.bales} onChange={(bales) => set({ bales, deliveries: v.deliveries.length === 1 ? [{ ...v.deliveries[0]!, bales }] : v.deliveries })} />
        <FNum label="Average bale" required scale={1000} unit="kg" {...f("perBale")} />
        <FNum label="Candy rate" required scale={100} unit="₹" hint={v.candyRate ? `${fmtMoney(candyToKg(v.candyRate))} a kg (candy of 355.62 kg)` : "A candy is 355.62 kg"} {...f("candyRate")} />
        <FSelect label="Payment" required empty="Choose" options={opt.terms} {...f("payTermId")} />
        <FPick label="For unit" required options={opt.units} {...f("unitId")} />
      </div>
      <fieldset>
        <legend className="mb-2 text-[13px] font-medium">Agreed quality</legend>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          <FNum label="Staple, at least" dp={1} unit="mm" {...f("staple")} />
          <FNum label="Micronaire from" dp={1} {...f("micMin")} />
          <FNum label="Micronaire to" dp={1} {...f("micMax")} />
          <FNum label="Strength, at least" dp={1} unit="g/tex" {...f("strength")} />
          <FNum label="Trash, at most" dp={1} unit="%" {...f("trash")} />
          <FNum label="Moisture, at most" dp={1} unit="%" {...f("moisture")} />
        </div>
      </fieldset>
      <fieldset>
        <legend className="mb-2 text-[13px] font-medium">Deliveries</legend>
        <div className="space-y-2">
          {v.deliveries.map((d, n) => (
            <div key={d.key} className="grid grid-cols-[minmax(0,1fr)_140px_auto] gap-2">
              <select className="input" aria-label={`Month of delivery ${n + 1}`} value={d.month} onChange={(e) => set({ deliveries: v.deliveries.map((x) => (x.key === d.key ? { ...x, month: e.target.value } : x)) })}>
                {months.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
              <NumInput aria-label={`Bales in delivery ${n + 1}`} unit="bales" value={d.bales} onChange={(bales) => set({ deliveries: v.deliveries.map((x) => (x.key === d.key ? { ...x, bales } : x)) })} />
              <Round label={`Remove delivery ${n + 1}`} disabled={v.deliveries.length === 1} onClick={() => set({ deliveries: v.deliveries.filter((x) => x.key !== d.key) })}>
                <Trash2 size={15} />
              </Round>
            </div>
          ))}
        </div>
        {errors.deliveries && <p className="mt-1 text-[13px] text-bad-ink">{errors.deliveries}</p>}
        <Button small className="mt-3" onClick={() => set({ deliveries: [...v.deliveries, { key: Math.max(...v.deliveries.map((x) => x.key)) + 1, month: nextMonth, bales: undefined }] })}>
          <Plus size={14} aria-hidden /> Add a delivery
        </Button>
      </fieldset>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-muted">
          {fmtQty(qty)} kg, <span className="tnum font-medium text-ink">{fmtMoney0(value)}</span>
        </p>
        <Button variant="dark" type="submit">
          Save contract
        </Button>
      </div>
    </form>
  );
}
