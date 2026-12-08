"use client";

import { useState } from "react";
import Link from "next/link";
import { fmtDayShort } from "@/engine/dates";
import { fmtQty, fmtQu } from "@/engine/num";
import { machineSpec } from "@/domain/production/machine";
import { planLoom } from "@/domain/weaving/commands";
import { countOf } from "@/domain/weaving/calc";
import { beamRows, loomRows, type BeamRow } from "@/domain/weaving/queries";
import { findPlace } from "@/domain/org/places";
import { freeHere } from "@/domain/production/post";
import type { Unit } from "@/domain/schema";
import { Button, Drawer } from "@/ui/kit";
import { FPick, useForm } from "@/ui/fields";
import { List, type Column } from "@/ui/list";
import { Figure, NoUnit, useUnit } from "@/ui/make";
import { AreaPage } from "@/ui/page";
import { Facts, FormError, useParam } from "@/ui/parts";
import { useCan, useMe, useQuery, useRun } from "@/ui/provider";
import { Status, statusOptions, statusText } from "@/ui/status";

export default function BeamsPage() {
  const u = useUnit("weaving");
  return (
    <AreaPage area="weaving" title="Beams" sub="Weaver's beams in store, planned for a loom, and running." access={{ module: "weaving" }}>
      {u ? <Beams unit={u.unit} mine={u.mine} /> : <NoUnit dept="weaving" />}
    </AreaPage>
  );
}
function Beams({ unit, mine }: { unit: Unit; mine: boolean }) {
  const can = useCan();
  const [id, setId] = useParam("id");
  const rows = useQuery((r) => beamRows(r, unit.id), [unit.id]);
  const store = rows.filter((b) => b.state === "store");
  const columns: Column<BeamRow>[] = [
    { key: "code", label: "Beam", value: (b) => b.beam.code },
    { key: "set", label: "Set", value: (b) => b.set?.number ?? "", wideOnly: true, roomy: true },
    { key: "sort", label: "Cloth", value: (b) => b.sort?.name ?? "" },
    { key: "kg", label: "Warp", right: true, value: (b) => b.beam.qty / 1000, cell: (b) => fmtQu(b.beam.qty, "kg"), wideOnly: true },
    { key: "metres", label: "Cloth it gives", right: true, value: (b) => b.metres / 1000, cell: (b) => fmtQu(b.metres, "m") },
    { key: "loom", label: "Loom", value: (b) => b.loom?.code ?? "", cell: (b) => b.loom?.code ?? "–" },
    { key: "state", label: "Where", value: (b) => statusText("beam", b.state), cell: (b) => <Status of="beam" value={b.state} /> },
  ];
  const open = rows.find((b) => b.beam.id === id);
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <Figure className="!bg-white shadow-card" label="In store" value={store.length} unit="beams" />
        <Figure className="!bg-white shadow-card" label="Cloth they give" value={fmtQty(store.reduce((a, b) => a + b.metres, 0))} unit="m" />
        <Figure className="!bg-white shadow-card" label="Planned for a loom" value={rows.filter((b) => b.state === "planned").length} />
        <Figure className="!bg-white shadow-card" label="On looms" value={rows.filter((b) => b.state === "running").length} />
      </div>
      <List rows={rows} columns={columns} rowKey={(b) => b.beam.id} rowLabel={(b) => b.beam.code} onOpen={(b) => setId(b.beam.id)} searchHint="Search beams" filters={[{ key: "state", label: "Where", options: statusOptions("beam"), test: (b, v) => b.state === v }]} exportName={can("weaving", "export") ? "beams" : undefined} />
      <Drawer open={!!open} onClose={() => setId("")} width={600} title={open?.beam.code ?? ""} sub={open?.sort?.name}>
        {open && <One b={open} unit={unit} mine={mine} />}
      </Drawer>
    </div>
  );
}
function One({ b, unit, mine }: { b: BeamRow; unit: Unit; mine: boolean }) {
  const can = useCan();
  return (
    <div className="space-y-6">
      <Status of="beam" value={b.state} />
      <div className="grid grid-cols-2 gap-2.5">
        <Figure label="Warp on it" value={fmtQty(b.beam.qty)} unit="kg" />
        <Figure label="Cloth it gives" value={fmtQty(b.metres)} unit="m" />
      </div>
      <Facts
        rows={[
          ["Warp set", b.set ? <Link key="s" className="underline underline-offset-2" href={`/weaving/warping?id=${b.set.id}`}>{b.set.number}</Link> : ""],
          ["Ends", String(b.beam.attrs.ends ?? "")],
          ["Sized on", b.set?.sizedOn ? fmtDayShort(b.set.sizedOn) : ""],
          ["Loom", b.loom ? <Link key="l" className="underline underline-offset-2" href={`/weaving/looms?id=${b.loom.id}`}>{b.loom.code}</Link> : ""],
          ["Label", <Link key="k" className="underline underline-offset-2" href={`/stock/packages?id=${b.beam.id}`}>Package record</Link>],
        ]}
      />
      {b.state === "store" && mine && can("weaving", "create") && <PlanToLoom b={b} unit={unit} />}
    </div>
  );
}
/** From the beam's side: which loom takes it next. Looms that run out first come first. */
function PlanToLoom({ b, unit }: { b: BeamRow; unit: Unit }) {
  const run = useRun();
  const { today } = useMe();
  const [done, setDone] = useState(false);
  const x = useQuery(
    (r) => {
      const cloth = Math.round(Number(b.sort?.attrs.widthIn ?? 0) * 2.54);
      const looms = loomRows(r, unit.id, today)
        .filter((l) => !l.next && (!machineSpec(l.loom).widthCm || cloth <= machineSpec(l.loom).widthCm))
        .sort((p, q) => Number(q.sort?.id === b.sort?.id) - Number(p.sort?.id === b.sort?.id) || (p.days ?? (p.run ? 99 : -1)) - (q.days ?? (q.run ? 99 : -1)));
      const store = findPlace(r, unit.id, "yarn");
      const want = Number(b.sort?.attrs.weftNe ?? 0);
      const wefts = r.by("items", "kind", "yarn").filter((y) => y.active && Math.abs(countOf(y) - want) <= want * 0.05).map((y) => ({ y, free: store ? freeHere(r, y.id, store.id) : 0 })).sort((p, q) => q.free - p.free);
      return { looms, wefts };
    },
    [b.beam.id, unit.id, today],
  );
  const form = useForm({ loomId: x.looms[0]?.loom.id ?? "", weftId: x.wefts[0]?.y.id ?? "" });
  if (done) return <p className="text-muted">Planned.</p>;
  const save = () => {
    const res = run(planLoom, { unitId: unit.id, ...form.v, beamId: b.beam.id }, `${b.beam.code} planned.`);
    if (res.ok) setDone(true);
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <section className="space-y-4">
      <h3 className="text-[15px] font-medium">Plan for a loom</h3>
      <FPick label="Loom" required options={x.looms.map((l) => ({ value: l.loom.id, label: l.loom.code, note: l.run ? `${l.sort?.code ?? ""}, ${l.days === undefined ? "running" : `${l.days.toFixed(1)} days left`}` : "No beam" }))} {...form.f("loomId")} />
      <FPick label="Weft" required options={x.wefts.map((w) => ({ value: w.y.id, label: w.y.name, note: `${fmtQu(w.free, "kg")} in store` }))} {...form.f("weftId")} />
      <FormError message={form.errors[""]} />
      <div className="flex justify-end">
        <Button variant="dark" onClick={save}>
          Plan this beam
        </Button>
      </div>
    </section>
  );
}
