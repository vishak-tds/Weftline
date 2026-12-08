"use client";

import { useState } from "react";
import { addDays, fmtDayShort, rangeDays, type Day } from "@/engine/dates";
import { fmtInt, fmtPct, fmtQty, fmtQu } from "@/engine/num";
import { EFF_FLOOR } from "@/domain/daily";
import { lastKnitDay, machineDay, machineRows, type KnitMachineRow } from "@/domain/knitting/queries";
import type { Unit } from "@/domain/schema";
import { FigureTable, LineChart, useTableView } from "@/ui/charts";
import { Card, CardHead, Drawer, Pill } from "@/ui/kit";
import { List, type Column } from "@/ui/list";
import { DayStep, Figure, MoreLink, NoUnit, useUnit } from "@/ui/make";
import { AreaPage } from "@/ui/page";
import { Facts, useParam } from "@/ui/parts";
import { useCan, useMe, useQuery } from "@/ui/provider";
import { StopPanel } from "@/ui/stops";

export default function KnitMachinesPage() {
  const u = useUnit("knitting");
  return (
    <AreaPage area="knitting" title="Knitting machines" sub="Each machine's size, what it knits and what it made against full speed." access={{ module: "knitting" }}>
      {u ? <Machines unit={u.unit} /> : <NoUnit dept="knitting" />}
    </AreaPage>
  );
}
type State = "running" | "standing" | "maintenance" | "idle";
const STATE: Record<State, [string, "good" | "bad" | "warn" | "plain"]> = { running: ["Knitting", "good"], standing: ["Standing", "bad"], maintenance: ["Maintenance", "warn"], idle: ["Nothing to knit", "plain"] };
const stateOf = (x: KnitMachineRow): State => (x.machine.status === "maintenance" ? "maintenance" : x.stop || x.machine.status === "stopped" ? "standing" : x.run ? "running" : "idle");
const size = (x: KnitMachineRow) => `${x.spec.dia} in, ${x.spec.gauge} gauge`;

