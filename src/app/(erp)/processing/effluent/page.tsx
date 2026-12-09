"use client";

import { useState } from "react";
import { Droplets, Plus, Recycle, TriangleAlert } from "lucide-react";
import { addDays, fmtDay, fmtDayShort } from "@/engine/dates";
import { fmtPct, fmtQty, fmtQu, ratioBp, type Milli } from "@/engine/num";
import { recordEtp } from "@/domain/processing/commands";
import { ETP_PARAMS, etpLogs, etpOk, waterPerKg } from "@/domain/processing/queries";
import type { EtpLog, Unit } from "@/domain/schema";
import { Button, Card, CardHead, Drawer, Empty, Pill } from "@/ui/kit";
import { FigureTable, LineChart, SERIES, useTableView } from "@/ui/charts";
import { FArea, FDate, FNum, useForm } from "@/ui/fields";
import { NumInput } from "@/ui/form";
import { NoUnit, useUnit } from "@/ui/make";
import { AreaPage } from "@/ui/page";
import { FormError, Lines } from "@/ui/parts";
import { useCan, useMe, useQuery, useRun } from "@/ui/provider";
import { Stat } from "@/ui/stats";

const DAYS = 30;

export default function EffluentPage() {
  const u = useUnit("processing");
  return (
    <AreaPage area="processing" title="Effluent plant" sub="Water drawn, effluent treated and reused, and the outlet tested each day. The limits shown were found in a parliamentary answer on textile units and are not yet checked against the gazette." access={{ module: "processing" }}>
      {u ? <Effluent unit={u.unit} mine={u.mine} /> : <NoUnit dept="processing" />}
    </AreaPage>
  );
}

const show = (key: string, v: number | undefined) => {
  if (v === undefined) return "–";
  const p = ETP_PARAMS.find((x) => x.key === key);
  return (v / 100).toFixed(p?.dp ?? 0);
};
const limitText = (p: (typeof ETP_PARAMS)[number]) => (p.found.min !== undefined && p.found.max !== undefined ? `${show(p.key, p.found.min)} to ${show(p.key, p.found.max)}` : p.found.max !== undefined ? `${show(p.key, p.found.max)} or less` : "None found");

function Effluent({ unit, mine }: { unit: Unit; mine: boolean }) {
  const { today } = useMe();
  const can = useCan();
  const table = useTableView("etp-cod");
  const [logging, setLogging] = useState(false);
  const x = useQuery(
    (r) => {
      const from = addDays(today, -DAYS);
      const logs = etpLogs(r, unit.id, from, today);
      return { logs, perKg: waterPerKg(r, unit.id, from, addDays(today, -1)) };
    },
    [unit.id, today],
  );
  const effluent = x.logs.reduce((a, l) => a + l.effluentKl, 0);
  const recycled = x.logs.reduce((a, l) => a + l.recycledKl, 0);
  const badDays = x.logs.filter((l) => ETP_PARAMS.some((p) => l.outlet[p.key] !== undefined && !etpOk(p.key, l.outlet[p.key]!))).length;
  const last = x.logs[0];
  const series = [...x.logs].reverse();
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-3">
        <Stat icon={<Droplets />} title={`Water a kg, ${DAYS} days`} value={String(x.perKg || "–")} unit="litres" tone={x.perKg && x.perKg <= 80 ? "good" : x.perKg <= 110 ? "warn" : "bad"} note="Water drawn for each kg of finished cloth." />
        <Stat icon={<Recycle />} title="Effluent reused" value={fmtPct(ratioBp(recycled, effluent), 0)} note={`${fmtQty(recycled)} of ${fmtQty(effluent)} kl treated went back to the process.`} />
        <Stat icon={<TriangleAlert />} title="Days with an outlet reading off" value={String(badDays)} unit={`of ${x.logs.length}`} tone={badDays === 0 ? "good" : "bad"} note="Against the limits found, not verified." />
      </div>
      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[1.3fr_1fr]">
        <Card>
          <CardHead title="COD at the outlet" sub="Milligrams a litre, each day." action={table.toggle} />
          {series.length === 0 ? (
            <Empty title="No reading logged" />
          ) : table.asTable ? (
            <FigureTable label="COD at the outlet" head={["Day", "COD in", "COD out", "pH out"]} rows={series.map((l) => [fmtDayShort(l.date), show("cod", l.inlet.cod), show("cod", l.outlet.cod), show("ph", l.outlet.ph)])} />
          ) : (
            <LineChart label="COD at the outlet by day" labels={series.map((l) => fmtDayShort(l.date))} series={[{ name: "COD out", color: SERIES[0], values: series.map((l) => (l.outlet.cod ?? 0) / 100) }]} fmt={(v) => Math.round(v).toLocaleString("en-IN")} floor={250} floorLabel="250 found, not verified" />
          )}
        </Card>
        <Card>
          <CardHead title={last ? `Outlet on ${fmtDayShort(last.date)}` : "Outlet"} sub="Against the limits found." action={<Pill tone="warn">Not verified</Pill>} />
          {!last ? (
            <p className="text-muted">No reading logged.</p>
          ) : (
            <Lines
              label="Outlet readings"
              head={["Reading", "Inlet", "Outlet", "Limit found"]}
              right={[1, 2]}
              rows={ETP_PARAMS.map((p) => {
                const v = last.outlet[p.key];
                const ok = v === undefined || etpOk(p.key, v);
                return { key: p.key, cells: [`${p.name}${p.unit ? `, ${p.unit}` : ""}`, show(p.key, last.inlet[p.key]), ok ? show(p.key, v) : <Pill key="o" tone="bad">{show(p.key, v)}, over</Pill>, limitText(p)] };
              })}
            />
          )}
          <p className="mt-3 text-[12.5px] text-muted">Found in a Lok Sabha answer listing standards for textile units; the Environment (Protection) Rules schedule itself was not read. A state board&apos;s consent order may set tighter limits. See docs/STATUTORY.md.</p>
        </Card>
      </div>
      <Card>
        <CardHead
          title="Daily log"
          sub="Newest first."
          action={
            mine &&
            can("processing", "create") && (
              <Button variant="dark" onClick={() => setLogging(true)}>
                <Plus size={16} aria-hidden /> Log a day
              </Button>
            )
          }
        />
        {x.logs.length === 0 ? (
          <p className="text-muted">Nothing logged in the last {DAYS} days.</p>
        ) : (
          <Lines
            label="Daily log"
            head={["Day", "Water drawn", "Treated", "Reused", "Sludge", "pH out", "COD out", "Outlet"]}
            right={[1, 2, 3, 4, 5, 6]}
            rows={x.logs.map((l) => {
              const off = ETP_PARAMS.filter((p) => l.outlet[p.key] !== undefined && !etpOk(p.key, l.outlet[p.key]!));
              return { key: l.id, note: l.note || undefined, cells: [fmtDayShort(l.date), fmtQu(l.waterKl, "kl"), fmtQu(l.effluentKl, "kl"), fmtQu(l.recycledKl, "kl"), fmtQu(l.sludgeKg, "kg"), show("ph", l.outlet.ph), show("cod", l.outlet.cod), off.length ? <Pill key="o" tone="bad">{off.map((p) => p.name).join(", ")} off</Pill> : <Pill key="o" tone="good">Within</Pill>] };
            })}
          />
        )}
      </Card>
      <Drawer open={logging} onClose={() => setLogging(false)} width={720} title="Log a day at the effluent plant" sub={unit.name}>
        {logging && <LogForm unit={unit} was={x.logs.find((l) => l.date === today)} onDone={() => setLogging(false)} />}
      </Drawer>
    </div>
  );
}

