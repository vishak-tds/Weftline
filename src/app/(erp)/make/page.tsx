"use client";

import Link from "next/link";
import { ArrowUpRight, Calculator, Camera, Clock, OctagonPause, ScrollText, Smartphone, TriangleAlert, Wrench } from "lucide-react";
import { addDays, fmtDayShort, fmtMoment } from "@/engine/dates";
import { fmtInt, fmtPct, ratioBp } from "@/engine/num";
import { DEPT_INFO, type Dept } from "@/config/modules";
import { EFF_FLOOR, REJECT_CEILING, deptDay, lastFullDay, productionAlerts } from "@/domain/daily";
import { floorAlerts } from "@/domain/floor/queries";
import { openBreakdowns, openChecks, openStops } from "@/domain/production/queries";
import { minutesBetween } from "@/domain/production/shift";
import { TickBar } from "@/ui/charts";
import { ButtonLink, Card, CardHead, Empty, Pill } from "@/ui/kit";
import { Icon } from "@/ui/icon";
import { AreaPage } from "@/ui/page";
import { useCan, useMe, useNow, useQuery } from "@/ui/provider";
import { AlertList, Stat } from "@/ui/stats";
import { spanText } from "@/ui/stops";

const FLOORS: Dept[] = ["spinning", "weaving", "knitting"];
const ICON: Record<string, string> = { spinning: "spool", weaving: "grid-3x3", knitting: "circle-dot-dashed" };

