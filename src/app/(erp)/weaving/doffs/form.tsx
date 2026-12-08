"use client";

import { fmtQty, fmtQu, milli, type Milli } from "@/engine/num";
import { doffLooms } from "@/domain/weaving/commands";
import { loomRows, type LoomRow } from "@/domain/weaving/queries";
import type { Unit } from "@/domain/schema";
import { Button } from "@/ui/kit";
import { FArea, FDate, FNum, FSelect, useForm } from "@/ui/fields";
import { NumInput } from "@/ui/form";
import { Figure, shiftOptions, useShiftNow } from "@/ui/make";
import { FormError } from "@/ui/parts";
import { useMe, useQuery, useRun } from "@/ui/provider";

/** A roll is usually cut at this length or more. */
const ROLL: Milli = milli(100);

interface Line {
  on: boolean;
  metres?: Milli;
  last: boolean;
}
/** Cloth cut from the looms in one shift. */
export function DoffForm({ unit, onDone }: { unit: Unit; onDone: (id: string) => void }) {
  const run = useRun();
  const { today } = useMe();
  const now = useShiftNow(unit);
  const looms = useQuery((r) => loomRows(r, unit.id, today).filter((l) => l.run && l.onLoom >= milli(1)).sort((a, b) => b.onLoom - a.onLoom), [unit.id, today]);
  const whole = (q: Milli) => Math.floor(q / 1000) * 1000;
  const form = useForm({
    date: now.date,
    shift: now.shift,
    rows: Object.fromEntries(looms.map((l) => [l.run!.id, { on: l.onLoom >= ROLL, metres: whole(l.onLoom), last: l.left <= milli(60) }])) as Record<string, Line>,
    waste: undefined as number | undefined,
    note: "",
  });
  const { v } = form;
  const set = (id: string, p: Partial<Line>) => form.set({ rows: { ...v.rows, [id]: { ...v.rows[id]!, ...p } } });
  const chosen = looms.filter((l) => v.rows[l.run!.id]?.on);
  const metres = chosen.reduce((a, l) => a + (v.rows[l.run!.id]!.metres ?? 0), 0);
  const save = () => {
    const res = run(doffLooms, { date: v.date, shift: v.shift, unitId: unit.id, lines: chosen.map((l) => ({ runId: l.run!.id, metres: v.rows[l.run!.id]!.metres ?? 0, last: v.rows[l.run!.id]!.last })), waste: v.waste ?? 0, note: v.note }, "Rolls doffed.");
    if (res.ok) onDone(res.out.id);
    else form.setErrors({ ...res.fields, "": res.message });
  };
  const all = (on: boolean) => form.set({ rows: Object.fromEntries(looms.map((l) => [l.run!.id, { ...v.rows[l.run!.id]!, on: on && l.onLoom >= ROLL }])) });
  // Each button is off when pressing it would change nothing.
  const allChosen = looms.every((l) => !!v.rows[l.run!.id]?.on === l.onLoom >= ROLL);
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-4">
        <FDate label="Date" required max={today} {...form.f("date")} />
        <FSelect label="Shift" required options={shiftOptions(unit)} {...form.f("shift")} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button small disabled={allChosen} onClick={() => all(true)}>
          Choose looms with {fmtQty(ROLL)} m or more
        </Button>
        <Button small disabled={chosen.length === 0} onClick={() => all(false)}>
          Clear
        </Button>
      </div>
      <div className="max-h-[50vh] overflow-auto" tabIndex={0} role="region" aria-label="Looms with cloth">
        <table className="tbl" aria-label="Looms with cloth">
          <thead className="sticky top-0 z-[1] bg-white">
            <tr>
              <th scope="col">Doff</th>
              <th scope="col">Loom</th>
              <th scope="col" className="r">On the loom</th>
              <th scope="col" className="r">Cut, m</th>
              <th scope="col">Beam finished</th>
            </tr>
          </thead>
          <tbody>
            {looms.map((l: LoomRow) => {
              const k = v.rows[l.run!.id]!;
              return (
                <tr key={l.run!.id}>
                  <td className="py-1.5">
                    <input type="checkbox" className="size-5 accent-[var(--deep)]" aria-label={`Doff ${l.loom.code}`} checked={k.on} onChange={(e) => set(l.run!.id, { on: e.target.checked })} />
                  </td>
                  <td className="py-1.5">
                    <span className="font-medium">{l.loom.code}</span>
                    <span className="block text-[12px] whitespace-nowrap text-muted">{l.sort?.code}</span>
                  </td>
                  <td className="r tnum py-1.5 whitespace-nowrap">{fmtQu(l.onLoom, "m")}</td>
                  <td className="py-1.5">
                    <NumInput className="!min-h-9 min-w-[96px]" aria-label={`Metres cut from ${l.loom.code}`} aria-invalid={form.errors[`lines.${chosen.indexOf(l)}.metres`] ? true : undefined} value={k.metres} scale={1000} dp={1} onChange={(m) => set(l.run!.id, { metres: m, on: true })} />
                  </td>
                  <td className="py-1.5">
                    <label className="flex items-center gap-2 text-[13px]">
                      <input type="checkbox" className="size-4 accent-[var(--deep)]" checked={k.last} onChange={(e) => set(l.run!.id, { last: e.target.checked })} />
                      <span className={l.left <= milli(60) ? "" : "text-muted"}>{fmtQu(l.left, "m")} left</span>
                    </label>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-[1fr_1fr_1fr]">
        <Figure label="Looms" value={chosen.length} />
        <Figure label="Cloth" value={fmtQty(metres)} unit="m" />
        <FNum label="Weft waste" scale={1000} dp={1} unit="kg" {...form.f("waste")} />
      </div>
      <p className="text-[13px] text-muted">Warp is taken from each beam and weft from the shed floor, in the weight the cloth holds. A finished beam is taken off the loom after this doff.</p>
      <FArea label="Note" {...form.f("note")} />
      <FormError message={form.errors[""] ?? form.errors.lines} />
      <div className="flex justify-end">
        <Button variant="dark" onClick={save}>
          Post doff
        </Button>
      </div>
    </div>
  );
}