function LogForm({ unit, was, onDone }: { unit: Unit; was?: EtpLog; onDone: () => void }) {
  const run = useRun();
  const { today } = useMe();
  const form = useForm({
    date: today,
    waterKl: was?.waterKl as Milli | undefined,
    effluentKl: was?.effluentKl as Milli | undefined,
    recycledKl: was?.recycledKl as Milli | undefined,
    sludgeKg: was?.sludgeKg as Milli | undefined,
    note: was?.note ?? "",
  });
  const [inlet, setInlet] = useState<Record<string, number | undefined>>(was?.inlet ?? {});
  const [outlet, setOutlet] = useState<Record<string, number | undefined>>(was?.outlet ?? {});
  const clean = (o: Record<string, number | undefined>) => Object.fromEntries(Object.entries(o).filter((e): e is [string, number] => e[1] !== undefined));
  const save = () => {
    const { v } = form;
    const res = run(recordEtp, { date: v.date, unitId: unit.id, waterKl: v.waterKl ?? 0, effluentKl: v.effluentKl ?? 0, recycledKl: v.recycledKl ?? 0, sludgeKg: v.sludgeKg ?? 0, inlet: clean(inlet), outlet: clean(outlet), note: v.note }, `Effluent log for ${fmtDay(v.date)} saved.`);
    if (res.ok) onDone();
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <div className="space-y-5">
      <FDate label="Day" required max={today} {...form.f("date")} />
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <FNum label="Water drawn" required scale={1000} dp={1} unit="kl" {...form.f("waterKl")} />
        <FNum label="Effluent treated" required scale={1000} dp={1} unit="kl" {...form.f("effluentKl")} />
        <FNum label="Reused" required scale={1000} dp={1} unit="kl" {...form.f("recycledKl")} />
        <FNum label="Sludge" required scale={1000} dp={0} unit="kg" {...form.f("sludgeKg")} />
      </div>
      <fieldset>
        <legend className="mb-2 text-[13px] font-medium">Readings</legend>
        <div className="grid grid-cols-[minmax(0,1fr)_140px_140px] items-center gap-x-3 gap-y-2 text-[13.5px]">
          <span className="text-muted">Reading</span>
          <span className="text-muted">Inlet</span>
          <span className="text-muted">Outlet</span>
          {ETP_PARAMS.map((p) => (
            <Row key={p.key} name={`${p.name}${p.unit ? `, ${p.unit}` : ""}`} dp={p.dp} inlet={inlet[p.key]} outlet={outlet[p.key]} onInlet={(n) => setInlet({ ...inlet, [p.key]: n })} onOutlet={(n) => setOutlet({ ...outlet, [p.key]: n })} bad={outlet[p.key] !== undefined && !etpOk(p.key, outlet[p.key]!)} />
          ))}
        </div>
      </fieldset>
      <FArea label="Note" {...form.f("note")} />
      <FormError message={form.errors[""]} />
      <div className="flex justify-end">
        <Button variant="dark" onClick={save}>
          Save log
        </Button>
      </div>
    </div>
  );
}
function Row({ name, dp, inlet, outlet, onInlet, onOutlet, bad }: { name: string; dp: number; inlet?: number; outlet?: number; onInlet: (n?: number) => void; onOutlet: (n?: number) => void; bad: boolean }) {
  return (
    <>
      <span>{name}</span>
      <NumInput aria-label={`${name}, inlet`} scale={100} dp={dp} value={inlet} onChange={onInlet} />
      <NumInput aria-label={`${name}, outlet`} scale={100} dp={dp} value={outlet} onChange={onOutlet} aria-invalid={bad ? true : undefined} />
    </>
  );
}
