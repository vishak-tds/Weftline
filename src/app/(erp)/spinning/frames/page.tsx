"use client";

import { useState } from "react";
import { addDays, fmtDayShort, rangeDays, type Day } from "@/engine/dates";
import { fmtInt, fmtPct, fmtQty, fmtQu } from "@/engine/num";
import { EFF_FLOOR } from "@/domain/daily";
import { frameRows, lastFrameDay, type FrameRow } from "@/domain/spinning/queries";
import { FigureTable, LineChart, SERIES, useTableView } from "@/ui/charts";
import { Card, CardHead, Drawer, Pill } from "@/ui/kit";
import { List, type Column } from "@/ui/list";
import { DayStep, Figure, NoUnit, useUnit } from "@/ui/make";
import { AreaPage } from "@/ui/page";
import { useParam } from "@/ui/parts";
import { useCan, useMe, useQuery } from "@/ui/provider";
import { Status, statusOptions, statusText } from "@/ui/status";
import { toneAbove } from "@/ui/tone";
import type { Unit } from "@/domain/schema";

/** A frame above this many breaks for 1,000 spindle hours is looked at. A house limit. */
const BREAK_LIMIT = 300;

export default function FramesPage() {
  const u = useUnit("spinning");
  return (
    <AreaPage area="spinning" title="Ring frames" sub="What each frame gave, and where the yarn breaks." access={{ module: "spinning" }}>
      {u ? <Frames unit={u.unit} /> : <NoUnit dept="spinning" />}
    </AreaPage>
  );
}
function Frames({ unit }: { unit: Unit }) {
  const { today } = useMe();
  const can = useCan();
  const last = useQuery((r) => lastFrameDay(r, unit.id, today), [unit.id, today]);
  const [picked, setDay] = useState<Day>();
  const day = picked ?? last;
  const [id, setId] = useParam("id");
  const rows = useQuery((r) => frameRows(r, unit.id, day).map((f) => ({ ...f, yarn: r.get("items", f.lot?.itemId ?? "")?.name ?? "" })), [unit.id, day]);
  const ran = rows.filter((f) => f.shifts > 0);
  const kg = ran.reduce((a, f) => a + f.kg, 0);
  const avg = (f: (x: FrameRow) => number) => (ran.length ? ran.reduce((a, x) => a + f(x), 0) / ran.length : 0);
  const columns: Column<FrameRow & { yarn: string }>[] = [
    { key: "code", label: "Frame", value: (x) => x.machine.code },
    { key: "yarn", label: "Yarn", value: (x) => x.yarn, cell: (x) => x.yarn || "–" },
    { key: "lot", label: "Lot", value: (x) => x.lot?.code ?? "", wideOnly: true, roomy: true },
    { key: "kg", label: "Output", right: true, value: (x) => x.kg / 1000, cell: (x) => (x.kg ? fmtQu(x.kg, "kg") : "–") },
    { key: "gps", label: "Grams a spindle a shift", right: true, value: (x) => x.gps / 10, cell: (x) => (x.gps ? (x.gps / 10).toFixed(1) : "–"), wideOnly: true },
    { key: "eff", label: "Efficiency", right: true, value: (x) => x.effBp / 100, cell: (x) => (x.shifts ? fmtPct(x.effBp) : "–") },
    { key: "doffs", label: "Doffs", right: true, value: (x) => x.doffs, roomy: true, wideOnly: true },
    { key: "breaks", label: "Breaks", right: true, value: (x) => x.breaks / 10, cell: (x) => (x.shifts ? <Pill tone={x.breaks > BREAK_LIMIT ? "bad" : x.breaks > BREAK_LIMIT * 0.8 ? "warn" : "good"}>{(x.breaks / 10).toFixed(1)}</Pill> : "–") },
    { key: "state", label: "Now", value: (x) => statusText("machine", x.machine.status), cell: (x) => (x.machine.status === "running" ? <span className="text-muted">Running</span> : <Status of="machine" value={x.machine.status} />) },
  ];
  const open = rows.find((f) => f.machine.id === id);
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <DayStep day={day} onDay={setDay} max={today} />
        <div className="grid grow grid-cols-2 gap-2.5 sm:max-w-[640px] sm:grid-cols-4">
          <Figure label="Output" value={fmtQty(kg)} unit="kg" />
          <Figure label="Frames run" value={ran.length} unit={`of ${rows.length}`} />
          <Figure label="Efficiency" value={fmtPct(Math.round(avg((f) => f.effBp)))} />
          <Figure label="Breaks" value={(avg((f) => f.breaks) / 10).toFixed(1)} />
        </div>
      </div>
      <List rows={rows} columns={columns} rowKey={(x) => x.machine.id} rowLabel={(x) => x.machine.code} onOpen={(x) => setId(x.machine.id)} searchHint="Search frames" filters={[{ key: "state", label: "Now", options: statusOptions("machine"), test: (x, v) => x.machine.status === v }]} exportName={can("spinning", "export") ? `ring-frames-${day}` : undefined} />
      <p className="text-[13px] text-muted">Breaks are counted for 1,000 spindle hours. Above {BREAK_LIMIT / 10} is looked at; this is a house limit.</p>
      <Drawer open={!!open} onClose={() => setId("")} width={720} title={open?.machine.code ?? ""} sub={open && `${open.machine.name}, ${fmtInt(open.spindles)} spindles`}>
        {open && <Trend f={open} unit={unit} to={day} />}
      </Drawer>
    </div>
  );
}
function Trend({ f, unit, to }: { f: FrameRow; unit: Unit; to: Day }) {
  const eff = useTableView("efficiency");
  const brk = useTableView("end breaks");
  const days = useQuery((r) => rangeDays(addDays(to, -13), to).map((d) => ({ d, x: frameRows(r, unit.id, d).find((y) => y.machine.id === f.machine.id)! })).filter((y) => y.x?.shifts > 0), [unit.id, to, f.machine.id]);
  const labels = days.map((y) => fmtDayShort(y.d));
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <Status of="machine" value={f.machine.status} />
        {f.shifts > 0 && <Pill tone={toneAbove(f.effBp, EFF_FLOOR.spinning, 200)}>{fmtPct(f.effBp)} efficient</Pill>}
      </div>
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <Figure label="Output" value={fmtQty(f.kg)} unit="kg" />
        <Figure label="Per spindle a shift" value={(f.gps / 10).toFixed(1)} unit="g" />
        <Figure label="Doffs" value={f.doffs} />
        <Figure label="Breaks" value={(f.breaks / 10).toFixed(1)} />
      </div>
      {days.length === 0 ? (
        <p className="text-muted">No shift has been entered for this frame yet.</p>
      ) : (
        <>
          <Card className="!shadow-none border border-line">
            <CardHead title="Efficiency" action={eff.toggle} />
            {eff.asTable ? <FigureTable label="Efficiency by day" head={["Day", "Efficiency"]} rows={days.map((y) => [fmtDayShort(y.d), fmtPct(y.x.effBp)])} /> : <LineChart label="Efficiency by day" labels={labels} series={[{ name: "Efficiency", color: "var(--deep)", values: days.map((y) => y.x.effBp / 100) }]} fmt={(v) => `${v.toFixed(1)}%`} floor={EFF_FLOOR.spinning / 100} floorLabel="Floor" />}
          </Card>
          <Card className="!shadow-none border border-line">
            <CardHead title="End breaks" sub="For 1,000 spindle hours." action={brk.toggle} />
            {brk.asTable ? <FigureTable label="Breaks by day" head={["Day", "Breaks"]} rows={days.map((y) => [fmtDayShort(y.d), (y.x.breaks / 10).toFixed(1)])} /> : <LineChart label="End breaks by day" labels={labels} series={[{ name: "Breaks", color: SERIES[1], values: days.map((y) => y.x.breaks / 10) }]} fmt={(v) => v.toFixed(1)} floor={BREAK_LIMIT / 10} floorLabel="Limit" />}
          </Card>
        </>
      )}
    </div>
  );
}
