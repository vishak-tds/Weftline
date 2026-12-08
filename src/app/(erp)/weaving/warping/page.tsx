"use client";

import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { fmtDay, fmtDayShort } from "@/engine/dates";
import { fmtInt, fmtPct, fmtQty, fmtQu, milli, type Milli } from "@/engine/num";
import { findPlace } from "@/domain/org/places";
import { freeHere } from "@/domain/production/post";
import { clothFromMetres, countOf, endsOf, isWoven, warpQty } from "@/domain/weaving/calc";
import { postSize, postWarp } from "@/domain/weaving/commands";
import type { Unit, WarpSet } from "@/domain/schema";
import { setDoc } from "@/outputs/make";
import { Button, Drawer, Round } from "@/ui/kit";
import { FArea, FDate, FNum, FPick, FSelect, useForm } from "@/ui/fields";
import { NumInput } from "@/ui/form";
import { List, type Column } from "@/ui/list";
import { EntryDrawer, Figure, NoUnit, machineOptions, shiftOptions, useShiftNow, useUnit } from "@/ui/make";
import { useOptions } from "@/ui/options";
import { AreaPage } from "@/ui/page";
import { Facts, FormError, History, Lines, PdfButton, useParam } from "@/ui/parts";
import { useCan, useMe, useQuery, useRun } from "@/ui/provider";
import { Status, statusOptions, statusText } from "@/ui/status";

