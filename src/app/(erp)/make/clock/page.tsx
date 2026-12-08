"use client";

import { useState } from "react";
import { fmtTime, type Day } from "@/engine/dates";
import { formatDistance } from "@/domain/floor/geo";
import { minutesBetween } from "@/domain/production/shift";
import type { Punch } from "@/domain/schema";
import { Pill } from "@/ui/kit";
import { List, type Column } from "@/ui/list";
import { DayStep, Figure } from "@/ui/make";
import { AreaPage } from "@/ui/page";
import { useCan, useMe, useQuery } from "@/ui/provider";
import { spanText } from "@/ui/stops";

interface Shown {
  key: string;
  name: string;
  title: string;
  unit: string;
  shift: string;
  ins: Punch[];
  outs: Punch[];
  minutes: number;
  outside: Punch[];
  demo: boolean;
}
const place = (p: Punch) => (p.distance < 0 ? "Not shared" : `${p.inside ? "Inside" : "Outside"}, ${formatDistance(p.distance)}${p.how === "demo" ? ", demo" : ""}`);

export default function ClockInsPage() {
  const can = useCan();
  const { today, tenant } = useMe();
  const [day, setDay] = useState<Day>(today);
  const rows = useQuery(
    (r) => {
      const groups = new Map<string, Punch[]>();
      for (const p of r.by("punches", "date", day)) if (p.tenantId === tenant.id) groups.set(`${p.userId}|${p.unitId}`, [...(groups.get(`${p.userId}|${p.unitId}`) ?? []), p]);
      return [...groups].map(([key, ps]): Shown => {
        const sorted = [...ps].sort((a, b) => (a.at < b.at ? -1 : 1));
        const user = r.get("users", sorted[0]!.userId);
        let minutes = 0;
        let since = "";
        for (const p of sorted) {
          if (p.kind === "in") since = p.at;
          else if (since) {
            minutes += minutesBetween(since, p.at);
            since = "";
          }
        }
        return { key, name: user?.name ?? "", title: user?.title ?? "", unit: r.get("units", sorted[0]!.unitId)?.name ?? "", shift: sorted[0]!.shift, ins: sorted.filter((p) => p.kind === "in"), outs: sorted.filter((p) => p.kind === "out"), minutes, outside: sorted.filter((p) => p.distance >= 0 && !p.inside), demo: sorted.some((p) => p.how === "demo") };
      }).sort((a, b) => (a.ins[0]?.at ?? "") < (b.ins[0]?.at ?? "") ? -1 : 1);
    },
    [day, tenant.id],
  );
  const columns: Column<Shown>[] = [
    { key: "name", label: "Person", value: (x) => x.name },
    { key: "title", label: "Job", value: (x) => x.title, wideOnly: true, roomy: true },
    { key: "unit", label: "Unit", value: (x) => x.unit, wideOnly: true },
    { key: "shift", label: "Shift", value: (x) => x.shift, wideOnly: true },
    { key: "in", label: "In", value: (x) => x.ins[0]?.at ?? "", cell: (x) => (x.ins[0] ? fmtTime(x.ins[0].at) : "–") },
    { key: "out", label: "Out", value: (x) => x.outs.at(-1)?.at ?? "", cell: (x) => (x.outs.length ? fmtTime(x.outs.at(-1)!.at) : "Still in") },
    { key: "hours", label: "Time in", right: true, value: (x) => x.minutes, cell: (x) => (x.minutes ? spanText(x.minutes) : "–") },
    { key: "place", label: "Place at clock-in", value: (x) => (x.ins[0] ? place(x.ins[0]) : ""), roomy: true, wideOnly: true },
    { key: "gate", label: "Gate", value: (x) => (x.outside.length ? "Outside" : "Inside"), cell: (x) => (x.outside.length ? <Pill tone="warn">Outside, with a reason</Pill> : <span className="text-muted">Inside</span>) },
  ];
  return (
    <AreaPage area="make" title="Clock-ins" sub="Who clocked in on the floor, when, and whether they were at the gate." access={{ module: "floor" }}>
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <DayStep day={day} onDay={setDay} max={today} />
          <div className="grid grow grid-cols-2 gap-2.5 sm:max-w-[640px] sm:grid-cols-4">
            <Figure label="People" value={rows.length} />
            <Figure label="Still in" value={rows.filter((x) => x.ins.length > x.outs.length).length} />
            <Figure label="Outside the gate" value={rows.filter((x) => x.outside.length).length} />
            <Figure label="Demo place" value={rows.filter((x) => x.demo).length} />
          </div>
        </div>
        <List rows={rows} columns={columns} rowKey={(x) => x.key} rowLabel={(x) => x.name} searchHint="Search people" exportName={can("floor", "export") ? `clock-ins-${day}` : undefined} />
        <p className="text-[13px] text-muted">A phone shares its place only on this computer or over a secure address. In the demo, &quot;demo&quot; means the person used the gate&apos;s own location. Anyone outside the gate has to give a reason, which is kept with the clock-in.</p>
      </div>
    </AreaPage>
  );
}
