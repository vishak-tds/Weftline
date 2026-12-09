"use client";

import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { fmtDay, shiftMoment } from "@/engine/dates";
import { fmtPct, fmtQty, fmtQu, milli, ratioBp, type Milli } from "@/engine/num";
import { findPlace } from "@/domain/org/places";
import { clothKg, finishBatch, MAX_LOSS_BP, planBatch, recordStage, checkShade, shadeDe, bandOf, SHADE_TOL, standardOf, startBatch, STRIP_FROM } from "@/domain/processing/commands";
import { oldestFirst } from "@/domain/production/post";
import { weighOf } from "@/domain/production/weight";
import { labToHex, shadeWords } from "@/domain/textile/calc";
import type { Item, Machine, ProcBatch, Unit } from "@/domain/schema";
import { Button, Round, cx } from "@/ui/kit";
import { FArea, FDate, FMoment, FNum, FPick, FSelect, useForm } from "@/ui/fields";
import { NumInput } from "@/ui/form";
import { shiftOptions, useShiftNow } from "@/ui/make";
import { useOptions } from "@/ui/options";
import { FormError, Lines, Swatch } from "@/ui/parts";
import { useMe, useNow, useQuery, useRun } from "@/ui/provider";

/** The grey a finished quality is made from, without throwing when Masters are incomplete. */
const greyFor = (items: Item[], f?: Item): Item | undefined => (f ? items.find((x) => x.kind === "grey" && x.code === f.attrs.greyCode) : undefined);
const isPrint = (f?: Item) => /print/i.test(String(f?.attrs.finish ?? ""));
const isBleached = (f?: Item) => /bleach/i.test(String(f?.attrs.finish ?? ""));
/** Machines that suit the cloth: soft flow for knits, the printer for prints, pad and jigger for woven. */
const suits = (m: Machine, f?: Item) => (f?.uom === "kg" ? m.capacity.endsWith("kg") : isPrint(f) ? m.type === "Printing" : m.type === "Dyeing" && !m.capacity.endsWith("kg"));
const nextHour = (now: string) => `${shiftMoment(now, 60).slice(0, 13)}:00`;

