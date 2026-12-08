"use client";

import { Boxes, Gauge, Percent, Spool, Zap } from "lucide-react";
import { addDays, fmtDay, fmtDayShort } from "@/engine/dates";
import { fmtPct, fmtQty, fmtQu, ratioBp } from "@/engine/num";
import { EFF_FLOOR, deptDay, lastFullDay } from "@/domain/daily";
import { openStops } from "@/domain/production/queries";
import { minutesBetween } from "@/domain/production/shift";
import { frameRows, lastFrameDay, lotRows, mixStates, realisation, stageDay, unitsPerKg } from "@/domain/spinning/queries";
import { HBars, TickBar } from "@/ui/charts";
import { Card, CardHead, Empty, Pill, RoundLink } from "@/ui/kit";
import { MoreLink, NoUnit, useUnit } from "@/ui/make";
import { AreaPage } from "@/ui/page";
import { Lines } from "@/ui/parts";
import { useMe, useNow, useQuery } from "@/ui/provider";
import { Stat } from "@/ui/stats";
import { Status } from "@/ui/status";
import { spanText } from "@/ui/stops";
import { toneAbove } from "@/ui/tone";
import type { Unit } from "@/domain/schema";

export default function SpinningPage() {
  const u = useUnit("spinning");
  return (
    <AreaPage area="spinning" title="Spinning floor" sub="From the bale to the packed cone." access={{ module: "spinning" }}>
      {u ? <Floor unit={u.unit} /> : <NoUnit dept="spinning" />}
    </AreaPage>
  );
}
function Floor({ unit }: { unit: Unit }) {
  const { today, tenant } = useMe();
  const now = useNow();
  const x = useQuery(
    (r) => {
      const day = lastFullDay(r, "spinning", addDays(today, -1));
      const frameDay = lastFrameDay(r, unit.id, addDays(today, -1));
      const from = addDays(today, -7);
      const mixes = mixStates(r, unit.id, today);
      const real = realisation(r, from, addDays(today, -1));
      const packed = mixes.map((m) => ({ m, y: realisation(r, from, addDays(today, -1), m.mix.id) }));
      const base = packed.reduce((a, p) => a + p.y.packed, 0);
      const power = unitsPerKg(r, addDays(today, -14), addDays(today, -1));
      return {
        day,
        frameDay,
        d: deptDay(r, "spinning", day),
        real,
        std: base ? Math.round(packed.reduce((a, p) => a + p.y.packed * Number(p.m.mix.attrs.realisation ?? 75) * 100, 0) / base) : 0,
        mixes,
        power,
        stages: stageDay(r, frameDay),
        frames: frameRows(r, unit.id, frameDay),
        lots: lotRows(r, tenant.id).filter((l) => l.lot.status === "running" && l.lot.unitId === unit.id).map((l) => ({ ...l, yarn: r.get("items", l.lot.itemId)?.name ?? "" })),
        stops: openStops(r, "spinning").map((s) => ({ s, machine: r.get("machines", s.machineId)?.code ?? "", reason: r.get("stopReasons", s.reasonId)?.name ?? "" })),
      };
    },
    [today, tenant.id, unit.id],
  );
  const perDay = x.mixes.reduce((a, m) => a + m.perDay, 0);
  const wip = x.mixes.reduce((a, m) => a + m.wip, 0);
  const days = perDay ? wip / perDay : 0;
  const power = x.power.at(-1)?.v ?? 0;
  const powerAvg = x.power.length ? Math.round(x.power.reduce((a, p) => a + p.v, 0) / x.power.length) : 0;
  const worst = [...x.frames].filter((f) => f.shifts > 0).sort((a, b) => b.breaks - a.breaks).slice(0, 6);
  const top = Math.max(1, ...x.stages.map((s) => s.kg));
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 2xl:grid-cols-4">
        <Stat icon={<Spool />} title={`Yarn on ${fmtDayShort(x.day)}`} href="/daily?dept=spinning" hrefLabel="Daily reports" value={fmtQty(x.d.qty)} unit="kg" tone={toneAbove(ratioBp(x.d.qty, x.d.target), 10_000, 300)}>
          <TickBar value={x.d.qty} max={x.d.target * 1.15} goal={x.d.target} left={`${fmtPct(ratioBp(x.d.qty, x.d.target))} of target`} right={`Target ${fmtQty(x.d.target)} kg`} label={`${fmtQty(x.d.qty)} of ${fmtQty(x.d.target)} kg`} />
        </Stat>
        <Stat icon={<Percent />} title="Realisation, 7 days" href="/spinning/waste" hrefLabel="Waste and realisation" value={fmtPct(x.real.realisationBp)} tone={toneAbove(x.real.realisationBp, x.std - 40, 100)}>
          <TickBar value={x.real.realisationBp} max={10_000} goal={x.std} left="Yarn from the fibre used" right={`Standard ${fmtPct(x.std)}`} label={`${fmtPct(x.real.realisationBp)} against ${fmtPct(x.std)}`} />
        </Stat>
        <Stat icon={<Zap />} title="Power per kg" value={(power / 100).toFixed(2)} unit="kWh" tone={power <= powerAvg * 1.02 ? "good" : power <= powerAvg * 1.06 ? "warn" : "bad"}>
          <TickBar value={power} max={Math.max(power, powerAvg) * 1.2} goal={powerAvg} left="Yesterday, all machines" right={`14-day average ${(powerAvg / 100).toFixed(2)}`} label={`${(power / 100).toFixed(2)} against ${(powerAvg / 100).toFixed(2)} kWh per kg`} />
        </Stat>
        <Stat icon={<Boxes />} title="Fibre in process" href="/spinning/laydown" hrefLabel="Laydown planner" value={days.toFixed(1)} unit="days" note={fmtQu(wip, "kg")} tone={days >= 1.2 ? "good" : days >= 0.8 ? "warn" : "bad"}>
          <TickBar value={days} max={3} goal={1.2} left="At the last week's use" right="Lay down below 1.2 days" label={`${days.toFixed(1)} days of fibre`} />
        </Stat>
      </div>
      <Card>
        <CardHead title={`Stages on ${fmtDay(x.frameDay)}`} sub="Weight delivered by each process, all shifts. Efficiency is the average of its machines." action={<RoundLink href="/spinning/stages" label="Process stages" />} />
        <ol className="grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-4 2xl:grid-cols-8">
          {x.stages.map((s, n) => (
            <li key={s.code} className="min-w-0">
              <p className="truncate text-[13px] text-muted">
                {n + 1}. {s.name}
              </p>
              <p className="num tnum text-[22px] leading-tight">{s.kg ? fmtQty(s.kg) : "–"}</p>
              <span className="mt-1.5 block h-2 rounded-full bg-line" aria-hidden>
                <span className="block h-2 rounded-full bg-deep" style={{ width: `${(s.kg / top) * 100}%` }} />
              </span>
              <p className="mt-1.5 text-[12.5px] text-muted">{s.machines ? `${s.machines} ${s.machines === 1 ? "machine" : "machines"}, ${fmtPct(s.effBp, 0)}` : "Not entered"}</p>
            </li>
          ))}
        </ol>
      </Card>
      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[1.25fr_1fr]">
        <Card>
          <CardHead title="Mixings" sub="Fibre on the floor and how long it lasts." action={<MoreLink href="/spinning/laydown">Plan a laydown</MoreLink>} />
          <Lines
            label="Mixings"
            head={["Mixing", "In process", "Used a day", "Lasts", "Last laydown"]}
            right={[1, 2, 3]}
            rows={x.mixes
              .filter((m) => m.wip > 0 || m.perDay > 0)
              .map((m) => ({
                key: m.mix.id,
                note: m.mix.code,
                cells: [m.mix.name, fmtQu(m.wip, "kg"), m.perDay ? fmtQu(m.perDay, "kg") : "–", m.perDay ? <Pill key="d" tone={m.days >= 1.2 ? "good" : m.days >= 0.8 ? "warn" : "bad"}>{m.days.toFixed(1)} days</Pill> : "–", m.lastLaydown ? `${fmtDayShort(m.lastLaydown.date)}, ${m.lastLaydown.bales} bales` : "None"],
              }))}
          />
        </Card>
        <Card>
          <CardHead icon={<Gauge />} title="Frames with most end breaks" sub={`Breaks for 1,000 spindle hours, ${fmtDay(x.frameDay)}.`} action={<RoundLink href="/spinning/frames" label="Ring frames" />} />
          {worst.length ? <HBars label="End breaks by frame" rows={worst.map((f) => ({ key: f.machine.id, name: `${f.machine.code}${f.lot ? `, lot ${f.lot.code}` : ""}`, value: f.breaks, text: (f.breaks / 10).toFixed(1), note: fmtPct(f.effBp, 0), href: `/spinning/frames?id=${f.machine.id}` }))} /> : <Empty title="No shift entered yet" />}
        </Card>
      </div>
      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[1.25fr_1fr]">
        <Card>
          <CardHead title="Yarn lots running" action={<RoundLink href="/spinning/lots" label="Yarn lots" />} />
          <Lines label="Yarn lots running" head={["Lot", "Yarn", "Packed", "Last test"]} right={[2]} rows={x.lots.map((l) => ({ key: l.lot.id, note: `since ${fmtDayShort(l.lot.date)}`, cells: [l.lot.code, l.yarn, fmtQu(l.packed, "kg"), l.test ? <Status key="t" of="lab" value={l.test.result} /> : "Not tested"] }))} />
        </Card>
        <Card>
          <CardHead title="Machines standing" action={<MoreLink href="/make/stops">All stoppages</MoreLink>} />
          {x.stops.length === 0 ? (
            <p className="text-muted">No stoppage is open. Efficiency floor {fmtPct(EFF_FLOOR.spinning, 0)}.</p>
          ) : (
            <ul className="divide-y divide-line">
              {x.stops.map(({ s, machine, reason }) => (
                <li key={s.id} className="flex items-baseline justify-between gap-3 py-2.5">
                  <span>
                    <span className="font-medium">{machine}</span> <span className="text-muted">{reason}</span>
                  </span>
                  <span className="tnum flex-none text-[13px] text-muted">{spanText(minutesBetween(s.from, now))}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
