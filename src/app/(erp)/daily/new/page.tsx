"use client";

import { useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Factory, Plus, X } from "lucide-react";
import { DEPT_INFO, type Dept } from "@/config/modules";
import { EFF_FLOOR, REJECT_CEILING, postDailyReport } from "@/domain/daily";
import { inScope } from "@/domain/core";
import { shiftFromFloor } from "@/domain/floor/queries";
import type { DailyReport, StopReason, Unit } from "@/domain/schema";
import { addDays, fmtDay } from "@/engine/dates";
import { fmtInt, fmtPct, fmtQty, ratioBp } from "@/engine/num";
import { Button, ButtonLink, Card, CardHead, Empty, Field, Pill, Round } from "@/ui/kit";
import { NumInput, formKeys } from "@/ui/form";
import { Gauge } from "@/ui/charts";
import { Page } from "@/ui/page";
import { useCan, useMe, useNow, useQuery, useRun, useToast } from "@/ui/provider";
import { toneAbove, toneBelow } from "@/ui/tone";

export default function NewDailyPage() {
  const params = useSearchParams();
  const { user, today } = useMe();
  const can = useCan();
  const units = useQuery((r) => r.all("units").filter((u) => u.tenantId === user.tenantId && u.active && u.dept !== "office" && inScope(user, u.id)), [user]);
  const asked = params.get("dept");
  const [unitId, setUnitId] = useState(() => (units.find((u) => u.dept === asked) ?? units[0])?.id ?? "");
  const unit = units.find((u) => u.id === unitId);
  const dept = unit?.dept as Dept | undefined;
  return (
    <Page tint={dept ?? "group"} title="New daily report" sub={unit ? `${unit.name}, ${unit.city}` : undefined} access={{ module: "daily", action: "create" }} eyebrow={fmtDay(today)}>
      {can("daily", "create") && unit && dept ? (
        <Entry key={unit.id} unit={unit} dept={dept} units={units} onUnit={setUnitId} />
      ) : (
        <div className="card">
          <Empty title="No unit to report for">Your user is not linked to a production unit.</Empty>
        </div>
      )}
    </Page>
  );
}

interface Draft {
  date: string;
  shift: string;
  qty?: number;
  target?: number;
  reject?: number;
  waste?: number;
  running?: number;
  installed?: number;
  effBp?: number;
  powerKwh?: number;
  manpower?: number;
  remark: string;
  stops: { key: number; reasonId: string; minutes?: number }[];
}

