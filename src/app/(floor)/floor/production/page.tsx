"use client";

import { useState } from "react";
import { CircleCheck } from "lucide-react";
import { HOURS } from "@/domain/garments/commands";
import { lineRows } from "@/domain/garments/queries";
import { SETTING_STEPS, coloured, nextStep, shadePassed } from "@/domain/processing/commands";
import { batchRows } from "@/domain/processing/queries";
import { SPIN_STAGES } from "@/domain/spinning/calc";
import { stageDay } from "@/domain/spinning/queries";
import type { Unit } from "@/domain/schema";
import { Button, ButtonLink, Card, Empty, Segmented } from "@/ui/kit";
import { FloorPage, NoFloor, useFloorUnit, useShiftHere } from "@/ui/floor";
import { Picker } from "@/ui/parts";
import { useNow, useQuery } from "@/ui/provider";
import { HourForm } from "../../../(erp)/garments/hourly/form";
import { ShadeForm, StageForm } from "../../../(erp)/processing/batches/forms";
import { RollForm } from "../../../(erp)/knitting/rolls/form";
import { StageEntry } from "../../../(erp)/spinning/stages/entry";
import { DoffForm } from "../../../(erp)/weaving/doffs/form";
import { PicksEntry } from "../../../(erp)/weaving/picks/entry";

export default function ProductionPage() {
  const unit = useFloorUnit();
  return (
    <FloorPage title="Enter production" sub="This shift, machine by machine." access="production">
      {unit ? <Entry key={unit.id} unit={unit} /> : <NoFloor />}
    </FloorPage>
  );
}
function Entry({ unit }: { unit: Unit }) {
  const [saved, setSaved] = useState<{ text: string; href: string }>();
  const [round, setRound] = useState(0);
  if (saved)
    return (
      <Card>
        <p className="flex items-center gap-2 text-[17px] font-medium">
          <CircleCheck size={20} aria-hidden className="text-good-ink" /> {saved.text}
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button variant="dark" onClick={() => (setSaved(undefined), setRound(round + 1))}>
            Enter more
          </Button>
          <ButtonLink href={saved.href}>See the entry</ButtonLink>
          <ButtonLink href="/floor">Back to the floor app</ButtonLink>
        </div>
      </Card>
    );
  if (unit.dept === "spinning") return <Spinning key={round} unit={unit} onDone={(stage) => setSaved({ text: `${stage} saved for this shift.`, href: "/spinning/stages" })} />;
  if (unit.dept === "weaving") return <Weaving key={round} unit={unit} onDone={(text, href) => setSaved({ text, href })} />;
  if (unit.dept === "knitting") return <Card key={round}><RollForm unit={unit} runId="" onDone={(id) => setSaved({ text: "Rolls posted.", href: `/knitting/rolls?id=${id}` })} /></Card>;
  if (unit.dept === "processing") return <Processing key={round} unit={unit} onDone={(text, href) => setSaved({ text, href })} />;
  if (unit.dept === "garments") return <Garments key={round} unit={unit} onDone={(text, href) => setSaved({ text, href })} />;
  return <NoFloor />;
}
function Spinning({ unit, onDone }: { unit: Unit; onDone: (stage: string) => void }) {
  const at = useShiftHere(unit)!;
  const [code, setCode] = useState("RING");
  const x = useQuery(
    (r) => {
      const all = stageDay(r, at.date);
      const stage = all.find((s) => s.code === code) ?? all[0]!;
      const type = SPIN_STAGES.find((s) => s.code === stage.code)?.type;
      return { all, stage, machines: r.by("machines", "unit", unit.id).filter((m) => m.active && m.type === type) };
    },
    [at.date, code, unit.id],
  );
  return (
    <div className="space-y-4">
      <div>
        <p className="mb-1.5 text-[13px] font-medium">Stage</p>
        <Picker label="Stage" value={x.stage.code} onChange={setCode} options={x.all.map((s) => ({ value: s.code, label: s.name, note: s.shifts ? `${s.shifts} of ${unit.shifts.length} shifts in` : "Nothing in yet" }))} />
      </div>
      <Card>
        <StageEntry key={`${at.date}|${at.shift}|${x.stage.code}`} unit={unit} day={at.date} shift={at.shift} stage={x.stage.code} processId={x.stage.processId} machines={x.machines} onDone={() => onDone(x.stage.name)} />
      </Card>
    </div>
  );
}
function Weaving({ unit, onDone }: { unit: Unit; onDone: (text: string, href: string) => void }) {
  const at = useShiftHere(unit)!;
  const [what, setWhat] = useState<"picks" | "doff">("picks");
  return (
    <div className="space-y-4">
      <Segmented
        label="What to enter"
        value={what}
        onChange={setWhat}
        options={[
          { value: "picks", label: "Picks and breaks" },
          { value: "doff", label: "Doff rolls" },
        ]}
      />
      <Card>{what === "picks" ? <PicksEntry key={`${at.date}|${at.shift}`} unit={unit} day={at.date} shift={at.shift} onDone={() => onDone(`Picks saved for shift ${at.shift}.`, "/weaving/picks")} /> : <DoffForm unit={unit} onDone={(id) => onDone("Rolls doffed.", `/weaving/doffs?id=${id}`)} />}</Card>
    </div>
  );
}