export default function WarpingPage() {
  const u = useUnit("weaving");
  return (
    <AreaPage area="weaving" title="Warping and sizing" sub="Yarn is wound into a warp set, sized, and split into weaver's beams." access={{ module: "weaving" }}>
      {u ? <Sets unit={u.unit} mine={u.mine} /> : <NoUnit dept="weaving" />}
    </AreaPage>
  );
}
interface Shown {
  s: WarpSet;
  sort: string;
  yarn: string;
  order: string;
}
function Sets({ unit, mine }: { unit: Unit; mine: boolean }) {
  const can = useCan();
  const [id, setId] = useParam("id");
  const [adding, setAdding] = useParam("new");
  const [sizing, setSizing] = useParam("size");
  const rows = useQuery(
    (r) =>
      r
        .all("warpSets")
        .filter((s) => s.unitId === unit.id)
        .map((s): Shown => ({ s, sort: r.get("items", s.itemId)?.name ?? "", yarn: r.get("items", s.yarnId)?.name ?? "", order: r.get("salesOrders", s.orderId)?.buyerPo ?? "" }))
        .sort((a, b) => (a.s.number < b.s.number ? 1 : -1)),
    [unit.id],
  );
  const columns: Column<Shown>[] = [
    { key: "number", label: "Set", value: (x) => x.s.number },
    { key: "date", label: "Warped", value: (x) => x.s.date, cell: (x) => fmtDayShort(x.s.date) },
    { key: "sort", label: "Cloth", value: (x) => x.sort },
    { key: "yarn", label: "Warp yarn", value: (x) => x.yarn, roomy: true, wideOnly: true },
    { key: "ends", label: "Ends", right: true, value: (x) => x.s.ends, cell: (x) => fmtInt(x.s.ends), wideOnly: true },
    { key: "metres", label: "Length", right: true, value: (x) => x.s.metres / 1000, cell: (x) => fmtQu(x.s.metres, "m") },
    { key: "beams", label: "Beams", right: true, value: (x) => x.s.beams.length, wideOnly: true },
    { key: "pickup", label: "Size added", right: true, value: (x) => x.s.pickupBp / 100, cell: (x) => (x.s.pickupBp ? fmtPct(x.s.pickupBp) : "–"), roomy: true, wideOnly: true },
    { key: "status", label: "Status", value: (x) => statusText("warpset", x.s.status), cell: (x) => <Status of="warpset" value={x.s.status} /> },
  ];
  const open = rows.find((x) => x.s.id === id);
  const toSize = rows.find((x) => x.s.id === sizing);
  return (
    <>
      <List
        rows={rows}
        columns={columns}
        rowKey={(x) => x.s.id}
        rowLabel={(x) => x.s.number}
        onOpen={(x) => setId(x.s.id)}
        searchHint="Search warp sets"
        filters={[{ key: "status", label: "Status", options: statusOptions("warpset"), test: (x, v) => x.s.status === v }]}
        exportName={can("weaving", "export") ? "warp-sets" : undefined}
        actions={
          can("weaving", "create") &&
          mine && (
            <Button variant="dark" onClick={() => setAdding("1")}>
              <Plus size={16} aria-hidden /> New warp set
            </Button>
          )
        }
      />
      <Drawer open={!!open} onClose={() => setId("")} width={720} title={open?.s.number ?? ""} sub={open && `${open.sort}, warped ${fmtDay(open.s.date)}`}>
        {open && <One x={open} mine={mine} onSize={() => (setId(""), setSizing(open.s.id))} />}
      </Drawer>
      <Drawer open={adding === "1"} onClose={() => setAdding("")} width={640} title="New warp set" sub={unit.name}>
        {adding === "1" && <WarpForm unit={unit} onDone={(i) => (setAdding(""), setId(i))} />}
      </Drawer>
      <Drawer open={!!toSize} onClose={() => setSizing("")} width={640} title={`Size ${toSize?.s.number ?? ""}`} sub={toSize?.sort}>
        {toSize && <SizeForm unit={unit} set={toSize.s} onDone={() => (setSizing(""), setId(toSize.s.id))} />}
      </Drawer>
    </>
  );
}
function One({ x, mine, onSize }: { x: Shown; mine: boolean; onSize: () => void }) {
  const can = useCan();
  const [entry, setEntry] = useState("");
  const d = useQuery(
    (r) => ({
      entries: r.by("productions", "ref", x.s.id).filter((p) => p.kind === "warp" || p.kind === "size"),
      beams: x.s.beams.map((b) => {
        const k = r.get("pkgs", b);
        const run = r.by("loomRuns", "beam", b).find((y) => y.status !== "dropped");
        return { id: b, code: k?.code ?? "", qty: k?.status === "open" ? k.qty : 0, loom: r.get("machines", run?.loomId ?? "")?.code ?? "", state: run?.status ?? "store" };
      }),
      sizeMachine: r.get("machines", x.s.sizeMachineId)?.code ?? "",
      warpMachine: r.get("machines", x.s.machineId)?.code ?? "",
    }),
    [x.s],
  );
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <Status of="warpset" value={x.s.status} />
        <span className="flex-1" />
        <PdfButton small label="Set card" make={(r) => setDoc(r, x.s.id)} />
        {x.s.status === "warped" && mine && can("weaving", "create") && (
          <Button small variant="dark" onClick={onSize}>
            Size and beam
          </Button>
        )}
      </div>
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <Figure label="Ends" value={fmtInt(x.s.ends)} />
        <Figure label="Length" value={fmtQty(x.s.metres)} unit="m" />
        <Figure label="Weight" value={fmtQty(x.s.kg)} unit="kg" />
        <Figure label="Size added" value={x.s.pickupBp ? fmtPct(x.s.pickupBp) : "–"} />
      </div>
      <Facts rows={[["Warp yarn", x.yarn], ["Order", x.order || "For stock"], ["Warping machine", d.warpMachine], ["Sizing machine", d.sizeMachine || (x.s.status === "ready" ? "Beamed without size" : "")]]} />
      {d.beams.length > 0 && (
        <section>
          <h3 className="mb-2 text-[15px] font-medium">Beams</h3>
          <Lines label="Beams" head={["Beam", "Warp on it", "Where"]} right={[1]} rows={d.beams.map((b) => ({ key: b.id, cells: [b.code, b.qty ? fmtQu(b.qty, "kg") : "Used up", b.loom ? `${b.state === "running" ? "On" : b.state === "planned" ? "Planned for" : "Woven on"} ${b.loom}` : "In store"] }))} />
        </section>
      )}
      <section>
        <h3 className="mb-2 text-[15px] font-medium">Entries</h3>
        <Lines label="Entries" head={["Entry", "Step", "Date"]} onRow={setEntry} rows={d.entries.map((p) => ({ key: p.id, cells: [p.number, p.kind === "warp" ? "Warping" : "Sizing", `${fmtDayShort(p.date)}, ${p.shift}`] }))} />
      </section>
      <History id={x.s.id} />
      <EntryDrawer id={entry} onClose={() => setEntry("")} />
    </div>
  );
}

