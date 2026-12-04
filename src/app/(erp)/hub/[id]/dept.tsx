"use client";

import { useState } from "react";
import { Activity, ChartColumn, ClipboardList, Cog, Gauge as GaugeIcon, OctagonPause, Scissors, Timer, TriangleAlert } from "lucide-react";
import { DEPT_INFO, type Dept } from "@/config/modules";
import { addDays, fmtDay, fmtDayShort, fmtWeekday } from "@/engine/dates";
import { fmtInt, fmtPct, fmtQty, ratioBp } from "@/engine/num";
import { EFF_FLOOR, REJECT_CEILING, deptDay, deptSeries, lastFullDay, stopTotals, type Alert } from "@/domain/daily";
import { inScope } from "@/domain/core";
import { FigureTable, Gauge, HBars, LineChart, MachineWall, SERIES, TickBar, TickHistogram, useTableView } from "@/ui/charts";
import { ButtonLink, Card, CardHead, Pill, RoundLink, Segmented } from "@/ui/kit";
import { useCan, useMe, useQuery } from "@/ui/provider";
import { toneAbove, toneBelow } from "@/ui/tone";
import { AlertList, Change, MiniStat, Stat } from "@/ui/stats";

export function DeptHub({ dept, days, alerts }: { dept: Dept; days: number; alerts: Alert[] }) {
  const { user, today } = useMe();
  const can = useCan();
  const info = DEPT_INFO[dept];
  const [measure, setMeasure] = useState<"output" | "eff">("output");
  const d = useQuery(
    (r) => {
      const day = lastFullDay(r, dept, today);
      const unit = r.by("units", "dept", dept)[0];
      const reports = r
        .by("dailyReports", "unit", unit?.id ?? "")
        .filter((x) => x.date <= today)
        .sort((a, b) => (a.date === b.date ? (a.shift < b.shift ? 1 : -1) : a.date < b.date ? 1 : -1));
      const from = addDays(day, -days + 1);
      const byShift = (unit?.shifts ?? []).map((s) => {
        const rows = reports.filter((x) => x.shift === s && x.date >= from && x.date <= day);
        const run = rows.reduce((a, x) => a + x.running, 0);
        return { shift: s, eff: run ? Math.round(rows.reduce((a, x) => a + x.effBp * x.running, 0) / run) : 0, qty: rows.reduce((a, x) => a + x.qty, 0), target: rows.reduce((a, x) => a + x.target, 0) };
      });
      const series = deptSeries(r, dept, day, days);
      return {
        day,
        unit,
        now: deptDay(r, dept, day),
        before: deptDay(r, dept, addDays(day, -7)),
        series,
        byShift,
        stops: stopTotals(r, dept, from, day).slice(0, 6),
        recent: reports.slice(0, 6).map((x) => ({ ...x, byName: r.get("users", x.by)?.name ?? "" })),
        machines: r.by("machines", "dept", dept).filter((m) => m.active),
      };
    },
    [dept, today, days],
  );
  const table = useTableView("daily figures");
  const { now, before } = d;
  const targetBp = ratioBp(now.qty, now.target);
  const perUnit = now.qty ? now.powerKwh / now.qty : 0;
  const running = d.machines.filter((m) => m.status === "running").length;
  const mayReport = can("daily", "create") && !!d.unit && inScope(user, d.unit.id);
  const total = d.series.reduce((a, x) => a + x.qty, 0);
  const totalTarget = d.series.reduce((a, x) => a + x.target, 0);

  return (
    <div className="space-y-4 md:space-y-5">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 min-[87rem]:grid-cols-4">
        <Stat icon={<Activity />} title="Output" href={`/daily?dept=${dept}`} hrefLabel="Open daily reports" value={fmtQty(now.qty)} unit={info.uom} tone={toneAbove(targetBp, 10_000, 300)}>
          <TickBar label={`${fmtPct(targetBp)} of target`} value={now.qty} max={Math.max(now.target, now.qty) * 1.04} goal={now.target} left={`${fmtPct(targetBp)} of target`} right={`Target ${fmtQty(now.target)}`} />
        </Stat>
        <Stat icon={<GaugeIcon />} title="Efficiency" value={fmtPct(now.effBp)} tone={toneAbove(now.effBp, EFF_FLOOR[dept], 200)} note={<Change now={now.effBp} before={before.effBp} text={`${((now.effBp - before.effBp) / 100).toFixed(1)} pts on last ${fmtWeekday(d.day)}`} />}>
          <TickBar label={`Efficiency ${fmtPct(now.effBp)}`} value={now.effBp} max={10_000} goal={EFF_FLOOR[dept]} left={`${now.running} of ${now.installed} ran`} right={`Floor ${fmtPct(EFF_FLOOR[dept], 0)}`} />
        </Stat>
        <Stat icon={<Scissors />} title="Rejects" value={fmtPct(now.rejectBp, 2)} tone={toneBelow(now.rejectBp, REJECT_CEILING[dept], Math.round(REJECT_CEILING[dept] * 0.12))} note={<Change now={now.rejectBp} before={before.rejectBp} upIsGood={false} text={`${((now.rejectBp - before.rejectBp) / 100).toFixed(2)} pts`} />}>
          <TickBar label={`Rejects ${fmtPct(now.rejectBp, 2)}`} value={now.rejectBp} max={REJECT_CEILING[dept] * 1.6} goal={REJECT_CEILING[dept]} left={`${fmtQty(now.reject)} ${info.uom}`} right={`Ceiling ${fmtPct(REJECT_CEILING[dept], 2)}`} />
        </Stat>
        <Stat icon={<OctagonPause />} title="Time lost" value={fmtInt(Math.round(now.stopMinutes / 60))} unit="machine hours" note={<Change now={now.stopMinutes} before={before.stopMinutes} upIsGood={false} text={`${fmtInt(Math.abs(Math.round((now.stopMinutes - before.stopMinutes) / 60)))} h on last ${fmtWeekday(d.day)}`} />}>
          <TickBar label="Share of time lost to the biggest reason" value={d.stops[0]?.minutes ?? 0} max={Math.max(1, d.stops.reduce((a, s) => a + s.minutes, 0))} left={d.stops[0]?.name ?? "No stops"} right={d.stops[0] ? fmtPct(d.stops[0].shareBp, 0) : ""} />
        </Stat>
      </div>

      <Card>
        <CardHead
          icon={<ChartColumn />}
          title={measure === "output" ? "Output against target" : "Efficiency against floor"}
          sub={measure === "output" ? `${info.uomLong[0]!.toUpperCase()}${info.uomLong.slice(1)}, ${days} days. The short line on each column is that day's target.` : `Weighted by machines running, ${days} days.`}
          action={
            <>
              <Segmented
                label="Measure"
                value={measure}
                onChange={setMeasure}
                options={[
                  { value: "output", label: "Output" },
                  { value: "eff", label: "Efficiency" },
                ]}
              />
              {table.toggle}
            </>
          }
        />
        {table.asTable ? (
          <FigureTable label="Daily figures" head={["Day", `Output, ${info.uom}`, "Target", "Reached", "Efficiency", "Rejects"]} rows={d.series.map((x) => [fmtDayShort(x.date), fmtQty(x.qty), fmtQty(x.target), fmtPct(ratioBp(x.qty, x.target)), fmtPct(x.effBp), fmtPct(x.rejectBp, 2)])} />
        ) : measure === "output" ? (
            <TickHistogram
              label={`${info.name} output against target`}
              height={230}
              fmt={(v) => (v >= 1_000_000 ? `${Math.round(v / 1_000_000)}k` : `${Math.round(v / 1000)}`)}
              bars={d.series.map((x) => ({
                key: x.date,
                label: fmtDayShort(x.date),
                value: x.qty,
                goal: x.shifts ? x.target : undefined,
                tip: {
                  title: `${fmtWeekday(x.date)}, ${fmtDayShort(x.date)}`,
                  rows: x.shifts
                    ? [
                        { label: "Output", value: `${fmtQty(x.qty)} ${info.uom}` },
                        { label: "Target", value: `${fmtQty(x.target)} ${info.uom}` },
                        { label: "Reached", value: fmtPct(ratioBp(x.qty, x.target)) },
                      ]
                    : [{ label: "No report", value: "–" }],
                },
              }))}
            />
          ) : (
            <LineChart label={`${info.name} efficiency`} height={230} fmt={(v) => `${(v / 100).toFixed(0)}%`} labels={d.series.map((x) => fmtDayShort(x.date))} series={[{ name: "Efficiency", color: "var(--deep)", values: d.series.map((x) => (x.shifts ? x.effBp : null)) }]} floor={EFF_FLOOR[dept]} floorLabel={`Floor ${fmtPct(EFF_FLOOR[dept], 0)}`} />
          )}
        <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <MiniStat label={`Total, ${days} days`} value={fmtQty(total)} unit={info.uom} />
          <MiniStat label="Of target" value={fmtPct(ratioBp(total, totalTarget))} />
          <MiniStat label="Power" value={perUnit.toFixed(2)} unit={`kWh per ${info.uom === "pcs" ? "piece" : info.uom}`} />
          <MiniStat label="People on floor" value={fmtInt(now.manpower)} unit="all shifts" />
        </div>
      </Card>

      <div className="grid grid-cols-1 gap-4 md:gap-5 lg:grid-cols-2">
        <Card>
          <CardHead icon={<OctagonPause />} title="Where time goes" sub={`Machine minutes lost, ${days} days`} />
          <HBars label="Stop reasons" rows={d.stops.map((s) => ({ key: s.reasonId, name: s.name, value: s.minutes, text: `${fmtInt(Math.round(s.minutes / 60))} h`, note: fmtPct(s.shareBp, 0) }))} />
        </Card>
        <Card>
          <CardHead icon={<TriangleAlert />} title="Needs attention" />
          <AlertList alerts={alerts} />
        </Card>
        <Card>
          <CardHead icon={<Cog />} title={`${info.machine === "line" ? "Lines" : "Machines"} now`} sub={`${running} of ${d.machines.length} running`} action={<RoundLink href="/masters/machines" label="Open machines" />} />
          <MachineWall machines={d.machines.slice(0, 140)} />
          <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[12.5px] text-muted">
            <span>Filled: running</span>
            <span>× stopped</span>
            <span>! in maintenance</span>
          </p>
        </Card>
        {d.byShift.length > 1 ? (
          <Card>
            <CardHead icon={<Timer />} title="Shift against shift" sub={`Average efficiency, ${days} days`} />
            <ShiftCompare shifts={d.byShift} floor={EFF_FLOOR[dept]} />
          </Card>
        ) : (
          <Card>
            <CardHead icon={<GaugeIcon />} title="Share of target" sub={fmtDay(d.day)} />
            <Gauge value={targetBp} max={12_000} goal={10_000} text={fmtPct(targetBp)} sub="Dark tick marks 100%" label={`${fmtPct(targetBp)} of target`} />
          </Card>
        )}
      </div>

      <Card>
        <CardHead
          icon={<ClipboardList />}
          title="Latest reports"
          action={
            <>
              {mayReport && (
                <ButtonLink href={`/daily/new?dept=${dept}`} variant="dark" small>
                  New report
                </ButtonLink>
              )}
              <RoundLink href={`/daily?dept=${dept}`} label="Open all reports" />
            </>
          }
        />
        <ul className="divide-y divide-line">
          {d.recent.map((x) => {
            const bp = ratioBp(x.qty, x.target);
            const tone = toneAbove(bp, 10_000, 300);
            return (
              <li key={x.id} className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 py-3 sm:grid-cols-[130px_1fr_auto_auto]">
                <span className="text-[13.5px]">
                  {fmtDayShort(x.date)}
                  <span className="text-muted"> · Shift {x.shift}</span>
                </span>
                <span className="hidden min-w-0 truncate text-[13.5px] text-muted sm:block">
                  {x.number} · {x.byName}
                </span>
                <span className="tnum text-right">
                  {fmtQty(x.qty)} {info.uom}
                </span>
                <Pill tone={tone}>{fmtPct(bp)}</Pill>
              </li>
            );
          })}
        </ul>
      </Card>
    </div>
  );
}

