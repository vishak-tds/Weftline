"use client";

import Link from "next/link";
import { CalendarClock, Factory, PackageSearch, TriangleAlert } from "lucide-react";
import { diffDays, fmtDayShort, nDays } from "@/engine/dates";
import { fmtPct, fmtQu, ratioBp } from "@/engine/num";
import { DEPTS, DEPT_INFO } from "@/config/modules";
import { LOAD_UNIT_NAME, fmtLoad, weeklyLoad } from "@/domain/planning/capacity";
import { materialPlan } from "@/domain/planning/mrp";
import { planView, plansOf } from "@/domain/planning/tna";
import { HBars } from "@/ui/charts";
import { Card, CardHead, Empty, RoundLink } from "@/ui/kit";
import { AreaPage } from "@/ui/page";
import { Lines } from "@/ui/parts";
import { useMe, useQuery } from "@/ui/provider";
import { Stat } from "@/ui/stats";
import { Status } from "@/ui/status";

export default function PlanningPage() {
  return (
    <AreaPage area="planning" title="Planning overview" sub="Every open order's plan read against what really happened: late tasks, orders at risk, goods still to buy, and how full each department is." access={{ module: "planning" }}>
      <Overview />
    </AreaPage>
  );
}

const RISK_ORDER = { late: 0, risk: 1, ok: 2, done: 3 } as const;

