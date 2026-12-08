"use client";

import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { addDays, fmtDayShort } from "@/engine/dates";
import { fmtMoney0, fmtPct, fmtQty, fmtQu, ratioBp, type Milli } from "@/engine/num";
import { findPlace } from "@/domain/org/places";
import { freeHere } from "@/domain/production/post";
import { postSpinWaste } from "@/domain/spinning/commands";
import { mixStates, realisation, wasteByKind } from "@/domain/spinning/queries";
import { HBars } from "@/ui/charts";
import { Button, Card, CardHead, Drawer, Empty, Pill, Round, Segmented } from "@/ui/kit";
import { FArea, FDate, FNum, FSelect, useForm } from "@/ui/fields";
import { NumInput } from "@/ui/form";
import { Balance, EntryDrawer, EntryList, NoUnit, shiftOptions, useShiftNow, useUnit } from "@/ui/make";
import { AreaPage } from "@/ui/page";
import { FormError, Lines, Picker, useParam } from "@/ui/parts";
import { useCan, useMe, useQuery, useRun } from "@/ui/provider";
import { toneAbove } from "@/ui/tone";
import type { Unit } from "@/domain/schema";

export default function WastePage() {
  const u = useUnit("spinning");
  return (
    <AreaPage area="spinning" title="Waste and realisation" sub="Where the fibre went: yarn, waste that can be sold or used again, and loss." access={{ module: "spinning" }}>
      {u ? <Waste unit={u.unit} mine={u.mine} /> : <NoUnit dept="spinning" />}
    </AreaPage>
  );
}
function Waste({ unit, mine }: { unit: Unit; mine: boolean }) {
  const { today } = useMe();
  const can = useCan();
  const [days, setDays] = useState("7");
  const [id, setId] = useParam("id");
  const [adding, setAdding] = useParam("new");
  const x = useQuery(
    (r) => {
      const to = addDays(today, -1);
      const from = addDays(today, -Number(days));
      return {
        from,
        to,
        all: realisation(r, from, to),
        kinds: wasteByKind(r, from, to),
        mixes: mixStates(r, unit.id, today)
          .map((m) => ({ m, y: realisation(r, from, to, m.mix.id), std: Math.round(Number(m.mix.attrs.realisation ?? 75) * 100) }))
          .filter((k) => k.y.packed > 0),
      };
    },
    [today, unit.id, days],
  );
  const used = x.all.packed + x.all.waste + x.all.loss;
  const wasteValue = x.kinds.reduce((a, k) => a + k.value, 0);
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented label="Period" value={days} onChange={setDays} options={[{ value: "7", label: "7 days" }, { value: "14", label: "14 days" }]} />
        <p className="text-[13.5px] text-muted">
          {fmtDayShort(x.from)} to {fmtDayShort(x.to)}
        </p>
      </div>
      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[1.25fr_1fr]">
        <Card>
          <CardHead title="Realisation by mixing" sub="Yarn packed for each 100 kg of fibre used up." />
          {x.mixes.length === 0 ? (
            <Empty title="Nothing was packed in this period" />
          ) : (
            <>
              <Balance
                total={used}
                parts={[
                  { name: "Yarn", qty: x.all.packed, tone: "good" },
                  { name: "Waste", qty: x.all.waste, tone: "warn" },
                  { name: "Loss", qty: x.all.loss, tone: "bad" },
                ]}
              />
              <div className="mt-5">
                <Lines
                  label="Realisation by mixing"
                  head={["Mixing", "Yarn", "Waste", "Loss", "Realisation", "Standard"]}
                  right={[1, 2, 3, 4, 5]}
                  rows={x.mixes.map(({ m, y, std }) => ({
                    key: m.mix.id,
                    cells: [
                      m.mix.name,
                      fmtQu(y.packed, "kg"),
                      fmtPct(ratioBp(y.waste, y.packed + y.waste + y.loss)),
                      fmtPct(ratioBp(y.loss, y.packed + y.waste + y.loss)),
                      <Pill key="r" tone={toneAbove(y.realisationBp, std - 40, 100)}>
                        {fmtPct(y.realisationBp)}
                      </Pill>,
                      fmtPct(std),
                    ],
                  }))}
                  foot={["All", fmtQu(x.all.packed, "kg"), fmtPct(ratioBp(x.all.waste, used)), fmtPct(ratioBp(x.all.loss, used)), fmtPct(x.all.realisationBp), ""]}
                />
              </div>
            </>
          )}
        </Card>
        <Card>
          <CardHead title="Waste by kind" sub={`${fmtQu(x.all.waste, "kg")}, worth ${fmtMoney0(wasteValue)} at the rates in Masters.`} />
          {x.kinds.length === 0 ? <Empty title="No waste entered" /> : <HBars label="Waste by kind" rows={x.kinds.map((k) => ({ key: k.itemId, name: k.name, value: k.qty, text: `${fmtQty(k.qty)} kg`, note: fmtPct(k.shareBp, 0) }))} />}
        </Card>
      </div>
      <EntryList
        depts={["spinning"]}
        kinds={["spinwaste"]}
        module="spinning"
        onOpen={setId}
        search="Search waste entries"
        actions={
          can("spinning", "create") &&
          mine && (
            <Button variant="dark" onClick={() => setAdding("1")}>
              <Plus size={16} aria-hidden /> Enter waste
            </Button>
          )
        }
      />
      <EntryDrawer id={id} onClose={() => setId("")} />
      <Drawer open={adding === "1"} onClose={() => setAdding("")} width={640} title="Enter waste" sub={unit.name}>
        {adding === "1" && <Form unit={unit} onDone={(i) => (setAdding(""), setId(i))} />}
      </Drawer>
    </div>
  );
}
interface Line {
  key: number;
  itemId: string;
  processId: string;
  qty?: Milli;
}
function Form({ unit, onDone }: { unit: Unit; onDone: (id: string) => void }) {
  const run = useRun();
  const { today } = useMe();
  const now = useShiftNow(unit);
  const x = useQuery(
    (r) => {
      const floor = findPlace(r, unit.id, "floor");
      return {
        mixes: r.by("items", "kind", "mixing").filter((m) => m.active).map((m) => ({ value: m.id, label: m.name, note: `${fmtQu(floor ? freeHere(r, m.id, floor.id) : 0, "kg")} in process` })),
        wastes: r.by("items", "kind", "waste").filter((w) => w.active && w.attrs.from === "spinning").map((w) => ({ value: w.id, label: w.name, note: String(w.attrs.soft ?? "") })),
        processes: r.by("processes", "dept", "spinning").filter((p) => p.active).map((p) => ({ value: p.id, label: p.name })),
      };
    },
    [unit.id],
  );
  const form = useForm({ date: now.date, shift: now.shift, mixItemId: x.mixes[0]?.value ?? "", lines: [{ key: 1, itemId: "", processId: "", qty: undefined }] as Line[], lossQty: 0 as number | undefined, note: "" });
  const { v } = form;
  const line = (key: number, p: Partial<Line>) => form.set({ lines: v.lines.map((l) => (l.key === key ? { ...l, ...p } : l)) });
  const save = () => {
    const res = run(postSpinWaste, { date: v.date, shift: v.shift, unitId: unit.id, mixItemId: v.mixItemId, lines: v.lines.filter((l) => l.itemId || l.qty).map((l) => ({ itemId: l.itemId, processId: l.processId, qty: l.qty ?? 0 })), lossQty: v.lossQty ?? 0, note: v.note }, "Waste posted.");
    if (res.ok) onDone(res.out.id);
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <div className="space-y-5">
      <FSelect label="Mixing" required options={x.mixes.map((m) => ({ ...m, label: `${m.label} (${m.note})` }))} {...form.f("mixItemId")} />
      <div className="grid grid-cols-2 gap-4">
        <FDate label="Date" required max={today} {...form.f("date")} />
        <FSelect label="Shift" required options={shiftOptions(unit)} {...form.f("shift")} />
      </div>
      <fieldset>
        <legend className="mb-2 text-[14px] font-medium">Waste weighed</legend>
        <ul className="space-y-3">
          {v.lines.map((l, n) => (
            <li key={l.key} className="grid grid-cols-[1fr_auto] gap-2 sm:grid-cols-[1.2fr_1fr_130px_auto]">
              <div className="max-sm:col-span-2">
                <Picker label={`Waste, line ${n + 1}`} value={l.itemId} onChange={(i) => line(l.key, { itemId: i })} options={x.wastes} placeholder="Which waste" aria-invalid={form.errors[`lines.${n}.itemId`] ? true : undefined} />
              </div>
              <div className="max-sm:col-span-2">
                <Picker label={`Process, line ${n + 1}`} clearable value={l.processId} onChange={(i) => line(l.key, { processId: i })} options={x.processes} placeholder="From which process" />
              </div>
              <NumInput aria-label={`Weight, line ${n + 1}`} value={l.qty} scale={1000} dp={1} unit="kg" onChange={(q) => line(l.key, { qty: q })} />
              <Round label={`Remove line ${n + 1}`} disabled={v.lines.length === 1} className="disabled:opacity-40" onClick={() => form.set({ lines: v.lines.filter((k) => k.key !== l.key) })}>
                <Trash2 size={15} />
              </Round>
            </li>
          ))}
        </ul>
        <Button small className="mt-2" onClick={() => form.set({ lines: [...v.lines, { key: Math.max(0, ...v.lines.map((l) => l.key)) + 1, itemId: "", processId: "" }] })}>
          <Plus size={15} aria-hidden /> Add a line
        </Button>
        {form.errors.lines && <p className="mt-2 text-[13px] text-bad-ink">{form.errors.lines}</p>}
      </fieldset>
      <FNum label="Loss that cannot be weighed" scale={1000} dp={1} unit="kg" hint="Dust and moisture. It is charged to the period." {...form.f("lossQty")} />
      <FArea label="Note" {...form.f("note")} />
      <FormError message={form.errors[""]} />
      <div className="flex justify-end">
        <Button variant="dark" onClick={save}>
          Post waste
        </Button>
      </div>
    </div>
  );
}
