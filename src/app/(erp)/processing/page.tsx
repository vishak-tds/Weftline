"use client";

import { useState } from "react";
import { Droplets, Layers, Scale, Target } from "lucide-react";
import { addDays, fmtDayShort } from "@/engine/dates";
import { fmtPct, fmtQty, fmtQu, ratioBp } from "@/engine/num";
import { deptDay, deptSeries, lastFullDay } from "@/domain/daily";
import { batchRows, kitchenQueue, outputByDay, procOutput, rightFirstTime, shadePoints } from "@/domain/processing/queries";
import { faultTotals } from "@/domain/production/inspect";
import { gradeSplit, inspectionsIn, rollsWaiting } from "@/domain/production/queries";
import type { Unit } from "@/domain/schema";
import { FigureTable, HBars, LineChart, SERIES, TickBar, useTableView } from "@/ui/charts";
import { Card, CardHead, Empty, Pill, RoundLink, Segmented } from "@/ui/kit";
import { MoreLink, NoUnit, useUnit } from "@/ui/make";
import { AreaPage } from "@/ui/page";
import { Lines, Swatch } from "@/ui/parts";
import { useMe, useQuery } from "@/ui/provider";
import { Stat } from "@/ui/stats";
import { toneAbove } from "@/ui/tone";

export default function ProcessingPage() {
  const u = useUnit("processing");
  return (
    <AreaPage area="processing" title="Process house" sub="Grey cloth in, finished cloth out: batches on the floor, shade, weight lost and water." access={{ module: "processing" }}>
      {u ? <House unit={u.unit} /> : <NoUnit dept="processing" />}
    </AreaPage>
  );
}

