"use client";

import { Activity, Boxes, Gauge as GaugeIcon, IndianRupee, Stamp, TriangleAlert, Waypoints, Zap } from "lucide-react";
import { DEPTS, DEPT_INFO, type Dept } from "@/config/modules";
import { fmtDayShort } from "@/engine/dates";
import { fmtMoneyShort, fmtPct, fmtQty, ratioBp } from "@/engine/num";
import { EFF_FLOOR, type Alert } from "@/domain/daily";
import { approvalsFor, cashPosition, groupSummary, stockByStage } from "@/domain/overview";
import { HBars, TickBar, TickHistogram, TickRows, FigureTable, useTableView } from "@/ui/charts";
import { Card, CardHead, Empty, RoundLink } from "@/ui/kit";
import { useCan, useMe, useQuery } from "@/ui/provider";
import { toneAbove } from "@/ui/tone";
import { fmtMoment } from "@/engine/dates";
import { AlertList, MiniStat, Stat } from "@/ui/stats";
import { PersonRow } from "@/ui/frame";

/** The same colour a department has everywhere else. */
const DEPT_COLOR: Record<Dept, string> = { spinning: "#7d6544", weaving: "#4252b0", knitting: "#1f7079", processing: "#a1405f", garments: "#6a4c9c" };

export function GroupHub({ days, alerts }: { days: number; alerts: Alert[] }) {
  const { user, today, tenant } = useMe();
  const can = useCan();
  const d = useQuery(
    (r) => {
      const sum = groupSummary(r, today, days);
      const approvals = approvalsFor(r, user);
      return { sum, stock: stockByStage(r, tenant.id), cash: can("accounts") ? cashPosition(r, tenant.id) : null, approvals, people: Object.fromEntries(r.all("users").map((u) => [u.id, u])) };
    },
    [today, days, user, tenant.id, can],
  );
  const table = useTableView("power used");
  const met = d.sum.filter((x) => x.targetBp >= 10_000).length;
  const aboveFloor = d.sum.filter((x) => x.now.effBp >= EFF_FLOOR[x.dept]).length;
  const stockTotal = d.stock.reduce((a, s) => a + s.value, 0);
  const wip = d.stock.filter((s) => ["yarn", "grey", "finished"].includes(s.key)).reduce((a, s) => a + s.value, 0);
  const power = d.sum[0]!.series.map((_, i) => d.sum.reduce((a, s) => a + (s.series[i]?.powerKwh ?? 0), 0));
  const powerDays = d.sum[0]!.series.map((x) => x.date);
  const low = [...d.sum].sort((a, b) => a.now.effBp - EFF_FLOOR[a.dept] - (b.now.effBp - EFF_FLOOR[b.dept]))[0]!;

  return (
    <div className="space-y-4 md:space-y-5">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 min-[87rem]:grid-cols-4">
        <Stat icon={<Activity />} title="On target" href="/daily" hrefLabel="Open daily reports" value={`${met}`} unit={`of ${d.sum.length} departments`} tone={met === d.sum.length ? "good" : met >= 3 ? "warn" : "bad"}>
          <TickBar label={`${met} of ${d.sum.length} departments met target`} value={met} max={d.sum.length} left="Last full day" right={`${aboveFloor} above efficiency floor`} />
        </Stat>
        <Stat icon={<GaugeIcon />} title={`${low.name} efficiency`} href={`/hub/${low.dept}`} hrefLabel={`Open ${low.name}`} value={fmtPct(low.now.effBp)} tone={toneAbove(low.now.effBp, EFF_FLOOR[low.dept], 200)}>
          <TickBar label={`Efficiency ${fmtPct(low.now.effBp)}`} value={low.now.effBp} max={10_000} goal={EFF_FLOOR[low.dept]} left="Furthest from its floor" right={`Floor ${fmtPct(EFF_FLOOR[low.dept], 0)}`} />
        </Stat>
        <Stat icon={<Boxes />} title="Own stock" href="/masters" hrefLabel="Open masters" value={fmtMoneyShort(stockTotal)}>
          <TickBar label={`${fmtPct(ratioBp(wip, stockTotal))} of stock is yarn and fabric`} value={wip} max={stockTotal} left="Yarn and fabric" right={fmtPct(ratioBp(wip, stockTotal))} />
        </Stat>
        {d.cash ? (
          <Stat icon={<IndianRupee />} title="Cash and bank" value={fmtMoneyShort(d.cash.cash + d.cash.bank + d.cash.fx)}>
            <TickBar label="Cash and bank against working capital borrowing" value={d.cash.cash + d.cash.bank + d.cash.fx} max={d.cash.cash + d.cash.bank + d.cash.fx + d.cash.cashCredit + d.cash.packingCredit} left="Held" right={`${fmtMoneyShort(d.cash.cashCredit + d.cash.packingCredit)} drawn`} />
          </Stat>
        ) : (
          <Stat icon={<Zap />} title="Power, last full day" value={fmtQty(d.sum.reduce((a, s) => a + s.now.powerKwh, 0))} unit="kWh">
            <TickBar label="Spinning share of power" value={d.sum[0]!.now.powerKwh} max={d.sum.reduce((a, s) => a + s.now.powerKwh, 0)} left="Spinning" right={fmtPct(ratioBp(d.sum[0]!.now.powerKwh, d.sum.reduce((a, s) => a + s.now.powerKwh, 0)))} />
          </Stat>
        )}
      </div>

      <Card>
        <CardHead icon={<Waypoints />} title="Fibre to shipment" sub={`Share of target reached each day, ${days} days. The line marks 100%; ticks start at 80%.`} />
        <TickRows
          rows={d.sum.map((s) => ({
            key: s.dept,
            name: s.name,
            href: `/hub/${s.dept}`,
            text: fmtPct(s.targetBp, 0),
            tone: toneAbove(s.targetBp, 10_000, 300),
            color: DEPT_COLOR[s.dept],
            cells: s.series.map((x) => ({
              key: x.date,
              label: fmtDayShort(x.date),
              bp: x.shifts ? ratioBp(x.qty, x.target) : null,
              tip: {
                title: fmtDayShort(x.date),
                rows: [
                  { label: "Output", value: `${fmtQty(x.qty)} ${DEPT_INFO[s.dept].uom}` },
                  { label: "Target", value: `${fmtQty(x.target)} ${DEPT_INFO[s.dept].uom}` },
                  { label: "Reached", value: fmtPct(ratioBp(x.qty, x.target)) },
                ],
              },
            })),
          }))}
        />
        <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
          {d.sum.map((s) => (
            <MiniStat key={s.dept} label={`${s.name}, ${fmtDayShort(s.day)}`} value={fmtQty(s.now.qty)} unit={DEPT_INFO[s.dept].uom} />
          ))}
        </div>
      </Card>

      <div className="grid grid-cols-1 items-start gap-4 md:gap-5 lg:grid-cols-2">
        <div className="grid grid-cols-1 gap-4 md:gap-5">
          <Card>
            <CardHead icon={<TriangleAlert />} title="Needs attention" sub="Worst first" />
            <AlertList alerts={alerts.slice(0, 6)} />
          </Card>
          <Card>
            <CardHead icon={<Zap />} title="Power used" sub="All five departments, thousand kWh a day" action={table.toggle} />
            {table.asTable ? (<FigureTable label="Power used" head={["Day", "kWh"]} rows={powerDays.map((p, i) => [fmtDayShort(p), fmtQty(power[i] ?? 0)])} />) : (
              <TickHistogram
                label="Power used per day"
                fmt={(v) => `${Math.round(v / 1_000_000)}`}
                height={190}
                bars={powerDays.map((p, i) => ({
                  key: p,
                  label: fmtDayShort(p),
                  value: power[i] ?? 0,
                  tip: { title: fmtDayShort(p), rows: [...d.sum.map((s) => ({ label: s.name, value: fmtQty(s.series[i]?.powerKwh ?? 0), color: DEPT_COLOR[s.dept] })), { label: "Total kWh", value: fmtQty(power[i] ?? 0) }] },
                }))}
              />
            )}
          </Card>
        </div>
        <div className="grid grid-cols-1 gap-4 md:gap-5">
          <Card>
            <CardHead icon={<Boxes />} title="Stock by stage" sub={`${fmtMoneyShort(stockTotal)} at cost, own stock only`} />
            <HBars label="Stock by stage" rows={d.stock.map((s) => ({ key: s.key, name: s.name, value: s.value, text: fmtMoneyShort(s.value), note: fmtPct(ratioBp(s.value, stockTotal), 0) }))} />
          </Card>
          <Card>
            <CardHead icon={<Stamp />} title="Waiting for you" sub={d.approvals.length ? `${d.approvals.length} to decide` : undefined} action={<RoundLink href="/approvals" label="Open approvals" />} />
            {d.approvals.length === 0 ? (
              <Empty title="Nothing is waiting">Requests that need your decision appear here.</Empty>
            ) : (
              <ul className="divide-y divide-line">
                {d.approvals.slice(0, 5).map((a) => {
                  const by = d.people[a.requestedBy];
                  return (
                    <li key={a.id} className="flex items-center justify-between gap-3 py-3 first:pt-0">
                      <PersonRow name={by?.name ?? "Unknown"} title={`${a.title} · ${fmtMoment(a.at)}`} />
                      <span className="tnum flex-none text-[13.5px]">{a.amount ? fmtMoneyShort(a.amount) : "No limit set"}</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </div>
      </div>
      <p className="text-[12.5px] text-muted">Purchases, transfers, issues and counts already post to stock and the books. Production, sales invoices and payments start posting as those modules are added. Departments shown: {DEPTS.length}.</p>
    </div>
  );
}
