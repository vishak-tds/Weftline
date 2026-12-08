"use client";

import { Activity, Gauge, Ruler, ScanSearch } from "lucide-react";
import { addDays, fmtDay, fmtDayShort } from "@/engine/dates";
import { fmtPct, fmtQty, fmtQu, ratioBp } from "@/engine/num";
import { EFF_FLOOR, deptDay, lastFullDay } from "@/domain/daily";
import { faultTotals } from "@/domain/production/inspect";
import { gradeSplit, inspectionsIn, openStops, rollsWaiting } from "@/domain/production/queries";
import { minutesBetween } from "@/domain/production/shift";
import { beamRows, freeBeams, lastPickDay, loomRows, runningOut, shedDay, shedSeries, sortRows } from "@/domain/weaving/queries";
import { FigureTable, HBars, LineChart, SERIES, TickBar, useTableView } from "@/ui/charts";
import { Card, CardHead, Empty, Pill, RoundLink } from "@/ui/kit";
import { MoreLink, NoUnit, useUnit } from "@/ui/make";
import { AreaPage } from "@/ui/page";
import { Lines } from "@/ui/parts";
import { useMe, useNow, useQuery } from "@/ui/provider";
import { Stat } from "@/ui/stats";
import { spanText } from "@/ui/stops";
import { toneAbove } from "@/ui/tone";
import type { Unit } from "@/domain/schema";