function WarpForm({ unit, onDone }: { unit: Unit; onDone: (id: string) => void }) {
  const run = useRun();
  const { today } = useMe();
  const now = useShiftNow(unit);
  const o = useOptions();
  const x = useQuery(
    (r) => {
      const store = findPlace(r, unit.id, "yarn");
      return {
        sorts: r.by("items", "kind", "grey").filter((i) => i.active && isWoven(i)),
        yarns: r.by("items", "kind", "yarn").filter((y) => y.active).map((y) => ({ y, free: store ? freeHere(r, y.id, store.id) : 0 })),
        machines: machineOptions(r.by("machines", "unit", unit.id).filter((m) => m.active && /warping/i.test(m.type))),
      };
    },
    [unit.id],
  );
  const form = useForm({ date: now.date, shift: now.shift, itemId: "", yarnId: "", machineId: x.machines[0]?.value ?? "", ends: undefined as number | undefined, metres: milli(3000) as number | undefined, waste: undefined as number | undefined, orderId: "", note: "" });
  const { v } = form;
  const sort = x.sorts.find((s) => s.id === v.itemId);
  const fits = x.yarns.filter(({ y }) => sort && Math.abs(countOf(y) - Number(sort.attrs.warpNe)) <= Number(sort.attrs.warpNe) * 0.05).sort((a, b) => b.free - a.free);
  const yarn = fits.find((f) => f.y.id === v.yarnId)?.y;
  const kg = yarn && v.ends && v.metres ? warpQty(v.ends, v.metres, yarn) : 0;
  const pick = (id: string) => {
    const s = x.sorts.find((k) => k.id === id);
    const best = x.yarns.filter(({ y }) => s && Math.abs(countOf(y) - Number(s.attrs.warpNe)) <= Number(s.attrs.warpNe) * 0.05).sort((a, b) => b.free - a.free)[0];
    form.set({ itemId: id, ends: s ? endsOf(s) : undefined, yarnId: best?.y.id ?? "" });
  };
  const save = () => {
    const res = run(postWarp, { date: v.date, shift: v.shift, unitId: unit.id, itemId: v.itemId, yarnId: v.yarnId, lotId: "", machineId: v.machineId, ends: v.ends ?? 0, metres: v.metres ?? 0, waste: v.waste ?? 0, orderId: v.orderId, note: v.note }, "Warp set made.");
    if (res.ok) onDone(res.out.id);
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <div className="space-y-4">
      <FPick label="Cloth" required options={x.sorts.map((s) => ({ value: s.id, label: `${s.code} · ${s.name}`, note: `${s.attrs.epi} × ${s.attrs.ppi}` }))} {...form.f("itemId")} onChange={pick} />
      <FPick label="Warp yarn" required options={fits.map((f) => ({ value: f.y.id, label: f.y.name, note: `${fmtQu(f.free, "kg")} in store` }))} {...form.f("yarnId")} hint={sort ? `${sort.name} needs ${sort.attrs.warpNe}s.` : "Choose the cloth first."} />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <FNum label="Ends" required {...form.f("ends")} />
        <FNum label="Length" required scale={1000} unit="m" {...form.f("metres")} hint={sort && v.metres ? `About ${fmtQty(clothFromMetres(sort, v.metres))} m of cloth` : undefined} />
        <FNum label="Waste" scale={1000} dp={1} unit="kg" {...form.f("waste")} />
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <FSelect label="Warping machine" required options={x.machines} {...form.f("machineId")} />
        <FDate label="Date" required max={today} {...form.f("date")} />
        <FSelect label="Shift" required options={shiftOptions(unit)} {...form.f("shift")} />
      </div>
      <FPick label="For order" clearable placeholder="Stock" options={o.openOrders} {...form.f("orderId")} />
      <Figure label="Yarn taken" value={fmtQty(kg + (v.waste ?? 0))} unit="kg" note="Oldest lots first" />
      <FArea label="Note" {...form.f("note")} />
      <FormError message={form.errors[""]} />
      <div className="flex justify-end">
        <Button variant="dark" onClick={save}>
          Post warp set
        </Button>
      </div>
    </div>
  );
}

