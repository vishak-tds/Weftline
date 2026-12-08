"use client";

import { Plus, Trash2 } from "lucide-react";
import { fmtDay } from "@/engine/dates";
import { fmtQty, fmtQu, milli, type Milli } from "@/engine/num";
import { findPlace } from "@/domain/org/places";
import { freeHere } from "@/domain/production/post";
import { packCones } from "@/domain/spinning/commands";
import { Button, Drawer, Round } from "@/ui/kit";
import { FArea, FDate, FNum, FPick, FSelect, useForm } from "@/ui/fields";
import { NumInput } from "@/ui/form";
import { EntryDrawer, EntryList, Figure, NoUnit, shiftOptions, useShiftNow, useUnit } from "@/ui/make";
import { AreaPage } from "@/ui/page";
import { FormError, useParam } from "@/ui/parts";
import { useCan, useMe, useQuery, useRun } from "@/ui/provider";
import type { Unit } from "@/domain/schema";

export default function PackingPage() {
  const u = useUnit("spinning");
  return (
    <AreaPage area="spinning" title="Cone packing" sub="Cones go into labelled bags or on pallets, and the yarn store grows by that weight." access={{ module: "spinning" }}>
      {u ? <Packing unit={u.unit} mine={u.mine} /> : <NoUnit dept="spinning" />}
    </AreaPage>
  );
}
function Packing({ unit, mine }: { unit: Unit; mine: boolean }) {
  const can = useCan();
  const [id, setId] = useParam("id");
  const [adding, setAdding] = useParam("new");
  return (
    <>
      <EntryList
        depts={["spinning"]}
        kinds={["cone"]}
        module="spinning"
        onOpen={setId}
        search="Search packing entries"
        actions={
          can("spinning", "create") &&
          mine && (
            <Button variant="dark" onClick={() => setAdding("1")}>
              <Plus size={16} aria-hidden /> Pack cones
            </Button>
          )
        }
      />
      <EntryDrawer id={id} onClose={() => setId("")} />
      <Drawer open={!!adding} onClose={() => setAdding("")} width={640} title="Pack cones" sub={unit.name}>
        {adding && <Form unit={unit} lotId={adding === "1" ? "" : adding} onDone={(i) => (setAdding(""), setId(i))} />}
      </Drawer>
    </>
  );
}
interface Pack {
  key: number;
  kind: "bag" | "pallet";
  count?: number;
  each?: Milli;
}
function Form({ unit, lotId, onDone }: { unit: Unit; lotId: string; onDone: (id: string) => void }) {
  const run = useRun();
  const { today } = useMe();
  const now = useShiftNow(unit);
  const x = useQuery(
    (r) => {
      const floor = findPlace(r, unit.id, "floor");
      const stores = findPlace(r, unit.id, "stores");
      return {
        lots: r.all("spinLots").filter((l) => l.unitId === unit.id && l.status === "running").map((l) => ({ lot: l, yarn: r.get("items", l.itemId)!, mix: r.get("items", l.mixItemId)!, free: floor ? freeHere(r, l.mixItemId, floor.id) : 0 })),
        cones: r.by("items", "kind", "packing").filter((i) => i.active && /cone/i.test(i.name)).map((i) => ({ value: i.id, label: i.name, note: `${fmtQu(stores ? freeHere(r, i.id, stores.id) : 0, i.uom)} in stores` })),
      };
    },
    [unit.id],
  );
  const form = useForm({ date: now.date, shift: now.shift, spinLotId: lotId || (x.lots[0]?.lot.id ?? ""), cones: undefined as number | undefined, coneItemId: "", packs: [{ key: 1, kind: "bag", count: undefined, each: milli(50) }] as Pack[], hardWaste: 0 as number | undefined, note: "" });
  const { v } = form;
  const lot = x.lots.find((l) => l.lot.id === v.spinLotId);
  const kg = v.packs.reduce((a, p) => a + (p.count ?? 0) * (p.each ?? 0), 0);
  const coneKg = v.cones ? kg / v.cones / 1000 : 0;
  const pack = (key: number, p: Partial<Pack>) => form.set({ packs: v.packs.map((k) => (k.key === key ? { ...k, ...p } : k)) });
  const save = () => {
    const res = run(packCones, { date: v.date, shift: v.shift, spinLotId: v.spinLotId, cones: v.cones ?? 0, coneItemId: v.coneItemId, packs: v.packs.map((p) => ({ kind: p.kind, count: p.count ?? 0, each: p.each ?? 0 })), hardWaste: v.hardWaste ?? 0, note: v.note }, "Cones packed.");
    if (res.ok) onDone(res.out.id);
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <div className="space-y-5">
      <FPick label="Yarn lot" required options={x.lots.map((l) => ({ value: l.lot.id, label: `${l.lot.code} · ${l.yarn.name}`, note: l.mix.name }))} {...form.f("spinLotId")} hint={lot ? `${fmtQu(lot.free, "kg")} of ${lot.mix.name} in process` : undefined} />
      <div className="grid grid-cols-2 gap-4">
        <FDate label="Date" required max={today} {...form.f("date")} />
        <FSelect label="Shift" required options={shiftOptions(unit)} {...form.f("shift")} hint={fmtDay(v.date)} />
      </div>
      <fieldset>
        <legend className="mb-2 text-[14px] font-medium">Packed</legend>
        <ul className="space-y-2">
          {v.packs.map((p, n) => (
            <li key={p.key} className="grid grid-cols-[1fr_1fr_auto] items-center gap-2 sm:grid-cols-[110px_1fr_1fr_auto]">
              <select className="input max-sm:col-span-3" aria-label={`Kind of package, line ${n + 1}`} value={p.kind} onChange={(e) => pack(p.key, { kind: e.target.value as Pack["kind"], each: milli(e.target.value === "bag" ? 50 : 600) })}>
                <option value="bag">Bags</option>
                <option value="pallet">Pallets</option>
              </select>
              <NumInput aria-label={`How many, line ${n + 1}`} value={p.count} unit={p.kind === "bag" ? "bags" : "pallets"} onChange={(c) => pack(p.key, { count: c })} />
              <NumInput aria-label={`Weight of each, line ${n + 1}`} value={p.each} scale={1000} dp={1} unit="kg each" onChange={(c) => pack(p.key, { each: c })} />
              <Round label={`Remove line ${n + 1}`} disabled={v.packs.length === 1} className="disabled:opacity-40" onClick={() => form.set({ packs: v.packs.filter((k) => k.key !== p.key) })}>
                <Trash2 size={15} />
              </Round>
            </li>
          ))}
        </ul>
        <Button small className="mt-2" onClick={() => form.set({ packs: [...v.packs, { key: Math.max(0, ...v.packs.map((p) => p.key)) + 1, kind: "bag", count: undefined, each: milli(50) }] })}>
          <Plus size={15} aria-hidden /> Add a line
        </Button>
        {form.errors.packs && <p className="mt-2 text-[13px] text-bad-ink">{form.errors.packs}</p>}
      </fieldset>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <FNum label="Cones" required {...form.f("cones")} hint={coneKg ? `${coneKg.toFixed(2)} kg a cone` : undefined} />
        <FNum label="Hard waste" scale={1000} dp={1} unit="kg" {...form.f("hardWaste")} />
        <FPick label="Paper cones used" clearable placeholder="Not counted" options={x.cones} {...form.f("coneItemId")} />
      </div>
      <div className="grid grid-cols-2 gap-2.5">
        <Figure label="Yarn" value={fmtQty(kg)} unit="kg" />
        <Figure label="Labels" value={v.packs.reduce((a, p) => a + (p.count ?? 0), 0)} note="One for each package" />
      </div>
      <FArea label="Note" {...form.f("note")} />
      <FormError message={form.errors[""]} />
      <div className="flex justify-end">
        <Button variant="dark" onClick={save}>
          Post packing
        </Button>
      </div>
    </div>
  );
}
