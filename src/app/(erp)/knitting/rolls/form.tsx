"use client";

import { allocate, fmtQty, fmtQu, type Milli } from "@/engine/num";
import { doffKnit } from "@/domain/knitting/commands";
import { findPlace } from "@/domain/org/places";
import { freeHere } from "@/domain/production/post";
import type { Production, Unit } from "@/domain/schema";
import { Button, ButtonLink, Toggle, cx } from "@/ui/kit";
import { FArea, FDate, FNum, FPick, FSelect, useForm } from "@/ui/fields";
import { NumInput } from "@/ui/form";
import { Figure, MoreLink, shiftOptions, useShiftNow } from "@/ui/make";
import { FormError } from "@/ui/parts";
import { useMe, useQuery, useRun } from "@/ui/provider";

/** Under a roll entry: its labels, ready to print. */
export function LabelLink({ p }: { p: Production }) {
  const rolls = p.outputs.reduce((a, o) => a + o.pieces.length, 0);
  if (!rolls || p.status !== "posted") return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-[20px] bg-well px-4 py-3">
      <span className="text-[14px]">{rolls} roll labels, one for each roll.</span>
      <ButtonLink small href={`/stock/labels?made=${p.id}`}>
        Print labels
      </ButtonLink>
    </div>
  );
}

