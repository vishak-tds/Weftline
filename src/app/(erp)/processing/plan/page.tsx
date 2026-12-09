"use client";

import { useState } from "react";
import Link from "next/link";
import { addDays, fmtDayShort, fmtMoment, fmtWeekday, shiftMoment, type Day } from "@/engine/dates";
import { fmtQu } from "@/engine/num";
import { moveBatchPlan } from "@/domain/processing/commands";
import { BATCH_STATUS, machinePlan, type PlanBar } from "@/domain/processing/queries";
import type { Machine, Unit } from "@/domain/schema";
import { Button, Card, CardHead, Modal, cx } from "@/ui/kit";
import { FigureTable, useTableView } from "@/ui/charts";
import { FMoment, FNum, FPick, useForm } from "@/ui/fields";
import { DayStep, NoUnit, useUnit } from "@/ui/make";
import { AreaPage } from "@/ui/page";
import { FormError, Swatch } from "@/ui/parts";
import { useCan, useMe, useNow, useQuery, useRun } from "@/ui/provider";

const DAYS = 4;
const HOURS = DAYS * 24;

export default function PlanPage() {
  const u = useUnit("processing");
  return (
    <AreaPage area="processing" title="Machine plan" sub="What each dyeing range, jigger, jet and printer holds over four days. Batches already run show their real start; planned ones can be moved." access={{ module: "processing" }}>
      {u ? <Plan unit={u.unit} mine={u.mine} /> : <NoUnit dept="processing" />}
    </AreaPage>
  );
}

const hoursBetween = (a: string, b: string) => (Date.parse(`${b}:00Z`) - Date.parse(`${a}:00Z`)) / 3_600_000;

function Plan({ unit, mine }: { unit: Unit; mine: boolean }) {
  const { today } = useMe();
  const now = useNow();
  const can = useCan();
  const table = useTableView("proc-plan");
  const [day, setDay] = useState<Day>(addDays(today, -1));
  const [moving, setMoving] = useState<PlanBar>();
  const from = `${day}T00:00`;
  const to = `${addDays(day, DAYS)}T00:00`;
  const x = useQuery(
    (r) => {
      const machines = r
        .by("machines", "unit", unit.id)
        .filter((m) => m.active && (m.type === "Dyeing" || m.type === "Printing"))
        .sort((a, b) => (a.type === b.type ? (a.code < b.code ? -1 : 1) : a.type < b.type ? -1 : 1));
      const plan = machinePlan(r, unit.id, from, to);
      return {
        machines,
        plan,
        shades: new Map(r.all("shades").map((s) => [s.id, s])),
        items: new Map(r.all("items").map((i) => [i.id, i])),
      };
    },
    [unit.id, from, to],
  );
  const nowAt = hoursBetween(from, now);
  const rows = x.machines.flatMap((m) => (x.plan.get(m.id) ?? []).map((bar) => ({ m, bar })));
  const may = mine && can("processing", "edit");
  return (
    <div className="space-y-5">
      <Card>
        <CardHead
          title="Dyeing and printing machines"
          sub={`${fmtDayShort(day)} to ${fmtDayShort(addDays(day, DAYS - 1))}. ${may ? "Choose a planned batch to move it." : ""}`}
          action={
            <div className="flex items-center gap-2">
              <DayStep day={day} onDay={setDay} max={addDays(today, 10)} />
              {table.toggle}
            </div>
          }
        />
        {table.asTable ? (
          <FigureTable
            label="Machine plan"
            head={["Machine", "Batch", "Starts", "Hours", "Status"]}
            rows={rows.map(({ m, bar }) => [m.code, bar.batch.number, fmtMoment(bar.from), String(bar.hours), BATCH_STATUS[bar.batch.status]])}
          />
        ) : (
          <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Machine plan, scrolls sideways">
            <div className="min-w-[880px]">
              <div className="ml-[132px] grid border-b border-line pb-1.5 text-[12.5px] text-muted" style={{ gridTemplateColumns: `repeat(${DAYS}, 1fr)` }}>
                {Array.from({ length: DAYS }, (_, n) => addDays(day, n)).map((d) => (
                  <span key={d} className={cx("border-l border-line pl-1.5", d === today && "font-medium text-ink")}>
                    {fmtWeekday(d)} {fmtDayShort(d)}
                  </span>
                ))}
              </div>
              <ul>
                {x.machines.map((m) => (
                  <MachineRow key={m.id} m={m} bars={x.plan.get(m.id) ?? []} from={from} nowAt={nowAt} shades={x.shades} uomOf={(id) => x.items.get(id)?.uom ?? "m"} onMove={may ? setMoving : undefined} />
                ))}
              </ul>
              <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-[12.5px] text-muted">
                <span className="inline-flex items-center gap-1.5"><i className="inline-block h-3 w-6 rounded bg-deep" /> On the floor</span>
                <span className="inline-flex items-center gap-1.5"><i className="inline-block h-3 w-6 rounded border border-deep bg-[repeating-linear-gradient(135deg,transparent_0_4px,color-mix(in_oklab,var(--deep)_22%,transparent)_4px_6px)]" /> Planned</span>
                <span className="inline-flex items-center gap-1.5"><i className="inline-block h-3 w-6 rounded bg-line-2" /> Finished</span>
                <span className="inline-flex items-center gap-1.5"><i className="inline-block h-3 w-[2px] bg-bad" /> Now</span>
              </div>
            </div>
          </div>
        )}
      </Card>
      <Modal open={!!moving} onClose={() => setMoving(undefined)} title={moving ? `Move batch ${moving.batch.number}` : ""}>
        {moving && <Move bar={moving} machines={x.machines} onDone={() => setMoving(undefined)} />}
      </Modal>
    </div>
  );
}