/* ---------- plan ---------- */
export function PlanForm({ unit, was, onDone }: { unit: Unit; was?: ProcBatch; onDone: (id: string) => void }) {
  const run = useRun();
  const { today, tenant } = useMe();
  const now = useNow();
  const o = useOptions();
  const k = useQuery(
    (r) => {
      const items = r.all("items").filter((i) => i.tenantId === tenant.id && i.active);
      const machines = r.by("machines", "unit", unit.id).filter((m) => m.active && (m.type === "Dyeing" || m.type === "Printing"));
      const busyTill = new Map<string, string>();
      for (const b of r.all("procBatches")) {
        if (b.unitId !== unit.id || b.id === was?.id || (b.status !== "planned" && b.status !== "running")) continue;
        const end = shiftMoment(b.planStart, b.planHours * 60);
        if (end > (busyTill.get(b.machineId) ?? "")) busyTill.set(b.machineId, end);
      }
      return { items, finished: items.filter((i) => i.kind === "finished"), machines, busyTill, recipes: r.all("recipes").filter((x) => x.tenantId === tenant.id && x.status === "approved") };
    },
    [tenant.id, unit.id, was?.id],
  );
  const form = useForm({
    itemId: was?.itemId ?? "",
    shadeId: was?.shadeId ?? "",
    recipeId: was?.recipeId ?? "",
    orderId: was?.orderId ?? "",
    machineId: was?.machineId ?? "",
    qty: was?.qty as Milli | undefined,
    planStart: was?.planStart ?? nextHour(now),
    planHours: (was?.planHours ?? 10) as number | undefined,
    note: was?.note ?? "",
  });
  const { v, errors } = form;
  const item = k.finished.find((i) => i.id === v.itemId);
  const grey = greyFor(k.items, item);
  const recipes = k.recipes.filter((x) => x.itemId === v.itemId && x.shadeId === v.shadeId);
  const machines = [...k.machines].sort((a, b) => Number(suits(b, item)) - Number(suits(a, item)) || (a.code < b.code ? -1 : 1));
  const pickItem = (itemId: string) => {
    const f = k.finished.find((i) => i.id === itemId);
    const m = machines.find((x) => x.id === v.machineId && suits(x, f)) ?? k.machines.find((x) => suits(x, f) && x.status === "running");
    form.set({ itemId, machineId: m?.id ?? "", shadeId: isBleached(f) ? "" : v.shadeId, recipeId: "", planHours: f?.uom === "kg" ? 9 : isPrint(f) ? 6 : 14, ...(m ? { planStart: later(k.busyTill.get(m.id), nextHour(now)) } : {}) });
  };
  const pickShade = (shadeId: string) => {
    const only = k.recipes.filter((x) => x.itemId === v.itemId && x.shadeId === shadeId);
    form.set({ shadeId, recipeId: only.length === 1 ? only[0]!.id : "" });
  };
  const pickMachine = (machineId: string) => form.set({ machineId, planStart: later(k.busyTill.get(machineId), nextHour(now)) });
  const save = () => {
    const res = run(planBatch, { id: was?.id ?? "", date: was?.date ?? today, unitId: unit.id, itemId: v.itemId, shadeId: v.shadeId, orderId: v.orderId, recipeId: v.recipeId, machineId: v.machineId, qty: v.qty ?? 0, planStart: v.planStart, planHours: v.planHours ?? 0, note: v.note }, was ? "Batch changed." : "Batch planned.");
    if (res.ok) onDone(res.out.id);
    else form.setErrors({ ...res.fields, "": res.message });
  };
  const machine = k.machines.find((m) => m.id === v.machineId);
  const busy = machine ? k.busyTill.get(machine.id) : undefined;
  return (
    <div className="space-y-5">
      <FPick label="Finished quality" required options={k.finished.map((i) => ({ value: i.id, label: i.name, note: String(i.attrs.finish ?? "") }))} value={v.itemId} onChange={pickItem} error={errors.itemId} />
      {item && <p className="-mt-2 text-[13px] text-muted">Made from {grey ? grey.name : "a grey quality not set in Masters"}. {item.uom === "kg" ? "Knits go by the kilogram." : "Woven cloth goes by the metre."}</p>}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FPick label="Shade" required={!isBleached(item)} disabled={isBleached(item)} placeholder={isBleached(item) ? "Bleached, no shade" : "Choose"} options={o.shades} value={v.shadeId} onChange={pickShade} error={errors.shadeId} />
        <FPick label="Recipe" required={!!v.shadeId} disabled={!v.shadeId} placeholder={v.shadeId && !recipes.length ? "No approved recipe" : "Choose"} options={recipes.map((x) => ({ value: x.id, label: `${x.number} v${x.version}`, note: `${x.lines.length} lines` }))} {...form.f("recipeId")} />
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FPick label="Order" clearable placeholder="For stock" options={o.openOrders} {...form.f("orderId")} />
        <FNum label="Grey to dye" required scale={1000} dp={1} unit={grey?.uom ?? "m"} {...form.f("qty")} />
      </div>
      <FPick label="Machine" required options={machines.map((m) => ({ value: m.id, label: `${m.code} · ${m.name}`, note: m.status !== "running" ? "In maintenance" : suits(m, item) ? m.capacity : `${m.capacity}, other cloth` }))} value={v.machineId} onChange={pickMachine} error={errors.machineId} />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FMoment label="Starts" required {...form.f("planStart")} />
        <FNum label="Hours on the machine" required dp={0} unit="h" {...form.f("planHours")} />
      </div>
      <p className="rounded-2xl bg-well px-4 py-3 text-[13.5px]">
        {machine ? (busy ? `${machine.code} is planned until ${busy.replace("T", " ")}.` : `${machine.code} has nothing else planned.`) : "Choose a machine to see when it is free."}
        {grey && v.qty ? ` About ${fmtQu(weighOf(grey, v.qty), "kg")} of grey by weight.` : ""}
        {v.shadeId && !recipes.length && " This shade has no approved recipe for this quality yet: approve one in Recipes first."}
      </p>
      <FArea label="Note" {...form.f("note")} />
      <FormError message={errors[""]} />
      <div className="flex justify-end">
        <Button variant="dark" onClick={save}>
          {was ? "Save changes" : "Plan batch"}
        </Button>
      </div>
    </div>
  );
}
const later = (a: string | undefined, b: string) => (a && a > b ? a : b);

