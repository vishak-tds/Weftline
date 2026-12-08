"use client";

import { useState } from "react";
import { Pencil, Plus } from "lucide-react";
import { fmtDay, type Day } from "@/engine/dates";
import { fmtInt, fmtPct, fmtQty, fmtQu, type Milli } from "@/engine/num";
import { EFF_FLOOR } from "@/domain/daily";
import { lastPickDay, shedDay, shiftsDone } from "@/domain/weaving/queries";
import type { Unit } from "@/domain/schema";
import { Button, Drawer, Pill } from "@/ui/kit";
import { List, type Column } from "@/ui/list";
import { LoomDrawer } from "@/ui/loom";
import { DayStep, Figure, NoUnit, useUnit } from "@/ui/make";
import { AreaPage } from "@/ui/page";
import { useParam } from "@/ui/parts";
import { useCan, useMe, useQuery } from "@/ui/provider";
import { toneAbove } from "@/ui/tone";
import { PicksEntry } from "./entry";

export default function PicksPage() {
  const u = useUnit("weaving");
  return (
    <AreaPage area="weaving" title="Picks" sub="Picks, breaks and efficiency of every loom, shift by shift. Cloth is worked out from the picks." access={{ module: "weaving" }}>
      {u ? <Picks unit={u.unit} mine={u.mine} /> : <NoUnit dept="weaving" />}
    </AreaPage>
  );
}
interface DayRow {
  id: string;
  code: string;
  sort: string;
  picks: Record<string, number>;
  metres: Milli;
  effBp: number;
  warp: number;
  weft: number;
  lost: number;
}
function Picks({ unit, mine }: { unit: Unit; mine: boolean }) {
  const { today } = useMe();
  const can = useCan();
  const last = useQuery((r) => lastPickDay(r, unit.id, today), [unit.id, today]);
  const [picked, setDay] = useState<Day>();
  const day = picked ?? last;
  const [shift, setShift] = useState("");
  const [id, setId] = useParam("id");
  const x = useQuery(
    (r) => {
      const shifts = r.by("loomShifts", "date", day).filter((s) => s.unitId === unit.id);
      const m = new Map<string, DayRow & { effs: number[] }>();
      for (const s of shifts)
        for (const l of s.lines) {
          const loom = r.get("machines", l.loomId);
          const g = m.get(l.loomId) ?? { id: l.loomId, code: loom?.code ?? "", sort: r.get("items", r.get("loomRuns", l.runId)?.itemId ?? "")?.name ?? "", picks: {}, metres: 0, effBp: 0, warp: 0, weft: 0, lost: 0, effs: [] };
          g.picks[s.shift] = l.picks;
          g.metres += l.metres;
          g.warp += l.warp;
          g.weft += l.weft;
          g.lost += l.lost;
          if (l.picks) g.effs.push(l.effBp);
          m.set(l.loomId, g);
        }
      return { rows: [...m.values()].map(({ effs, ...g }) => ({ ...g, effBp: effs.length ? Math.round(effs.reduce((a, b) => a + b, 0) / effs.length) : 0 })).sort((a, b) => (a.code < b.code ? -1 : 1)), done: shiftsDone(r, unit.id, day), sum: shedDay(r, unit.id, day) };
    },
    [unit.id, day],
  );
  const columns: Column<DayRow>[] = [
    { key: "code", label: "Loom", value: (l) => l.code },
    { key: "sort", label: "Cloth", value: (l) => l.sort, roomy: true, wideOnly: true },
    ...unit.shifts.map((s): Column<DayRow> => ({ key: `p${s}`, label: `Picks ${s}`, right: true, value: (l) => l.picks[s] ?? 0, cell: (l) => (l.picks[s] === undefined ? "–" : fmtInt(l.picks[s]!)), wideOnly: true })),
    { key: "metres", label: "Cloth", right: true, value: (l) => l.metres / 1000, cell: (l) => fmtQu(l.metres, "m") },
    { key: "eff", label: "Efficiency", right: true, value: (l) => l.effBp / 100, cell: (l) => <Pill tone={toneAbove(l.effBp, EFF_FLOOR.weaving, 200)}>{fmtPct(l.effBp)}</Pill> },
    { key: "warp", label: "Warp breaks", right: true, value: (l) => l.warp, wideOnly: true },
    { key: "weft", label: "Weft breaks", right: true, value: (l) => l.weft, wideOnly: true },
    { key: "lost", label: "Minutes lost", right: true, value: (l) => l.lost, roomy: true, wideOnly: true },
  ];
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <DayStep day={day} onDay={setDay} max={today} />
        {can("weaving", "create") && mine && (
          <div className="flex flex-wrap gap-2">
            {unit.shifts.map((s) => (
              <Button key={s} variant={x.done.includes(s) ? "line" : "tint"} onClick={() => setShift(s)}>
                {x.done.includes(s) ? <Pencil size={15} aria-hidden /> : <Plus size={15} aria-hidden />}
                {x.done.includes(s) ? `Change shift ${s}` : `Enter shift ${s}`}
              </Button>
            ))}
          </div>
        )}
      </div>
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <Figure className="!bg-white shadow-card" label="Cloth" value={fmtQty(x.sum.metres)} unit="m" />
        <Figure className="!bg-white shadow-card" label="Efficiency" value={fmtPct(x.sum.effBp)} />
        <Figure className="!bg-white shadow-card" label="Breaks a loom a shift" value={((x.sum.warp + x.sum.weft) / 100).toFixed(1)} note={`${(x.sum.warp / 100).toFixed(1)} warp, ${(x.sum.weft / 100).toFixed(1)} weft`} />
        <Figure className="!bg-white shadow-card" label="Shifts entered" value={x.done.length} unit={`of ${unit.shifts.length}`} />
      </div>
      <List rows={x.rows} columns={columns} rowKey={(l) => l.id} rowLabel={(l) => l.code} onOpen={(l) => setId(l.id)} searchHint="Search looms" exportName={can("weaving", "export") ? `picks-${day}` : undefined} />
      <LoomDrawer id={id} onClose={() => setId("")} />
      <Drawer open={!!shift} onClose={() => setShift("")} width={880} title={`Picks, shift ${shift}`} sub={fmtDay(day)}>
        {shift && <PicksEntry key={`${day}|${shift}`} unit={unit} day={day} shift={shift} onDone={() => setShift("")} />}
      </Drawer>
    </div>
  );
}
