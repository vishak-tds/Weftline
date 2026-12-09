"use client";

import { Boxes, Gauge, Package, TriangleAlert } from "lucide-react";
import { addDays, fmtDayShort } from "@/engine/dates";
import { fmtInt, fmtPct, fmtQty, ratioBp } from "@/engine/num";
import { EFF_FLOOR, deptDay, lastFullDay } from "@/domain/daily";
import { checkFaults, floorBundles, lineRows, ordersOnFloor, packedByDay, type OrderProgress } from "@/domain/garments/queries";
import { pcsOf } from "@/domain/garments/commands";
import type { Unit } from "@/domain/schema";
import { FigureTable, HBars, LineChart, SERIES, TickBar, useTableView } from "@/ui/charts";
import { Card, CardHead, Empty, Pill, RoundLink } from "@/ui/kit";
import { MoreLink, NoUnit, useUnit } from "@/ui/make";
import { AreaPage } from "@/ui/page";
import { Lines } from "@/ui/parts";
import { useMe, useNow, useQuery } from "@/ui/provider";
import { Stat } from "@/ui/stats";
import { toneAbove } from "@/ui/tone";

export default function GarmentsPage() {
  const u = useUnit("garments");
  return (
    <AreaPage area="garments" title="Garment factory" sub="Cut, sewn, checked and packed: orders on the floor, lines against their targets, and faults." access={{ module: "garments" }}>
      {u ? <Factory unit={u.unit} /> : <NoUnit dept="garments" />}
    </AreaPage>
  );
}

