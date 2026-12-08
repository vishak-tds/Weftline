"use client";

import Link from "next/link";
import { Clock } from "lucide-react";
import { fmtTime } from "@/engine/dates";
import { formatDistance } from "@/domain/floor/geo";
import { openStops } from "@/domain/production/queries";
import type { Dept } from "@/config/modules";
import { useAreas } from "@/ui/frame";
import { BigRow, FloorPage, NoFloor, useFloorScreens, useFloorUnit, useShiftHere } from "@/ui/floor";
import { Icon } from "@/ui/icon";
import { Figure } from "@/ui/make";
import { recentPunches } from "@/domain/floor/queries";
import { useMe, useNow, useQuery } from "@/ui/provider";

const hello = (hour: number) => (hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening");

export default function FloorHome() {
  const { user } = useMe();
  const now = useNow();
  const unit = useFloorUnit();
  return (
    <FloorPage title={`${hello(Number(now.slice(11, 13)))}, ${user.name.split(" ")[0]}`} sub={user.title} access="home">
      {unit ? <Home /> : <NoFloor />}
    </FloorPage>
  );
}
function Home() {
  const { user } = useMe();
  const now = useNow();
  const unit = useFloorUnit()!;
  const at = useShiftHere(unit)!;
  const screens = useFloorScreens().filter((s) => s.id !== "home");
  const areas = useAreas();
  const dept = unit.dept as Dept;
  const x = useQuery(
    (r) => {
      return {
        last: recentPunches(r, user.id, now)[0],
        standing: openStops(r, dept).filter((s) => s.unitId === unit.id).length,
        breakdowns: [...r.by("breakdowns", "status", "open"), ...r.by("breakdowns", "status", "working")].filter((b) => b.unitId === unit.id).length,
        checks: r.by("floorChecks", "status", "open").filter((c) => c.unitId === unit.id).length,
        entries: r.by("productions", "date", `${dept}|${at.date}`).filter((p) => p.shift === at.shift && p.unitId === unit.id && p.status === "posted").length,
      };
    },
    [user.id, now, at.date, at.shift, unit.id, dept],
  );
  const clockedIn = x.last?.kind === "in";
  const desk = areas.find((a) => a.id !== "overview") ?? areas[0];
  return (
    <div className="space-y-5">
      <BigRow
        href="/floor/clock"
        icon={<Clock size={20} aria-hidden />}
        tone={clockedIn ? undefined : "warn"}
        title={clockedIn ? `Clocked in at ${fmtTime(x.last!.at)}` : x.last ? `Clocked out at ${fmtTime(x.last.at)}` : "Not clocked in yet"}
        note={x.last ? (x.last.distance >= 0 ? `${x.last.inside ? "Inside" : "Outside"} the gate, ${formatDistance(x.last.distance)} away` : "Place not shared") : "Clock in at the gate when your shift starts."}
        right={<span className="text-[13.5px] font-medium">{clockedIn ? "Clock out" : "Clock in"}</span>}
      />
      <section aria-label="On the floor now" className="grid grid-cols-2 gap-2.5">
        <Figure className="!bg-white shadow-card" label="Machines standing" value={x.standing} />
        <Figure className="!bg-white shadow-card" label="Breakdowns open" value={x.breakdowns} />
        <Figure className="!bg-white shadow-card" label="Quality notes open" value={x.checks} />
        <Figure className="!bg-white shadow-card" label={`Entries in shift ${at.shift}`} value={x.entries} />
      </section>
      <section>
        <h2 className="mb-2.5 text-[15px] font-medium">What do you want to do?</h2>
        <ul className="space-y-2.5">
          {screens.map((s) => (
            <li key={s.id}>
              <BigRow href={s.path} icon={<Icon name={s.icon} size={20} />} title={s.title} note={s.about} />
            </li>
          ))}
        </ul>
      </section>
      {desk && (
        <p className="text-center text-[13.5px] text-muted">
          On a computer?{" "}
          <Link href={desk.href} className="font-medium text-ink underline underline-offset-2">
            Open the full screens
          </Link>
        </p>
      )}
    </div>
  );
}