interface Line {
  rolls?: number;
  kg?: Milli;
}
/** Rolls off the machines of one programme, in one shift. */
export function RollForm({ unit, runId, onDone }: { unit: Unit; runId: string; onDone: (id: string) => void }) {
  const run = useRun();
  const { today } = useMe();
  const now = useShiftNow(unit);
  const runs = useQuery(
    (r) =>
      r
        .by("knitRuns", "status", "running")
        .filter((x) => x.unitId === unit.id)
        .sort((a, b) => (a.number < b.number ? -1 : 1))
        .map((x) => ({ x, item: r.get("items", x.itemId), machines: x.machineIds.flatMap((m) => r.get("machines", m) ?? []) })),
    [unit.id],
  );
  const form = useForm({ date: now.date, shift: now.shift, runId: runs.some((p) => p.x.id === runId) ? runId : (runs[0]?.x.id ?? ""), lines: {} as Record<string, Line>, waste: undefined as Milli | undefined, labels: true, note: "" });
  const { v, errors } = form;
  const p = runs.find((y) => y.x.id === v.runId);
  const yarn = useQuery(
    (r) => {
      const floor = findPlace(r, unit.id, "floor");
      return (p?.x.yarns ?? []).map((y) => ({ ...y, name: r.get("items", y.itemId)?.name ?? "", here: floor ? freeHere(r, y.itemId, floor.id, p?.x.orderId) : 0 }));
    },
    [p?.x.id, unit.id],
  );
  const put = (machineId: string, l: Partial<Line>) => form.set({ lines: { ...v.lines, [machineId]: { ...v.lines[machineId], ...l } } });
  const chosen = (p?.machines ?? []).filter((m) => v.lines[m.id]?.kg || v.lines[m.id]?.rolls);
  const kg = chosen.reduce((a, m) => a + (v.lines[m.id]?.kg ?? 0), 0);
  const rolls = chosen.reduce((a, m) => a + (v.lines[m.id]?.rolls ?? 0), 0);
  const need = p ? allocate(kg + (v.waste ?? 0), p.x.yarns.map((y) => y.shareBp)) : [];
  const fill = () => {
    if (!p) return;
    // One roll a machine at the programme's roll weight: a quick start, to be corrected on the scale.
    form.set({ lines: Object.fromEntries(p.machines.map((m) => [m.id, { rolls: 1, kg: p.x.rollKg }])) });
  };
  const save = () => {
    const res = run(doffKnit, { date: v.date, shift: v.shift, runId: v.runId, lines: chosen.map((m) => ({ machineId: m.id, rolls: v.lines[m.id]?.rolls ?? 0, kg: v.lines[m.id]?.kg ?? 0 })), waste: v.waste ?? 0, labels: v.labels, note: v.note }, "Rolls posted.");
    if (res.ok) onDone(res.out.id);
    else form.setErrors({ ...res.fields, "": res.message });
  };
  if (runs.length === 0) return <p className="text-muted">No programme is running. Start one in Programmes first.</p>;
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-4">
        <FDate label="Date" required max={today} {...form.f("date")} />
        <FSelect label="Shift" required options={shiftOptions(unit)} {...form.f("shift")} />
      </div>
      <FPick label="Programme" required options={runs.map((y) => ({ value: y.x.id, label: `${y.x.number} · ${y.item?.name ?? ""}`, note: `${y.machines.length} machines` }))} value={v.runId} onChange={(runId) => form.set({ runId, lines: {} })} error={errors.runId} />
      {p && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[13.5px] text-muted">Rolls of about {fmtQu(p.x.rollKg, "kg")}. Leave a machine blank if nothing came off it.</p>
            <Button small onClick={fill}>
              One roll on each machine
            </Button>
          </div>
          <div className="max-h-[46vh] overflow-auto" tabIndex={0} role="region" aria-label="Machines on the programme">
            <table className="tbl" aria-label="Machines on the programme">
              <thead className="sticky top-0 z-[1] bg-white">
                <tr>
                  <th scope="col">Machine</th>
                  <th scope="col" className="r">Rolls</th>
                  <th scope="col" className="r">Weight, kg</th>
                </tr>
              </thead>
              <tbody>
                {p.machines.map((m) => {
                  const n = chosen.indexOf(m);
                  return (
                    <tr key={m.id}>
                      <td className="py-1.5">
                        <span className="font-medium">{m.code}</span>
                        <span className="block text-[12px] whitespace-nowrap text-muted">{m.type}</span>
                      </td>
                      <td className="py-1.5">
                        <div className="ml-auto max-w-[96px]">
                          <NumInput className="!min-h-9 text-right" aria-label={`Rolls from ${m.code}`} aria-invalid={n >= 0 && errors[`lines.${n}.rolls`] ? true : undefined} dp={0} value={v.lines[m.id]?.rolls} onChange={(x) => put(m.id, { rolls: x })} />
                        </div>
                      </td>
                      <td className="py-1.5">
                        <div className="ml-auto max-w-[120px]">
                          <NumInput className="!min-h-9 text-right" aria-label={`Weight from ${m.code}`} aria-invalid={n >= 0 && errors[`lines.${n}.kg`] ? true : undefined} scale={1000} dp={1} value={v.lines[m.id]?.kg} onChange={(x) => put(m.id, { kg: x })} />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
            <Figure label="Rolls" value={rolls} />
            <Figure label="Fabric" value={fmtQty(kg)} unit="kg" />
            <div className="col-span-2 sm:col-span-1">
              <FNum label="Waste" scale={1000} dp={1} unit="kg" {...form.f("waste")} />
            </div>
          </div>
          <section className="rounded-[20px] border border-line p-4">
            <h3 className="mb-2 text-[14px] font-medium">Yarn on the knitting floor</h3>
            <ul className="space-y-1.5">
              {yarn.map((y, n) => {
                const short = (need[n] ?? 0) > y.here;
                return (
                  <li key={y.itemId} className="flex flex-wrap items-baseline justify-between gap-x-3 text-[13.5px]">
                    <span>{y.name}</span>
                    <span className={cx("tnum", short && "font-medium text-bad-ink")}>
                      {fmtQu(y.here, "kg")} there{need[n] ? `, ${fmtQu(need[n]!, "kg")} taken` : ""}
                      {short && ", not enough"}
                    </span>
                  </li>
                );
              })}
            </ul>
            {yarn.some((y, n) => (need[n] ?? 0) > y.here) && (
              <p className="mt-2 text-[13px]">
                <MoreLink href="/knitting/yarn">Issue yarn to the floor</MoreLink> first.
              </p>
            )}
            {p.x.yarns.length > 1 && <p className="mt-2 text-[12.5px] text-muted">Taken in the programme&apos;s shares: {p.x.yarns.map((y, n) => `${yarn[n]?.name ?? ""} ${Math.round(y.shareBp / 100)}%`).join(", ")}.</p>}
          </section>
          <div className="flex items-center justify-between gap-4 rounded-[20px] bg-well px-4 py-3">
            <span>
              <span className="block font-medium">Label each roll</span>
              <span className="block text-[13px] text-muted">{v.labels ? "Each roll gets a code and waits for inspection." : `The weight goes to the grey store as one lot, ${fmtQu(kg, "kg")}, without inspection.`}</span>
            </span>
            <Toggle label="Label each roll" checked={v.labels} onChange={(labels) => form.set({ labels })} />
          </div>
        </>
      )}
      <FArea label="Note" {...form.f("note")} />
      <FormError message={errors[""] ?? errors.lines} />
      <div className="flex justify-end">
        <Button variant="dark" onClick={save}>
          Post rolls
        </Button>
      </div>
    </div>
  );
}
