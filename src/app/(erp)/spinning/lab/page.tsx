"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { fmtDay, fmtDayShort } from "@/engine/dates";
import { READINGS, judge } from "@/domain/spinning/calc";
import { recordLabTest } from "@/domain/spinning/commands";
import { FigureTable, LineChart, SERIES, useTableView } from "@/ui/charts";
import { Button, Card, CardHead, Drawer, Empty, Segmented } from "@/ui/kit";
import { FArea, FDate, FPick, FSelect, useForm } from "@/ui/fields";
import { NumInput } from "@/ui/form";
import { List, type Column } from "@/ui/list";
import { NoUnit, machineOptions, useUnit } from "@/ui/make";
import { AreaPage } from "@/ui/page";
import { Facts, FormError, Lines, useParam } from "@/ui/parts";
import { useCan, useMe, useQuery, useRun } from "@/ui/provider";
import { Status, statusOptions, statusText } from "@/ui/status";
import type { LabTest, Unit } from "@/domain/schema";

type Stage = LabTest["stage"];
const STAGE: Record<Stage, string> = { sliver: "Sliver", roving: "Roving", yarn: "Yarn" };
const TYPES: Record<Stage, string[]> = { sliver: ["Draw frame", "Carding", "Comber"], roving: ["Speed frame"], yarn: ["Ring frame", "Autoconer"] };
const show = (key: string, v: number) => (key === "csp" || key === "thin" || key === "thick" || key === "neps" ? String(Math.round(v / 100)) : (v / 100).toFixed(2));