/** A step done on a batch, or its shade check, one batch at a time. */
function Processing({ unit, onDone }: { unit: Unit; onDone: (text: string, href: string) => void }) {
  const [id, setId] = useState("");
  // The shade is read after the wash-off, before the stenter sets it for good.
  const rows = useQuery(
    (r) =>
      batchRows(r, unit.id)
        .filter((x) => x.b.status === "running")
        .map((x) => {
          const next = nextStep(r, x.b);
          const setting = !next || SETTING_STEPS.includes(r.get("processes", next)?.code ?? "");
          return { ...x, next, check: !!x.b.shadeId && coloured(r, x.b) && !shadePassed(x.b) && setting };
        }),
    [unit.id],
  );
  const row = rows.find((x) => x.b.id === id) ?? rows[0];
  if (!row)
    return (
      <Card>
        <Empty title="No batch on the machines">Batches show here once their grey cloth is taken in.</Empty>
      </Card>
    );
  const href = `/processing/batches?id=${row.b.id}`;
  return (
    <div className="space-y-4">
      <div>
        <p className="mb-1.5 text-[13px] font-medium">Batch</p>
        <Picker label="Batch" value={row.b.id} onChange={setId} options={rows.map((x) => ({ value: x.b.id, label: `${x.b.number} · ${x.shade ? `${x.shade.code} ${x.shade.name}` : (x.item?.name ?? "")}`, note: x.waits }))} />
        <p className="mt-2 text-[13.5px] text-muted">
          {row.machine ? `${row.machine.code}, ` : ""}waiting for: {row.waits}
        </p>
      </div>
      <Card>
        {row.check ? (
          <ShadeForm key={row.b.id} b={row.b} onDone={() => onDone(`Shade checked on ${row.b.number}.`, href)} />
        ) : row.next ? (
          <StageForm key={`${row.b.id}|${row.next}`} b={row.b} processId={row.next} unit={unit} onDone={() => onDone(`Step saved on ${row.b.number}.`, href)} />
        ) : (
          <p>Every step is done. The batch is finished in the office, where the rolls are weighed and measured.</p>
        )}
      </Card>
    </div>
  );
}

/** Pieces off a sewing line in one hour. */
function Garments({ unit, onDone }: { unit: Unit; onDone: (text: string, href: string) => void }) {
  const at = useShiftHere(unit)!;
  const now = useNow();
  const rows = useQuery((r) => lineRows(r, unit.id, at.date, now).filter((l) => l.plan || l.day), [unit.id, at.date, now]);
  const time = now.slice(11, 16);
  const passed = HOURS.filter((h) => h <= time).length;
  const [lineId, setLineId] = useState("");
  const [hour, setHour] = useState(Math.max(0, passed - 1));
  const row = rows.find((l) => l.line.id === lineId) ?? rows[0];
  if (!row)
    return (
      <Card>
        <Empty title="No line is set up">Set a style on a line in Line balance first.</Empty>
      </Card>
    );
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <p className="mb-1.5 text-[13px] font-medium">Line</p>
          <Picker label="Line" value={row.line.id} onChange={setLineId} options={rows.map((l) => ({ value: l.line.id, label: `${l.line.code} · ${l.line.name}`, note: `${l.made} pieces today` }))} />
        </div>
        <div>
          <p className="mb-1.5 text-[13px] font-medium">Hour</p>
          <Picker label="Hour" value={String(hour)} onChange={(h) => setHour(Number(h))} options={HOURS.map((h, n) => ({ value: String(n), label: h, note: row.day?.hours[n] !== undefined ? `${row.day.hours[n]} pieces` : n < passed ? "Not entered" : "Still to come" }))} />
        </div>
      </div>
      <Card>
        <HourForm key={`${row.line.id}|${hour}`} day={at.date} row={row} hour={hour} onDone={() => onDone(`${row.line.code}, ${HOURS[hour]} saved.`, "/garments/hourly")} />
      </Card>
    </div>
  );
}
