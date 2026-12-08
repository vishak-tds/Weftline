"use client";

import { useState } from "react";
import { Pencil, Plus } from "lucide-react";
import { fmtDay, type Day } from "@/engine/dates";
import { fmtInt, fmtPct, fmtQty, fmtQu } from "@/engine/num";
import { SPIN_STAGES } from "@/domain/spinning/calc";
import { stageDay } from "@/domain/spinning/queries";
import { Button, Card, CardHead, Drawer, Empty, Pill, cx } from "@/ui/kit";
import { DayStep, NoUnit, useUnit } from "@/ui/make";
import { AreaPage } from "@/ui/page";
import { Lines, useParam } from "@/ui/parts";
import { useCan, useMe, useQuery } from "@/ui/provider";
import type { Machine, SpinShift, Unit } from "@/domain/schema";
import { StageEntry, hasBreaks, hasLot } from "./entry";

export default function StagesPage() {
  const u = useUnit("spinning");
  return (
    <AreaPage area="spinning" title="Process stages" sub="What each machine delivered in a shift, from blowroom to autoconer." access={{ module: "spinning" }}>
      {u ? <Stages unit={u.unit} mine={u.mine} /> : <NoUnit dept="spinning" />}
    </AreaPage>
  );
}
function Stages({ unit, mine }: { unit: Unit; mine: boolean }) {
  const { today } = useMe();
  const can = useCan();
  const [picked, setDay] = useState<Day>();
  const [code, setCode] = useParam("stage");
  const [entry, setEntry] = useState<{ shift: string } | undefined>();
  const last = useQuery((r) => {
    const days = r.all("spinShifts").filter((x) => x.unitId === unit.id).map((x) => x.date);
    return days.reduce((a, b) => (a > b ? a : b), "");
  }, [unit.id]);
  const day = picked ?? (last || today);
  const x = useQuery((r) => {
    const all = stageDay(r, day);
    const at = all.find((s) => s.code === code) ?? all.find((s) => s.code === "RING")!;
    const shifts = r.by("spinShifts", "date", day).filter((s) => s.processId === at.processId && s.unitId === unit.id);
    return {
      all,
      at,
      shifts,
      machines: r.by("machines", "unit", unit.id).filter((m) => m.active && m.type === SPIN_STAGES.find((s) => s.code === at.code)!.type),
      lot: (id: string) => r.get("spinLots", id)?.code ?? "",
    };
  }, [day, code, unit.id]);
  const top = Math.max(1, ...x.all.map((s) => s.kg));
  const write = can("spinning", "create") && mine;
  const ran = x.machines.filter((m) => x.shifts.some((s) => s.lines.some((l) => l.machineId === m.id)));
  const of = (s: SpinShift | undefined, m: Machine) => s?.lines.find((l) => l.machineId === m.id);
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <DayStep day={day} onDay={setDay} max={today} />
        {write && (
          <div className="flex flex-wrap gap-2">
            {unit.shifts.map((s) => {
              const done = x.shifts.some((k) => k.shift === s);
              return (
                <Button key={s} variant={done ? "line" : "tint"} onClick={() => setEntry({ shift: s })}>
                  {done ? <Pencil size={15} aria-hidden /> : <Plus size={15} aria-hidden />}
                  {done ? `Change shift ${s}` : `Enter shift ${s}`}
                </Button>
              );
            })}
          </div>
        )}
      </div>
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 2xl:grid-cols-8" role="group" aria-label="Process">
        {x.all.map((s, n) => (
          <button key={s.code} type="button" aria-current={s.code === x.at.code ? "true" : undefined} onClick={() => setCode(s.code)} className={cx("min-w-0 rounded-[20px] border px-4 py-3 text-left", s.code === x.at.code ? "border-deep bg-white shadow-card" : "border-line bg-white/60 hover:border-mid")}>
            <span className="block truncate text-[13px] text-muted">
              {n + 1}. {s.name}
            </span>
            <span className="num tnum block text-[22px] leading-tight">{s.kg ? fmtQty(s.kg) : "–"}</span>
            <span className="mt-1.5 block h-1.5 rounded-full bg-line" aria-hidden>
              <span className="block h-1.5 rounded-full bg-deep" style={{ width: `${(s.kg / top) * 100}%` }} />
            </span>
            <span className="mt-1.5 block text-[12.5px] text-muted">{s.shifts ? `${s.shifts} of ${unit.shifts.length} shifts` : "Not entered"}</span>
          </button>
        ))}
      </div>
      <Card>
        <CardHead title={`${x.at.name} on ${fmtDay(day)}`} sub={x.at.machines ? `${x.at.machines} machines gave ${fmtQu(x.at.kg, "kg")} at ${fmtPct(x.at.effBp)}.` : undefined} />
        {ran.length === 0 ? (
          <Empty title="Nothing entered for this day" />
        ) : (
          <Lines
            label={`${x.at.name} by machine`}
            head={["Machine", ...(hasLot(x.at.code) ? ["Lot"] : []), ...unit.shifts.map((s) => `Shift ${s}, kg`), "Day, kg", "Efficiency", "Doffs", ...(hasBreaks(x.at.code) ? ["Breaks"] : [])]}
            right={Array.from({ length: 12 }, (_, n) => n).filter((n) => n > (hasLot(x.at.code) ? 1 : 0))}
            rows={ran.map((m) => {
              const ls = x.shifts.flatMap((s) => of(s, m) ?? []);
              const eff = ls.length ? Math.round(ls.reduce((a, l) => a + l.effBp, 0) / ls.length) : 0;
              return {
                key: m.id,
                cells: [
                  m.code,
                  ...(hasLot(x.at.code) ? [x.lot(ls.at(-1)?.spinLotId ?? "") || "–"] : []),
                  ...unit.shifts.map((s) => {
                    const l = of(x.shifts.find((k) => k.shift === s), m);
                    return l ? fmtQty(l.kg, 1) : "–";
                  }),
                  fmtQty(ls.reduce((a, l) => a + l.kg, 0), 1),
                  <Pill key="e" tone={eff >= 8500 ? "good" : eff >= 7800 ? "warn" : "bad"}>
                    {fmtPct(eff)}
                  </Pill>,
                  fmtInt(ls.reduce((a, l) => a + l.doffs, 0)),
                  ...(hasBreaks(x.at.code) ? [fmtInt(ls.reduce((a, l) => a + l.breaks, 0))] : []),
                ],
              };
            })}
            foot={["Total", ...(hasLot(x.at.code) ? [""] : []), ...unit.shifts.map((s) => fmtQty(x.shifts.find((k) => k.shift === s)?.lines.reduce((a, l) => a + l.kg, 0) ?? 0, 1)), fmtQty(x.at.kg, 1), fmtPct(x.at.effBp), fmtInt(x.shifts.flatMap((s) => s.lines).reduce((a, l) => a + l.doffs, 0)), ...(hasBreaks(x.at.code) ? [fmtInt(x.shifts.flatMap((s) => s.lines).reduce((a, l) => a + l.breaks, 0))] : [])]}
          />
        )}
      </Card>
      <Drawer open={!!entry} onClose={() => setEntry(undefined)} width={820} title={`${x.at.name}, shift entry`} sub="Leave out machines that did not run.">
        {entry && <StageEntry key={`${day}|${entry.shift}|${x.at.code}`} unit={unit} day={day} shift={entry.shift} stage={x.at.code} processId={x.at.processId} machines={x.machines} onDone={() => setEntry(undefined)} />}
      </Drawer>
    </div>
  );
}
