"use client";

import { useState } from "react";
import Link from "next/link";
import { fmtDayShort } from "@/engine/dates";
import { fmtPct, fmtQty, MILLI, type Milli } from "@/engine/num";
import { balanceLine, hourTarget, saveLinePlan, styleSmv, techPackOf } from "@/domain/garments/commands";
import { garmentOrders, lineRows, planTarget, type LineRow } from "@/domain/garments/queries";
import type { Machine, TechPack, Unit } from "@/domain/schema";
import { Button, Drawer } from "@/ui/kit";
import { HBars } from "@/ui/charts";
import { FDate, FNum, FPick, useForm } from "@/ui/fields";
import { List, type Column } from "@/ui/list";
import { Figure, NoUnit, useUnit } from "@/ui/make";
import { AreaPage } from "@/ui/page";
import { Facts, FormError, History, Lines, useParam } from "@/ui/parts";
import { useCan, useMe, useNow, useQuery, useRun } from "@/ui/provider";
import { Status } from "@/ui/status";

export default function LinesPage() {
  const u = useUnit("garments");
  return (
    <AreaPage area="garments" title="Line balance" sub="Each sewing line is set up for one style. Its people are spread over the operations by their standard minutes, so no operation holds up the rest." access={{ module: "garments" }}>
      {u ? <LinesList unit={u.unit} mine={u.mine} /> : <NoUnit dept="garments" />}
    </AreaPage>
  );
}

function LinesList({ unit, mine }: { unit: Unit; mine: boolean }) {
  const can = useCan();
  const { today } = useMe();
  const now = useNow();
  const [id, setId] = useParam("id");
  const [setting, setSetting] = useState("");
  const rows = useQuery((r) => lineRows(r, unit.id, today, now).map((x) => ({ ...x, style: x.plan ? (r.get("items", x.plan.itemId)?.name ?? "") : "", order: x.plan ? r.get("salesOrders", x.plan.orderId) : undefined, perHour: x.plan ? planTarget(r, x.plan) : 0 })), [unit.id, today, now]);
  type Row = (typeof rows)[number];
  const columns: Column<Row>[] = [
    { key: "line", label: "Line", value: (x) => x.line.code },
    { key: "type", label: "Kind", value: (x) => x.line.type, wideOnly: true },
    { key: "style", label: "Style", value: (x) => x.style || "Nothing set up" },
    { key: "people", label: "People", right: true, value: (x) => x.plan?.operators ?? 0, cell: (x) => x.plan?.operators ?? "–" },
    { key: "hour", label: "An hour", right: true, value: (x) => x.perHour, cell: (x) => (x.perHour ? `${x.perHour} pcs` : "–"), wideOnly: true },
    { key: "made", label: "Made today", right: true, value: (x) => x.made, cell: (x) => (x.day ? `${x.made} of ${x.target}` : "–") },
    { key: "eff", label: "Efficiency", right: true, value: (x) => x.effBp, cell: (x) => (x.day && x.target ? fmtPct(x.effBp, 0) : "–"), roomy: true },
  ];
  const open = rows.find((x) => x.line.id === id);
  const set = rows.find((x) => x.line.id === setting);
  return (
    <>
      <List rows={rows} columns={columns} rowKey={(x) => x.line.id} rowLabel={(x) => x.line.code} onOpen={(x) => setId(x.line.id)} searchHint="Search lines or styles" filters={[{ key: "set", label: "Set up", options: [{ value: "yes", label: "Running a style" }, { value: "no", label: "Nothing set up" }], test: (x, v) => (v === "yes" ? !!x.plan : !x.plan) }]} exportName={can("garments", "export") ? "sewing-lines" : undefined} />
      <Drawer open={!!open} onClose={() => setId("")} width={760} title={open ? `${open.line.code}, ${open.line.name}` : ""} sub={open?.style || open?.line.type}>
        {open && <One x={open} mine={mine} onSetUp={() => (setId(""), setSetting(open.line.id))} />}
      </Drawer>
      <Drawer open={!!set} onClose={() => setSetting("")} width={720} title={set ? `Set up ${set.line.code}` : ""} sub={set?.plan ? `It now runs ${set.style}; that plan will be closed.` : set?.line.type}>
        {set && <SetUp unit={unit} line={set.line} onDone={() => (setSetting(""), setId(set.line.id))} />}
      </Drawer>
    </>
  );
}

