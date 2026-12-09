"use client";

import { useState, type MouseEvent } from "react";
import Link from "next/link";
import { Plus, Trash2 } from "lucide-react";
import type { Dept } from "@/config/modules";
import { addDays, fmtDay, fmtDayShort } from "@/engine/dates";
import { fmtPct, fmtQty, fmtQu, milli, type Milli } from "@/engine/num";
import { inScope } from "@/domain/core";
import { inspectKnit } from "@/domain/knitting/commands";
import { GRADE_LIMIT, GRADE_NAME, faultTotals, scoreRoll } from "@/domain/production/inspect";
import { gradeSplit, inspectionsIn, rollsWaiting, type Waiting } from "@/domain/production/queries";
import { faultPoints } from "@/domain/textile/calc";
import { inspectGrey } from "@/domain/weaving/commands";
import { inspectFinished } from "@/domain/processing/commands";
import type { Fault, Inspection, Unit } from "@/domain/schema";
import { inspectionDoc } from "@/outputs/make";
import { HBars } from "./charts";
import { Button, Card, CardHead, Drawer, Empty, Pill, Round, Segmented, Toggle, cx } from "./kit";
import { FArea, FNum, FSelect, useForm } from "./fields";
import { NumInput } from "./form";
import { List, type Column } from "./list";
import { Figure, shiftOptions, useShiftNow } from "./make";
import { Facts, FormError, History, Lines, PdfButton, useParam } from "./parts";
import { useCan, useMe, useQuery, useRun } from "./provider";
import { Status, statusOptions, statusText } from "./status";

const COMMAND = { weaving: inspectGrey, knitting: inspectKnit, processing: inspectFinished } as const;
type Floor = keyof typeof COMMAND;

/* ---------- the strip ---------- */
/** The roll from start to end. Each fault stands where it lies; taller is more points. */
export function FaultStrip({ faults, metres, names, onAdd }: { faults: Fault[]; metres: Milli; names: Map<string, string>; onAdd?: (at: Milli) => void }) {
  const click = (e: MouseEvent<HTMLDivElement>) => {
    if (!onAdd) return;
    const box = e.currentTarget.getBoundingClientRect();
    onAdd(Math.round(((e.clientX - box.left) / box.width) * metres / 100) * 100);
  };
  const pts = faults.reduce((a, f) => a + faultPoints(f[2]), 0);
  return (
    <div>
      <div
        className={cx("relative h-16 rounded-[14px] border border-line bg-[repeating-linear-gradient(90deg,transparent_0_calc(10%-1px),#e3e9f1_calc(10%-1px)_10%)] bg-well", onAdd && "cursor-crosshair")}
        role="img"
        aria-label={`${faults.length} faults, ${pts} points, along ${fmtQty(metres)} metres`}
        onClick={click}
      >
        {faults.map(([d, at, size], n) => {
          const p = faultPoints(size);
          return <span key={n} title={`${names.get(d) ?? ""} at ${fmtQty(at, 1)} m, ${size} mm, ${p} points`} className="absolute bottom-1 w-[3px] -translate-x-1/2 rounded-full bg-ink" style={{ left: `${Math.min(99.5, (at / Math.max(1, metres)) * 100)}%`, height: `${p * 12}px` }} />;
        })}
      </div>
      <div className="mt-1 flex justify-between text-[12px] text-muted">
        <span>0 m</span>
        {onAdd && <span>Press the strip to add a fault there</span>}
        <span>{fmtQty(metres)} m</span>
      </div>
    </div>
  );
}

