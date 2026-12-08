"use client";

import { useState } from "react";
import { CircleCheck } from "lucide-react";
import { SPIN_STAGES } from "@/domain/spinning/calc";
import { stageDay } from "@/domain/spinning/queries";
import type { Unit } from "@/domain/schema";
import { Button, ButtonLink, Card, Segmented } from "@/ui/kit";
import { FloorPage, NoFloor, useFloorUnit, useShiftHere } from "@/ui/floor";
import { Picker } from "@/ui/parts";
import { useQuery } from "@/ui/provider";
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