function MachineRow({ m, bars, from, nowAt, shades, uomOf, onMove }: { m: Machine; bars: PlanBar[]; from: string; nowAt: number; shades: Map<string, { hex: string; name: string }>; uomOf: (itemId: string) => string; onMove?: (b: PlanBar) => void }) {
  return (
    <li className="flex items-stretch border-b border-line">
      <div className="w-[132px] flex-none py-2.5 pr-2">
        <span className="block text-[13.5px] font-medium">{m.code}</span>
        <span className="block truncate text-[12px] text-muted">{m.status === "running" ? m.capacity : "Maintenance"}</span>
      </div>
      <div className="relative h-[52px] flex-1" style={{ backgroundImage: `repeating-linear-gradient(90deg, var(--color-line) 0 1px, transparent 1px calc(100% / ${DAYS}))` }}>
        {m.status !== "running" && <span className="absolute inset-y-2 left-1 right-1 grid place-items-center rounded-lg bg-well text-[12.5px] text-muted">In maintenance</span>}
        {bars.map((bar) => {
          const start = Math.max(0, hoursBetween(from, bar.from));
          const end = Math.min(HOURS, hoursBetween(from, bar.from) + bar.hours);
          if (end <= 0 || start >= HOURS) return null;
          const s = shades.get(bar.batch.shadeId);
          const st = bar.batch.status;
          const label = `${bar.batch.number}, ${s?.name ?? "bleached"}, ${fmtMoment(bar.from)} for ${bar.hours} hours, ${BATCH_STATUS[st].toLowerCase()}, ${fmtQu(bar.batch.qty, uomOf(bar.batch.greyId))}`;
          const cls = cx(
            "absolute inset-y-2 flex min-w-0 items-center gap-1.5 overflow-hidden rounded-lg px-2 text-left text-[12px] font-medium",
            st === "running" && "bg-deep text-white",
            st === "planned" && "border border-deep bg-[repeating-linear-gradient(135deg,var(--color-card)_0_4px,color-mix(in_oklab,var(--deep)_14%,var(--color-card))_4px_6px)] text-ink",
            st === "done" && "bg-line-2 text-ink",
          );
          const style = { left: `calc(${(start / HOURS) * 100}% + 1px)`, width: `calc(${((end - start) / HOURS) * 100}% - 2px)` };
          const body = (
            <>
              <Swatch hex={s?.hex ?? "#ffffff"} size={10} />
              <span className="truncate">{bar.batch.number}</span>
            </>
          );
          return st === "planned" && onMove ? (
            <button key={bar.batch.id} type="button" className={cls} style={style} title={label} aria-label={`${label}. Move`} onClick={() => onMove(bar)}>
              {body}
            </button>
          ) : (
            <Link key={bar.batch.id} href={`/processing/batches?id=${bar.batch.id}`} className={cls} style={style} title={label} aria-label={label}>
              {body}
            </Link>
          );
        })}
        {nowAt > 0 && nowAt < HOURS && <span className="pointer-events-none absolute inset-y-0 w-[2px] bg-bad" style={{ left: `${(nowAt / HOURS) * 100}%` }} aria-hidden />}
      </div>
    </li>
  );
}

function Move({ bar, machines, onDone }: { bar: PlanBar; machines: Machine[]; onDone: () => void }) {
  const run = useRun();
  const form = useForm({ machineId: bar.batch.machineId, planStart: bar.batch.planStart, planHours: bar.batch.planHours as number | undefined });
  const save = () => {
    const res = run(moveBatchPlan, { id: bar.batch.id, machineId: form.v.machineId, planStart: form.v.planStart, planHours: form.v.planHours ?? 0 }, `Batch ${bar.batch.number} moved.`);
    if (res.ok) onDone();
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <div className="space-y-4">
      <FPick label="Machine" required options={machines.map((m) => ({ value: m.id, label: `${m.code} · ${m.name}`, note: m.status === "running" ? m.capacity : "In maintenance" }))} {...form.f("machineId")} />
      <div className="grid grid-cols-2 gap-3">
        <FMoment label="Starts" required {...form.f("planStart")} />
        <FNum label="Hours" required dp={0} unit="h" {...form.f("planHours")} />
      </div>
      <p className="text-[13px] text-muted">Ends {fmtMoment(shiftMoment(form.v.planStart, (form.v.planHours ?? 0) * 60))}.</p>
      <FormError message={form.errors[""]} />
      <div className="flex justify-end gap-2">
        <Button onClick={onDone}>Keep it</Button>
        <Button variant="dark" onClick={save}>
          Move batch
        </Button>
      </div>
    </div>
  );
}