function Factory({ unit }: { unit: Unit }) {
  const { today } = useMe();
  const now = useNow();
  const table = useTableView("gmt-output");
  const x = useQuery(
    (r) => {
      const yesterday = addDays(today, -1);
      const day = lastFullDay(r, "garments", yesterday);
      const lines = lineRows(r, unit.id, today, now).filter((l) => l.day);
      return {
        day,
        d: deptDay(r, "garments", day),
        byDay: packedByDay(r, unit.id, yesterday, 14),
        lines: lines.map((l) => ({ ...l, style: r.get("items", l.day!.itemId)?.name ?? "" })),
        orders: ordersOnFloor(r, unit.id),
        bundles: floorBundles(r, unit.id),
        faults: checkFaults(r, unit.id, addDays(today, -6), today),
      };
    },
    [today, unit.id, now],
  );
  const made = x.lines.reduce((a, l) => a + l.made, 0);
  const target = x.lines.reduce((a, l) => a + l.target, 0);
  const smvMade = x.lines.reduce((a, l) => a + l.made * l.smv, 0);
  const minutes = x.lines.reduce((a, l) => a + (l.target && l.effBp ? (l.made * l.smv) / l.effBp : 0), 0);
  const eff = minutes ? Math.round(smvMade / minutes) : 0;
  const defects = x.lines.reduce((a, l) => a + (l.day?.defects ?? []).reduce((s, v) => s + v, 0), 0);
  const dhu = made ? Math.round((defects * 10_000) / made) : 0;
  const wip = x.bundles.reduce((a, k) => a + pcsOf(k), 0);
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 2xl:grid-cols-4">
        <Stat icon={<Package />} title={`Packed on ${fmtDayShort(x.day)}`} href="/daily?dept=garments" hrefLabel="Daily reports" value={fmtQty(x.d.qty)} unit="pcs" tone={toneAbove(ratioBp(x.d.qty, x.d.target), 10_000, 300)}>
          <TickBar value={x.d.qty} max={Math.max(1, x.d.target) * 1.15} goal={x.d.target} left={`${fmtPct(ratioBp(x.d.qty, x.d.target))} of target`} right={`Target ${fmtQty(x.d.target)}`} label={`${fmtQty(x.d.qty)} of ${fmtQty(x.d.target)} pieces`} />
        </Stat>
        <Stat icon={<Gauge />} title="Lines today" href="/garments/hourly" hrefLabel="Hourly board" value={target ? fmtPct(eff, 0) : "–"} tone={target ? toneAbove(eff, EFF_FLOOR.garments, 300) : undefined}>
          <TickBar value={made} max={Math.max(1, target) * 1.15} goal={target} left={`${fmtInt(made)} of ${fmtInt(target)} pieces so far`} right={`${x.lines.length} lines`} label={`${fmtInt(made)} of ${fmtInt(target)} pieces`} />
        </Stat>
        <Stat icon={<TriangleAlert />} title="Faults today" href="/garments/checking" hrefLabel="Checking" value={made ? (dhu / 100).toFixed(1) : "–"} unit={made ? "a hundred" : undefined} tone={!made ? undefined : dhu <= 500 ? "good" : dhu <= 800 ? "warn" : "bad"} note={`${fmtInt(defects)} faults at the line ends. Aim 5 or fewer for every hundred pieces.`} />
        <Stat icon={<Boxes />} title="On the floor" href="/garments/bundles" hrefLabel="Bundles" value={fmtInt(wip)} unit="pcs" note={`${x.bundles.length} bundles between cutting and packing`} />
      </div>
      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[1.4fr_1fr]">
        <Card>
          <CardHead title="Sewn and packed" sub="Pieces a day: off the lines, and into cartons." action={table.toggle} />
          {table.asTable ? (
            <FigureTable label="Sewn and packed by day" head={["Day", "Sewn", "Packed"]} rows={x.byDay.map((d) => [fmtDayShort(d.day), fmtInt(d.sewn), fmtInt(d.packed)])} />
          ) : x.byDay.every((d) => !d.sewn && !d.packed) ? (
            <Empty title="Nothing sewn or packed in two weeks" />
          ) : (
            <LineChart
              label="Sewn and packed by day"
              labels={x.byDay.map((d) => fmtDayShort(d.day))}
              series={[
                { name: "Sewn", color: SERIES[0], values: x.byDay.map((d) => d.sewn) },
                { name: "Packed", color: SERIES[1], values: x.byDay.map((d) => d.packed) },
              ]}
              fmt={(v) => Math.round(v).toLocaleString("en-IN")}
            />
          )}
        </Card>
        <Card>
          <CardHead title="Faults, 7 days" sub="Pieces rejected or sent for rework at checking." action={<RoundLink href="/garments/checking" label="Checking" />} />
          {x.faults.length === 0 ? <Empty title="No fault found" /> : <HBars label="Faults at checking" rows={x.faults.slice(0, 6).map((f) => ({ key: f.code, name: f.name, value: f.pcs, text: `${f.pcs} pcs` }))} />}
        </Card>
      </div>
      <Card>
        <CardHead title="Orders on the floor" sub="Pieces at each stage against the order, earliest ship date first." action={<RoundLink href="/garments/cutting" label="Cutting" />} />
        {x.orders.length === 0 ? (
          <Empty title="No garment order on the floor" />
        ) : (
          <Lines
            label="Orders on the floor"
            head={["Order", "Ships", "Ordered", "Cut", "On lines", "Sewn", "Packed", "Rejected"]}
            right={[2, 3, 4, 5, 6, 7]}
            rows={x.orders.map((o: OrderProgress) => ({
              key: o.order.id,
              note: o.order.number,
              cells: [
                <MoreLink key="o" href={`/orders/book/${o.order.id}`}>{o.order.buyerPo}</MoreLink>,
                o.order.shipDate < today ? <Pill key="s" tone="bad">{fmtDayShort(o.order.shipDate)}, late</Pill> : fmtDayShort(o.order.shipDate),
                fmtInt(o.ordered),
                `${fmtInt(o.cut)} · ${fmtPct(ratioBp(o.cut, o.ordered), 0)}`,
                fmtInt(o.line),
                fmtInt(o.sewn),
                `${fmtInt(o.packed)} · ${fmtPct(ratioBp(o.packed, o.ordered), 0)}`,
                o.rejected ? fmtInt(o.rejected) : "–",
              ],
            }))}
          />
        )}
      </Card>
      <Card>
        <CardHead title="Lines today" sub="Pieces so far against the target for the hours gone." action={<RoundLink href="/garments/lines" label="Line balance" />} />
        {x.lines.length === 0 ? (
          <p className="text-muted">No line has logged an hour today.</p>
        ) : (
          <Lines
            label="Lines today"
            head={["Line", "Style", "Made", "Target", "Efficiency", "Faults a hundred"]}
            right={[2, 3, 4, 5]}
            rows={x.lines.map((l) => ({ key: l.line.id, cells: [<MoreLink key="l" href={`/garments/lines?id=${l.line.id}`}>{l.line.code}</MoreLink>, l.style, fmtInt(l.made), fmtInt(l.target), l.target ? fmtPct(l.effBp, 0) : "–", (l.dhu / 100).toFixed(1)] }))}
          />
        )}
      </Card>
    </div>
  );
}