function One({ x, mine, onSetUp }: { x: LineRow & { style: string; perHour: number; order?: { id: string; buyerPo: string } }; mine: boolean; onSetUp: () => void }) {
  const can = useCan();
  const tp = useQuery((r) => (x.plan ? techPackOf(r, x.plan.itemId) : undefined), [x.plan?.itemId]);
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        {x.plan ? <Status of="lineplan" value={x.plan.status} /> : <span className="text-[13.5px] text-muted">Nothing set up</span>}
        <span className="flex-1" />
        {mine && can("garments", "create") && (
          <Button small variant="dark" onClick={onSetUp}>
            {x.plan ? "Set up another style" : "Set up a style"}
          </Button>
        )}
      </div>
      {x.plan && (
        <>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <Figure label="People" value={x.plan.operators} note={`Since ${fmtDayShort(x.plan.startedOn)}`} />
            <Figure label="Minutes a piece" value={fmtQty(x.smv, 2)} note="Standard minutes" />
            <Figure label="An hour" value={x.perHour} unit="pcs" note={`At ${fmtPct(x.plan.targetEffBp, 0)}`} />
            <Figure label="Today" value={x.day ? x.made : "–"} unit={x.day ? `of ${x.target}` : undefined} note={x.day && x.target ? `${fmtPct(x.effBp, 0)} efficient` : "Nothing logged"} />
          </div>
          <Facts
            rows={[
              ["Style", x.style],
              ["Order", x.order ? <Link key="o" className="underline underline-offset-2" href={`/orders/book/${x.order.id}`}>{x.order.buyerPo}</Link> : ""],
              ["Line", `${x.line.type}, ${x.line.capacity}`],
              ["Faults today", x.day ? `${(x.dhu / 100).toFixed(1)} for every 100 pieces` : "–"],
            ]}
          />
          {tp && <Balance tp={tp} alloc={x.plan.alloc} operators={x.plan.operators} effBp={x.plan.targetEffBp} />}
          <History id={x.plan.id} />
        </>
      )}
    </div>
  );
}

/** How long one piece takes at each operation with the people given to it; the slowest sets the pace. */
function Balance({ tp, alloc, operators, effBp }: { tp: TechPack; alloc: { opId: string; operators: number }[]; operators: number; effBp: number }) {
  const rows = tp.ops.map((o) => {
    const n = alloc.find((a) => a.opId === o.id)?.operators ?? 1;
    return { o, n, cycle: Math.round(o.smv / n) };
  });
  const slowest = Math.max(...rows.map((r) => r.cycle));
  const pitch = Math.round(styleSmv(tp) / Math.max(1, operators));
  const bound = slowest ? Math.floor((60 * MILLI) / slowest) : 0;
  const target = hourTarget(operators, styleSmv(tp), effBp);
  return (
    <section className="space-y-3">
      <h3 className="text-[15px] font-medium">Operations</h3>
      <HBars label="Minutes a piece at each operation" rows={rows.map((r) => ({ key: r.o.id, name: `${r.o.name}${r.cycle === slowest ? ", slowest" : ""}`, value: r.cycle, text: `${fmtQty(r.cycle, 2)} min`, note: `${r.n} ${r.n === 1 ? "person" : "people"}` }))} />
      <p className="text-[13.5px]">
        Even pace would be {fmtQty(pitch, 2)} minutes a piece. The slowest operation takes {fmtQty(slowest, 2)}, so the line cannot pass {bound} pieces an hour at full speed; the target is {target} at {fmtPct(effBp, 0)}.
      </p>
      <Lines label="Operations and people" head={["Operation", "Stitch", "Stitches an inch", "Standard minutes", "People"]} right={[2, 3, 4]} rows={rows.map((r) => ({ key: r.o.id, cells: [r.o.name, r.o.stitch, r.o.spi || "–", fmtQty(r.o.smv, 2), r.n] }))} />
    </section>
  );
}