export default function LabPage() {
  const u = useUnit("spinning");
  return (
    <AreaPage area="spinning" title="Laboratory" sub="Sliver, roving and yarn tests, judged against the yarn's own targets and this house's limits." access={{ module: "spinning" }}>
      {u ? <Lab unit={u.unit} mine={u.mine} /> : <NoUnit dept="spinning" />}
    </AreaPage>
  );
}
interface Shown {
  t: LabTest;
  lot: string;
  yarn: string;
  machine: string;
  by: string;
}
function Lab({ unit, mine }: { unit: Unit; mine: boolean }) {
  const { tenant } = useMe();
  const can = useCan();
  const [id, setId] = useParam("id");
  const [adding, setAdding] = useParam("new");
  const rows = useQuery(
    (r) =>
      r
        .all("labTests")
        .filter((t) => t.tenantId === tenant.id && t.unitId === unit.id)
        .map((t): Shown => {
          const lot = r.get("spinLots", t.spinLotId);
          return { t, lot: lot?.code ?? "", yarn: r.get("items", lot?.itemId ?? "")?.name ?? "", machine: r.get("machines", t.machineId)?.code ?? "", by: r.get("users", t.by)?.name ?? "" };
        })
        .sort((a, b) => (a.t.number < b.t.number ? 1 : -1)),
    [tenant.id, unit.id],
  );
  const main = (t: LabTest) => (t.stage === "yarn" ? (t.values.ne ? `${show("ne", t.values.ne)} Ne` : "–") : t.values.u ? `U ${show("u", t.values.u)}%` : "–");
  const columns: Column<Shown>[] = [
    { key: "number", label: "Test", value: (x) => x.t.number },
    { key: "date", label: "Date", value: (x) => x.t.date, cell: (x) => fmtDayShort(x.t.date) },
    { key: "stage", label: "Sample", value: (x) => STAGE[x.t.stage] },
    { key: "what", label: "Lot or machine", value: (x) => x.lot || x.machine, cell: (x) => x.lot || x.machine || "–" },
    { key: "yarn", label: "Yarn", value: (x) => x.yarn, roomy: true, wideOnly: true },
    { key: "main", label: "Main reading", right: true, value: (x) => main(x.t) },
    { key: "cv", label: "Variation", right: true, value: (x) => (x.t.values.cvCount ?? 0) / 100, cell: (x) => (x.t.values.cvCount ? `${show("cvCount", x.t.values.cvCount)}%` : "–"), wideOnly: true },
    { key: "by", label: "Tested by", value: (x) => x.by, roomy: true, wideOnly: true },
    { key: "result", label: "Result", value: (x) => statusText("lab", x.t.result), cell: (x) => <Status of="lab" value={x.t.result} /> },
  ];
  const open = rows.find((x) => x.t.id === id);
  return (
    <div className="space-y-5">
      <Control rows={rows} />
      <List
        rows={rows}
        columns={columns}
        rowKey={(x) => x.t.id}
        rowLabel={(x) => x.t.number}
        onOpen={(x) => setId(x.t.id)}
        searchHint="Search tests"
        filters={[
          { key: "stage", label: "Sample", options: Object.entries(STAGE).map(([value, label]) => ({ value, label })), test: (x, v) => x.t.stage === v },
          { key: "result", label: "Result", options: statusOptions("lab"), test: (x, v) => x.t.result === v },
        ]}
        exportName={can("spinning", "export") ? "lab-tests" : undefined}
        actions={
          can("spinning", "create") &&
          mine && (
            <Button variant="dark" onClick={() => setAdding("1")}>
              <Plus size={16} aria-hidden /> New test
            </Button>
          )
        }
      />
      <Drawer open={!!open} onClose={() => setId("")} width={600} title={open?.t.number ?? ""} sub={open && `${STAGE[open.t.stage]}, ${fmtDay(open.t.date)}`}>
        {open && <One x={open} />}
      </Drawer>
      <Drawer open={adding === "1"} onClose={() => setAdding("")} width={600} title="New test">
        {adding === "1" && <Form unit={unit} onDone={(i) => (setAdding(""), setId(i))} />}
      </Drawer>
    </div>
  );
}
/** The chosen reading of one lot, test by test, against its target. */
function Control({ rows }: { rows: Shown[] }) {
  const table = useTableView("lab readings");
  const lots = [...new Map(rows.filter((x) => x.lot).map((x) => [x.t.spinLotId, x])).values()];
  const [lotId, setLot] = useState("");
  const [key, setKey] = useState("ne");
  const at = lots.find((x) => x.t.spinLotId === lotId) ?? lots[0];
  const item = useQuery((r) => (at ? r.get("items", r.get("spinLots", at.t.spinLotId)?.itemId ?? "") : undefined), [at?.t.spinLotId]);
  if (!at) return null;
  const pts = rows.filter((x) => x.t.spinLotId === at.t.spinLotId && x.t.values[key]).reverse().slice(-20);
  const reading = READINGS.find((x) => x.key === key)!;
  const target = key === "ne" ? Number(item?.attrs.ne ?? 0) : key === "csp" ? Number(item?.attrs.csp ?? 0) : 0;
  const labels = pts.map((x) => fmtDayShort(x.t.date));
  return (
    <Card>
      <CardHead title={`${reading.name} of lot ${at.lot}`} sub={`${at.yarn}${target ? `. Target ${target}` : ""}.`} action={table.toggle} />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-[13.5px] text-muted">
          Lot
          <select className="input !min-h-9 w-auto" value={at.t.spinLotId} onChange={(e) => setLot(e.target.value)}>
            {lots.map((x) => (
              <option key={x.t.spinLotId} value={x.t.spinLotId}>
                {x.lot}
              </option>
            ))}
          </select>
        </label>
        <Segmented label="Reading" value={key} onChange={setKey} options={[{ value: "ne", label: "Count" }, { value: "csp", label: "Strength" }, { value: "u", label: "Unevenness" }]} />
      </div>
      {pts.length === 0 ? (
        <Empty title="No reading of this kind yet" />
      ) : table.asTable ? (
        <FigureTable label={reading.name} head={["Test", "Date", reading.name, "Result"]} rows={pts.map((x) => [x.t.number, fmtDayShort(x.t.date), show(key, x.t.values[key]!), statusText("lab", x.t.result)])} />
      ) : (
        <LineChart label={`${reading.name} by test`} labels={labels} series={[{ name: reading.name, color: SERIES[0], values: pts.map((x) => x.t.values[key]! / 100) }]} fmt={(v) => (key === "csp" ? v.toFixed(0) : v.toFixed(2))} floor={target || undefined} floorLabel={target ? "Target" : undefined} />
      )}
    </Card>
  );
}
function One({ x }: { x: Shown }) {
  const item = useQuery((r) => r.get("items", r.get("spinLots", x.t.spinLotId)?.itemId ?? ""), [x.t]);
  const j = judge(x.t.stage, x.t.values, item);
  return (
    <div className="space-y-6">
      <Status of="lab" value={x.t.result} />
      <Facts rows={[["Lot", x.lot], ["Yarn", x.yarn], ["Machine", x.machine], ["Tested by", x.by]]} />
      <Lines
        label="Readings"
        head={["Reading", "Value", "Limit", "Result"]}
        right={[1]}
        rows={READINGS.filter((k) => x.t.values[k.key]).map((k) => {
          const row = j.rows.find((y) => y.key === k.key);
          return { key: k.key, cells: [k.name, `${show(k.key, x.t.values[k.key]!)} ${k.unit}`, row?.limit ?? "For record", row ? <Status key="s" of="lab" value={row.verdict} /> : "–"] };
        })}
      />
      <p className="text-[13px] text-muted">Limits are this house&apos;s own, not a published standard.</p>
      {x.t.note && <p className="rounded-[18px] bg-well px-4 py-3">{x.t.note}</p>}
    </div>
  );
}
function Form({ unit, onDone }: { unit: Unit; onDone: (id: string) => void }) {
  const run = useRun();
  const { today } = useMe();
  const form = useForm({ date: today, stage: "yarn" as Stage, spinLotId: "", machineId: "", values: {} as Record<string, number | undefined>, note: "" });
  const { v } = form;
  const x = useQuery((r) => ({ lots: r.all("spinLots").filter((l) => l.unitId === unit.id && l.status === "running").map((l) => ({ value: l.id, label: l.code, note: r.get("items", l.itemId)?.name })), machines: machineOptions(r.by("machines", "unit", unit.id).filter((m) => m.active && TYPES[v.stage].includes(m.type))), item: r.get("items", r.get("spinLots", v.spinLotId)?.itemId ?? "") }), [unit.id, v.stage, v.spinLotId]);
  const values = Object.fromEntries(Object.entries(v.values).filter((e): e is [string, number] => !!e[1]));
  const j = judge(v.stage, values, x.item);
  const save = () => {
    const res = run(recordLabTest, { date: v.date, unitId: unit.id, stage: v.stage, spinLotId: v.spinLotId, machineId: v.machineId, values, note: v.note }, "Test recorded.");
    if (res.ok) onDone(res.out.id);
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FSelect label="Sample" required options={Object.entries(STAGE).map(([value, label]) => ({ value, label }))} value={v.stage} onChange={(s) => form.set({ stage: s as Stage, values: {}, machineId: "" })} />
        <FDate label="Date" required max={today} {...form.f("date")} />
        <FPick label="Yarn lot" required={v.stage === "yarn"} clearable={v.stage !== "yarn"} options={x.lots} {...form.f("spinLotId")} />
        <FPick label="Machine" clearable options={x.machines} {...form.f("machineId")} />
      </div>
      <fieldset>
        <legend className="mb-2 text-[14px] font-medium">Readings</legend>
        <ul className="space-y-2">
          {READINGS.filter((k) => k.stages.includes(v.stage)).map((k) => {
            const row = j.rows.find((y) => y.key === k.key);
            return (
              <li key={k.key} className="grid grid-cols-[minmax(0,1fr)_130px_110px] items-center gap-3">
                <span>
                  {k.name}
                  {row && <span className="block text-[12.5px] text-muted">{row.limit}</span>}
                </span>
                <NumInput aria-label={k.name} value={v.values[k.key]} scale={100} dp={2} unit={k.unit} onChange={(n) => form.set({ values: { ...v.values, [k.key]: n } })} />
                <span>{row && <Status of="lab" value={row.verdict} />}</span>
              </li>
            );
          })}
        </ul>
      </fieldset>
      <FArea label="Note" {...form.f("note")} />
      <FormError message={form.errors[""]} />
      <div className="flex justify-end">
        <Button variant="dark" onClick={save}>
          Record test
        </Button>
      </div>
    </div>
  );
}