/* ---------- the page ---------- */
interface Done {
  x: Inspection;
  item: string;
  machine: string;
  roll: string;
  by: string;
}
export function InspectionScreen({ dept, unit, mine }: { dept: Floor; unit: Unit; mine: boolean }) {
  const { today } = useMe();
  const can = useCan();
  const [view, setView] = useParam("view");
  const [id, setId] = useParam("id");
  const [roll, setRoll] = useParam("roll");
  const x = useQuery(
    (r) => {
      const week = inspectionsIn(r, dept, addDays(today, -7), today);
      return {
        waiting: rollsWaiting(r, unit.id).map((w) => ({ w, item: r.get("items", w.pkg.itemId)!, machine: r.get("machines", w.machineId)?.code ?? "" })),
        done: inspectionsIn(r, dept, addDays(today, -30), today).filter((i) => i.unitId === unit.id).map((i): Done => ({ x: i, item: r.get("items", i.itemId)?.name ?? "", machine: r.get("machines", i.machineId)?.code ?? "", roll: r.get("pkgs", i.pkgId)?.code ?? "", by: r.get("users", i.by)?.name ?? "" })),
        grades: gradeSplit(week),
        faults: faultTotals(r, week).slice(0, 6),
        todayCount: week.filter((i) => i.date === today).length,
      };
    },
    [dept, unit.id, today],
  );
  const write = can(dept, "create") && mine;
  const tab = view === "done" ? "done" : "waiting";
  const uom = x.waiting[0]?.item.uom ?? (dept === "weaving" ? "m" : "kg");
  type W = (typeof x.waiting)[number];
  const waitCols: Column<W>[] = [
    { key: "code", label: "Roll", value: (w) => w.w.pkg.code },
    { key: "item", label: "Cloth", value: (w) => w.item.name },
    { key: "machine", label: dept === "weaving" ? "Loom" : "Machine", value: (w) => w.machine, wideOnly: true },
    { key: "made", label: "Made", value: (w) => w.w.madeOn, cell: (w) => (w.w.madeOn ? fmtDayShort(w.w.madeOn) : "–") },
    { key: "qty", label: uom === "m" ? "Length" : "Weight", right: true, value: (w) => w.w.pkg.qty / 1000, cell: (w) => fmtQu(w.w.pkg.qty, w.item.uom) },
    { key: "state", label: "State", value: (w) => (w.w.held ? "On hold" : "Waiting"), cell: (w) => (w.w.held ? <Status of="grade" value="hold" /> : <span className="text-muted">Waiting</span>) },
  ];
  const doneCols: Column<Done>[] = [
    { key: "number", label: "Check", value: (d) => d.x.number },
    { key: "roll", label: "Roll", value: (d) => d.roll },
    { key: "date", label: "Date", value: (d) => d.x.date, cell: (d) => `${fmtDayShort(d.x.date)}, ${d.x.shift}` },
    { key: "item", label: "Cloth", value: (d) => d.item, roomy: true, wideOnly: true },
    { key: "machine", label: dept === "weaving" ? "Loom" : "Machine", value: (d) => d.machine, wideOnly: true },
    { key: "qty", label: uom === "m" ? "Length" : "Weight", right: true, value: (d) => d.x.qty / 1000, cell: (d) => fmtQu(d.x.qty, uom) },
    { key: "faults", label: "Faults", right: true, value: (d) => d.x.faults.length, wideOnly: true },
    { key: "score", label: "Points per 100 sq yd", right: true, value: (d) => d.x.score / 100, cell: (d) => (d.x.score / 100).toFixed(1) },
    { key: "by", label: "Checked by", value: (d) => d.by, roomy: true, wideOnly: true },
    { key: "grade", label: "Grade", value: (d) => statusText("grade", d.x.grade), cell: (d) => <Status of="grade" value={d.x.grade} /> },
  ];
  const open = x.done.find((d) => d.x.id === id);
  const queue = x.waiting.filter((w) => !w.w.held);
  const next = (after: string) => queue[queue.findIndex((w) => w.w.pkg.id === after) + 1]?.w.pkg.id ?? "";
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[1fr_1fr]">
        <Card>
          <CardHead title="Grades, 7 days" sub={`By ${uom === "m" ? "length" : "weight"}. House limits: A up to ${GRADE_LIMIT.A / 100}, B up to ${GRADE_LIMIT.B / 100} points per 100 square yards.`} />
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            {x.grades.map((g) => (
              <Figure key={g.grade} label={GRADE_NAME[g.grade]} value={fmtPct(g.shareBp)} note={`${g.rolls} rolls`} />
            ))}
          </div>
          <p className="mt-3 text-[13.5px] text-muted">
            {x.waiting.length} rolls waiting, {x.todayCount} checked today.
          </p>
        </Card>
        <Card>
          <CardHead title="Faults, 7 days" sub="By points given." />
          {x.faults.length === 0 ? <Empty title="No fault recorded" /> : <HBars label="Faults by points" rows={x.faults.map((f) => ({ key: f.defectId, name: f.name, value: f.points, text: `${f.points} points`, note: fmtPct(f.shareBp, 0) }))} />}
        </Card>
      </div>
      <Segmented label="Rolls" value={tab} onChange={(v) => setView(v === "done" ? "done" : "")} options={[{ value: "waiting", label: `Waiting ${x.waiting.length}` }, { value: "done", label: "Checked, 30 days" }]} />
      {tab === "waiting" ? (
        <List rows={x.waiting} columns={waitCols} rowKey={(w) => w.w.pkg.id} rowLabel={(w) => w.w.pkg.code} onOpen={(w) => (write ? setRoll(w.w.pkg.id) : undefined)} searchHint="Search rolls" empty={<Empty title="No roll is waiting" />} />
      ) : (
        <List rows={x.done} columns={doneCols} rowKey={(d) => d.x.id} rowLabel={(d) => d.x.number} onOpen={(d) => setId(d.x.id)} searchHint="Search checks" filters={[{ key: "grade", label: "Grade", options: statusOptions("grade"), test: (d, v) => d.x.grade === v }]} exportName={can(dept, "export") ? `${dept}-inspection` : undefined} />
      )}
      <Drawer open={!!open} onClose={() => setId("")} width={720} title={open?.roll ?? ""} sub={open && `${open.x.number}, ${open.item}, ${fmtDay(open.x.date)}`}>
        {open && <One d={open} />}
      </Drawer>
      <Drawer open={!!roll} onClose={() => setRoll("")} width={760} title="Inspect roll" sub={unit.name}>
        {roll && <CheckForm key={roll} dept={dept} unit={unit} pkgId={roll} onDone={(more) => setRoll(more ? next(roll) : "")} hasNext={!!next(roll)} />}
      </Drawer>
    </div>
  );
}

