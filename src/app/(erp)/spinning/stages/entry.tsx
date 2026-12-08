"use client";

import { useMemo } from "react";
import type { Day } from "@/engine/dates";
import { fmtQty, type Milli } from "@/engine/num";
import { postSpinShift } from "@/domain/spinning/commands";
import { Button } from "@/ui/kit";
import { FDate, FSelect, useForm } from "@/ui/fields";
import { NumInput } from "@/ui/form";
import { Figure, shiftOptions, useShiftNow } from "@/ui/make";
import { FormError } from "@/ui/parts";
import { useMe, useQuery, useRun } from "@/ui/provider";
import type { Machine, Unit } from "@/domain/schema";

/** Only frames and autoconers work on one yarn lot at a time, and only frames have ends that break. */
export const hasLot = (code: string) => code === "RING" || code === "CONE";
export const hasBreaks = (code: string) => code === "RING" || code === "SPEED" || code === "CONE";

interface Row {
  kg?: Milli;
  effBp?: number;
  doffs?: number;
  breaks?: number;
  spinLotId: string;
}
/** What each machine of one stage delivered in a shift. */
export function StageEntry({ unit, day, shift, stage, processId, machines, onDone }: { unit: Unit; day: Day; shift: string; stage: string; processId: string; machines: Machine[]; onDone: () => void }) {
  const run = useRun();
  const { today } = useMe();
  const now = useShiftNow(unit);
  const x = useQuery((r) => {
    const mine = r.all("spinShifts").filter((s) => s.unitId === unit.id && s.processId === processId);
    const was = mine.find((s) => s.date === day && s.shift === shift);
    // The lots of the last shift entered are carried over, because a frame keeps its lot for weeks.
    const lastRow = [...mine].sort((a, b) => (a.date === b.date ? (a.shift < b.shift ? -1 : 1) : a.date < b.date ? -1 : 1)).at(-1);
    return { was, lastRow, lots: r.all("spinLots").filter((l) => l.unitId === unit.id && l.status === "running").map((l) => ({ value: l.id, label: l.code })) };
  }, [unit.id, processId, day, shift]);
  const start = useMemo(
    () =>
      Object.fromEntries(
        machines.map((m) => {
          const l = x.was?.lines.find((k) => k.machineId === m.id);
          return [m.id, l ? { kg: l.kg, effBp: l.effBp, doffs: l.doffs, breaks: l.breaks, spinLotId: l.spinLotId } : { spinLotId: x.lastRow?.lines.find((k) => k.machineId === m.id)?.spinLotId ?? "" }];
        }),
      ) as Record<string, Row>,
    [machines, x],
  );
  const form = useForm({ date: day <= now.date ? day : today, shift, rows: start });
  const { v } = form;
  const set = (id: string, p: Partial<Row>) => form.set({ rows: { ...v.rows, [id]: { ...v.rows[id]!, ...p } } });
  const lines = machines.filter((m) => (v.rows[m.id]?.kg ?? 0) > 0);
  const kg = lines.reduce((a, m) => a + (v.rows[m.id]!.kg ?? 0), 0);
  const save = () => {
    const res = run(postSpinShift, { date: v.date, shift: v.shift, unitId: unit.id, processId, lines: lines.map((m) => ({ machineId: m.id, spinLotId: v.rows[m.id]!.spinLotId, kg: v.rows[m.id]!.kg ?? 0, effBp: v.rows[m.id]!.effBp ?? 0, doffs: v.rows[m.id]!.doffs ?? 0, breaks: v.rows[m.id]!.breaks ?? 0 })) }, "Shift entry saved.");
    if (res.ok) onDone();
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-4">
        <FDate label="Date" required max={today} {...form.f("date")} />
        <FSelect label="Shift" required options={shiftOptions(unit)} {...form.f("shift")} />
      </div>
      <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Machines">
        <table className="tbl" aria-label="Machines">
          <thead>
            <tr>
              <th scope="col">Machine</th>
              {hasLot(stage) && <th scope="col">Lot</th>}
              <th scope="col" className="r">Output, kg</th>
              <th scope="col" className="r">Efficiency, %</th>
              <th scope="col" className="r">Doffs</th>
              {hasBreaks(stage) && <th scope="col" className="r">Breaks</th>}
            </tr>
          </thead>
          <tbody>
            {machines.map((m) => {
              const row = v.rows[m.id]!;
              return (
                <tr key={m.id}>
                  <td className="py-1.5 font-medium">{m.code}</td>
                  {hasLot(stage) && (
                    <td className="py-1.5">
                      <select className="input !min-h-9 min-w-[130px]" aria-label={`Lot on ${m.code}`} value={row.spinLotId} onChange={(e) => set(m.id, { spinLotId: e.target.value })}>
                        <option value="">No lot</option>
                        {x.lots.map((l) => (
                          <option key={l.value} value={l.value}>
                            {l.label}
                          </option>
                        ))}
                      </select>
                    </td>
                  )}
                  <td className="py-1.5">
                    <NumInput className="!min-h-9 min-w-[96px]" aria-label={`Output of ${m.code}`} value={row.kg} scale={1000} dp={1} onChange={(n) => set(m.id, { kg: n })} />
                  </td>
                  <td className="py-1.5">
                    <NumInput className="!min-h-9 min-w-[82px]" aria-label={`Efficiency of ${m.code}`} value={row.effBp} scale={100} dp={1} onChange={(n) => set(m.id, { effBp: n })} />
                  </td>
                  <td className="py-1.5">
                    <NumInput className="!min-h-9 min-w-[64px]" aria-label={`Doffs of ${m.code}`} value={row.doffs} onChange={(n) => set(m.id, { doffs: n })} />
                  </td>
                  {hasBreaks(stage) && (
                    <td className="py-1.5">
                      <NumInput className="!min-h-9 min-w-[72px]" aria-label={`Breaks on ${m.code}`} value={row.breaks} onChange={(n) => set(m.id, { breaks: n })} />
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="grid grid-cols-2 gap-2.5">
        <Figure label="Machines" value={lines.length} unit={`of ${machines.length}`} />
        <Figure label="Output" value={fmtQty(kg)} unit="kg" />
      </div>
      <FormError message={form.errors[""]} />
      <div className="flex justify-end gap-2">
        <Button onClick={onDone}>Cancel</Button>
        <Button variant="dark" onClick={save}>
          Save shift
        </Button>
      </div>
    </div>
  );
}
