"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { addDays, fmtMoment } from "@/engine/dates";
import { DEPT_INFO, type Dept } from "@/config/modules";
import { inScope } from "@/domain/core";
import { logStop } from "@/domain/floor/commands";
import { minutesBetween } from "@/domain/production/shift";
import { stopsIn } from "@/domain/production/queries";
import type { Stop } from "@/domain/schema";
import { FigureTable, HBars, useTableView } from "@/ui/charts";
import { Button, Card, CardHead, Drawer, Empty, Field, Pill } from "@/ui/kit";
import { FArea, FNum, FPick, FSelect, useForm } from "@/ui/fields";
import { List, type Column } from "@/ui/list";
import { Figure, machineOptions } from "@/ui/make";
import { AreaPage } from "@/ui/page";
import { Facts, FormError, useParam } from "@/ui/parts";
import { useCan, useMe, useNow, useQuery, useRun } from "@/ui/provider";
import { StopPanel, spanText, useReasons } from "@/ui/stops";

const FLOORS: Dept[] = ["spinning", "weaving", "knitting"];
interface Shown {
  s: Stop;
  machine: string;
  reason: string;
  group: string;
  breakdown: string;
  mins: number;
}
export default function StopsPage() {
  const can = useCan();
  const now = useNow();
  const { today, user } = useMe();
  const [id, setId] = useParam("id");
  const [adding, setAdding] = useParam("new");
  const [span, setSpan] = useState(7);
  const table = useTableView("time lost");
  const rows = useQuery(
    (r) =>
      FLOORS.flatMap((d) => [...stopsIn(r, d, addDays(today, -span), today), ...r.by("stops", "open", d).filter((s) => s.date < addDays(today, -span))])
        .filter((s) => s.tenantId === user.tenantId)
        .map((s): Shown => {
          const reason = r.get("stopReasons", s.reasonId);
          return { s, machine: r.get("machines", s.machineId)?.code ?? "", reason: reason?.name ?? "", group: reason?.group ?? "", breakdown: r.get("breakdowns", s.breakdownId)?.number ?? "", mins: s.to ? s.minutes : minutesBetween(s.from, now) };
        })
        .sort((a, b) => Number(!!a.s.to) - Number(!!b.s.to) || (a.s.from < b.s.from ? 1 : -1)),
    [today, span, now, user.tenantId],
  );
  const lost = new Map<string, number>();
  for (const x of rows) lost.set(x.reason, (lost.get(x.reason) ?? 0) + x.mins);
  const byReason = [...lost].sort((a, b) => b[1] - a[1]).slice(0, 8);
  const total = rows.reduce((a, x) => a + x.mins, 0);
  const columns: Column<Shown>[] = [
    { key: "machine", label: "Machine", value: (x) => x.machine },
    { key: "dept", label: "Department", value: (x) => DEPT_INFO[x.s.dept].name, wideOnly: true },
    { key: "reason", label: "Reason", value: (x) => x.reason },
    { key: "group", label: "Kind", value: (x) => x.group, roomy: true, wideOnly: true },
    { key: "from", label: "From", value: (x) => x.s.from, cell: (x) => fmtMoment(x.s.from) },
    { key: "mins", label: "Stood", right: true, value: (x) => x.mins, cell: (x) => spanText(x.mins) },
    { key: "breakdown", label: "Breakdown", value: (x) => x.breakdown, cell: (x) => x.breakdown || "–", roomy: true, wideOnly: true },
    { key: "state", label: "Now", value: (x) => (x.s.to ? "Ended" : "Standing"), cell: (x) => (x.s.to ? <span className="text-muted">Ended</span> : <Pill tone="bad">Standing</Pill>) },
  ];
  const open = rows.find((x) => x.s.id === id);
  return (
    <AreaPage area="make" title="Stoppages" sub="Machines standing now, and the time lost and why." access={{ module: "floor" }}>
      <div className="space-y-5">
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          <Figure className="!bg-white shadow-card" label="Standing now" value={rows.filter((x) => !x.s.to).length} />
          <Figure className="!bg-white shadow-card" label={`Stops, ${span} days`} value={rows.length} />
          <Figure className="!bg-white shadow-card" label="Time lost" value={spanText(total)} />
          <Figure className="!bg-white shadow-card" label="With a breakdown" value={rows.filter((x) => x.breakdown).length} />
        </div>
        <Card>
          <CardHead title="Time lost by reason" sub={`All floors, last ${span} days.`} action={table.toggle} />
          {byReason.length === 0 ? <Empty title="No stoppage in this period" /> : table.asTable ? <FigureTable label="Time lost by reason" head={["Reason", "Time lost", "Share"]} rows={byReason.map(([n, m]) => [n, spanText(m), `${Math.round((m / Math.max(1, total)) * 100)}%`])} /> : <HBars label="Time lost by reason" rows={byReason.map(([n, m]) => ({ key: n, name: n, value: m, text: spanText(m), note: `${Math.round((m / Math.max(1, total)) * 100)}%` }))} />}
        </Card>
        <List
          rows={rows}
          columns={columns}
          rowKey={(x) => x.s.id}
          rowLabel={(x) => `${x.machine} ${x.reason}`}
          onOpen={(x) => setId(x.s.id)}
          searchHint="Search machines or reasons"
          filters={[
            { key: "state", label: "Now", options: [{ value: "open", label: "Standing" }, { value: "ended", label: "Ended" }], test: (x, v) => (v === "open" ? !x.s.to : !!x.s.to) },
            { key: "dept", label: "Department", options: FLOORS.map((d) => ({ value: d, label: DEPT_INFO[d].name })), test: (x, v) => x.s.dept === v },
          ]}
          exportName={can("floor", "export") ? "stoppages" : undefined}
          actions={
            <div className="flex flex-wrap gap-2">
              <select className="input !min-h-10 w-auto" aria-label="Period" value={span} onChange={(e) => setSpan(Number(e.target.value))}>
                <option value={1}>Since yesterday</option>
                <option value={7}>Last 7 days</option>
                <option value={30}>Last 30 days</option>
              </select>
              {can("floor", "create") && (
                <Button variant="dark" onClick={() => setAdding("1")}>
                  <Plus size={16} aria-hidden /> Log a stop
                </Button>
              )}
            </div>
          }
        />
        <Drawer open={!!open} onClose={() => setId("")} width={560} title={open ? `${open.machine}, ${open.reason}` : ""} sub={open && `${DEPT_INFO[open.s.dept].name}, shift ${open.s.shift}`}>
          {open && <One x={open} />}
        </Drawer>
        <Drawer open={adding === "1"} onClose={() => setAdding("")} width={560} title="Log a stop" sub="For a stop that has already ended.">
          {adding === "1" && <LogForm onDone={() => setAdding("")} />}
        </Drawer>
      </div>
    </AreaPage>
  );
}
function One({ x }: { x: Shown }) {
  const machine = useQuery((r) => r.get("machines", x.s.machineId), [x.s.machineId]);
  const by = useQuery((r) => r.get("users", x.s.by)?.name ?? "", [x.s.by]);
  return (
    <div className="space-y-6">
      {machine && !x.s.to && <StopPanel machine={machine} />}
      <Facts
        rows={[
          ["From", fmtMoment(x.s.from)],
          ["To", x.s.to ? fmtMoment(x.s.to) : "Still standing"],
          ["Stood", spanText(x.mins)],
          ["Kind", x.group],
          ["Breakdown", x.breakdown || "–"],
          ["Entered by", by],
        ]}
      />
      {x.s.note && <p>{x.s.note}</p>}
    </div>
  );
}
function LogForm({ onDone }: { onDone: () => void }) {
  const run = useRun();
  const now = useNow();
  const { user } = useMe();
  const machines = useQuery((r) => r.all("machines").filter((m) => m.active && m.tenantId === user.tenantId && FLOORS.includes(m.dept) && inScope(user, m.unitId)), [user]);
  const form = useForm({ machineId: "", reasonId: "", from: now.slice(0, 13) + ":00", minutes: undefined as number | undefined, note: "" });
  const machine = machines.find((m) => m.id === form.v.machineId);
  const reasons = useReasons(machine);
  const save = () => {
    const res = run(logStop, { ...form.v, minutes: form.v.minutes ?? 0 }, "Stop logged.");
    if (res.ok) onDone();
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <div className="space-y-4">
      <FPick label="Machine" required options={machineOptions(machines)} value={form.v.machineId} onChange={(machineId) => form.set({ machineId, reasonId: "" })} error={form.errors.machineId} />
      <FSelect label="Reason" required options={reasons} empty={machine ? "Choose" : "Choose a machine first"} {...form.f("reasonId")} />
      <div className="grid grid-cols-2 gap-4">
        <Field label="Stopped at" required error={form.errors.from}>
          {(f) => <input {...f} type="datetime-local" className="input" max={now} value={form.v.from} onChange={(e) => form.set({ from: e.target.value })} />}
        </Field>
        <FNum label="Minutes" required dp={0} unit="min" {...form.f("minutes")} />
      </div>
      <FArea label="Note" {...form.f("note")} />
      <FormError message={form.errors[""]} />
      <div className="flex justify-end">
        <Button variant="dark" onClick={save}>
          Log stop
        </Button>
      </div>
    </div>
  );
}