function Overview() {
  const { today, tenant } = useMe();
  const x = useQuery(
    (r) => {
      const views = plansOf(r, tenant.id)
        .flatMap((p) => planView(r, p, today) ?? [])
        .sort((a, b) => RISK_ORDER[a.risk] - RISK_ORDER[b.risk] || (a.order.shipDate < b.order.shipDate ? -1 : 1));
      const mrp = materialPlan(r, tenant.id, today);
      const load = weeklyLoad(r, tenant.id, today, 2, views, mrp);
      const replans = views
        .flatMap((v) => v.plan.replans.map((p) => ({ p, v, by: r.get("users", p.by)?.name ?? "" })))
        .sort((a, b) => (a.p.at < b.p.at ? 1 : -1))
        .slice(0, 6);
      return { views, mrp, load, replans, buyer: new Map(views.map((v) => [v.order.id, r.get("parties", v.order.partyId)?.name ?? ""])) };
    },
    [today, tenant.id],
  );
  const late = x.views.filter((v) => v.risk === "late");
  const risk = x.views.filter((v) => v.risk === "risk");
  const critical = x.views.flatMap((v) => v.critical.map((t) => ({ t, v })));
  const toBuy = x.mrp.filter((m) => m.toBuy > 0);
  const buyLate = toBuy.filter((m) => m.late);
  const pct = (d: (typeof DEPTS)[number], w: number) => {
    const b = x.load.depts[d][w]!;
    return b.cap > 0 ? ratioBp(b.load, b.cap) : 0;
  };
  const busiest = [...DEPTS].sort((a, b) => pct(b, 0) - pct(a, 0))[0]!;
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 2xl:grid-cols-4">
        <Stat icon={<CalendarClock />} title="Orders behind plan" href="/planning/tna" hrefLabel="Time and action" value={String(late.length)} tone={late.length ? "bad" : risk.length ? "warn" : "good"} note={`${risk.length} more at risk, ${x.views.length} planned in all`} />
        <Stat icon={<TriangleAlert />} title="Key dates missed" href="/planning/tna" hrefLabel="Time and action" value={String(critical.length)} tone={critical.length ? "bad" : "good"} note={critical.length ? `Oldest: ${critical.sort((a, b) => b.t.late - a.t.late)[0]!.t.t.name.toLowerCase()}, ${nDays(critical[0]!.t.late)} late` : "No key date is past and open"} />
        <Stat icon={<PackageSearch />} title="Goods still to buy" href="/planning/materials" hrefLabel="Material plan" value={String(toBuy.length)} unit={toBuy.length === 1 ? "item" : "items"} tone={buyLate.length ? "bad" : toBuy.length ? "warn" : "good"} note={buyLate.length ? `${buyLate.length} needed sooner than a supplier can bring them` : toBuy.length ? "All can still arrive in time" : "Stock and open orders cover every need"} />
        <Stat icon={<Factory />} title="Fullest this week" href="/planning/capacity" hrefLabel="Capacity plan" value={fmtPct(pct(busiest, 0), 0)} unit={DEPT_INFO[busiest].name.toLowerCase()} tone={pct(busiest, 0) > 10_000 ? "bad" : pct(busiest, 0) > 8_500 ? "warn" : "good"} note="Of what the floor can do in a week, from its daily report targets" />
      </div>
      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[1.5fr_1fr]">
        <Card>
          <CardHead title="Orders that need a look" sub="Late or at risk, nearest ship date first." action={<RoundLink href="/planning/tna" label="Time and action" />} />
          {late.length + risk.length === 0 ? (
            <Empty title="Every order is on plan" />
          ) : (
            <Lines
              label="Orders that need a look"
              head={["Order", "Ships", "What is late", "Spare days", "Status"]}
              rows={[...late, ...risk].slice(0, 9).map((v) => ({
                key: v.order.id,
                note: x.buyer.get(v.order.id),
                cells: [
                  <Link key="o" className="whitespace-nowrap underline underline-offset-2" href={`/planning/tna?id=${v.plan.id}`}>
                    {v.order.number}
                  </Link>,
                  <span key="s" className="whitespace-nowrap">
                    {fmtDayShort(v.order.shipDate)}
                    <span className="block text-[12.5px] text-muted">in {nDays(diffDays(v.order.shipDate, today))}</span>
                  </span>,
                  <span key="w" className="block max-md:min-w-[14rem]">
                    {v.late.length ? v.late.map((t) => `${t.t.name} (${nDays(t.late)})`).join("; ") : v.stages.some((s) => s.state === "late") ? `${v.stages.filter((s) => s.state === "late").map((s) => DEPT_INFO[s.s.dept].name).join(", ")} behind its dates` : v.buffer < 0 ? `The plan now ends ${nDays(-v.buffer)} after the ship date` : "Little time left before shipping"}
                  </span>,
                  <span key="b" className="tnum">{v.buffer < 0 ? `${-v.buffer} short` : v.buffer}</span>,
                  <Status key="r" of="plan" value={v.risk} />,
                ],
              }))}
            />
          )}
        </Card>
        <Card>
          <CardHead title="Load this week" sub="Work planned for each department against what it can do in a week." action={<RoundLink href="/planning/capacity" label="Capacity plan" />} />
          <HBars
            label="Load this week by department"
            rows={DEPTS.map((d) => {
              const b = x.load.depts[d][0]!;
              return { key: d, name: DEPT_INFO[d].name, value: pct(d, 0), text: fmtPct(pct(d, 0), 0), note: `${fmtLoad(d, b.load)} of ${fmtLoad(d, b.cap)}`, href: `/planning/capacity?dept=${d}` };
            })}
          />
          <p className="mt-3 text-[12.5px] text-muted">Garments are counted in {LOAD_UNIT_NAME.min}, so a shirt weighs more than a T-shirt. Next week: {DEPTS.map((d) => `${DEPT_INFO[d].name.toLowerCase()} ${fmtPct(pct(d, 1), 0)}`).join(", ")}.</p>
        </Card>
      </div>
      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-2">
        <Card>
          <CardHead title="Goods to buy" sub="What stock and open purchase orders do not cover." action={<RoundLink href="/planning/materials?show=buy" label="Material plan" />} />
          {toBuy.length === 0 ? (
            <p className="text-muted">Nothing to buy for open orders.</p>
          ) : (
            <Lines
              label="Goods to buy"
              head={["Item", "To buy", "Needed by", "Status"]}
              right={[1]}
              rows={toBuy.slice(0, 7).map((m) => ({
                key: m.item.id,
                note: `${m.orders.length} ${m.orders.length === 1 ? "order" : "orders"}`,
                cells: [m.item.name, fmtQu(m.toBuy, m.item.uom), fmtDayShort(m.needBy), <Status key="s" of="shortage" value={m.late ? "late" : diffDays(m.needBy, today) < 21 ? "soon" : "ok"} />],
              }))}
            />
          )}
        </Card>
        <Card>
          <CardHead title="Latest changes to plans" sub="Every move is kept with its reason." />
          {x.replans.length === 0 ? (
            <p className="text-muted">No plan has been changed.</p>
          ) : (
            <ul className="divide-y divide-line">
              {x.replans.map(({ p, v, by }) => (
                <li key={`${v.plan.id}${p.at}${p.reason}`} className="py-2.5">
                  <Link href={`/planning/tna?id=${v.plan.id}`} className="font-medium underline-offset-2 hover:underline">
                    {v.order.number}
                  </Link>{" "}
                  <span className="text-muted">
                    {fmtDayShort(p.date)}, {by}: {p.at.toLowerCase()} moved from {fmtDayShort(p.was)} to {fmtDayShort(p.now)}
                  </span>
                  <span className="block text-[13.5px]">{p.reason}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