/* ---------- take in grey ---------- */
export function StartForm({ b, unit, onDone }: { b: ProcBatch; unit: Unit; onDone: () => void }) {
  const run = useRun();
  const { today } = useMe();
  const k = useQuery(
    (r) => {
      const store = findPlace(r, unit.id, "grey");
      const grey = r.get("items", b.greyId);
      const open = store ? r.by("pkgs", "open", store.id).filter((x) => x.itemId === b.greyId) : [];
      const lots = store
        ? oldestFirst(r, b.greyId, store.id, b.orderId).map((l) => ({
            ...l,
            code: r.get("lots", l.lotId)?.code ?? "",
            rolls: open.filter((x) => x.lotId === l.lotId).sort((p, q) => (p.code < q.code ? -1 : 1)),
          }))
        : [];
      return { store, grey, lots };
    },
    [unit.id, b.greyId, b.orderId],
  );
  const uom = k.grey?.uom ?? "m";
  const [take, setTake] = useState<Record<string, number | undefined>>(() => {
    // Oldest lots first, whole rolls, until the planned quantity is covered.
    const out: Record<string, number | undefined> = {};
    let left = b.qty;
    for (const l of k.lots) {
      if (left <= 0) break;
      if (l.rolls.length) {
        let n = 0;
        for (const x of l.rolls) {
          if (left <= 0) break;
          n++;
          left -= x.qty;
        }
        out[l.lotId] = n;
      } else {
        const q = Math.min(left, l.free);
        out[l.lotId] = q;
        left -= q;
      }
    }
    return out;
  });
  const [note, setNote] = useState("");
  const [error, setError] = useState<string>();
  const grey = k.lots
    .map((l) => {
      const n = take[l.lotId] ?? 0;
      if (l.rolls.length) {
        const rolls = l.rolls.slice(0, n);
        return { lotId: l.lotId, qty: rolls.reduce((a, x) => a + x.qty, 0), pkgIds: rolls.map((x) => x.id) };
      }
      return { lotId: l.lotId, qty: n, pkgIds: [] };
    })
    .filter((g) => g.qty > 0);
  const total = grey.reduce((a, g) => a + g.qty, 0);
  const save = () => {
    const res = run(startBatch, { id: b.id, date: today, grey, note }, `Batch ${b.number} is on the floor.`);
    if (res.ok) onDone();
    else setError(res.message);
  };
  if (!k.lots.length) return <p className="text-muted">No {k.grey?.name ?? "grey"} is free in {k.store?.name ?? "the grey store"}. Send grey here first.</p>;
  return (
    <div className="space-y-4">
      <Lines
        label="Grey lots"
        head={["Lot", "Free", "Rolls here", "Take"]}
        right={[1, 2]}
        rows={k.lots.map((l) => ({
          key: l.lotId,
          cells: [
            l.code,
            fmtQu(l.free, uom),
            l.rolls.length || "Loose",
            l.rolls.length ? (
              <NumInput key="n" aria-label={`Rolls of lot ${l.code}`} className="w-[110px]" dp={0} unit="rolls" value={take[l.lotId]} onChange={(n) => setTake({ ...take, [l.lotId]: n === undefined ? undefined : Math.max(0, Math.min(l.rolls.length, n)) })} />
            ) : (
              <NumInput key="q" aria-label={`Quantity of lot ${l.code}`} className="w-[130px]" scale={1000} dp={1} unit={uom} value={take[l.lotId]} onChange={(q) => setTake({ ...take, [l.lotId]: q })} />
            ),
          ],
        }))}
      />
      <p className="text-[13.5px]">
        Taking <span className="font-medium">{fmtQu(total, uom)}</span> against {fmtQu(b.qty, uom)} planned
        {total > 0 && Math.abs(total - b.qty) * 10 > b.qty && <span className="font-medium text-warn-ink">, more than 10% off the plan</span>}. Each lot gets a batch label, and its rolls are linked to it for trace.
      </p>
      <FArea label="Note" value={note} onChange={setNote} />
      <FormError message={error} />
      <div className="flex justify-end">
        <Button variant="dark" onClick={save}>
          Take in {fmtQu(total, uom)}
        </Button>
      </div>
    </div>
  );
}