function Entry({ unit, dept, units, onUnit }: { unit: Unit; dept: Dept; units: Unit[]; onUnit: (id: string) => void }) {
  const router = useRouter();
  const run = useRun();
  const toast = useToast();
  const now = useNow();
  const { today } = useMe();
  const info = DEPT_INFO[dept];
  const { reports, reasons, lock } = useQuery(
    (r) => ({
      reports: r.by("dailyReports", "unit", unit.id),
      reasons: r.by("stopReasons", "dept", dept).filter((s) => s.active),
      lock: (month: string) => r.by("periodLocks", "entityMonth", `${unit.entityId}|${month}`).length > 0,
    }),
    [unit, dept],
  );
  const free = (date: string): string[] => unit.shifts.filter((s) => !reports.some((x) => x.date === date && x.shift === s));
  // Start at the oldest shift still missing in the last week, so gaps are filled first.
  const start = useMemo(() => {
    for (let k = 7; k >= 0; k--) {
      const day = addDays(today, -k);
      const missing = unit.shifts.filter((s) => !reports.some((x) => x.date === day && x.shift === s));
      if (missing.length && !(unit.shifts.length === 1 && missing.length === 1 && k > 1)) return { date: day, shift: missing[0]! };
    }
    return { date: today, shift: "" };
    // Only when the form opens: a report arriving from another window must not move what is being typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unit.id]);
  const lastOf = (shift: string): DailyReport | undefined => reports.filter((x) => x.shift === shift).reduce<DailyReport | undefined>((a, b) => (!a || b.date > a.date ? b : a), undefined);
  const prefill = (shift: string) => {
    const l = lastOf(shift) ?? reports[reports.length - 1];
    return { target: l?.target, installed: l?.installed, manpower: l?.manpower };
  };
  const [d, setD] = useState<Draft>(() => ({ ...start, ...prefill(start.shift), remark: "", stops: [{ key: 1, reasonId: "" }] }));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (patch: Partial<Draft>) => {
    setD((s) => ({ ...s, ...patch }));
    setErrors((e) => Object.fromEntries(Object.entries(e).filter(([k]) => !(k in patch))));
  };

  const targetBp = d.qty !== undefined && d.target ? ratioBp(d.qty, d.target) : 0;
  const rejectBp = d.qty && d.reject !== undefined ? ratioBp(d.reject, d.qty) : 0;
  const lost = d.stops.reduce((a, s) => a + (s.minutes ?? 0), 0);
  const last = lastOf(d.shift);
  const shifts = free(d.date);
  const onFloor = dept === "spinning" || dept === "weaving" || dept === "knitting";
  const floor = useQuery((r) => (onFloor && d.shift ? shiftFromFloor(r, unit, d.date, d.shift, now) : undefined), [onFloor, unit, d.date, d.shift, now]);
  const fill = () => {
    if (!floor) return;
    set({ qty: floor.qty, reject: floor.reject, waste: floor.waste, running: floor.running, installed: floor.installed, effBp: floor.effBp, stops: floor.stops.length ? floor.stops.map((x, i) => ({ key: i + 1, ...x })) : [{ key: 1, reasonId: "" }] });
    toast("good", "Filled from the floor. Check the figures before saving.");
  };

  const save = () => {
    const need: [keyof Draft, string][] = [
      ["qty", "Enter output."],
      ["target", "Enter the target."],
      ["reject", "Enter rejects, or 0."],
      ["running", "Enter machines running."],
      ["installed", "Enter machines installed."],
      ["effBp", "Enter efficiency."],
    ];
    const missing = Object.fromEntries(need.filter(([k]) => d[k] === undefined));
    if (!d.shift) missing.shift = "Choose a shift.";
    if (Object.keys(missing).length) {
      setErrors(missing);
      return;
    }
    const res = run(
      postDailyReport,
      {
        unitId: unit.id,
        date: d.date,
        shift: d.shift,
        qty: d.qty!,
        target: d.target!,
        reject: d.reject!,
        waste: d.waste ?? 0,
        running: d.running!,
        installed: d.installed!,
        effBp: d.effBp!,
        powerKwh: d.powerKwh ?? 0,
        manpower: d.manpower ?? 0,
        remark: d.remark.trim(),
        stops: d.stops.filter((s) => s.reasonId || s.minutes).map((s) => ({ reasonId: s.reasonId, minutes: s.minutes ?? 0 })),
      },
      "Report saved.",
    );
    if (res.ok) router.push(`/daily?dept=${dept}&id=${res.out.id}`);
    else setErrors(res.fields);
  };

  const q = (key: "qty" | "target" | "reject" | "waste" | "powerKwh", label: string, unitText: string, required?: boolean, hint?: string) => (
    <Field label={label} required={required} error={errors[key]} hint={hint}>
      {(p) => <NumInput {...p} value={d[key]} onChange={(v) => set({ [key]: v })} scale={1000} unit={unitText} />}
    </Field>
  );
  const n = (key: "running" | "installed" | "manpower", label: string, required?: boolean) => (
    <Field label={label} required={required} error={errors[key]}>
      {(p) => <NumInput {...p} value={d[key]} onChange={(v) => set({ [key]: v })} />}
    </Field>
  );

  return (
    <form noValidate onSubmit={(e) => (e.preventDefault(), save())} onKeyDown={formKeys(save)} className="grid grid-cols-1 items-start gap-4 md:gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
      <div className="space-y-4 md:space-y-5">
        <Card>
          <CardHead title="Shift" />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Field label="Unit" error={errors.unitId}>
              {(p) => (
                <select {...p} className="input" value={unit.id} onChange={(e) => onUnit(e.target.value)}>
                  {units.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field label="Date" required error={errors.date ?? (lock(d.date.slice(0, 7)) ? "This month is locked." : undefined)} hint={d.date ? fmtDay(d.date) : undefined}>
              {(p) => (
                <input
                  {...p}
                  type="date"
                  className="input"
                  max={today}
                  value={d.date}
                  onChange={(e) => {
                    const open = e.target.value ? free(e.target.value) : [];
                    set({ date: e.target.value, shift: open.includes(d.shift) ? d.shift : (open[0] ?? "") });
                  }}
                />
              )}
            </Field>
            <Field label="Shift" required error={errors.shift} hint={shifts.length === 0 ? "Every shift on this day is reported." : undefined}>
              {(p) => (
                <select {...p} className="input" value={d.shift} onChange={(e) => set({ shift: e.target.value, ...prefill(e.target.value) })}>
                  <option value="">Choose</option>
                  {unit.shifts.map((s) => (
                    <option key={s} value={s} disabled={!shifts.includes(s)}>
                      Shift {s}
                      {shifts.includes(s) ? "" : " (reported)"}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          </div>
        </Card>
        <Card>
          <CardHead
            title="Output"
            sub={last ? `Last shift ${d.shift}: ${fmtQty(last.qty)} ${info.uom} at ${fmtPct(last.effBp)} on ${fmtDay(last.date)}` : undefined}
            action={
              onFloor && (
                <Button small onClick={fill} disabled={!floor}>
                  <Factory size={14} aria-hidden /> Fill from the floor
                </Button>
              )
            }
          />
          {onFloor && d.shift && <p className="-mt-1 mb-4 text-[13px] text-muted">{floor ? `The floor entered ${floor.from.join(", ")} for this shift.` : "Nothing was entered on the floor for this shift yet."}</p>}
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            {q("qty", "Output", info.uom, true)}
            {q("target", "Target", info.uom, true)}
            {q("reject", "Rejects", info.uom, true)}
            {q("waste", "Waste", "kg")}
            <Field label="Efficiency" required error={errors.effBp}>
              {(p) => <NumInput {...p} value={d.effBp} onChange={(v) => set({ effBp: v })} scale={100} dp={2} unit="%" />}
            </Field>
            {n("running", `${info.machines.charAt(0).toUpperCase()}${info.machines.slice(1)} running`, true)}
            {n("installed", "Installed", true)}
            {n("manpower", "People on floor")}
            {q("powerKwh", "Power", "kWh")}
          </div>
        </Card>
        <Card>
          <CardHead title="Stops" sub="Machine minutes lost, by reason" />
          <ul className="space-y-2">
            {d.stops.map((s, i) => (
              <StopRow key={s.key} s={s} reasons={reasons} error={errors[`stops.${i}.minutes`]} onChange={(patch) => set({ stops: d.stops.map((x) => (x.key === s.key ? { ...x, ...patch } : x)) })} onRemove={() => set({ stops: d.stops.filter((x) => x.key !== s.key) })} />
            ))}
          </ul>
          <Button small className="mt-3" onClick={() => set({ stops: [...d.stops, { key: Math.max(0, ...d.stops.map((x) => x.key)) + 1, reasonId: "" }] })}>
            <Plus size={14} aria-hidden /> Add a stop
          </Button>
          <div className="mt-5">
            <Field label="Remark">{(p) => <textarea {...p} className="input" rows={2} value={d.remark} onChange={(e) => set({ remark: e.target.value })} />}</Field>
          </div>
        </Card>
      </div>
      <Card className="xl:sticky xl:top-5">
        <CardHead title="This shift" />
        <Gauge value={targetBp} max={12_000} goal={10_000} text={fmtPct(targetBp)} sub="of target; dark tick is 100%" label={`${fmtPct(targetBp)} of target`} />
        <dl className="mt-5 space-y-3 text-[14px]">
          <Line label="Efficiency">{d.effBp === undefined ? "–" : <Pill tone={toneAbove(d.effBp, EFF_FLOOR[dept], 200)}>{fmtPct(d.effBp)}</Pill>}</Line>
          <Line label="Rejects">{d.qty ? <Pill tone={toneBelow(rejectBp, REJECT_CEILING[dept], Math.round(REJECT_CEILING[dept] * 0.12))}>{fmtPct(rejectBp, 2)}</Pill> : "–"}</Line>
          <Line label="Time lost">{fmtInt(lost)} min</Line>
          <Line label="Power">{d.qty && d.powerKwh ? `${(d.powerKwh / d.qty).toFixed(2)} kWh per ${info.uom}` : "–"}</Line>
        </dl>
        <div className="mt-6 flex gap-2">
          <Button variant="dark" type="submit" className="flex-1">
            Save report
          </Button>
          <ButtonLink href={`/daily?dept=${dept}`}>Cancel</ButtonLink>
        </div>
        <p className="mt-3 hidden text-[12.5px] text-muted md:block">Enter moves to the next field. Ctrl+S saves.</p>
      </Card>
    </form>
  );
}

function Line({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="text-muted">{label}</dt>
      <dd className="tnum">{children}</dd>
    </div>
  );
}

function StopRow({ s, reasons, error, onChange, onRemove }: { s: { reasonId: string; minutes?: number }; reasons: StopReason[]; error?: string; onChange: (p: { reasonId?: string; minutes?: number }) => void; onRemove: () => void }) {
  return (
    <li>
      <div className="flex items-center gap-2">
        <select aria-label="Stop reason" className="input" value={s.reasonId} onChange={(e) => onChange({ reasonId: e.target.value })}>
          <option value="">Choose a reason</option>
          {reasons.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name} ({r.group.toLowerCase()})
            </option>
          ))}
        </select>
        <span className="w-36 flex-none">
          <NumInput aria-label="Minutes" value={s.minutes} onChange={(minutes) => onChange({ minutes })} unit="min" aria-invalid={error ? true : undefined} />
        </span>
        <Round label="Remove this stop" onClick={onRemove}>
          <X size={15} />
        </Round>
      </div>
      {error && <p className="mt-1 text-[12.5px] text-bad-ink">{error}</p>}
    </li>
  );
}
