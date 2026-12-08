"use client";

import { useState } from "react";
import { OctagonPause, Play, Search, Wrench } from "lucide-react";
import { minutesBetween } from "@/domain/production/shift";
import type { Machine, Unit } from "@/domain/schema";
import { ButtonLink, Empty, Modal } from "@/ui/kit";
import { BigRow, FloorPage, NoFloor, useFloorUnit } from "@/ui/floor";
import { useNow, useQuery } from "@/ui/provider";
import { EndForm, StartForm, spanText } from "@/ui/stops";

export default function StopPage() {
  const unit = useFloorUnit();
  return (
    <FloorPage title="Stop or start a machine" sub="Press a machine to mark it stopped, or running again." access="stop">
      {unit ? <Machines unit={unit} /> : <NoFloor />}
    </FloorPage>
  );
}
interface Row {
  m: Machine;
  stopId?: string;
  from?: string;
  reason: string;
  breakdown: string;
}
function Machines({ unit }: { unit: Unit }) {
  const now = useNow();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<Row>();
  const rows = useQuery(
    (r) =>
      r
        .by("machines", "unit", unit.id)
        .filter((m) => m.active && m.dept === unit.dept)
        .map((m): Row => {
          const s = r.by("stops", "machine", m.id).find((x) => !x.to);
          const b = r.by("breakdowns", "machine", m.id).find((x) => x.status !== "closed");
          return { m, stopId: s?.id, from: s?.from, reason: r.get("stopReasons", s?.reasonId ?? "")?.name ?? "", breakdown: b?.number ?? "" };
        })
        .sort((a, b) => Number(!!b.stopId) - Number(!!a.stopId) || (a.m.code < b.m.code ? -1 : 1)),
    [unit.id],
  );
  const shown = rows.filter((x) => !q.trim() || `${x.m.code} ${x.m.name} ${x.m.type}`.toLowerCase().includes(q.trim().toLowerCase()));
  const standing = rows.filter((x) => x.stopId).length;
  return (
    <div className="space-y-4">
      <p className="text-[14px]">
        <span className="font-medium">{standing}</span> of {rows.length} machines standing.
      </p>
      <label className="relative block">
        <span className="sr-only">Find a machine</span>
        <Search size={16} className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-muted" aria-hidden />
        <input className="input !pl-10" placeholder="Machine number" value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" />
      </label>
      {shown.length === 0 ? (
        <Empty title="No machine has that number" />
      ) : (
        <ul className="space-y-2">
          {shown.map((x) => (
            <li key={x.m.id}>
              <BigRow
                onClick={() => setOpen(x)}
                tone={x.stopId ? "bad" : x.m.status === "maintenance" ? "warn" : undefined}
                icon={x.breakdown ? <Wrench size={19} aria-hidden /> : x.stopId ? <OctagonPause size={19} aria-hidden /> : <Play size={19} aria-hidden />}
                title={x.m.code}
                note={x.stopId ? `${x.reason}, ${spanText(minutesBetween(x.from!, now))}${x.breakdown ? `. Breakdown ${x.breakdown}` : ""}` : x.m.status === "maintenance" ? `${x.m.type}, in maintenance` : x.m.type}
                right={<span className="text-[13.5px] font-medium">{x.stopId ? "Standing" : x.m.status === "maintenance" ? "Maintenance" : "Running"}</span>}
              />
            </li>
          ))}
        </ul>
      )}
      <Modal open={!!open} onClose={() => setOpen(undefined)} title={open ? (open.stopId ? `${open.m.code} running again` : `Stop ${open.m.code}`) : ""}>
        {open &&
          (open.breakdown ? (
            <div className="space-y-4">
              <p>
                Breakdown {open.breakdown} is open on this machine. It runs again when maintenance closes the breakdown.
              </p>
              <ButtonLink href="/floor/breakdown">See breakdowns</ButtonLink>
            </div>
          ) : open.stopId ? (
            <EndForm id={open.stopId} minutes={minutesBetween(open.from!, now)} onDone={() => setOpen(undefined)} />
          ) : (
            <StartForm machine={open.m} now={now} onDone={() => setOpen(undefined)} />
          ))}
      </Modal>
    </div>
  );
}
