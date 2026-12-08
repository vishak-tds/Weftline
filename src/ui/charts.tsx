"use client";

import { useCallback, useEffect, useId, useRef, useState, type ReactNode, type PointerEvent } from "react";
import Link from "next/link";
import { ChartNoAxesColumn, Table2 } from "lucide-react";
import { cx, Round } from "./kit";

/** Fixed order; a series keeps its colour when others are filtered out. Checked for colour-blind separation. */
export const SERIES = ["#3a6fd0", "#c07f22", "#14907f", "#8a4fc0", "#c4743a"] as const;
export const STATUS = { good: "#1f8f5f", warn: "#c98a1b", bad: "#c8423b" } as const;

function useWidth(): [React.RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => e && setW(Math.floor(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

export interface TipRow {
  label: string;
  value: string;
  color?: string;
}
export interface Tip {
  title: string;
  rows: TipRow[];
}

function TipBox({ tip, x, width }: { tip: Tip; x: number; width: number }) {
  const left = Math.min(Math.max(x, 90), Math.max(90, width - 90));
  return (
    <div className="pointer-events-none absolute -top-2 z-20 w-max max-w-[220px] -translate-x-1/2 -translate-y-full rounded-2xl bg-[#101b2d] px-3.5 py-2.5 text-[12.5px] text-white shadow-pop" style={{ left }}>
      <p className="mb-1 font-medium">{tip.title}</p>
      {tip.rows.map((r) => (
        <p key={r.label} className="flex items-center justify-between gap-4 text-white/85">
          <span className="flex items-center gap-1.5">
            {r.color && <span className="size-2 rounded-full" style={{ background: r.color }} />}
            {r.label}
          </span>
          <span className="tnum text-white">{r.value}</span>
        </p>
      ))}
    </div>
  );
}

/** A chart with a table behind it, so no figure is available by hover alone. */
export function useTableView(label: string): { asTable: boolean; toggle: ReactNode } {
  const [asTable, set] = useState(false);
  return {
    asTable,
    toggle: (
      <Round label={asTable ? `Show ${label} as a chart` : `Show ${label} as a table`} onClick={() => set(!asTable)}>
        {asTable ? <ChartNoAxesColumn size={16} /> : <Table2 size={16} />}
      </Round>
    ),
  };
}
export function FigureTable({ label, head, rows }: { label: string; head: string[]; rows: string[][] }) {
  return (
    <div className="max-h-72 overflow-auto rounded-2xl border border-line">
      <table className="tbl" aria-label={label}>
        <thead>
          <tr>
            {head.map((h, i) => (
              <th key={h} className={i ? "r" : ""}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r[0]}>
              {r.map((c, i) => (
                <td key={i} className={i ? "r" : ""}>
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Mediora's row of fine ticks. Filled to the value; the goal is a taller tick. */
export function TickBar({ value, max, goal, left, right, label, height = 30 }: { value: number; max: number; goal?: number; left: string; right: string; label: string; height?: number }) {
  const [ref, w] = useWidth();
  const step = 7;
  const n = Math.max(10, Math.floor(w / step));
  const on = Math.round(Math.min(1, Math.max(0, value / max)) * n);
  const goalAt = goal === undefined ? -1 : Math.min(n - 1, Math.round((goal / max) * n));
  return (
    <div>
      <div ref={ref} style={{ height }} role="img" aria-label={label}>
        {w > 0 && (
          <svg width={w} height={height} aria-hidden>
            {Array.from({ length: n }, (_, i) => {
              const isGoal = i === goalAt;
              const h = isGoal ? height : height - 9;
              return <rect key={i} x={i * step} y={(height - h) / 2} width={3} height={h} rx={1.5} fill={isGoal ? "#132033" : i < on ? "var(--deep)" : "#dde5ef"} />;
            })}
          </svg>
        )}
      </div>
      <div className="mt-2 flex justify-between gap-3 text-[12.5px] text-muted">
        <span>{left}</span>
        <span className="text-right">{right}</span>
      </div>
    </div>
  );
}

export interface Bar {
  key: string;
  label: string;
  value: number;
  /** Where the bar should have reached. */
  goal?: number;
  tone?: "good" | "warn" | "bad" | "none";
  tip: Tip;
}

/** Thin columns with a goal mark each. Hover, focus or tap a column to read it. */
export function TickHistogram({ bars, height = 170, label, color = "var(--deep)", fmt }: { bars: Bar[]; height?: number; label: string; color?: string; fmt: (v: number) => string }) {
  const [ref, w] = useWidth();
  const [at, setAt] = useState<number | null>(null);
  const top = Math.max(1, ...bars.map((b) => Math.max(b.value, b.goal ?? 0))) * 1.06;
  const pad = { l: 46, b: 22, t: 6 };
  const inner = Math.max(0, w - pad.l);
  const slot = bars.length ? inner / bars.length : 0;
  const bw = Math.min(22, Math.max(4, slot * 0.52));
  const plot = height - pad.b - pad.t;
  const y = (v: number) => pad.t + plot * (1 - v / top);
  const every = Math.max(1, Math.ceil(bars.length / Math.max(2, Math.floor(inner / 58))));
  const move = (e: PointerEvent<SVGSVGElement>) => {
    const i = Math.floor((e.clientX - e.currentTarget.getBoundingClientRect().left - pad.l) / slot);
    setAt(i >= 0 && i < bars.length ? i : null);
  };
  const key = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    setAt((a) => Math.min(bars.length - 1, Math.max(0, (a ?? (e.key === "ArrowRight" ? -1 : bars.length)) + (e.key === "ArrowRight" ? 1 : -1))));
  };
  const cur = at === null ? undefined : bars[at];
  return (
    <div ref={ref} className="relative" style={{ height }}>
      {cur && at !== null && <TipBox tip={cur.tip} x={pad.l + slot * (at + 0.5)} width={w} />}
      {w > 0 && (
        <svg width={w} height={height} role="img" aria-label={label} tabIndex={0} className="rounded-xl" onPointerMove={move} onPointerDown={move} onPointerLeave={() => setAt(null)} onBlur={() => setAt(null)} onKeyDown={key}>
          {[0, 0.5, 1].map((f) => {
            const v = (top / 1.06) * f;
            return (
              <g key={f}>
                <line x1={pad.l} x2={w} y1={y(v)} y2={y(v)} stroke="#e5ebf3" />
                <text x={pad.l - 8} y={y(v) + 4} textAnchor="end" fontSize="11.5" fill="#566780">
                  {fmt(v)}
                </text>
              </g>
            );
          })}
          <g className="grow">
            {bars.map((b, i) => {
              const x = pad.l + slot * (i + 0.5) - bw / 2;
              const h = Math.max(b.value > 0 ? 2 : 0, plot * (b.value / top));
              const r = Math.min(4, bw / 2, h);
              const yy = pad.t + plot - h;
              const fill = b.tone && b.tone !== "none" ? STATUS[b.tone] : color;
              return <path key={b.key} d={`M${x},${yy + h}v${-(h - r)}q0,${-r} ${r},${-r}h${bw - 2 * r}q${r},0 ${r},${r}v${h - r}z`} fill={fill} opacity={at === null || at === i ? 1 : 0.42} style={{ animationDelay: `${i * 12}ms` }} />;
            })}
          </g>
          {bars.map((b, i) =>
            b.goal === undefined ? null : <line key={b.key} x1={pad.l + slot * (i + 0.5) - bw / 2 - 3} x2={pad.l + slot * (i + 0.5) + bw / 2 + 3} y1={y(b.goal)} y2={y(b.goal)} stroke="#132033" strokeWidth="1.6" strokeLinecap="round" />,
          )}
          {bars.map((b, i) =>
            i % every === 0 ? (
              <text key={b.key} x={pad.l + slot * (i + 0.5)} y={height - 5} textAnchor="middle" fontSize="11.5" fill="#566780">
                {b.label}
              </text>
            ) : null,
          )}
        </svg>
      )}
    </div>
  );
}

export interface LineSeries {
  name: string;
  color: string;
  values: (number | null)[];
}
/** Lines on one axis, with a crosshair that reads every series at once. */
export function LineChart({ series, labels, height = 190, label, fmt, floor, floorLabel }: { series: LineSeries[]; labels: string[]; height?: number; label: string; fmt: (v: number) => string; floor?: number; floorLabel?: string }) {
  const [ref, w] = useWidth();
  const [at, setAt] = useState<number | null>(null);
  const clip = useId();
  const all = series.flatMap((s) => s.values).filter((v): v is number => v !== null);
  const lo0 = Math.min(...all, floor ?? Infinity);
  const top = Math.max(...all, floor ?? -Infinity);
  // A flat line still needs some height to sit in.
  const hi0 = top > lo0 ? top : lo0 + Math.max(1, Math.abs(lo0) * 0.1);
  const span = hi0 - lo0;
  const lo = lo0 - span * 0.12;
  const hi = hi0 + span * 0.12;
  const pad = { l: 46, r: 8, t: 8, b: 22 };
  const inner = Math.max(0, w - pad.l - pad.r);
  const x = useCallback((i: number) => pad.l + (labels.length > 1 ? (inner * i) / (labels.length - 1) : inner / 2), [inner, labels.length, pad.l]);
  const y = (v: number) => pad.t + (height - pad.t - pad.b) * (1 - (v - lo) / (hi - lo));
  const move = (e: PointerEvent<SVGSVGElement>) => {
    const f = (e.clientX - e.currentTarget.getBoundingClientRect().left - pad.l) / Math.max(1, inner);
    setAt(Math.min(labels.length - 1, Math.max(0, Math.round(f * (labels.length - 1)))));
  };
  const key = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    setAt((a) => Math.min(labels.length - 1, Math.max(0, (a ?? 0) + (e.key === "ArrowRight" ? 1 : -1))));
  };
  const path = (vals: (number | null)[]) => {
    let d = "";
    let pen = false;
    vals.forEach((v, i) => {
      if (v === null) pen = false;
      else {
        d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
        pen = true;
      }
    });
    return d;
  };
  const every = Math.max(1, Math.ceil(labels.length / Math.max(2, Math.floor(inner / 64))));
  return (
    <div>
      {series.length > 1 && <Legend items={series.map((s) => ({ name: s.name, color: s.color }))} />}
      <div ref={ref} className="relative" style={{ height }}>
        {at !== null && (
          <TipBox
            x={x(at)}
            width={w}
            tip={{
              title: labels[at] ?? "",
              rows: series.map((s) => {
                const v = s.values[at];
                return { label: s.name, color: series.length > 1 ? s.color : undefined, value: v === null || v === undefined ? "–" : fmt(v) };
              }),
            }}
          />
        )}
        {w > 0 && all.length > 0 && (
          <svg width={w} height={height} role="img" aria-label={label} tabIndex={0} className="rounded-xl" onPointerMove={move} onPointerDown={move} onPointerLeave={() => setAt(null)} onBlur={() => setAt(null)} onKeyDown={key}>
            <clipPath id={clip}>
              <rect x={pad.l - 4} y={0} width={inner + 8} height={height} />
            </clipPath>
            {[0, 0.5, 1].map((f) => {
              const v = lo0 + span * f;
              return (
                <g key={f}>
                  <line x1={pad.l} x2={w - pad.r} y1={y(v)} y2={y(v)} stroke="#e5ebf3" />
                  <text x={pad.l - 8} y={y(v) + 4} textAnchor="end" fontSize="11.5" fill="#566780">
                    {fmt(v)}
                  </text>
                </g>
              );
            })}
            {floor !== undefined && (
              <g>
                <line x1={pad.l} x2={w - pad.r} y1={y(floor)} y2={y(floor)} stroke="#132033" strokeWidth="1.2" strokeDasharray="1 5" strokeLinecap="round" />
                {floorLabel && (
                  <text x={w - pad.r} y={y(floor) - 5} textAnchor="end" fontSize="11.5" fill="#132033">
                    {floorLabel}
                  </text>
                )}
              </g>
            )}
            <g clipPath={`url(#${clip})`}>
              {series.map((s) => (
                <path key={s.name} d={path(s.values)} fill="none" stroke={s.color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
              ))}
            </g>
            {at !== null && <line x1={x(at)} x2={x(at)} y1={pad.t} y2={height - pad.b} stroke="#8494aa" />}
            {series.map((s) => {
              const i = at ?? s.values.length - 1;
              const v = s.values[i];
              return v === null || v === undefined ? null : <circle key={s.name} cx={x(i)} cy={y(v)} r="4.5" fill={s.color} stroke="#fff" strokeWidth="2" />;
            })}
            {labels.map((l, i) =>
              i % every === 0 ? (
                <text key={i} x={x(i)} y={height - 5} textAnchor={i === 0 ? "start" : i === labels.length - 1 ? "end" : "middle"} fontSize="11.5" fill="#566780">
                  {l}
                </text>
              ) : null,
            )}
          </svg>
        )}
      </div>
    </div>
  );
}

export function Legend({ items }: { items: { name: string; color: string }[] }) {
  return (
    <ul className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-[12.5px] text-muted">
      {items.map((i) => (
        <li key={i.name} className="flex items-center gap-1.5">
          <span className="h-[3px] w-3.5 rounded-full" style={{ background: i.color }} aria-hidden />
          {i.name}
        </li>
      ))}
    </ul>
  );
}

/** Ranked horizontal bars, each with its value written beside it. */
export function HBars({ rows, label, color = "var(--deep)" }: { rows: { key: string; name: string; value: number; text: string; note?: string; href?: string }[]; label: string; color?: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul aria-label={label} className="space-y-3">
      {rows.map((r) => {
        const body = (
          <>
            <span className="mb-1.5 flex items-baseline justify-between gap-3 text-[13.5px]">
              <span className="truncate">{r.name}</span>
              <span className="tnum flex-none">
                {r.text}
                {r.note && <span className="ml-2 text-muted">{r.note}</span>}
              </span>
            </span>
            <span className="block h-2 rounded-full bg-[#e9eef5]">
              <span className="block h-2 rounded-full" style={{ width: `${Math.max(1.5, (r.value / max) * 100)}%`, background: color }} />
            </span>
          </>
        );
        return (
          <li key={r.key}>
            {r.href ? (
              <Link href={r.href} className="block rounded-lg hover:opacity-80">
                {body}
              </Link>
            ) : (
              <span className="block">{body}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export interface DayCell {
  key: string;
  label: string;
  /** Share of target in basis points, or null when nothing was reported. */
  bp: number | null;
  tip: Tip;
}
/** One row per department, one tick per day: the height is the share of target reached. */
export function TickRows({ rows, height = 44 }: { rows: { key: string; name: string; href: string; text: string; tone: "good" | "warn" | "bad"; color: string; cells: DayCell[] }[]; height?: number }) {
  return (
    <ul className="space-y-1">
      {rows.map((r) => (
        <li key={r.key}>
          <Link href={r.href} className="-mx-2 grid grid-cols-[92px_1fr_64px] items-center gap-3 rounded-2xl px-2 py-1.5 hover:bg-well">
            <span className="text-[13.5px]">{r.name}</span>
            <TickRow cells={r.cells} color={r.color} height={height} name={r.name} />
            <span className="num tnum text-right text-[19px]">{r.text}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
function TickRow({ cells, color, height, name }: { cells: DayCell[]; color: string; height: number; name: string }) {
  const [ref, w] = useWidth();
  const [at, setAt] = useState<number | null>(null);
  const slot = cells.length ? w / cells.length : 0;
  const bw = Math.min(10, Math.max(3, slot * 0.5));
  // 80% of target sits at the baseline: daily variation is too small to see from zero, so the axis is stated in the card.
  const h = (bp: number) => Math.max(3, height * Math.min(1, Math.max(0, (bp - 8000) / 2600)));
  const goalY = height - h(10_000);
  const cur = at === null ? undefined : cells[at];
  return (
    <span ref={ref} className="relative block" style={{ height }} onPointerLeave={() => setAt(null)} onPointerMove={(e) => setAt(Math.min(cells.length - 1, Math.max(0, Math.floor((e.clientX - e.currentTarget.getBoundingClientRect().left) / Math.max(1, slot)))))}>
      {cur && at !== null && <TipBox tip={cur.tip} x={slot * (at + 0.5)} width={w} />}
      {w > 0 && (
        <svg width={w} height={height} role="img" aria-label={`${name}, share of target over ${cells.length} days`}>
          <line x1={0} x2={w} y1={goalY} y2={goalY} stroke="#d5dfeb" />
          {cells.map((c, i) =>
            c.bp === null ? (
              <circle key={c.key} cx={slot * (i + 0.5)} cy={height - 2} r="1.5" fill="#b9c6d6" />
            ) : (
              <rect key={c.key} x={slot * (i + 0.5) - bw / 2} y={height - h(c.bp)} width={bw} height={h(c.bp)} rx={Math.min(3, bw / 2)} fill={color} opacity={at === null ? (i === cells.length - 1 ? 1 : 0.62) : at === i ? 1 : 0.3} />
            ),
          )}
        </svg>
      )}
    </span>
  );
}

/** Half-round tick gauge. */
export function Gauge({ value, max, goal, text, sub, label }: { value: number; max: number; goal?: number; text: string; sub: string; label: string }) {
  const n = 44;
  const on = Math.round(Math.min(1, value / max) * n);
  const g = goal === undefined ? -1 : Math.round((goal / max) * n);
  return (
    <div className="relative mx-auto w-full max-w-[240px]" role="img" aria-label={label}>
      <svg viewBox="0 0 200 112" className="w-full" aria-hidden>
        {Array.from({ length: n + 1 }, (_, i) => {
          const a = Math.PI * (1 - i / n);
          const r1 = i === g ? 70 : 76;
          const r2 = i === g ? 98 : 94;
          return <line key={i} x1={100 + r1 * Math.cos(a)} y1={104 - r1 * Math.sin(a)} x2={100 + r2 * Math.cos(a)} y2={104 - r2 * Math.sin(a)} stroke={i === g ? "#132033" : i <= on ? "var(--deep)" : "#dde5ef"} strokeWidth={3} strokeLinecap="round" />;
        })}
      </svg>
      <div className="absolute inset-x-0 bottom-0 text-center">
        <p className="num text-[34px] leading-none">{text}</p>
        <p className="mt-1 text-[12.5px] text-muted">{sub}</p>
      </div>
    </div>
  );
}

/** Every machine as one mark. Shape carries the state as well as colour. */
export function MachineWall({ machines }: { machines: { id: string; code: string; name: string; status: "running" | "stopped" | "maintenance" }[] }) {
  return (
    <ul className="flex flex-wrap gap-1.5">
      {machines.map((m) => (
        <li key={m.id} title={`${m.code} · ${m.name} · ${m.status === "maintenance" ? "in maintenance" : m.status}`}>
          <span
            className={cx("grid size-7 place-items-center rounded-lg text-[10px] font-semibold", m.status === "running" ? "text-white" : m.status === "stopped" ? "border-2 text-bad-ink" : "border-2 border-dashed text-warn-ink")}
            style={m.status === "running" ? { background: "var(--deep)" } : { borderColor: m.status === "stopped" ? STATUS.bad : STATUS.warn, background: "#fff" }}
          >
            <span className="sr-only">
              {m.code} {m.status}
            </span>
            <span aria-hidden>{m.status === "running" ? "" : m.status === "stopped" ? "×" : "!"}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}
