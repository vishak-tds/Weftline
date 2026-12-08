"use client";

import { useMemo } from "react";
import { Radio } from "lucide-react";
import type { Day } from "@/engine/dates";
import { fmtQu } from "@/engine/num";
import { metresOf } from "@/domain/weaving/calc";
import { postLoomShift } from "@/domain/weaving/commands";
import { readLoom } from "@/domain/weaving/live";
import { lastShifts, loomRow, type LoomRow } from "@/domain/weaving/queries";
import type { Unit } from "@/domain/schema";
import { Button } from "@/ui/kit";
import { FDate, FSelect, useForm } from "@/ui/fields";
import { NumInput } from "@/ui/form";
import { shiftOptions } from "@/ui/make";
import { FormError } from "@/ui/parts";
import { useMe, useQuery, useRun } from "@/ui/provider";

interface Line {
  picks?: number;
  effBp?: number;
  warp?: number;
  weft?: number;
  lost?: number;
}
/** Picks, breaks and efficiency of every loom for one shift. */
export function PicksEntry({ unit, day, shift, onDone }: { unit: Unit; day: Day; shift: string; onDone: () => void }) {
  const run = useRun();
  const { today } = useMe();
  const x = useQuery(
    (r) => {
      const was = r.by("loomShifts", "key", `${day}|${shift}`).find((s) => s.unitId === unit.id);
      const before = lastShifts(r, unit.id, today);
      const looms = r.by("machines", "unit", unit.id).filter((m) => m.active && /loom/i.test(m.type)).map((m) => loomRow(r, m, before.get(m.id)));
      return { was, looms: looms.filter((l) => l.run || was?.lines.some((k) => k.loomId === l.loom.id)) };
    },
    [unit.id, day, shift],
  );
  const start = useMemo(() => Object.fromEntries(x.looms.map((l) => [l.loom.id, x.was?.lines.find((k) => k.loomId === l.loom.id) ?? {}])) as Record<string, Line>, [x]);
  const form = useForm({ date: day, shift, rows: start });
  const { v } = form;
  const set = (id: string, p: Line) => form.set({ rows: { ...v.rows, [id]: { ...v.rows[id], ...p } } });
  // What the loom displays would show at the end of the shift. There are none in the demo, so they are worked out.
  const fill = () =>
    form.set({
      rows: Object.fromEntries(
        x.looms.map((l: LoomRow) => {
          const k = readLoom(l, 8 * 3600);
          const breaks = Math.round(((10_000 - k.effBp) / 10_000) * 480 / 2.4);
          const warpShare = l.last && l.last.warp + l.last.weft > 0 ? l.last.warp / (l.last.warp + l.last.weft) : 0.4;
          return [l.loom.id, k.picks ? { picks: k.picks, effBp: k.effBp, warp: Math.round(breaks * warpShare), weft: breaks - Math.round(breaks * warpShare), lost: 0 } : {}];
        }),
      ),
    });
  const metres = (l: LoomRow) => (l.sort && v.rows[l.loom.id]?.picks ? metresOf(l.sort, v.rows[l.loom.id]!.picks!) : 0);
  const total = x.looms.reduce((a, l) => a + metres(l), 0);
  const save = () => {
    const lines = x.looms.filter((l) => v.rows[l.loom.id]?.picks || x.was?.lines.some((k) => k.loomId === l.loom.id)).map((l) => {
      const k = v.rows[l.loom.id] ?? {};
      return { loomId: l.loom.id, runId: x.was?.lines.find((w) => w.loomId === l.loom.id)?.runId ?? "", picks: k.picks ?? 0, effBp: k.effBp ?? 0, warp: k.warp ?? 0, weft: k.weft ?? 0, lost: k.lost ?? 0 };
    });
    const res = run(postLoomShift, { date: v.date, shift: v.shift, unitId: unit.id, lines }, "Picks saved.");
    if (res.ok) onDone();
    else form.setErrors({ ...res.fields, "": res.message });
  };
  const cell = "py-1.5";
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end gap-4">
        <div className="grid min-w-[300px] flex-1 grid-cols-2 gap-4">
          <FDate label="Date" required max={today} {...form.f("date")} />
          <FSelect label="Shift" required options={shiftOptions(unit)} {...form.f("shift")} />
        </div>
        <Button onClick={fill}>
          <Radio size={15} aria-hidden /> Fill from loom displays
        </Button>
      </div>
      <p className="text-[13px] text-muted">Fill from loom displays uses simulated readings, as there are no loom sensors in the demo. Change any figure before saving.</p>
      <div className="max-h-[56vh] overflow-auto" tabIndex={0} role="region" aria-label="Looms">
        <table className="tbl" aria-label="Looms">
          <thead className="sticky top-0 z-[1] bg-white">
            <tr>
              <th scope="col">Loom</th>
              <th scope="col" className="r">Picks</th>
              <th scope="col" className="r">Efficiency, %</th>
              <th scope="col" className="r">Warp breaks</th>
              <th scope="col" className="r">Weft breaks</th>
              <th scope="col" className="r">Minutes lost</th>
              <th scope="col" className="r">Cloth</th>
            </tr>
          </thead>
          <tbody>
            {x.looms.map((l, n) => {
              const k = v.rows[l.loom.id] ?? {};
              const err = form.errors[`lines.${n}.picks`];
              return (
                <tr key={l.loom.id}>
                  <td className={cell}>
                    <span className="font-medium">{l.loom.code}</span>
                    <span className="block text-[12px] whitespace-nowrap text-muted">{l.sort?.code ?? "No beam"}</span>
                  </td>
                  <td className={cell}>
                    <NumInput className="!min-h-9 min-w-[104px]" aria-label={`Picks on ${l.loom.code}`} aria-invalid={err ? true : undefined} value={k.picks} onChange={(p) => set(l.loom.id, { picks: p })} />
                  </td>
                  <td className={cell}>
                    <NumInput className="!min-h-9 min-w-[76px]" aria-label={`Efficiency of ${l.loom.code}`} value={k.effBp} scale={100} dp={1} onChange={(p) => set(l.loom.id, { effBp: p })} />
                  </td>
                  <td className={cell}>
                    <NumInput className="!min-h-9 min-w-[64px]" aria-label={`Warp breaks on ${l.loom.code}`} value={k.warp} onChange={(p) => set(l.loom.id, { warp: p })} />
                  </td>
                  <td className={cell}>
                    <NumInput className="!min-h-9 min-w-[64px]" aria-label={`Weft breaks on ${l.loom.code}`} value={k.weft} onChange={(p) => set(l.loom.id, { weft: p })} />
                  </td>
                  <td className={cell}>
                    <NumInput className="!min-h-9 min-w-[64px]" aria-label={`Minutes lost on ${l.loom.code}`} value={k.lost} onChange={(p) => set(l.loom.id, { lost: p })} />
                  </td>
                  <td className={`${cell} r tnum whitespace-nowrap`}>{metres(l) ? fmtQu(metres(l), "m") : "–"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-[14px]">
          Cloth this shift: <span className="tnum font-medium">{fmtQu(total, "m")}</span>
        </p>
        <div className="flex gap-2">
          <Button onClick={onDone}>Cancel</Button>
          <Button variant="dark" onClick={save}>
            Save picks
          </Button>
        </div>
      </div>
      <FormError message={form.errors[""]} />
    </div>
  );
}