interface SizeLine {
  key: number;
  itemId: string;
  qty?: Milli;
}
function SizeForm({ unit, set, onDone }: { unit: Unit; set: WarpSet; onDone: () => void }) {
  const run = useRun();
  const { today } = useMe();
  const now = useShiftNow(unit);
  const x = useQuery(
    (r) => {
      const stores = findPlace(r, unit.id, "stores");
      return {
        machines: machineOptions(r.by("machines", "unit", unit.id).filter((m) => m.active && /sizing/i.test(m.type))),
        chems: r.by("items", "kind", "chemical").filter((c) => c.active && c.attrs.use === "Sizing").map((c) => ({ value: c.id, label: c.name, note: `${fmtQu(stores ? freeHere(r, c.id, stores.id) : 0, c.uom)} in stores` })),
      };
    },
    [unit.id],
  );
  // A usual recipe: starch for most of the pick-up, a little PVA for strength.
  const form = useForm({ date: now.date, shift: now.shift, machineId: x.machines[0]?.value ?? "", beams: 6 as number | undefined, size: x.chems.slice(0, 2).map((c, n): SizeLine => ({ key: n + 1, itemId: c.value, qty: Math.round(set.kg * (n === 0 ? 0.078 : 0.026)) })), waste: undefined as number | undefined, note: "" });
  const { v } = form;
  const added = v.size.reduce((a, l) => a + (l.qty ?? 0), 0);
  const line = (k: number, p: Partial<SizeLine>) => form.set({ size: v.size.map((l) => (l.key === k ? { ...l, ...p } : l)) });
  const save = () => {
    const res = run(postSize, { setId: set.id, date: v.date, shift: v.shift, machineId: v.machineId, beams: v.beams ?? 0, size: v.size.filter((l) => l.itemId || l.qty).map((l) => ({ itemId: l.itemId, qty: l.qty ?? 0 })), waste: v.waste ?? 0, note: v.note }, `${set.number} on beams.`);
    if (res.ok) onDone();
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2.5">
        <Figure label="Set weight" value={fmtQty(set.kg)} unit="kg" />
        <Figure label="Size added" value={fmtPct(set.kg ? Math.round((added / set.kg) * 10_000) : 0)} note="Of the yarn weight" />
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <FSelect label="Sizing machine" options={x.machines} {...form.f("machineId")} />
        <FNum label="Beams" required {...form.f("beams")} />
        <FNum label="Waste" scale={1000} dp={1} unit="kg" {...form.f("waste")} />
      </div>
      <fieldset>
        <legend className="mb-2 text-[14px] font-medium">Size used</legend>
        <ul className="space-y-2">
          {v.size.map((l, n) => (
            <li key={l.key} className="grid grid-cols-[1fr_130px_auto] items-center gap-2">
              <select className="input" aria-label={`Material, line ${n + 1}`} value={l.itemId} onChange={(e) => line(l.key, { itemId: e.target.value })}>
                <option value="">Choose</option>
                {x.chems.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
              <NumInput aria-label={`Weight, line ${n + 1}`} value={l.qty} scale={1000} dp={1} unit="kg" onChange={(q) => line(l.key, { qty: q })} />
              <Round label={`Remove line ${n + 1}`} onClick={() => form.set({ size: v.size.filter((k) => k.key !== l.key) })}>
                <Trash2 size={15} />
              </Round>
            </li>
          ))}
        </ul>
        <Button small className="mt-2" onClick={() => form.set({ size: [...v.size, { key: Math.max(0, ...v.size.map((l) => l.key)) + 1, itemId: "" }] })}>
          <Plus size={15} aria-hidden /> Add a material
        </Button>
        <p className="mt-2 text-[12.5px] text-muted">Leave it empty for yarn that is only beamed, such as two-ply.</p>
      </fieldset>
      <div className="grid grid-cols-2 gap-4">
        <FDate label="Date" required max={today} {...form.f("date")} />
        <FSelect label="Shift" required options={shiftOptions(unit)} {...form.f("shift")} />
      </div>
      <FArea label="Note" {...form.f("note")} />
      <FormError message={form.errors[""] ?? form.errors.size} />
      <div className="flex justify-end">
        <Button variant="dark" onClick={save}>
          Post beams
        </Button>
      </div>
    </div>
  );
}