export default function MakePage() {
  const can = useCan();
  const now = useNow();
  const { today, tenant } = useMe();
  const x = useQuery(
    (r) => {
      const yesterday = addDays(today, -1);
      const floors = FLOORS.map((dept) => {
        const day = lastFullDay(r, dept, yesterday);
        const machines = r.by("machines", "dept", dept).filter((m) => m.active && m.tenantId === tenant.id);
        const standing = openStops(r, dept).filter((s) => s.tenantId === tenant.id);
        return { dept, day, d: deptDay(r, dept, day), machines: machines.length, standing: standing.length, repair: machines.filter((m) => m.status === "maintenance").length };
      });
      const alerts = [...floorAlerts(r, tenant.id, today, now), ...productionAlerts(r, today).filter((a) => a.dept !== "group" && FLOORS.includes(a.dept))];
      const rank = { bad: 0, warn: 1, info: 2 };
      const standing = FLOORS.flatMap((d) => openStops(r, d))
        .filter((s) => s.tenantId === tenant.id)
        .map((s) => ({ s, machine: r.get("machines", s.machineId)?.code ?? "", reason: r.get("stopReasons", s.reasonId)?.name ?? "", mins: minutesBetween(s.from, now) }))
        .sort((a, b) => b.mins - a.mins);
      return {
        floors,
        alerts: alerts.sort((a, b) => rank[a.tone] - rank[b.tone]),
        standing,
        breakdowns: openBreakdowns(r).filter((b) => b.tenantId === tenant.id),
        checks: openChecks(r).filter((c) => c.tenantId === tenant.id).length,
        clockedIn: new Set(r.by("punches", "date", today).filter((p) => p.tenantId === tenant.id && p.kind === "in").map((p) => p.userId)).size,
      };
    },
    [today, now, tenant.id],
  );
  const notTaken = x.breakdowns.filter((b) => b.status === "open").length;
  return (
    <AreaPage
      area="make"
      title="Production overview"
      sub={`Spinning, weaving and knitting on their last full day. ${x.standing.length ? `${x.standing.length} machines standing now.` : "No machine standing now."}`}
      access={{ module: "daily" }}
      tools={can("floor", "view") ? <ButtonLink href="/floor">Open the floor app</ButtonLink> : undefined}
    >
      <div className="space-y-4 md:space-y-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 min-[87rem]:grid-cols-4">
          {x.floors.map((f) => {
            const uom = DEPT_INFO[f.dept].uom;
            const bp = ratioBp(f.d.qty, f.d.target);
            return (
              <Stat key={f.dept} icon={<Icon name={ICON[f.dept]!} />} title={DEPT_INFO[f.dept].name} href={`/${f.dept}`} hrefLabel={`Open the ${DEPT_INFO[f.dept].name.toLowerCase()} floor`} value={f.d.shifts ? fmtInt(Math.round(f.d.qty / 1000)) : "–"} unit={`${uom}, ${fmtDayShort(f.day)}`} tone={!f.d.shifts ? undefined : bp >= 9_400 ? "good" : "warn"}>
                {f.d.target > 0 && <TickBar label={`${fmtPct(bp)} of target`} value={Math.min(f.d.qty, f.d.target)} max={f.d.target} left={`${fmtPct(bp, 0)} of target`} right={`Efficiency ${fmtPct(f.d.effBp)}`} />}
              </Stat>
            );
          })}
          <Stat icon={<OctagonPause />} title="Standing now" href="/make/stops" hrefLabel="Open stoppages" value={String(x.standing.length)} unit="machines" tone={x.standing.length ? "warn" : "good"}>
            <p className="text-[13px] text-muted">
              {x.breakdowns.length ? `${x.breakdowns.length} broken down, ${notTaken} not taken up yet.` : "No breakdown open."}
            </p>
          </Stat>
        </div>

        <div className="grid grid-cols-1 items-start gap-4 md:gap-5 xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
          <Card>
            <CardHead icon={<TriangleAlert />} title="Needs attention" sub="Worst first" />
            <AlertList alerts={x.alerts.slice(0, 9)} />
            {x.alerts.length > 9 && <p className="mt-3 text-[13px] text-muted">And {x.alerts.length - 9} more on the floor screens.</p>}
          </Card>
          <div className="space-y-4 md:space-y-5">
            <Card>
              <CardHead title="Floors" sub="Last full day of each" />
              <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Floors on their last full day">
                <table className="w-full min-w-[300px] text-[14px]">
                  <thead className="text-left text-[13px] text-muted">
                    <tr>
                      <th className="pb-2 font-normal">Floor</th>
                      <th className="pb-2 text-right font-normal">Of target</th>
                      <th className="pb-2 text-right font-normal">Efficiency</th>
                      <th className="hidden pb-2 text-right font-normal sm:table-cell">Rejects</th>
                      <th className="pb-2 text-right font-normal">Standing</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {x.floors.map((f) => {
                      const lowEff = f.d.shifts > 0 && f.d.effBp < EFF_FLOOR[f.dept];
                      const highRej = f.d.rejectBp > REJECT_CEILING[f.dept];
                      return (
                        <tr key={f.dept}>
                          <td className="py-2.5">
                            <Link href={`/${f.dept}`} className="underline-offset-2 hover:underline">
                              {DEPT_INFO[f.dept].name}
                            </Link>
                          </td>
                          <td className="tnum py-2.5 text-right">{f.d.target ? fmtPct(ratioBp(f.d.qty, f.d.target)) : "–"}</td>
                          <td className={`tnum py-2.5 text-right ${lowEff ? "text-bad-ink" : ""}`}>{f.d.shifts ? `${fmtPct(f.d.effBp)}${lowEff ? ", low" : ""}` : "–"}</td>
                          <td className={`tnum hidden py-2.5 text-right sm:table-cell ${highRej ? "text-bad-ink" : ""}`}>{f.d.shifts ? `${fmtPct(f.d.rejectBp, 2)}${highRej ? ", high" : ""}` : "–"}</td>
                          <td className="tnum py-2.5 text-right">
                            {f.standing} of {f.machines}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Card>
            <Card>
              <CardHead icon={<OctagonPause />} title="Standing longest" sub="Machines stopped now" action={<ButtonLink small href="/make/stops">All stops</ButtonLink>} />
              {x.standing.length === 0 ? (
                <Empty title="Every machine is running" />
              ) : (
                <ul className="divide-y divide-line">
                  {x.standing.slice(0, 6).map((s) => (
                    <li key={s.s.id} className="flex items-center gap-3 py-2.5 first:pt-0">
                      <span className="w-16 shrink-0 font-medium">{s.machine}</span>
                      <span className="min-w-0 flex-1 truncate text-muted">
                        {s.reason}, since {fmtMoment(s.s.from)}
                      </span>
                      {s.s.breakdownId ? <Pill tone="bad">Breakdown</Pill> : <span className="tnum shrink-0 text-[13.5px]">{spanText(s.mins)}</span>}
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        </div>

        <Card>
          <CardHead title="Work on the floor" sub="Where each kind of entry and follow-up lives" />
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
            <Tile href="/make/register" icon={<ScrollText />} title="Production entries" note="What went in, came out and was lost" />
            <Tile href="/make/breakdowns" icon={<Wrench />} title="Breakdowns" note={x.breakdowns.length ? `${x.breakdowns.length} open, ${notTaken} not taken up` : "None open"} />
            <Tile href="/make/checks" icon={<Camera />} title="Quality notes" note={x.checks ? `${x.checks} open` : "None open"} />
            <Tile href="/make/clock" icon={<Clock />} title="Clock-ins" note={x.clockedIn === 1 ? "1 person clocked in today" : `${x.clockedIn} people clocked in today`} />
            <Tile href="/make/calculator" icon={<Calculator />} title="Textile calculator" note="Count, cover, weight and output sums" />
            <Tile href="/floor" icon={<Smartphone />} title="Floor app" note="The phone screens the floor uses" />
          </div>
        </Card>
      </div>
    </AreaPage>
  );
}
function Tile({ href, icon, title, note }: { href: string; icon: React.ReactNode; title: string; note: string }) {
  return (
    <Link href={href} className="group flex items-center gap-3 rounded-[18px] border border-line px-4 py-3 hover:bg-well">
      <span className="icon-tile size-10 shrink-0 [&>svg]:size-[18px]">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{title}</span>
        <span className="block truncate text-[13px] text-muted">{note}</span>
      </span>
      <ArrowUpRight size={16} className="shrink-0 text-muted group-hover:text-ink" aria-hidden />
    </Link>
  );
}