/* ---------- a step done ---------- */
/** Where each step usually runs. Knits are scoured and washed in the same jet they are dyed in. */
const STEP_MACHINE: Record<string, string> = { SING: "SG-01", DESZ: "SG-01", SCBL: "BL-01", MERC: "MR-01", WASH: "BL-01", STEN: "ST-01", SANF: "SF-PRC", COMP: "ST-02" };
export function StageForm({ b, processId, unit, onDone }: { b: ProcBatch; processId: string; unit: Unit; onDone: () => void }) {
  const run = useRun();
  const now = useNow();
  const k = useQuery(
    (r) => {
      const p = r.get("processes", processId);
      const machines = r.by("machines", "unit", unit.id).filter((m) => m.active && m.dept === "processing");
      const rope = r.get("machines", b.machineId)?.capacity.endsWith("kg");
      const code = p?.code ?? "";
      const pick = ["DYEC", "DYES", "PRINT"].includes(code) || (rope && (code === "SCBL" || code === "WASH")) ? b.machineId : (machines.find((m) => m.code === STEP_MACHINE[code])?.id ?? "");
      return { p, machines, pick };
    },
    [processId, unit.id, b.machineId],
  );
  const last = b.stages.at(-1)?.at;
  const form = useForm({ machineId: k.pick, at: now, note: "" });
  const save = () => {
    const res = run(recordStage, { id: b.id, processId, machineId: form.v.machineId, at: form.v.at, note: form.v.note }, `${k.p?.name ?? "Step"} done.`);
    if (res.ok) onDone();
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <div className="space-y-4">
      {k.p?.about && <p className="text-[13.5px] text-muted">{k.p.about}</p>}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FPick label="Machine" clearable placeholder="No machine" options={k.machines.map((m) => ({ value: m.id, label: `${m.code} · ${m.name}`, note: m.type }))} {...form.f("machineId")} />
        <FMoment label="Done at" required min={last} max={now} {...form.f("at")} />
      </div>
      <FArea label="Note" {...form.f("note")} />
      <FormError message={form.errors[""] ?? form.errors.processId} />
      <div className="flex justify-end">
        <Button variant="dark" onClick={save}>
          Record {k.p?.name.toLowerCase() ?? "step"}
        </Button>
      </div>
    </div>
  );
}