export default function WeavingPage() {
  const u = useUnit("weaving");
  return (
    <AreaPage area="weaving" title="Weaving floor" sub="From the warp set to the inspected roll." access={{ module: "weaving" }}>
      {u ? <Floor unit={u.unit} /> : <NoUnit dept="weaving" />}
    </AreaPage>
  );
}
function Floor({ unit }: { unit: Unit }) {
  const { today } = useMe();
  const now = useNow();
  const table = useTableView("efficiency");
  const x = useQuery(
    (r) => {
      const yesterday = addDays(today, -1);
      const day = lastFullDay(r, "weaving", yesterday);
      const pickDay = lastPickDay(r, unit.id, yesterday);
      const looms = loomRows(r, unit.id, today);
      const checked = inspectionsIn(r, "weaving", addDays(today, -7), yesterday);
      return {
        day,
        pickDay,
        d: deptDay(r, "weaving", day),
        shed: shedDay(r, unit.id, pickDay),
        series: shedSeries(r, unit.id, addDays(today, -14), yesterday),
        looms,
        sorts: sortRows(r, looms, unit.id, pickDay),
        out: runningOut(looms, 2),
        free: freeBeams(beamRows(r, unit.id)),
        grades: gradeSplit(checked),
        faults: faultTotals(r, checked).slice(0, 6),
        waiting: rollsWaiting(r, unit.id),
        stops: openStops(r, "weaving").map((s) => ({ s, machine: r.get("machines", s.machineId)?.code ?? "", reason: r.get("stopReasons", s.reasonId)?.name ?? "" })),
      };
    },
    [today, unit.id],
  );
  const a = x.grades.find((g) => g.grade === "A")!;
  const running = x.looms.filter((l) => l.run && !l.stop && l.loom.status === "running").length;
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 2xl:grid-cols-4">
        <Stat icon={<Ruler />} title={`Cloth on ${fmtDayShort(x.day)}`} href="/daily?dept=weaving" hrefLabel="Daily reports" value={fmtQty(x.d.qty)} unit="m" tone={toneAbove(ratioBp(x.d.qty, x.d.target), 10_000, 300)}>
          <TickBar value={x.d.qty} max={x.d.target * 1.15} goal={x.d.target} left={`${fmtPct(ratioBp(x.d.qty, x.d.target))} of target`} right={`Target ${fmtQty(x.d.target)} m`} label={`${fmtQty(x.d.qty)} of ${fmtQty(x.d.target)} m`} />
        </Stat>
        <Stat icon={<Gauge />} title={`Efficiency on ${fmtDayShort(x.pickDay)}`} href="/weaving/picks" hrefLabel="Picks" value={fmtPct(x.shed.effBp)} tone={toneAbove(x.shed.effBp, EFF_FLOOR.weaving, 200)}>
          <TickBar value={x.shed.effBp} max={10_000} goal={EFF_FLOOR.weaving} left={`${(x.shed.warp / 100).toFixed(1)} warp, ${(x.shed.weft / 100).toFixed(1)} weft breaks a shift`} right={`Floor ${fmtPct(EFF_FLOOR.weaving, 0)}`} label={`${fmtPct(x.shed.effBp)} efficient`} />
        </Stat>
        <Stat icon={<Activity />} title="Looms with a beam, running" href="/weaving/shed" hrefLabel="Live loom shed" value={String(running)} unit={`of ${x.looms.length}`} tone={toneAbove(ratioBp(running, x.looms.length), 9400, 400)}>
          <TickBar value={running} max={x.looms.length} left={`${x.looms.filter((l) => !l.run).length} without a beam`} right={`${x.free.length} beams free in store`} label={`${running} of ${x.looms.length} looms running`} />
        </Stat>
        <Stat icon={<ScanSearch />} title="First quality, 7 days" href="/weaving/inspection" hrefLabel="Grey inspection" value={fmtPct(a.shareBp)} tone={toneAbove(a.shareBp, 9200, 300)}>
          <TickBar value={a.shareBp} max={10_000} goal={9200} left={`${x.waiting.length} rolls waiting`} right="Aim 92%" label={`${fmtPct(a.shareBp)} first quality`} />
        </Stat>
      </div>
      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[1.4fr_1fr]">
        <Card>
          <CardHead title="Shed efficiency" sub="All shifts, looms that ran." action={table.toggle} />
          {table.asTable ? <FigureTable label="Shed efficiency by day" head={["Day", "Efficiency", "Metres", "Looms"]} rows={x.series.map((s) => [fmtDayShort(s.day), fmtPct(s.effBp), fmtQty(s.metres), String(s.looms)])} /> : <LineChart label="Shed efficiency by day" labels={x.series.map((s) => fmtDayShort(s.day))} series={[{ name: "Efficiency", color: SERIES[0], values: x.series.map((s) => s.effBp / 100) }]} fmt={(v) => `${v.toFixed(1)}%`} floor={EFF_FLOOR.weaving / 100} floorLabel="Floor" />}
        </Card>
        <Card>
          <CardHead title="Beams running out" sub="Within two days, with no beam planned." action={<RoundLink href="/weaving/looms" label="Loom plan" />} />
          {x.out.length === 0 ? (
            <Empty title="Nothing runs out unplanned" />
          ) : (
            <ul className="divide-y divide-line">
              {x.out.slice(0, 6).map((l) => (
                <li key={l.loom.id} className="flex items-center justify-between gap-3 py-2.5">
                  <span className="min-w-0 truncate">
                    <MoreLink href={`/weaving/looms?id=${l.loom.id}`}>{l.loom.code}</MoreLink> <span className="text-muted">{l.sort?.name}</span>
                  </span>
                  <Pill tone={l.days! < 1 ? "bad" : "warn"}>{l.days!.toFixed(1)} days</Pill>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[1.4fr_1fr]">
        <Card>
          <CardHead title="Cloth on the looms" sub={`Metres and efficiency on ${fmtDay(x.pickDay)}.`} />
          <Lines label="Cloth on the looms" head={["Cloth", "Looms", "Next planned", "Metres", "Efficiency", "Left on beams"]} right={[1, 2, 3, 4, 5]} rows={x.sorts.map((s) => ({ key: s.item.id, note: s.item.code, cells: [s.item.name, s.looms, s.planned, fmtQu(s.metres, "m"), s.effBp ? fmtPct(s.effBp) : "–", fmtQu(s.left, "m")] }))} />
        </Card>
        <Card>
          <CardHead title="Grey faults, 7 days" sub="By points given at inspection." action={<RoundLink href="/weaving/inspection" label="Grey inspection" />} />
          {x.faults.length === 0 ? <Empty title="No fault recorded" /> : <HBars label="Grey faults by points" rows={x.faults.map((f) => ({ key: f.defectId, name: f.name, value: f.points, text: `${f.points} points`, note: fmtPct(f.shareBp, 0) }))} />}
        </Card>
      </div>
      <Card>
        <CardHead title="Looms standing" action={<MoreLink href="/make/stops">All stoppages</MoreLink>} />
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
