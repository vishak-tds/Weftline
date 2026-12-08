"use client";

import { useState } from "react";
import { OctagonPause, Play } from "lucide-react";
import { fmtMoment } from "@/engine/dates";
import { inScope } from "@/domain/core";
import { endStop, startStop } from "@/domain/floor/commands";
import { minutesBetween } from "@/domain/production/shift";
import type { Machine } from "@/domain/schema";
import { Button, Modal, Pill } from "./kit";
import { FNum, FSelect, FText, useForm } from "./fields";
import { FormError } from "./parts";
import { useCan, useMe, useNow, useQuery, useRun } from "./provider";

/** "4 h 20 min", or "2 d 3 h" when it is long. */
export const spanText = (m: number): string => (m < 60 ? `${Math.max(0, m)} min` : m < 1440 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${Math.floor(m / 1440)} d ${Math.floor((m % 1440) / 60)} h`);

export function useReasons(machine?: Machine) {
  return useQuery((r) => (machine ? r.by("stopReasons", "dept", machine.dept).filter((x) => x.active).map((x) => ({ value: x.id, label: x.name, note: x.group })) : []), [machine?.dept]);
}
/** Whether a machine stands, with the button that changes it. */
export function StopPanel({ machine }: { machine: Machine }) {
  const can = useCan();
  const { user } = useMe();
  const now = useNow();
  const [open, setOpen] = useState(false);
  const x = useQuery(
    (r) => {
      const stop = r.by("stops", "machine", machine.id).find((s) => !s.to);
      const b = r.get("breakdowns", stop?.breakdownId ?? "");
      return { stop, reason: r.get("stopReasons", stop?.reasonId ?? "")?.name ?? "", breakdown: b && b.status !== "closed" ? b : undefined };
    },
    [machine.id],
  );
  const may = can("floor", "create") && inScope(user, machine.unitId);
  const { stop } = x;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-[20px] bg-well px-4 py-3">
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-2">
          <Pill tone={stop ? "bad" : machine.status === "maintenance" ? "warn" : machine.status === "stopped" ? "bad" : "good"}>{stop ? "Standing" : machine.status === "maintenance" ? "Maintenance" : machine.status === "stopped" ? "Stopped" : "Running"}</Pill>
          {stop && <span className="font-medium">{x.reason}</span>}
        </p>
        {stop && (
          <p className="mt-1 text-[13px] text-muted">
            Since {fmtMoment(stop.from)}, {spanText(minutesBetween(stop.from, now))}
            {x.breakdown && `. Breakdown ${x.breakdown.number} is open`}
          </p>
        )}
      </div>
      {may && !x.breakdown && (
        <Button small variant={stop ? "dark" : "line"} onClick={() => setOpen(true)}>
          {stop ? <Play size={15} aria-hidden /> : <OctagonPause size={15} aria-hidden />}
          {stop ? "Running again" : "Stop machine"}
        </Button>
      )}
      <Modal open={open} onClose={() => setOpen(false)} title={stop ? `${machine.code} running again` : `Stop ${machine.code}`}>
        {open && (stop ? <EndForm id={stop.id} minutes={minutesBetween(stop.from, now)} onDone={() => setOpen(false)} /> : <StartForm machine={machine} now={now} onDone={() => setOpen(false)} />)}
      </Modal>
    </div>
  );
}
export function StartForm({ machine, now, onDone }: { machine: Machine; now: string; onDone: () => void }) {
  const run = useRun();
  const reasons = useReasons(machine);
  const form = useForm({ reasonId: "", from: now, note: "" });
  const save = () => {
    const res = run(startStop, { machineId: machine.id, ...form.v }, `${machine.code} marked as stopped.`);
    if (res.ok) onDone();
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <div className="space-y-4">
      <FSelect label="Reason" required empty="Choose a reason" options={reasons} {...form.f("reasonId")} />
      <FText label="Note" {...form.f("note")} />
      <p className="text-[13px] text-muted">From {fmtMoment(now)}.</p>
      <FormError message={form.errors[""]} />
      <div className="flex justify-end gap-2">
        <Button onClick={onDone}>Cancel</Button>
        <Button variant="dark" onClick={save}>
          Stop machine
        </Button>
      </div>
    </div>
  );
}
export function EndForm({ id, minutes, onDone }: { id: string; minutes: number; onDone: () => void }) {
  const run = useRun();
  const form = useForm({ minutes: Math.max(1, minutes) as number | undefined });
  const save = () => {
    const res = run(endStop, { id, minutes: form.v.minutes ?? 0 }, "The machine is running again.");
    if (res.ok) onDone();
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <div className="space-y-4">
      <FNum label="Minutes it stood" required unit="min" {...form.f("minutes")} />
      <FormError message={form.errors[""]} />
      <div className="flex justify-end gap-2">
        <Button onClick={onDone}>Cancel</Button>
        <Button variant="dark" onClick={save}>
          Running again
        </Button>
      </div>
    </div>
  );
}