/* ---------- shade ---------- */
export function ShadeForm({ b, onDone }: { b: ProcBatch; onDone: () => void }) {
  const run = useRun();
  const now = useNow();
  const std = useQuery((r) => standardOf(r, b), [b]);
  const form = useForm({ L: undefined as number | undefined, a: undefined as number | undefined, bb: undefined as number | undefined, at: now, result: "" as "" | "add" | "strip", note: "" });
  const { v } = form;
  const lab: [number, number, number] | undefined = v.L !== undefined && v.a !== undefined && v.bb !== undefined ? [v.L, v.a, v.bb] : undefined;
  const de = std && lab ? shadeDe(std, lab) : undefined;
  const auto = de === undefined ? "" : de <= SHADE_TOL ? "pass" : de <= STRIP_FROM ? "add" : "strip";
  const real = (x: [number, number, number]): [number, number, number] => [x[0] / 100, x[1] / 100, x[2] / 100];
  const save = () => {
    if (!lab) return form.setErrors({ L: "Enter the reading.", "": "Enter L*, a* and b* from the spectrophotometer." });
    const said = auto === "pass" ? "Shade passed." : (v.result || auto) === "add" ? "Shade check saved: a top-up is needed." : "Shade check saved: strip and dye again.";
    const res = run(checkShade, { id: b.id, at: v.at, lab, result: v.result, note: v.note }, said);
    if (res.ok) onDone();
    else form.setErrors({ ...res.fields, "": res.message });
  };
  if (!std) return <p className="text-muted">This shade has no colour reading to match against. Add L*, a* and b* to the shade in Masters.</p>;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-3">
        <FNum label="L*" required scale={100} dp={2} {...form.f("L")} />
        <FNum label="a*" required scale={100} dp={2} {...form.f("a")} />
        <FNum label="b*" required scale={100} dp={2} {...form.f("bb")} />
      </div>
      <div className="flex flex-wrap items-center gap-4 rounded-2xl bg-well px-4 py-3 text-[13.5px]">
        <span className="inline-flex items-center gap-2">
          <Swatch hex={labToHex(real(std))} size={22} /> Standard {(std[0] / 100).toFixed(2)}, {(std[1] / 100).toFixed(2)}, {(std[2] / 100).toFixed(2)}
        </span>
        {lab && (
          <span className="inline-flex items-center gap-2">
            <Swatch hex={labToHex(real(lab))} size={22} /> This batch
          </span>
        )}
        <span className="flex-1" />
        {de !== undefined ? (
          <span>
            ΔE CMC <span className="font-semibold tnum">{(de / 100).toFixed(2)}</span>: {shadeWords(real(std), real(lab!)).join(", ")}.{" "}
            <span className={cx("font-medium", auto === "pass" ? "text-good-ink" : auto === "add" ? "text-warn-ink" : "text-bad-ink")}>{auto === "pass" ? "Passes." : auto === "add" ? "Needs a top-up." : "Strip and dye again."}</span>
            {auto === "pass" && <> Band {bandOf(std, lab!)}.</>}
          </span>
        ) : (
          <span className="text-muted">Enter the reading to see the difference.</span>
        )}
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FMoment label="Checked at" required max={now} {...form.f("at")} />
        <FSelect
          label="If it fails"
          options={[
            { value: "", label: "Go by the difference" },
            { value: "add", label: "Top-up" },
            { value: "strip", label: "Strip and dye again" },
          ]}
          value={v.result}
          onChange={(x) => form.set({ result: x as "" | "add" | "strip" })}
        />
      </div>
      <FArea label="Note" {...form.f("note")} />
      <FormError message={form.errors[""]} />
      <div className="flex justify-end">
        <Button variant="dark" onClick={save}>
          Save shade check
        </Button>
      </div>
    </div>
  );
}

