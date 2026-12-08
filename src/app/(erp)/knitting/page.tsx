"use client";

import { CircleDotDashed, Gauge, ScanSearch, Weight } from "lucide-react";
import { addDays, fmtDay, fmtDayShort } from "@/engine/dates";
import { fmtPct, fmtQty, fmtQu, ratioBp } from "@/engine/num";
import { EFF_FLOOR, deptDay, deptSeries, lastFullDay } from "@/domain/daily";
import { lastKnitDay, machineRows, programmeRows, yarnNeeds } from "@/domain/knitting/queries";
import { faultTotals } from "@/domain/production/inspect";
import { gradeSplit, inspectionsIn, openStops, rollsWaiting } from "@/domain/production/queries";
import { minutesBetween } from "@/domain/production/shift";
import type { Unit } from "@/domain/schema";
import { FigureTable, HBars, LineChart, SERIES, TickBar, useTableView } from "@/ui/charts";
import { Card, CardHead, Empty, Pill, RoundLink } from "@/ui/kit";
import { MoreLink, NoUnit, useUnit } from "@/ui/make";
import { AreaPage } from "@/ui/page";
import { Lines } from "@/ui/parts";
import { useMe, useNow, useQuery } from "@/ui/provider";
import { Stat } from "@/ui/stats";
import { spanText } from "@/ui/stops";
import { toneAbove } from "@/ui/tone";

