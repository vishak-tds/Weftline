"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowUpRight, CircleAlert, Info, TriangleAlert, TrendingDown, TrendingUp } from "lucide-react";
import type { Alert } from "@/domain/daily";
import { Card, Empty, Mark, RoundLink, cx } from "./kit";
import { TONE_WORD } from "./tone";

/** Title, round arrow, one large figure with its mark, then a meter. */
export function Stat({ icon, title, href, hrefLabel, value, unit, tone, note, children }: { icon: ReactNode; title: string; href?: string; hrefLabel?: string; value: string; unit?: string; tone?: "good" | "warn" | "bad"; note?: ReactNode; children?: ReactNode }) {
  return (
    <Card className="flex flex-col">
      <div className="flex min-h-8 items-center justify-between gap-2">
        <h2 className="flex min-w-0 items-center gap-2 text-[15px]">
          <span className="text-ink/70 [&>svg]:size-[17px]">{icon}</span>
          <span className="truncate">{title}</span>
        </h2>
        {href && <RoundLink href={href} label={hrefLabel ?? title} className="!size-8" />}
      </div>
      <div className="mt-3 mb-3.5 flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="num tnum text-[38px] leading-none">{value}</span>
        {unit && <span className="text-[15px] text-muted">{unit}</span>}
        {tone && (
          <span className="self-center">
            <Mark tone={tone} label={TONE_WORD[tone]} />
          </span>
        )}
        {note && <span className="text-[13px]">{note}</span>}
      </div>
      <div className="mt-auto">{children}</div>
    </Card>
  );
}

export function Change({ now, before, upIsGood = true, text }: { now: number; before: number; upIsGood?: boolean; text: string }) {
  if (before === 0 || now === before) return <span className="text-muted">{text}</span>;
  const up = now > before;
  const good = up === upIsGood;
  return (
    <span className={cx("inline-flex items-center gap-1", good ? "text-good-ink" : "text-bad-ink")}>
      {up ? <TrendingUp size={14} aria-hidden /> : <TrendingDown size={14} aria-hidden />}
      {text}
    </span>
  );
}

export function MiniStat({ label, value, unit }: { label: string; value: string; unit?: string }) {
  return (
    <div className="rounded-[18px] bg-well px-4 py-3">
      <p className="text-[13px] text-muted">{label}</p>
      <p className="mt-0.5">
        <span className="num tnum text-[24px] leading-tight">{value}</span>
        {unit && <span className="ml-1.5 text-[13px] text-muted">{unit}</span>}
      </p>
    </div>
  );
}

const ALERT_ICON = { bad: <CircleAlert size={17} aria-hidden />, warn: <TriangleAlert size={17} aria-hidden />, info: <Info size={17} aria-hidden /> };
const ALERT_WORD = { bad: "Act now", warn: "Watch", info: "Note" };
const ALERT_BG = { bad: "bg-bad-bg text-bad-ink", warn: "bg-warn-bg text-warn-ink", info: "bg-info-bg text-info-ink" };
export function AlertList({ alerts }: { alerts: Alert[] }) {
  if (alerts.length === 0) return <Empty title="Nothing needs attention">Every figure is inside its limit.</Empty>;
  return (
    <ul className="divide-y divide-line">
      {alerts.map((a) => (
        <li key={a.id}>
          <Link href={a.href} className="group flex items-start gap-3.5 py-3 first:pt-0">
            <span className={cx("grid size-9 flex-none place-items-center rounded-full", ALERT_BG[a.tone])}>{ALERT_ICON[a.tone]}</span>
            <span className="min-w-0 flex-1">
              <span className="block font-medium">{a.title}</span>
              <span className="block text-[13px] text-muted">{a.detail}</span>
            </span>
            <span className={cx("pill mt-1.5", ALERT_BG[a.tone])}>{ALERT_WORD[a.tone]}</span>
            <ArrowUpRight size={16} className="mt-2.5 flex-none text-muted group-hover:text-ink" aria-hidden />
          </Link>
        </li>
      ))}
    </ul>
  );
}