function ShiftCompare({ shifts, floor }: { shifts: { shift: string; eff: number; qty: number; target: number }[]; floor: number }) {
  return (
    <ul className="space-y-4">
      {shifts.map((s, i) => (
        <li key={s.shift} className="grid grid-cols-[64px_1fr_64px] items-center gap-3">
          <span>Shift {s.shift}</span>
          <TickBarSlim value={s.eff} floor={floor} color={SERIES[i % SERIES.length]!} />
          <span className="num tnum text-right text-[20px]">{fmtPct(s.eff)}</span>
        </li>
      ))}
      <li className="text-[12.5px] text-muted">Bars start at 60%. The dark mark is the floor, {fmtPct(floor, 0)}.</li>
    </ul>
  );
}
function TickBarSlim({ value, floor, color }: { value: number; floor: number; color: string }) {
  const at = (v: number) => `${Math.min(100, Math.max(0, ((v - 6000) / 4000) * 100))}%`;
  return (
    <span className="relative block h-3 rounded-full bg-[#e9eef5]">
      <span className="absolute inset-y-0 left-0 rounded-full" style={{ width: at(value), background: color }} />
      <span className="absolute -inset-y-1 w-[3px] rounded-full bg-ink" style={{ left: at(floor) }} />
    </span>
  );
}