function House({ unit }: { unit: Unit }) {
  const { today } = useMe();
  const table = useTableView("proc-output");
  const [cloth, setCloth] = useState<"m" | "kg">("m");
  const x = useQuery(
    (r) => {
      const yesterday = addDays(today, -1);
      const day = lastFullDay(r, "processing", yesterday);
      const rows = batchRows(r, unit.id);
      const from30 = addDays(today, -30);
      const checked = inspectionsIn(r, "processing", addDays(today, -7), yesterday);
      return {
        day,
        d: deptDay(r, "processing", day),
        series: deptSeries(r, "processing", day, 14),
        byDay: outputByDay(r, unit.id, yesterday, 14),
        rows,
        rft: rightFirstTime(rows.filter((b) => b.b.checks[0] && b.b.checks[0].at >= from30).map((b) => b.b)),
        out7: procOutput(r, addDays(today, -7), yesterday, unit.id),
        kitchen: kitchenQueue(r, unit.id),
        waiting: rollsWaiting(r, unit.id),
        grades: gradeSplit(checked),
        faults: faultTotals(r, checked).slice(0, 6),
        lastChecks: shadePoints(r, unit.id, addDays(today, -3)).slice(0, 6),
      };
    },
    [today, unit.id],
  );
  const running = x.rows.filter((b) => b.b.status === "running");
  const planned = x.rows.filter((b) => b.b.status === "planned");
  const a = x.grades.find((g) => g.grade === "A")!;
  const fromFloor = x.byDay.some((d) => d.metres || d.kg);
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 2xl:grid-cols-4">
        <Stat icon={<Droplets />} title={`Finished on ${fmtDayShort(x.day)}`} href="/daily?dept=processing" hrefLabel="Daily reports" value={fmtQty(x.d.qty)} unit="m" tone={toneAbove(ratioBp(x.d.qty, x.d.target), 10_000, 300)}>
          <TickBar value={x.d.qty} max={Math.max(1, x.d.target) * 1.15} goal={x.d.target} left={`${fmtPct(ratioBp(x.d.qty, x.d.target))} of target`} right={`Target ${fmtQty(x.d.target)} m`} label={`${fmtQty(x.d.qty)} of ${fmtQty(x.d.target)} metres`} />
        </Stat>
        <Stat icon={<Target />} title="Right first time, 30 days" href="/processing/shade" hrefLabel="Shade panel" value={x.rft.checked ? fmtPct(x.rft.bp) : "–"} tone={x.rft.checked ? toneAbove(x.rft.bp, 8500, 500) : undefined}>
          <TickBar value={x.rft.bp} max={10_000} goal={8500} left={`${x.rft.first} of ${x.rft.checked} passed at the first check`} right="Aim 85%" label={`${fmtPct(x.rft.bp)} right first time`} />
        </Stat>
        <Stat icon={<Scale />} title="Weight lost, 7 days" href="/processing/finishing" hrefLabel="Finishing" value={x.out7.batches ? fmtPct(x.out7.lossBp, 1) : "–"} tone={!x.out7.batches ? undefined : x.out7.lossBp <= 800 ? "good" : x.out7.lossBp <= 1200 ? "warn" : "bad"}>
          <TickBar value={x.out7.lossBp} max={2000} goal={800} left={`${fmtQu(x.out7.greyKg, "kg")} of grey, ${x.out7.batches} batches`} right="Aim 8% or less" label={`${fmtPct(x.out7.lossBp, 1)} of the weight lost`} />
        </Stat>
        <Stat icon={<Layers />} title="Batches on the floor" href="/processing/batches" hrefLabel="Batches" value={String(running.length)} note={`${planned.length} planned, ${x.kitchen.length} waiting in the dye kitchen, ${x.waiting.length} rolls to inspect`} />
      </div>
      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[1.4fr_1fr]">
        <Card>
          <CardHead
            title="Finished cloth"
            sub={cloth === "m" ? "Woven, metres a day from the daily report and the batches finished." : "Knits, kg a day from the batches finished."}
            action={
              <div className="flex items-center gap-2">
                <Segmented label="Cloth" value={cloth} onChange={setCloth} options={[{ value: "m", label: "Woven" }, { value: "kg", label: "Knit" }]} />
                {table.toggle}
              </div>
            }
          />
          {table.asTable ? (
            <FigureTable label="Finished cloth by day" head={["Day", "Daily report, m", "Batches, woven m", "Batches, knit kg"]} rows={x.series.map((s, n) => [fmtDayShort(s.date), fmtQty(s.qty), fmtQty(x.byDay[n]?.metres ?? 0), fmtQty(x.byDay[n]?.kg ?? 0)])} />
          ) : cloth === "m" ? (
            <LineChart
              label="Woven cloth finished by day"
              labels={x.series.map((s) => fmtDayShort(s.date))}
              series={[{ name: "Daily report", color: SERIES[0], values: x.series.map((s) => s.qty / 1000) }, ...(fromFloor ? [{ name: "Batches finished", color: SERIES[1], values: x.byDay.map((d) => d.metres / 1000) }] : [])]}
              fmt={(v) => Math.round(v).toLocaleString("en-IN")}
            />
          ) : (
            <LineChart label="Knit cloth finished by day" labels={x.byDay.map((d) => fmtDayShort(d.day))} series={[{ name: "Batches finished", color: SERIES[1], values: x.byDay.map((d) => d.kg / 1000) }]} fmt={(v) => Math.round(v).toLocaleString("en-IN")} />
          )}
        </Card>
        <Card>
          <CardHead title="Latest shade checks" sub="Last three days." action={<RoundLink href="/processing/shade" label="Shade panel" />} />
          {x.lastChecks.length === 0 ? (
            <Empty title="No shade checked in three days" />
          ) : (
            <ul className="divide-y divide-line">
              {x.lastChecks.map((p, n) => (
                <li key={n} className="flex items-center justify-between gap-3 py-2.5">
                  <span className="min-w-0 truncate">
                    <span className="font-medium">{p.batch.number}</span> <span className="text-muted">{p.words.join(", ")}</span>
                  </span>
                  <Pill tone={p.check.result === "pass" ? "good" : p.check.result === "add" ? "warn" : "bad"}>ΔE {(p.check.de / 100).toFixed(2)}, {p.check.result === "pass" ? "passed" : p.check.result === "add" ? "top-up" : "strip"}</Pill>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[1.4fr_1fr]">
        <Card>
          <CardHead title="On the floor" sub="Batches running and what each waits for." action={<RoundLink href="/processing/batches" label="Batches" />} />
          {running.length === 0 ? (
            <Empty title="No batch is running" />
          ) : (
            <Lines
              label="Batches on the floor"
              head={["Batch", "Shade", "Machine", "Grey", "Waiting for"]}
              right={[3]}
              rows={running.map((b) => ({
                key: b.b.id,
                note: b.item?.name,
                cells: [
                  <MoreLink key="n" href={`/processing/batches?id=${b.b.id}`}>{b.b.number}</MoreLink>,
                  b.shade ? <span key="s" className="inline-flex items-center gap-2"><Swatch hex={b.shade.hex} /> {b.shade.name}</span> : "Bleached",
                  b.machine?.code ?? "",
                  fmtQu(b.b.qty, b.uom),
                  b.waits,
                ],
              }))}
            />
          )}
        </Card>
        <Card>
          <CardHead title="Finished faults, 7 days" sub={`By points given at inspection. ${fmtPct(a.shareBp)} first quality.`} action={<RoundLink href="/processing/inspection" label="Finished inspection" />} />
          {x.faults.length === 0 ? <Empty title="No fault recorded" /> : <HBars label="Finished faults by points" rows={x.faults.map((f) => ({ key: f.defectId, name: f.name, value: f.points, text: `${f.points} points`, note: fmtPct(f.shareBp, 0) }))} />}
        </Card>
      </div>
    </div>
  );
}
