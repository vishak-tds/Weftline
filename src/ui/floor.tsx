"use client";

import { useEffect, useMemo, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { BUILT_MILESTONE, MODULES, type Dept } from "@/config/modules";
import { FLOOR_SCREENS } from "@/config/screens";
import { BRAND } from "@/config/brand";
import { fmtDay, fmtTime, fmtWeekday } from "@/engine/dates";
import { inScope } from "@/domain/core";
import { shiftAt } from "@/domain/production/shift";
import type { Unit } from "@/domain/schema";
import { Empty, cx } from "./kit";
import { Icon } from "./icon";
import { Logo } from "./logo";
import { Account, Notices } from "./page";
import { useCan, useMe, useNow, useQuery } from "./provider";

const BUILT = new Set(MODULES.filter((m) => m.milestone <= BUILT_MILESTONE).map((m) => m.id as string));
export type FloorScreen = (typeof FLOOR_SCREENS)[number];

/** Floor screens this person may use. */
export function useFloorScreens(): FloorScreen[] {
  const can = useCan();
  const { tenant } = useMe();
  return useMemo(() => FLOOR_SCREENS.filter((s) => BUILT.has(s.module ?? "floor") && tenant.modules.includes(s.module ?? "floor") && can(s.module ?? "floor", s.action ?? "view")), [can, tenant.modules]);
}

/** The production unit the person works in; the first one when they have several. */
export function useFloorUnit(): Unit | undefined {
  const { user } = useMe();
  return useQuery((r) => user.unitIds.map((id) => r.get("units", id)).find((u): u is Unit => !!u && u.active && u.dept !== "office" && inScope(user, u.id)), [user]);
}
/** The shift running now in a unit. */
export function useShiftHere(unit?: Unit): { date: string; shift: string } | undefined {
  const now = useNow();
  return useMemo(() => (unit ? shiftAt(now, unit.shifts) : undefined), [now, unit]);
}

const BAR = ["home", "production", "stop", "scan"];

/** A phone screen: a short coloured bar, the title, and one column of content. */
export function FloorPage({ title, sub, access, children }: { title: string; sub?: ReactNode; access?: string; children: ReactNode }) {
  const path = usePathname();
  const now = useNow();
  const { today } = useMe();
  const unit = useFloorUnit();
  const shift = useShiftHere(unit);
  const screens = useFloorScreens();
  const tint = (unit?.dept as Dept | undefined) ?? "group";
  useEffect(() => {
    document.documentElement.dataset.dept = tint;
  }, [tint]);
  const home = path === "/floor";
  const allowed = !access || screens.some((s) => s.id === access);
  const bar = BAR.flatMap((id) => screens.find((s) => s.id === id) ?? []);
  return (
    <div data-dept={tint} className="min-h-dvh" style={{ background: "var(--sheet)" }}>
      <title>{`${title} · ${BRAND.product}`}</title>
      <header className="sky">
        <div className="mx-auto flex w-full max-w-[640px] items-center justify-between gap-3 px-4 pt-4">
          {home ? (
            <span className="flex items-center gap-2.5 text-white">
              <Logo />
              <span className="font-display text-[19px] font-medium">{BRAND.product}</span>
            </span>
          ) : (
            <Link href="/floor" aria-label="Back to the floor app" className="glass grid size-11 place-items-center rounded-full hover:bg-white/80">
              <ArrowLeft size={20} aria-hidden />
            </Link>
          )}
          <div className="flex items-center gap-2">
            <Notices />
            <Account />
          </div>
        </div>
        <div className="mx-auto w-full max-w-[640px] px-4 pt-4 pb-5">
          <p className="text-[13.5px] text-white/95">{unit && shift ? `${unit.name} · Shift ${shift.shift} · ${fmtTime(now)}` : `${fmtWeekday(today)}, ${fmtDay(today)}`}</p>
          <h1 className="mt-1 text-[28px] leading-[1.15] font-light tracking-[-0.02em]">{title}</h1>
          {sub && <p className="mt-1.5 text-[14px] text-white">{sub}</p>}
        </div>
      </header>
      <main id="main" className="sheet">
        <div className="mx-auto w-full max-w-[640px] px-4 pt-5 pb-28">{allowed ? children : <div className="card"><Empty title="Your role does not include this screen">Ask your manager, or switch person from the menu at the top right.</Empty></div>}</div>
      </main>
      {bar.length > 1 && (
        <nav aria-label="Floor" className="fixed inset-x-3 bottom-3 z-40 mx-auto flex max-w-[520px] justify-around rounded-[26px] border border-line bg-white/95 p-1.5 shadow-pop backdrop-blur">
          {bar.map((s) => (
            <Link key={s.id} href={s.path} aria-current={path === s.path ? "page" : undefined} className="flex min-w-0 flex-1 flex-col items-center gap-0.5 rounded-[20px] px-1 py-2 text-[12px] text-muted aria-[current=page]:bg-deep aria-[current=page]:text-white">
              <Icon name={s.icon} size={19} />
              <span className="max-w-full truncate">{s.id === "home" ? "Home" : s.id === "production" ? "Production" : s.id === "stop" ? "Machines" : "Scan"}</span>
            </Link>
          ))}
        </nav>
      )}
    </div>
  );
}

/** A big tappable row, for lists on a phone. */
export function BigRow({ href, onClick, icon, title, note, right, tone }: { href?: string; onClick?: () => void; icon?: ReactNode; title: ReactNode; note?: ReactNode; right?: ReactNode; tone?: "bad" | "warn" }) {
  const body = (
    <>
      {icon && <span className={cx("grid size-11 flex-none place-items-center rounded-2xl", tone === "bad" ? "bg-bad-bg text-bad-ink" : tone === "warn" ? "bg-warn-bg text-warn-ink" : "bg-well text-ink")}>{icon}</span>}
      <span className="min-w-0 flex-1">
        <span className="block font-medium">{title}</span>
        {note && <span className="block text-[13px] text-muted">{note}</span>}
      </span>
      {right}
    </>
  );
  const cls = "flex min-h-[60px] w-full items-center gap-3 rounded-[20px] bg-white px-3.5 py-2.5 text-left shadow-card hover:bg-well";
  if (href)
    return (
      <Link href={href} className={cls}>
        {body}
      </Link>
    );
  return (
    <button type="button" onClick={onClick} className={cls}>
      {body}
    </button>
  );
}

/** When the person has no production unit, the floor screens have nothing to show. */
export function NoFloor() {
  return (
    <div className="card">
      <Empty title="You are not posted to a production unit">The floor app works for people on a spinning, weaving, knitting, process house or garment floor. Switch person from the menu at the top right.</Empty>
    </div>
  );
}