function Machines({ unit }: { unit: Unit }) {
  const { today } = useMe();
  const can = useCan();
  const last = useQuery((r) => lastKnitDay(r, today), [today]);
  const [picked, setDay] = useState<Day>();
  const day = picked ?? last;
  const [id, setId] = useParam("id");
  const rows = useQuery((r) => machineRows(r, unit.id, day), [unit.id, day]);
  const ran = rows.filter((x) => x.kg > 0);
  const kg = ran.reduce((a, x) => a + x.kg, 0);
  const could = ran.reduce((a, x) => a + x.could, 0);
  const eff = ran.length ? Math.round(ran.reduce((a, x) => a + x.effBp, 0) / ran.length) : 0;
  const columns: Column<KnitMachineRow>[] = [
    { key: "code", label: "Machine", value: (x) => x.machine.code },
    { key: "type", label: "Kind", value: (x) => x.machine.type, wideOnly: true },
    { key: "size", label: "Size", value: (x) => x.spec.dia * 100 + x.spec.gauge, cell: size, wideOnly: true },
    { key: "needles", label: "Needles", right: true, value: (x) => x.needles, cell: (x) => fmtInt(x.needles), roomy: true, wideOnly: true },
    { key: "feeders", label: "Feeders", right: true, value: (x) => x.spec.feeders, roomy: true, wideOnly: true },
    { key: "run", label: "Programme", value: (x) => x.run?.number ?? "", cell: (x) => x.run?.number ?? "–" },
    { key: "item", label: "Fabric", value: (x) => x.item?.name ?? "", cell: (x) => x.item?.name ?? "–", roomy: true, wideOnly: true },
    { key: "kg", label: "Made", right: true, value: (x) => x.kg / 1000, cell: (x) => (x.kg ? fmtQu(x.kg, "kg") : "–") },
    { key: "eff", label: "Efficiency", right: true, value: (x) => x.effBp / 100, cell: (x) => (x.kg && x.could ? x.effBp < EFF_FLOOR.knitting ? <span className="font-medium text-bad-ink">{fmtPct(x.effBp)}, low</span> : fmtPct(x.effBp) : "–") },
    { key: "state", label: "Now", value: (x) => STATE[stateOf(x)][0], cell: (x) => <Pill tone={STATE[stateOf(x)][1]}>{STATE[stateOf(x)][0]}</Pill> },
  ];
  const open = rows.find((x) => x.machine.id === id);
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <DayStep day={day} onDay={setDay} max={today} />
        <div className="grid grow grid-cols-2 gap-2.5 sm:max-w-[640px] sm:grid-cols-4">
          <Figure label="Made" value={fmtQty(kg)} unit="kg" />
          <Figure label="At full speed" value={fmtQty(could)} unit="kg" />
          <Figure label="Machines run" value={ran.length} unit={`of ${rows.length}`} />
          <Figure label="Efficiency" value={fmtPct(eff)} />
        </div>
      </div>
      <List
        rows={rows}
        columns={columns}
        rowKey={(x) => x.machine.id}
        rowLabel={(x) => x.machine.code}
        onOpen={(x) => setId(x.machine.id)}
        searchHint="Search machines or fabric"
        filters={[{ key: "state", label: "Now", options: (Object.keys(STATE) as State[]).map((s) => ({ value: s, label: STATE[s][0] })), test: (x, v) => stateOf(x) === v }]}
        exportName={can("knitting", "export") ? `knitting-machines-${day}` : undefined}
      />
      <p className="text-[13px] text-muted">Full speed is the machine&apos;s speed, feeders and needles with the programme&apos;s loop length and yarn count, for 24 hours. Needles are worked out from the diameter and gauge.</p>
      <Drawer open={!!open} onClose={() => setId("")} width={680} title={open?.machine.code ?? ""} sub={open && `${open.machine.type}, ${size(open)}`}>
        {open && <One x={open} unit={unit} to={day} />}
      </Drawer>
    </div>
  );
}
function One({ x, unit, to }: { x: KnitMachineRow; unit: Unit; to: Day }) {
  const table = useTableView("machine output");
  const days = useQuery((r) => rangeDays(addDays(to, -13), to).map((d) => ({ d, kg: machineDay(r, d).get(x.machine.id) ?? 0 })), [to, x.machine.id, unit.id]);
  return (
    <div className="space-y-6">
      <StopPanel machine={x.machine} />
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <Figure label="Made" value={fmtQty(x.kg)} unit="kg" note={fmtDayShort(to)} />
        <Figure label="At full speed" value={x.could ? fmtQty(x.could) : "–"} unit={x.could ? "kg a day" : undefined} />
        <Figure label="Needles" value={fmtInt(x.needles)} />
        <Figure label="Speed" value={x.spec.rpm} unit="rpm" />
      </div>
      <Facts
        rows={[
          ["Programme", x.run ? <MoreLink key="p" href={`/knitting/programmes?id=${x.run.id}`}>{x.run.number}</MoreLink> : "Nothing to knit"],
          ["Fabric", x.item?.name ?? "–"],
          ["Loop length", x.run ? `${x.run.loopMm} mm` : "–"],
          ["Feeders", String(x.spec.feeders)],
          ["Make", x.machine.make],
          ["Since", String(x.machine.year)],
        ]}
      />
      <Card className="!shadow-none border border-line">
        <CardHead title="Kilograms a day" sub="The last two weeks." action={table.toggle} />
        {table.asTable ? <FigureTable label="Output by day" head={["Day", "Made kg"]} rows={days.map((y) => [fmtDayShort(y.d), y.kg ? fmtQty(y.kg) : "–"])} /> : <LineChart label="Output by day" labels={days.map((y) => fmtDayShort(y.d))} series={[{ name: "Made", color: "var(--deep)", values: days.map((y) => y.kg / 1000) }]} fmt={(v) => `${Math.round(v)} kg`} />}
      </Card>
    </div>
  );
}
