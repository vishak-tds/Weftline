"use client";

import type { Day } from "@/engine/dates";
import { HOURS, logHour } from "@/domain/garments/commands";
import type { LineRow } from "@/domain/garments/queries";
import { Button } from "@/ui/kit";
import { FNum, useForm } from "@/ui/fields";
import { FormError } from "@/ui/parts";
import { useRun } from "@/ui/provider";

/** Pieces and faults for one line in one hour. */
export function HourForm({ day, row, hour, onDone }: { day: Day; row: LineRow; hour: number; onDone: () => void }) {
  const run = useRun();
  const d = row.day;
  const form = useForm({ pcs: d?.hours[hour] as number | undefined, defects: (d?.defects[hour] ?? 0) as number | undefined, operators: (d?.operators ?? row.plan?.operators) as number | undefined });
  const save = () => {
    const res = run(logHour, { date: day, lineId: row.line.id, hour: hour, pcs: form.v.pcs ?? Number.NaN, defects: form.v.defects ?? 0, operators: form.v.operators }, `${row.line.code} ${HOURS[hour]} saved.`);
    if (res.ok) onDone();
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-3">
        <FNum label="Pieces" required dp={0} {...form.f("pcs")} />
        <FNum label="Faults" required dp={0} {...form.f("defects")} />
        <FNum label="People" dp={0} {...form.f("operators")} />
      </div>
      <p className="text-[13px] text-muted">The target this hour is {row.day?.target ?? "worked out from the style and the people"} pieces.</p>
      <FormError message={form.errors[""]} />
      <div className="flex justify-end gap-2">
        <Button onClick={onDone}>Go back</Button>
        <Button variant="dark" onClick={save}>
          Save hour
        </Button>
      </div>
    </div>
  );
}
