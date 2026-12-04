"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";
import { drawdown, faceColour, fullRepeat } from "@/domain/pd/weave";
import type { Weave } from "@/domain/schema";
import { cx } from "@/ui/kit";

const INK = "#132033";
const GRID = "#d5dfeb";

function useBox(): [React.RefObject<HTMLDivElement | null>, number] {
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
function prepare(canvas: HTMLCanvasElement, w: number, h: number): CanvasRenderingContext2D | null {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const g = canvas.getContext("2d");
  g?.setTransform(dpr, 0, 0, dpr, 0, 0);
  return g;
}

/** Threading above, weave below, peg plan at the side. First pick at the bottom, first end at the left. */
export function PointPaper({ weave, onChange }: { weave: Weave; onChange?: (w: Weave) => void }) {
  const [box, width] = useBox();
  const ref = useRef<HTMLCanvasElement>(null);
  const ends = weave.threading.length;
  const picks = weave.peg.length;
  const gap = 12;
  const cell = Math.max(5, Math.min(20, Math.floor((Math.max(width, 240) - gap - 2) / (ends + weave.shafts))));
  const W = (ends + weave.shafts) * cell + gap + 1;
  const H = (picks + weave.shafts) * cell + gap + 1;
  const top = weave.shafts * cell + gap;
  const side = ends * cell + gap;

  useEffect(() => {
    const c = ref.current;
    const g = c && prepare(c, W, H);
    if (!g) return;
    g.clearRect(0, 0, W, H);
    const grid = (x: number, y: number, cols: number, rows: number) => {
      g.fillStyle = "#fff";
      g.fillRect(x, y, cols * cell, rows * cell);
      g.strokeStyle = GRID;
      g.lineWidth = 1;
      g.beginPath();
      const line = (x1: number, y1: number, x2: number, y2: number) => {
        g.moveTo(x1, y1);
        g.lineTo(x2, y2);
      };
      for (let i = 0; i <= cols; i++) line(x + i * cell + 0.5, y, x + i * cell + 0.5, y + rows * cell);
      for (let i = 0; i <= rows; i++) line(x, y + i * cell + 0.5, x + cols * cell, y + i * cell + 0.5);
      g.stroke();
    };
    const mark = (x: number, y: number) => {
      g.fillStyle = INK;
      g.fillRect(x + 1, y + 1, cell - 1, cell - 1);
    };
    grid(0, 0, ends, weave.shafts);
    weave.threading.forEach((s, e) => mark(e * cell, (weave.shafts - 1 - s) * cell));
    grid(0, top, ends, picks);
    drawdown(weave).forEach((row, p) => row.forEach((up, e) => up && mark(e * cell, top + (picks - 1 - p) * cell)));
    grid(side, top, weave.shafts, picks);
    weave.peg.forEach((row, p) => [...row].forEach((ch, s) => ch === "1" && mark(side + s * cell, top + (picks - 1 - p) * cell)));
  }, [weave, W, H, cell, ends, picks, top, side]);

  const press = (ev: PointerEvent<HTMLCanvasElement>) => {
    if (!onChange) return;
    const r = ev.currentTarget.getBoundingClientRect();
    const x = ((ev.clientX - r.left) * W) / r.width;
    const y = ((ev.clientY - r.top) * H) / r.height;
    const e = Math.floor(x / cell);
    const flip = (p: number, s: number) => onChange({ ...weave, peg: weave.peg.map((row, i) => (i === p ? row.slice(0, s) + (row[s] === "1" ? "0" : "1") + row.slice(s + 1) : row)) });
    if (y < weave.shafts * cell && e < ends) {
      const s = weave.shafts - 1 - Math.floor(y / cell);
      onChange({ ...weave, threading: weave.threading.map((v, i) => (i === e ? s : v)) });
    } else if (y >= top) {
      const p = picks - 1 - Math.floor((y - top) / cell);
      if (p < 0 || p >= picks) return;
      if (x >= side) {
        const s = Math.floor((x - side) / cell);
        if (s < weave.shafts) flip(p, s);
      } else if (e < ends) flip(p, weave.threading[e]!);
    }
  };
  return (
    <div ref={box} className="overflow-auto">
      <canvas ref={ref} style={{ width: W, height: H, cursor: onChange ? "crosshair" : undefined, touchAction: "manipulation" }} className="block" role="img" aria-label={`Point paper: ${weave.shafts} shafts, ${ends} ends by ${picks} picks. The same plan is written out as text below.`} onPointerDown={press} />
    </div>
  );
}

/** How the cloth looks: which colour lies on top at every crossing, with a little shading along each thread. */
export function Cloth({ weave, thread = 5, height = 300, flush }: { weave: Weave; thread?: number; height?: number; flush?: boolean }) {
  const [box, width] = useBox();
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c || width === 0) return;
    const g = prepare(c, width, height);
    if (!g) return;
    const cols = Math.ceil(width / thread);
    const rows = Math.ceil(height / thread);
    for (let p = 0; p < rows; p++) {
      for (let e = 0; e < cols; e++) {
        const x = e * thread;
        const y = height - (p + 1) * thread;
        g.fillStyle = faceColour(weave, p, e);
        g.fillRect(x, y, thread + 0.5, thread + 0.5);
        if (thread < 3) continue;
        const up = weave.peg[p % weave.peg.length]?.[weave.threading[e % weave.threading.length] ?? 0] === "1";
        g.fillStyle = "rgb(0 0 0 / 0.16)";
        if (up) g.fillRect(x + thread - 1, y, 1, thread);
        else g.fillRect(x, y + thread - 1, thread, 1);
        g.fillStyle = "rgb(255 255 255 / 0.18)";
        if (up) g.fillRect(x, y, 1, thread);
        else g.fillRect(x, y, thread, 1);
      }
    }
  }, [weave, width, height, thread]);
  const full = fullRepeat(weave);
  return (
    <div ref={box} className={cx("overflow-hidden", !flush && "rounded-[18px] border border-line")}>
      <canvas ref={ref} style={{ width: "100%", height }} className="block" role="img" aria-label={`Cloth face. The pattern repeats every ${full.ends} ends and ${full.picks} picks.`} />
    </div>
  );
}

/** A small swatch for lists. */
export function ClothChip({ weave, size = 40 }: { weave: Weave; size?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    const g = c && prepare(c, size, size);
    if (!g) return;
    const t = 2;
    for (let p = 0; p < size / t; p++)
      for (let e = 0; e < size / t; e++) {
        g.fillStyle = faceColour(weave, p, e);
        g.fillRect(e * t, size - (p + 1) * t, t, t);
      }
  }, [weave, size]);
  return <canvas ref={ref} style={{ width: size, height: size }} className="flex-none rounded-xl border border-line" aria-hidden />;
}