/* ---------- finish ---------- */
export function FinishForm({ b, unit, onDone }: { b: ProcBatch; unit: Unit; onDone: () => void }) {
  const run = useRun();
  const { today } = useMe();
  const shift = useShiftNow(unit);
  const item = useQuery((r) => r.get("items", b.itemId), [b.itemId]);
  const knit = item?.uom === "kg";
  const [rolls, setRolls] = useState<(Milli | undefined)[]>(() => {
    // A first guess: woven shrinks a little in length, knits lose a few per cent of weight.
    const expect = knit ? Math.round(b.kg * 0.94) : Math.round(b.qty * (1 + Number(item?.attrs.shrinkWarp ?? 0) / 100));
    const each = knit ? milli(24) : milli(110);
    const n = Math.max(1, Math.round(expect / each));
    return Array.from({ length: n }, (_, i) => (i < n - 1 ? Math.round(expect / n) : expect - Math.round(expect / n) * (n - 1)));
  });
  const form = useForm({
    date: today,
    shift: shift.date === today ? shift.shift : (unit.shifts[0] ?? ""),
    widthCm: Math.round(Number(item?.attrs.widthCm ?? 0) * 100) || (undefined as number | undefined),
    gsm: Number(item?.attrs.gsm ?? 0) || (undefined as number | undefined),
    shrinkL: undefined as number | undefined,
    shrinkW: undefined as number | undefined,
    note: "",
  });
  const { v, errors } = form;
  const qty = rolls.reduce<number>((a, x) => a + (x ?? 0), 0);
  const kgOut = knit ? qty : v.gsm && v.widthCm ? clothKg(qty, v.gsm, v.widthCm) : 0;
  const lossBp = kgOut ? ratioBp(b.kg - kgOut, b.kg) : 0;
  const save = () => {
    const res = run(finishBatch, { id: b.id, date: v.date, shift: v.shift, rolls: rolls.map((x) => x ?? 0), widthCm: v.widthCm ?? 0, gsm: v.gsm ?? 0, shrinkL: v.shrinkL ?? Number.NaN, shrinkW: v.shrinkW ?? Number.NaN, note: v.note }, `Batch ${b.number} finished. Its rolls wait for inspection.`);
    if (res.ok) onDone();
    else form.setErrors({ ...res.fields, "": res.message });
  };
  const spec = (k: string) => Number(item?.attrs[k] ?? 0);
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-4">
        <FDate label="Date" required max={today} {...form.f("date")} />
        <FSelect label="Shift" required options={shiftOptions(unit)} {...form.f("shift")} />
      </div>
      <fieldset>
        <legend className="mb-2 text-[13px] font-medium">Rolls, {knit ? "kg each" : "metres each"}</legend>
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {rolls.map((x, n) => (
            <li key={n} className="flex items-center gap-1.5">
              <NumInput aria-label={`Roll ${n + 1}`} scale={1000} dp={1} unit={knit ? "kg" : "m"} value={x} onChange={(q) => setRolls(rolls.map((y, i) => (i === n ? q : y)))} aria-invalid={errors[`rolls.${n}`] ? true : undefined} />
              <Round label={`Remove roll ${n + 1}`} disabled={rolls.length === 1} onClick={() => setRolls(rolls.filter((_, i) => i !== n))}>
                <Trash2 size={14} />
              </Round>
            </li>
          ))}
        </ul>
        <Button small className="mt-2" onClick={() => setRolls([...rolls, undefined])}>
          <Plus size={15} aria-hidden /> Add a roll
        </Button>
      </fieldset>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <FNum label="Width" required scale={100} dp={1} unit="cm" hint={spec("widthCm") ? `Spec ${spec("widthCm")} cm` : undefined} {...form.f("widthCm")} />
        <FNum label="Weight" required dp={0} unit="gsm" hint={spec("gsm") ? `Spec ${spec("gsm")} gsm` : undefined} {...form.f("gsm")} />
        <FNum label="Shrinkage, length" required scale={100} dp={1} unit="%" hint={`Allowed ${spec("shrinkWarp")}%`} {...form.f("shrinkL")} />
        <FNum label="Shrinkage, width" required scale={100} dp={1} unit="%" hint={`Allowed ${spec("shrinkWeft")}%`} {...form.f("shrinkW")} />
      </div>
      <p className="rounded-2xl bg-well px-4 py-3 text-[13.5px]">
        {rolls.length} rolls, {fmtQu(qty, knit ? "kg" : "m")}
        {kgOut ? (
          <>
            , about {fmtQu(kgOut, "kg")} from {fmtQu(b.kg, "kg")} of grey.{" "}
            <span className={cx(kgOut > b.kg || lossBp > MAX_LOSS_BP ? "font-medium text-bad-ink" : "")}>
              {kgOut > b.kg ? "That is more than went in: check the width or weight." : `${fmtPct(lossBp, 1)} of the weight washed out${lossBp > MAX_LOSS_BP ? ", too much: check the rolls" : ""}.`}
            </span>
          </>
        ) : (
          ". Enter width and weight to see the weight lost."
        )}{" "}
        Shrinkage is written with a minus when the cloth gets shorter.
      </p>
      <FArea label="Note" {...form.f("note")} />
      <FormError message={errors[""]} />
      <div className="flex justify-end">
        <Button variant="dark" onClick={save}>
          Finish {fmtQty(qty, 1)} {knit ? "kg" : "m"}
        </Button>
      </div>
      <p className="text-[12.5px] text-muted">Dated {fmtDay(v.date)}. The rolls go to inspection with the batch, shade and band on their labels.</p>
    </div>
  );
}
