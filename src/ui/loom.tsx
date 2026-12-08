"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { addDays, fmtDayShort, fmtMoment } from "@/engine/dates";
import { fmtInt, fmtPct, fmtQty, fmtQu } from "@/engine/num";
import { inScope } from "@/domain/core";
import { findPlace } from "@/domain/org/places";
import { machineSpec } from "@/domain/production/machine";
import { freeHere } from "@/domain/production/post";
import { countOf } from "@/domain/weaving/calc";
import { dropPlan, fellBeam, gaitLoom, planLoom } from "@/domain/weaving/commands";
import { beamRows, freeBeams, lastShifts, loomRow, type LoomRow } from "@/domain/weaving/queries";
import { Button, Drawer, Modal, Toggle } from "./kit";
import { FPick, useForm } from "./fields";
import { Figure, useShiftNow } from "./make";
import { Facts, FormError, Lines } from "./parts";
import { useCan, useMe, useNow, useQuery, useRun } from "./provider";
import { StopPanel } from "./stops";

/** Everything about one loom: what it weaves, what comes next, and whether it stands. */
export function LoomDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const { today } = useMe();
  const row = useQuery(
    (r) => {
      const m = r.get("machines", id);
      return m && loomRow(r, m, lastShifts(r, m.unitId, today).get(m.id));
    },
    [id, today],
  );
  return (
    <Drawer open={!!row} onClose={onClose} width={720} title={row?.loom.code ?? ""} sub={row && `${row.loom.type}, ${row.loom.make}, ${row.loom.capacity}`}>
      {row && <View key={row.loom.id} x={row} />}
    </Drawer>
  );
}
function View({ x }: { x: LoomRow }) {
  const can = useCan();
  const run = useRun();
  const now = useNow();
  const { user, today } = useMe();
  const unit = useQuery((r) => r.get("units", x.loom.unitId)!, [x.loom.unitId]);
  const at = useShiftNow(unit);
  const [off, setOff] = useState(false);
  const [keep, setKeep] = useState(false);
  const [bad, setBad] = useState("");
  const may = can("weaving", "create") && inScope(user, x.loom.unitId);
  const d = useQuery(
    (r) => {
      const shifts = [];
      for (let k = 0; k < 6; k++)
        for (const s of r.by("loomShifts", "date", addDays(today, -k))) {
          const l = s.lines.find((y) => y.loomId === x.loom.id);
          if (l) shifts.push({ s, l });
        }
      return {
        shifts: shifts.sort((a, b) => (a.s.date + a.s.shift < b.s.date + b.s.shift ? 1 : -1)).slice(0, 9),
        past: r.by("loomRuns", "loom", x.loom.id).filter((y) => y.status === "done").slice(-5).reverse().map((y) => ({ y, beam: r.get("pkgs", y.beamId)?.code ?? "", sort: r.get("items", y.itemId)?.name ?? "" })),
        nextBeam: r.get("pkgs", x.next?.beamId ?? ""),
        nextSort: r.get("items", x.next?.itemId ?? ""),
        weft: r.get("items", x.run?.weftId ?? "")?.name ?? "",
      };
    },
    [x, today],
  );
  const fellNow = () => {
    const res = run(fellBeam, { id: x.run!.id, date: at.date, shift: at.shift, keep }, `${x.beam?.code} taken off ${x.loom.code}.`);
    if (res.ok) setOff(false);
    else setBad(res.message);
  };
  return (
    <div className="space-y-6">
      <StopPanel machine={x.loom} />
      <section>
        <h3 className="mb-3 text-[15px] font-medium">On the loom</h3>
        {x.run && x.sort ? (
          <>
            <div className="mb-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <Figure label="Cloth left on beam" value={fmtQty(x.left)} unit="m" />
              <Figure label="Woven, not doffed" value={fmtQty(x.onLoom)} unit="m" />
              <Figure label="Last three shifts" value={fmtQty(x.perDay)} unit="m" />
              <Figure label="Beam finishes in" value={x.days === undefined ? "–" : x.days.toFixed(1)} unit={x.days === undefined ? "" : "days"} />
            </div>
            <Facts
              rows={[
                ["Cloth", x.sort.name],
                ["Construction", `${x.sort.attrs.epi} × ${x.sort.attrs.ppi}, ${x.sort.attrs.warpNe}s × ${x.sort.attrs.weftNe}s`],
                ["Beam", <Link key="b" className="underline underline-offset-2" href={`/stock/packages?id=${x.run.beamId}`}>{x.beam?.code}</Link>],
                ["Weft", d.weft],
                ["Started", x.run.startedAt ? fmtMoment(x.run.startedAt) : ""],
                ["Order", x.order ? <Link key="o" className="underline underline-offset-2" href={`/orders/book/${x.order.id}`}>{x.order.buyerPo}</Link> : "For stock"],
              ]}
            />
            {may && can("weaving", "edit") && (
              <Button small className="mt-3" onClick={() => (setOff(true), setBad(""))}>
                Take beam off
              </Button>
            )}
          </>
        ) : (
          <p className="text-muted">No beam on this loom.</p>
        )}
      </section>
      <section>
        <h3 className="mb-3 text-[15px] font-medium">Next beam</h3>
        {x.next ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-[20px] bg-well px-4 py-3">
            <p>
              <span className="font-medium">{d.nextBeam?.code}</span>, {d.nextSort?.name}, {fmtQu(x.next.metres, "m")}
              <span className="block text-[13px] text-muted">Planned on {fmtDayShort(x.next.plannedOn)}</span>
            </p>
            {may && (
              <div className="flex gap-2">
                <Button small onClick={() => run(dropPlan, { id: x.next!.id }, "Taken off the plan.")}>
                  Take off plan
                </Button>
                {!x.run && (
                  <Button small variant="dark" onClick={() => run(gaitLoom, { id: x.next!.id, at: now }, `${x.loom.code} started.`)}>
                    Start on loom
                  </Button>
                )}
              </div>
            )}
          </div>
        ) : may ? (
          <PlanForm loom={x} />
        ) : (
          <p className="text-muted">No beam planned.</p>
        )}
      </section>
      {d.shifts.length > 0 && (
        <section>
          <h3 className="mb-2 text-[15px] font-medium">Last shifts</h3>
          <Lines label="Last shifts" head={["Shift", "Picks", "Cloth", "Efficiency", "Warp breaks", "Weft breaks", "Minutes lost"]} right={[1, 2, 3, 4, 5, 6]} rows={d.shifts.map(({ s, l }) => ({ key: s.id, cells: [`${fmtDayShort(s.date)}, ${s.shift}`, fmtInt(l.picks), fmtQu(l.metres, "m"), fmtPct(l.effBp), l.warp, l.weft, l.lost] }))} />
        </section>
      )}
      {d.past.length > 0 && (
        <section>
          <h3 className="mb-2 text-[15px] font-medium">Beams woven before</h3>
          <Lines label="Beams woven before" head={["Beam", "Cloth", "Doffed", "Ended"]} right={[2]} rows={d.past.map(({ y, beam, sort }) => ({ key: y.id, cells: [beam, sort, fmtQu(y.doffed, "m"), y.endedAt ? fmtMoment(y.endedAt) : ""] }))} />
        </section>
      )}
      <Modal
        open={off}
        onClose={() => setOff(false)}
        title={`Take ${x.beam?.code ?? "the beam"} off ${x.loom.code}?`}
        footer={
          <>
            <Button onClick={() => setOff(false)}>Cancel</Button>
            <Button variant="dark" onClick={fellNow}>
              Take off
            </Button>
          </>
        }
      >
        <p className="mb-4 text-muted">Cloth left on the beam: {fmtQu(x.left, "m")}. A finished beam leaves at most 60 m, which is posted as waste. Send the beam back to store if more is left.</p>
        <div className="flex items-center justify-between gap-3">
          <span>Send the beam back to store</span>
          <Toggle label="Send the beam back to store" checked={keep} onChange={setKeep} />
        </div>
        <div className="mt-4">
          <FormError message={bad} />
        </div>
      </Modal>
    </div>
  );
}