function One({ d }: { d: Done }) {
  const { x } = d;
  const names = useQuery((r) => new Map(x.faults.map(([id]) => [id, r.get("defects", id)?.name ?? ""])), [x]);
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <Status of="grade" value={x.grade} />
        <span className="flex-1" />
        <PdfButton small label="Report" make={(r) => inspectionDoc(r, x.id)} />
      </div>
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <Figure label="Checked" value={fmtQty(x.metres)} unit="m" />
        <Figure label="Width" value={x.widthIn} unit="in" />
        <Figure label="Points" value={x.points} />
        <Figure label="Per 100 sq yd" value={(x.score / 100).toFixed(1)} />
      </div>
      <FaultStrip faults={x.faults} metres={x.metres} names={names} />
      <Lines label="Faults" head={["At", "Fault", "Length", "Points"]} right={[0, 2, 3]} rows={[...x.faults].sort((a, b) => a[1] - b[1]).map(([id, at, size], n) => ({ key: String(n), cells: [`${fmtQty(at, 1)} m`, names.get(id), `${size} mm`, faultPoints(size)] }))} />
      <Facts rows={[["Roll", <Link key="r" className="underline underline-offset-2" href={`/stock/packages?id=${x.pkgId}`}>{d.roll}</Link>], ["Made on", d.machine], ["Made as", fmtQty(x.made, 2)], ["Checked by", d.by]]} />
      {x.note && <p className="rounded-[18px] bg-well px-4 py-3">{x.note}</p>}
      <History id={x.id} />
    </div>
  );
}