export default function KnittingPage() {
  const u = useUnit("knitting");
  return (
    <AreaPage area="knitting" title="Knitting floor" sub="From the yarn on the floor to the inspected roll." access={{ module: "knitting" }}>
      {u ? <Floor unit={u.unit} /> : <NoUnit dept="knitting" />}
    </AreaPage>
  );
}
function Floor({ unit }: { unit: Unit }) {
  const { today, tenant } = useMe();
  const now = useNow();
  const table = useTableView("knit-output");
  const x = useQuery(
    (r) => {
      const yesterday = addDays(today, -1);
      const day = lastFullDay(r, "knitting", yesterday);
      const machineDay = lastKnitDay(r, today);
      const checked = inspectionsIn(r, "knitting", addDays(today, -7), yesterday);
      const programmes = programmeRows(r, tenant.id, today).filter((p) => p.run.unitId === unit.id);
      return {
        day,
        machineDay,
        d: deptDay(r, "knitting", day),
        series: deptSeries(r, "knitting", day, 14),
        machines: machineRows(r, unit.id, machineDay),
        programmes,
        yarn: yarnNeeds(r, unit.id, programmes),
        grades: gradeSplit(checked),
        faults: faultTotals(r, checked).slice(0, 6),
        waiting: rollsWaiting(r, unit.id),
        stops: openStops(r, "knitting").map((s) => ({ s, machine: r.get("machines", s.machineId)?.code ?? "", reason: r.get("stopReasons", s.reasonId)?.name ?? "" })),
      };
    },
    [today, unit.id, tenant.id],
  );
  const a = x.grades.find((g) => g.grade === "A")!;
  const running = x.programmes.filter((p) => p.run.status === "running");
  const busy = x.machines.filter((m) => m.run && !m.stop && m.machine.status === "running").length;
  const ran = x.machines.filter((m) => m.could > 0 && m.kg > 0);
  const eff = ran.length ? Math.round(ran.reduce((s, m) => s + m.effBp, 0) / ran.length) : 0;
  const short = x.yarn.filter((y) => y.short > 0);
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 2xl:grid-cols-4">
        <Stat icon={<Weight />} title={`Fabric on ${fmtDayShort(x.day)}`} href="/daily?dept=knitting" hrefLabel="Daily reports" value={fmtQty(x.d.qty)} unit="kg" tone={toneAbove(ratioBp(x.d.qty, x.d.target), 10_000, 300)}>
          <TickBar value={x.d.qty} max={Math.max(1, x.d.target) * 1.15} goal={x.d.target} left={`${fmtPct(ratioBp(x.d.qty, x.d.target))} of target`} right={`Target ${fmtQty(x.d.target)} kg`} label={`${fmtQty(x.d.qty)} of ${fmtQty(x.d.target)} kg`} />
        </Stat>
        <Stat icon={<Gauge />} title={`Efficiency on ${fmtDayShort(x.machineDay)}`} href="/knitting/machines" hrefLabel="Machines" value={fmtPct(eff)} tone={toneAbove(eff, EFF_FLOOR.knitting, 300)}>
          <TickBar value={eff} max={10_000} goal={EFF_FLOOR.knitting} left={`Against full speed, ${ran.length} machines that ran`} right={`Floor ${fmtPct(EFF_FLOOR.knitting, 0)}`} label={`${fmtPct(eff)} efficient`} />
        </Stat>
        <Stat icon={<CircleDotDashed />} title="Machines on a programme" href="/knitting/programmes" hrefLabel="Programmes" value={String(busy)} unit={`of ${x.machines.length}`} tone={toneAbove(ratioBp(busy, x.machines.length), 8500, 500)}>
          <TickBar value={busy} max={x.machines.length} left={`${running.length} programmes running`} right={`${x.machines.filter((m) => !m.run).length} with nothing to knit`} label={`${busy} of ${x.machines.length} machines busy`} />
        </Stat>
        <Stat icon={<ScanSearch />} title="First quality, 7 days" href="/knitting/inspection" hrefLabel="Knit inspection" value={fmtPct(a.shareBp)} tone={toneAbove(a.shareBp, 9200, 300)}>
          <TickBar value={a.shareBp} max={10_000} goal={9200} left={`${x.waiting.length} rolls waiting`} right="Aim 92%" label={`${fmtPct(a.shareBp)} first quality`} />
        </Stat>
      </div>
      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[1.4fr_1fr]">
        <Card>
          <CardHead title="Fabric knitted" sub="Kilograms a day, all shifts." action={table.toggle} />
          {table.asTable ? (
            <FigureTable label="Fabric knitted by day" head={["Day", "Fabric kg", "Target kg", "Efficiency"]} rows={x.series.map((s) => [fmtDayShort(s.date), fmtQty(s.qty), fmtQty(s.target), s.effBp ? fmtPct(s.effBp) : "–"])} />
          ) : (
            <LineChart label="Fabric knitted by day" labels={x.series.map((s) => fmtDayShort(s.date))} series={[{ name: "Fabric", color: SERIES[0], values: x.series.map((s) => s.qty / 1000) }]} fmt={(v) => Math.round(v).toLocaleString("en-IN")} />
          )}
        </Card>
        <Card>
          <CardHead title="Yarn short" sub="For running and planned programmes, against the floor and the store." action={<RoundLink href="/knitting/yarn" label="Yarn for knitting" />} />
          {short.length === 0 ? (
            <Empty title="Yarn is enough for every programme" />
          ) : (
            <ul className="divide-y divide-line">
              {short.map((y) => (
                <li key={y.item.id} className="flex items-center justify-between gap-3 py-2.5">
                  <span className="min-w-0 truncate">{y.item.name}</span>
                  <Pill tone="bad">{fmtQu(y.short, "kg")} short</Pill>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[1.4fr_1fr]">
        <Card>
          <CardHead title="Programmes running" sub="Knitted so far, pace over the last three days and the day it should finish." action={<RoundLink href="/knitting/programmes" label="Programmes" />} />
          {running.length === 0 ? (
            <Empty title="No programme is running" />
          ) : (
            <Lines
              label="Programmes running"
              head={["Programme", "Machines", "Knitted", "A day", "Finishes", "Due"]}
              right={[1, 2, 3]}
              rows={running.map((p) => ({
                key: p.run.id,
                note: p.item?.name,
                cells: [
                  <MoreLink key="n" href={`/knitting/programmes?id=${p.run.id}`}>
                    {p.run.number}
                  </MoreLink>,
                  p.machines.length,
                  `${fmtQu(p.done, "kg")} of ${fmtQty(p.run.qty)}`,
                  p.perDay ? fmtQu(p.perDay, "kg") : "–",
                  p.finishOn ? fmtDayShort(p.finishOn) : "–",
                  p.late ? <Pill key="d" tone="bad">Late, {fmtDayShort(p.run.dueOn)}</Pill> : fmtDayShort(p.run.dueOn),
                ],
              }))}
            />
          )}
        </Card>
        <Card>
          <CardHead title="Knit faults, 7 days" sub="By points given at inspection." action={<RoundLink href="/knitting/inspection" label="Knit inspection" />} />
          {x.faults.length === 0 ? <Empty title="No fault recorded" /> : <HBars label="Knit faults by points" rows={x.faults.map((f) => ({ key: f.defectId, name: f.name, value: f.points, text: `${f.points} points`, note: fmtPct(f.shareBp, 0) }))} />}
        </Card>
      </div>
      <Card>
        <CardHead title="Machines standing" sub={`Open stoppages. Output figures are from ${fmtDay(x.machineDay)}.`} action={<MoreLink href="/make/stops">All stoppages</MoreLink>} />
        {x.stops.length === 0 ? (
          <p className="text-muted">No stoppage is open.</p>
        ) : (
          <ul className="grid grid-cols-1 gap-x-8 sm:grid-cols-2 xl:grid-cols-3">
            {x.stops.map(({ s, machine, reason }) => (
              <li key={s.id} className="flex items-baseline justify-between gap-3 border-b border-line py-2.5">
                <span className="min-w-0 truncate">
                  <span className="font-medium">{machine}</span> <span className="text-muted">{reason}</span>
                </span>
                <span className="tnum flex-none text-[13px] text-muted">{spanText(minutesBetween(s.from, now))}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