export function PlanForm({ loom, onDone }: { loom: LoomRow; onDone?: () => void }) {
  const run = useRun();
  const unitId = loom.loom.unitId;
  const x = useQuery(
    (r) => {
      const width = machineSpec(loom.loom).widthCm;
      const fits = freeBeams(beamRows(r, unitId)).filter((b) => b.sort && (!width || Math.round(Number(b.sort.attrs.widthIn) * 2.54) <= width));
      // The same cloth first: it needs no new drawing-in.
      fits.sort((a, b) => Number(b.sort!.id === loom.sort?.id) - Number(a.sort!.id === loom.sort?.id));
      const store = findPlace(r, unitId, "yarn");
      const floor = findPlace(r, unitId, "floor");
      const yarns = r.by("items", "kind", "yarn").filter((y) => y.active).map((y) => ({ y, free: (store ? freeHere(r, y.id, store.id) : 0) + (floor ? freeHere(r, y.id, floor.id) : 0) }));
      return { fits, yarns };
    },
    [loom.loom.id, loom.sort?.id],
  );
  const form = useForm({ beamId: x.fits[0]?.beam.id ?? "", weftId: "" });
  const beam = x.fits.find((b) => b.beam.id === form.v.beamId);
  const wefts = useMemo(() => {
    const want = Number(beam?.sort?.attrs.weftNe ?? 0);
    return x.yarns.filter(({ y }) => Math.abs(countOf(y) - want) <= want * 0.05).sort((a, b) => b.free - a.free);
  }, [beam, x.yarns]);
  const weftId = wefts.some((w) => w.y.id === form.v.weftId) ? form.v.weftId : (wefts[0]?.y.id ?? "");
  const save = () => {
    const res = run(planLoom, { unitId, loomId: loom.loom.id, beamId: form.v.beamId, weftId }, `Beam planned for ${loom.loom.code}.`);
    if (res.ok) onDone?.();
    else form.setErrors({ ...res.fields, "": res.message });
  };
  if (x.fits.length === 0) return <p className="text-muted">No free beam in store fits this loom.</p>;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FPick label="Beam" required options={x.fits.map((b) => ({ value: b.beam.id, label: `${b.beam.code}, ${b.sort!.name}`, note: fmtQu(b.metres, "m") }))} {...form.f("beamId")} />
        <FPick label="Weft" required options={wefts.map((w) => ({ value: w.y.id, label: w.y.name, note: `${fmtQu(w.free, "kg")} here` }))} {...form.f("weftId")} value={weftId} />
      </div>
      <FormError message={form.errors[""]} />
      <div className="flex justify-end">
        <Button variant="dark" onClick={save}>
          Plan this beam
        </Button>
      </div>
    </div>
  );
}