interface Row {
  key: number;
  defectId: string;
  at?: Milli;
  size?: number;
  across?: number;
}
function CheckForm({ dept, unit, pkgId, onDone, hasNext }: { dept: Floor; unit: Unit; pkgId: string; onDone: (next: boolean) => void; hasNext: boolean }) {
  const run = useRun();
  const { user } = useMe();
  const now = useShiftNow(unit);
  const x = useQuery(
    (r) => {
      const pkg = r.get("pkgs", pkgId)!;
      const item = r.get("items", pkg.itemId)!;
      return { pkg, item, defects: r.by("defects", "dept", dept as Dept).filter((d) => d.active), machine: r.get("machines", rollsWaiting(r, unit.id).find((w: Waiting) => w.pkg.id === pkgId)?.machineId ?? "")?.code ?? "" };
    },
    [pkgId, dept, unit.id],
  );
  const form = useForm({ shift: now.shift, qty: x.pkg.qty as number | undefined, widthIn: Math.round((Number(x.item.attrs.widthIn ?? 0) || Number(x.item.attrs.widthCm ?? 0) / 2.54) * 100) as number | undefined, rows: [] as Row[], hold: false, note: "" });
  const { v } = form;
  const [kind, setKind] = useState(x.defects[0]?.id ?? "");
  const faults: Fault[] = v.rows.filter((f) => f.defectId && f.size).map((f): Fault => [f.defectId, f.at ?? 0, f.size!]);
  const s = scoreRoll(x.item, { qty: v.qty ?? 0, widthIn: (v.widthIn ?? 0) / 100, faults });
  const names = new Map(x.defects.map((d) => [d.id, d.name]));
  const key = () => Math.max(0, ...v.rows.map((f) => f.key)) + 1;
  const add = (at?: Milli) => form.set({ rows: [...v.rows, { key: key(), defectId: kind, at, size: 50 }] });
  const row = (k: number, p: Partial<Row>) => form.set({ rows: v.rows.map((f) => (f.key === k ? { ...f, ...p } : f)) });
  const save = (more: boolean) => {
    const res = run(COMMAND[dept], { date: now.date, shift: v.shift, rolls: [{ pkgId, qty: v.qty ?? 0, widthIn: (v.widthIn ?? 0) / 100, faults: v.rows.map((f) => ({ defectId: f.defectId, at: f.at ?? 0, size: f.size ?? 0, ...(f.across !== undefined ? { across: f.across } : {}) })), hold: v.hold, note: v.note }] }, `${x.pkg.code} checked.`);
    if (res.ok) onDone(more);
    else form.setErrors({ ...res.fields, "": res.message });
  };
  const err = (n: number, f: string) => form.errors[`rolls.0.faults.${n}.${f}`];
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p>
          <span className="text-[18px] font-medium">{x.pkg.code}</span> <span className="text-muted">{x.item.name}{x.machine && `, ${x.machine}`}</span>
        </p>
        {!inScope(user, unit.id) && <Pill tone="warn">Not your unit</Pill>}
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <FNum label={x.item.uom === "m" ? "Length checked" : "Weight checked"} required scale={1000} dp={x.item.uom === "m" ? 1 : 2} unit={x.item.uom} {...form.f("qty")} error={form.errors["rolls.0.qty"]} hint={`Made as ${fmtQu(x.pkg.qty, x.item.uom)}`} />
        <FNum label="Width" required scale={100} dp={2} unit="in" {...form.f("widthIn")} error={form.errors["rolls.0.widthIn"]} />
        <FSelect label="Shift" required options={shiftOptions(unit)} {...form.f("shift")} />
      </div>
      <FaultStrip faults={faults} metres={s.metres} names={names} onAdd={add} />
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <Figure label="Length" value={fmtQty(s.metres)} unit="m" />
        <Figure label="Points" value={s.points} />
        <Figure label="Per 100 sq yd" value={(s.score / 100).toFixed(1)} />
        <Figure label="Grade" value={v.hold ? "Hold" : s.grade} note={v.hold ? "Stays at inspection" : GRADE_NAME[s.grade]} />
      </div>
      <fieldset>
        <legend className="mb-2 flex w-full flex-wrap items-center justify-between gap-2 text-[14px] font-medium">
          Faults
          <span className="flex items-center gap-2 text-[13px] font-normal text-muted">
            New faults are
            <select className="input !min-h-9 w-auto" aria-label="Fault added by the strip" value={kind} onChange={(e) => setKind(e.target.value)}>
              {x.defects.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </span>
        </legend>
        {v.rows.length === 0 ? (
          <p className="text-muted">No fault yet. A clean roll is saved as it is.</p>
        ) : (
          <ul className="space-y-2">
            {v.rows.map((f, n) => (
              <li key={f.key} className="grid grid-cols-[1fr_1fr_1fr_auto] items-start gap-2 sm:grid-cols-[1.4fr_1fr_1fr_1fr_auto]">
                <select className="input max-sm:col-span-4" aria-label={`Fault ${n + 1}`} aria-invalid={err(n, "defectId") ? true : undefined} value={f.defectId} onChange={(e) => row(f.key, { defectId: e.target.value })}>
                  {x.defects.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
                <div>
                  <NumInput aria-label={`Where fault ${n + 1} lies`} value={f.at} scale={1000} dp={1} unit="m" onChange={(a) => row(f.key, { at: a })} />
                  {err(n, "at") && <p className="mt-1 text-[12.5px] text-bad-ink">{err(n, "at")}</p>}
                </div>
                <NumInput aria-label={`Length of fault ${n + 1}`} value={f.size} unit="mm" onChange={(z) => row(f.key, { size: z })} />
                <NumInput aria-label={`How far fault ${n + 1} lies from the left edge`} placeholder="Across" value={f.across} unit="cm" onChange={(c) => row(f.key, { across: c })} />
                <Round label={`Remove fault ${n + 1}`} onClick={() => form.set({ rows: v.rows.filter((k) => k.key !== f.key) })}>
                  <Trash2 size={15} />
                </Round>
              </li>
            ))}
          </ul>
        )}
        <Button small className="mt-2" onClick={() => add(milli(0))}>
          <Plus size={15} aria-hidden /> Add a fault
        </Button>
        <p className="mt-2 text-[12.5px] text-muted">Up to 3 in is 1 point, up to 6 in 2, up to 9 in 3, longer 4. No yard counts more than 4 points. Across is how far the fault lies from the left edge; it puts the fault on the four-point map.</p>
      </fieldset>
      <div className="flex items-center justify-between gap-3 rounded-[18px] bg-well px-4 py-3">
        <span>
          Hold this roll
          <span className="block text-[12.5px] text-muted">It stays at inspection until someone decides.</span>
        </span>
        <Toggle label="Hold this roll" checked={v.hold} onChange={(h) => form.set({ hold: h })} />
      </div>
      <FArea label="Note" {...form.f("note")} />
      <FormError message={form.errors[""] ?? form.errors["rolls"]} />
      <div className="flex flex-wrap justify-end gap-2">
        {hasNext && <Button onClick={() => save(false)}>Save and close</Button>}
        <Button variant="dark" onClick={() => save(hasNext)}>
          {hasNext ? "Save and next roll" : "Save"}
        </Button>
      </div>
    </div>
  );
}
