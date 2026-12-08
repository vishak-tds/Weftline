"use client";

import { useState } from "react";
import { Wrench } from "lucide-react";
import { reportBreakdown } from "@/domain/floor/commands";
import { minutesBetween } from "@/domain/production/shift";
import type { Unit } from "@/domain/schema";
import { Button, Card, Toggle } from "@/ui/kit";
import { FArea, FPick, useForm } from "@/ui/fields";
import { BigRow, FloorPage, NoFloor, useFloorUnit } from "@/ui/floor";
import { machineOptions } from "@/ui/make";
import { FormError } from "@/ui/parts";
import { PhotoInput } from "@/ui/photo";
import { useNow, useQuery, useRun } from "@/ui/provider";
import { spanText } from "@/ui/stops";

export default function BreakdownPage() {
  const unit = useFloorUnit();
  return (
    <FloorPage title="Report a breakdown" sub="The maintenance team is told at once." access="breakdown">
      {unit ? <Breakdowns unit={unit} /> : <NoFloor />}
    </FloorPage>
  );
}
function Breakdowns({ unit }: { unit: Unit }) {
  const now = useNow();
  const run = useRun();
  const [done, setDone] = useState("");
  const x = useQuery(
    (r) => ({
      machines: r.by("machines", "unit", unit.id).filter((m) => m.active && m.dept === unit.dept),
      open: [...r.by("breakdowns", "status", "open"), ...r.by("breakdowns", "status", "working")]
        .filter((b) => b.unitId === unit.id)
        .sort((a, b) => (a.openedAt < b.openedAt ? 1 : -1))
        .map((b) => ({ b, code: r.get("machines", b.machineId)?.code ?? "", by: r.get("users", b.takenBy)?.name ?? "" })),
    }),
    [unit.id],
  );
  const form = useForm({ machineId: "", what: "", urgent: false, stopped: true, photo: "" });
  const { v } = form;
  const save = () => {
    const res = run(reportBreakdown, { ...v, at: now }, "Breakdown reported. Maintenance has been told.");
    if (res.ok) {
      setDone(res.out.number);
      form.reset({ machineId: "", what: "", urgent: false, stopped: true, photo: "" });
    } else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <div className="space-y-5">
      <Card>
        <div className="space-y-4">
          {done && <p className="rounded-[18px] bg-good-bg px-4 py-3 text-good-ink">{done} is with maintenance.</p>}
          <FPick label="Machine" required options={machineOptions(x.machines)} {...form.f("machineId")} />
          <FArea label="What happened" required rows={3} {...form.f("what")} />
          <div className="flex items-center justify-between gap-4 rounded-[18px] bg-well px-4 py-3">
            <span>
              <span className="block font-medium">The machine has stopped</span>
              <span className="block text-[13px] text-muted">It is marked standing until the breakdown is closed.</span>
            </span>
            <Toggle label="The machine has stopped" checked={v.stopped} onChange={(stopped) => form.set({ stopped })} />
          </div>
          <div className="flex items-center justify-between gap-4 rounded-[18px] bg-well px-4 py-3">
            <span>
              <span className="block font-medium">Urgent</span>
              <span className="block text-[13px] text-muted">For a danger to people, or a whole line standing.</span>
            </span>
            <Toggle label="Urgent" checked={v.urgent} onChange={(urgent) => form.set({ urgent })} />
          </div>
          <PhotoInput value={v.photo} onChange={(photo) => form.set({ photo })} label="Photo, if it helps" />
          <FormError message={form.errors[""] ?? form.errors.photo} />
          <Button variant="dark" className="h-12 w-full justify-center" onClick={save}>
            <Wrench size={17} aria-hidden /> Report breakdown
          </Button>
        </div>
      </Card>
      <section>
        <h2 className="mb-2 text-[15px] font-medium">Open in {unit.name}</h2>
        {x.open.length === 0 ? (
          <p className="text-muted">No breakdown is open.</p>
        ) : (
          <ul className="space-y-2">
            {x.open.map(({ b, code, by }) => (
              <li key={b.id}>
                <BigRow
                  href={`/make/breakdowns?id=${b.id}`}
                  tone={b.status === "open" ? "bad" : "warn"}
                  icon={<Wrench size={19} aria-hidden />}
                  title={`${code}: ${b.what}`}
                  note={`${b.number}, ${spanText(minutesBetween(b.openedAt, now))} ago${b.status === "working" ? `. ${by || "Maintenance"} is on it` : ". Not taken up yet"}${b.urgent ? ". Urgent" : ""}`}
                />
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