function SetUp({ unit, line, onDone }: { unit: Unit; line: Machine; onDone: () => void }) {
  const run = useRun();
  const { today, tenant } = useMe();
  const k = useQuery(
    (r) => {
      const orders = garmentOrders(r, tenant.id);
      const packs = new Map(r.by("items", "kind", "garment").map((i) => [i.id, techPackOf(r, i.id)]));
      return { orders, items: new Map(r.by("items", "kind", "garment").map((i) => [i.id, i])), packs };
    },
    [tenant.id],
  );
  const cap = Number(/\d+/.exec(line.capacity)?.[0] ?? 30);
  const form = useForm({ orderId: "", itemId: "", operators: cap as number | undefined, targetEffBp: 6500 as number | undefined, startedOn: today });
  const { v, errors } = form;
  const order = k.orders.find((o) => o.id === v.orderId);
  const styles = (order?.lines ?? []).map((l) => k.items.get(l.itemId)).filter((i) => !!i);
  const tp = k.packs.get(v.itemId);
  const alloc = tp && v.operators ? balanceLine(tp.ops, v.operators) : [];
  const save = () => {
    const res = run(saveLinePlan, { unitId: unit.id, lineId: line.id, orderId: v.orderId, itemId: v.itemId, startedOn: v.startedOn, operators: v.operators ?? 0, targetEffBp: v.targetEffBp ?? 0 }, `${line.code} set up.`);
    if (res.ok) onDone();
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FPick label="Order" required options={k.orders.map((o) => ({ value: o.id, label: `${o.number} · ${o.buyerPo}`, note: `Ships ${fmtDayShort(o.shipDate)}` }))} value={v.orderId} onChange={(orderId) => form.set({ orderId, itemId: k.orders.find((o) => o.id === orderId)?.lines[0]?.itemId ?? "" })} error={errors.orderId} />
        <FPick label="Style" required disabled={!order} options={styles.map((i) => ({ value: i.id, label: i.name, note: k.packs.get(i.id) ? `${fmtQty(styleSmv(k.packs.get(i.id)), 2)} min` : "No tech pack" }))} {...form.f("itemId")} />
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <FNum label="People" required dp={0} {...form.f("operators")} />
        <FNum label="Target efficiency" required scale={100} dp={0} unit="%" {...form.f("targetEffBp")} />
        <FDate label="From" required max={today} {...form.f("startedOn")} />
      </div>
      {tp ? (
        <section className="space-y-2">
          <p className="text-[13.5px]">
            {fmtQty(styleSmv(tp), 2)} standard minutes a piece. With {v.operators ?? 0} people at {fmtPct(v.targetEffBp ?? 0, 0)} the line should make {hourTarget(v.operators ?? 0, styleSmv(tp), v.targetEffBp ?? 0)} pieces an hour.
          </p>
          <Lines label="People for each operation" head={["Operation", "Standard minutes", "People"]} right={[1, 2]} rows={tp.ops.map((o, n) => ({ key: o.id, cells: [o.name, fmtQty(o.smv as Milli, 2), alloc[n]?.operators ?? "–"] }))} />
        </section>
      ) : (
        v.itemId && <p className="text-[13.5px] font-medium text-bad-ink">This style has no issued tech pack with operations.</p>
      )}
      <FormError message={errors[""]} />
      <div className="flex justify-end">
        <Button variant="dark" onClick={save}>
          Set up {line.code}
        </Button>
      </div>
    </div>
  );
}
