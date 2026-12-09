"use client";

import { useState } from "react";
import { addDays, fmtDayShort } from "@/engine/dates";
import { fmtQty } from "@/engine/num";
import type { Dept } from "@/config/modules";
import { GRADE_LIMIT } from "@/domain/production/inspect";
import { inspectionsIn } from "@/domain/production/queries";
import { faultPoints } from "@/domain/textile/calc";
import type { Defect, Inspection } from "@/domain/schema";
import { Card, CardHead, Empty, Segmented, cx } from "@/ui/kit";
import { FigureTable, SERIES, useTableView } from "@/ui/charts";
import { AreaPage } from "@/ui/page";
import { Facts, Lines, useParam } from "@/ui/parts";
import { useMe, useQuery } from "@/ui/provider";
import { Status } from "@/ui/status";

const DAYS = 14;
type Frame = "weaving" | "knitting" | "processing";
const FRAME_NAME: Record<Frame, string> = { weaving: "Grey woven", knitting: "Knit", processing: "Finished" };

export default function FourPointPage() {
  return (
    <AreaPage area="quality" title="Four-point map" sub="Where the faults lie on a roll: along its length and across its width, sized by the points each one costs. Choose a roll from the last two weeks of inspection." access={{ module: "quality" }}>
      <Rolls />
    </AreaPage>
  );
}

function Rolls() {
  const { today } = useMe();
  const [frame, setFrame] = useState<Frame>("processing");
  const [id, setId] = useParam("id");
  const table = useTableView("fourpoint");
  const x = useQuery(
    (r) => {
      const rows = (["weaving", "knitting", "processing"] as Frame[]).flatMap((d) => inspectionsIn(r, d as Dept, addDays(today, -DAYS), today));
      const pkgs = new Map(rows.map((i) => [i.id, r.get("pkgs", i.pkgId)?.code ?? ""]));
      const items = new Map(rows.map((i) => [i.itemId, r.get("items", i.itemId)?.name ?? ""]));
      const defects = new Map(r.all("defects").map((d) => [d.id, d]));
      return { rows, pkgs, items, defects };
    },
    [today],
  );
  const picked = x.rows.find((i) => i.id === id);
  const dept = (picked?.dept as Frame | undefined) ?? frame;
  const list = x.rows.filter((i) => i.dept === dept && i.faults.length > 0).sort((a, b) => (a.date === b.date ? b.points - a.points : a.date < b.date ? 1 : -1));
  const roll = picked ?? list[0];
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <Segmented label="Inspection frame" value={dept} onChange={(f) => (setFrame(f), setId(""))} options={(Object.keys(FRAME_NAME) as Frame[]).map((f) => ({ value: f, label: FRAME_NAME[f] }))} />
        <span className="text-[13.5px] text-muted">{list.length} rolls with faults in {DAYS} days</span>
      </div>
      {!roll ? (
        <Card>
          <Empty title="No roll with faults in this time">Rolls appear here once they are inspected.</Empty>
        </Card>
      ) : (
        <div className="grid grid-cols-1 items-start gap-5 2xl:grid-cols-[1fr_360px]">
          <Card>
            <CardHead title={`Roll ${x.pkgs.get(roll.id)}`} sub={`${x.items.get(roll.itemId)}, inspected ${fmtDayShort(roll.date)}, shift ${roll.shift}.`} action={table.toggle} />
            <Facts
              cols={4}
              rows={[
                ["Length", `${fmtQty(roll.metres, 1)} m`],
                ["Width", `${roll.widthIn} in, ${Math.round(roll.widthIn * 2.54)} cm`],
                ["Points", `${roll.points} from ${roll.faults.length} faults`],
                ["Grade", <span key="g" className="inline-flex items-center gap-2"><Status of="grade" value={roll.grade} /> {(roll.score / 100).toFixed(1)} a 100 sq yd</span>],
              ]}
            />
            <div className="mt-5">
              {table.asTable ? (
                <FigureTable label={`Faults on roll ${x.pkgs.get(roll.id)}`} head={["Metres from start", "Cm from left edge", "Fault", "Size, mm", "Points"]} rows={[...roll.faults].sort((a, b) => a[1] - b[1]).map((f) => [fmtQty(f[1], 1), f[3] === undefined ? "Not noted" : String(f[3]), x.defects.get(f[0])?.name ?? "", String(f[2]), String(faultPoints(f[2]))])} />
              ) : (
                <RollMap roll={roll} defects={x.defects} />
              )}
            </div>
          </Card>
          <Card>
            <CardHead title="Rolls" sub="Newest first; most points first within a day." />
            <Lines
              label="Rolls with faults"
              head={["Roll", "Day", "Points", "Grade"]}
              right={[2]}
              onRow={setId}
              rows={list.slice(0, 40).map((i) => ({ key: i.id, cells: [<span key="c" className={cx(i.id === roll.id && "font-semibold")}>{x.pkgs.get(i.id)}</span>, fmtDayShort(i.date), i.points, <Status key="g" of="grade" value={i.grade} />] }))}
            />
          </Card>
        </div>
      )}
    </div>
  );
}

/** One colour for each kind of fault, fixed by its place in the department's fault list. */
function colourOf(defects: Map<string, Defect>, dept: string) {
  const codes = [...defects.values()].filter((d) => d.dept === dept).map((d) => d.id).sort();
  return (id: string) => {
    const n = codes.indexOf(id);
    return n >= 0 && n < SERIES.length ? SERIES[n]! : "var(--color-mid)";
  };
}

function RollMap({ roll, defects }: { roll: Inspection; defects: Map<string, Defect> }) {
  const [at, setAt] = useState<number | null>(null);
  const W = 880;
  const pad = { l: 44, r: 16, t: 18 };
  const H = 150;
  const lane = 34;
  const len = Math.max(1, roll.metres / 1000);
  const widthCm = Math.max(1, Math.round(roll.widthIn * 2.54));
  const sx = (m: number) => pad.l + (m / len) * (W - pad.l - pad.r);
  const sy = (cm: number) => pad.t + (cm / widthCm) * H;
  const colour = colourOf(defects, roll.dept);
  const kinds = [...new Set(roll.faults.map((f) => f[0]))];
  const step = len > 200 ? 25 : len > 80 ? 10 : 5;
  const noted = roll.faults.filter((f) => f[3] !== undefined).length;
  const total = pad.t + H + lane + 40;
  const hit = at === null ? undefined : roll.faults[at];
  return (
    <div className="relative">
      <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Roll map, scrolls sideways on small screens">
        <svg viewBox={`0 0 ${W} ${total}`} className="w-full min-w-[640px]" role="group" aria-label={`Map of ${roll.faults.length} faults on a roll ${fmtQty(roll.metres, 1)} metres long and ${widthCm} centimetres wide`} onMouseLeave={() => setAt(null)}>
          <rect x={pad.l} y={pad.t} width={W - pad.l - pad.r} height={H} rx={6} fill="var(--color-well)" stroke="var(--color-line)" />
          {Array.from({ length: Math.floor(len / step) + 1 }, (_, n) => n * step).map((m) => (
            <g key={m}>
              <line x1={sx(m)} x2={sx(m)} y1={pad.t} y2={pad.t + H} stroke="var(--color-line)" strokeWidth={1} />
              <text x={sx(m)} y={pad.t + H + lane + 16} textAnchor="middle" className="fill-[var(--color-muted)] text-[11px]">
                {m}
              </text>
            </g>
          ))}
          <text x={W - pad.r} y={pad.t + H + lane + 32} textAnchor="end" className="fill-[var(--color-muted)] text-[11px]">metres from the start of the roll</text>
          <text x={pad.l - 6} y={pad.t + 10} textAnchor="end" className="fill-[var(--color-muted)] text-[11px]">Left</text>
          <text x={pad.l - 6} y={pad.t + H} textAnchor="end" className="fill-[var(--color-muted)] text-[11px]">Right</text>
          <text x={pad.l + 6} y={pad.t + H + 22} className="fill-[var(--color-muted)] text-[11px]">Across not noted</text>
          <line x1={pad.l} x2={W - pad.r} y1={pad.t + H + lane - 4} y2={pad.t + H + lane - 4} stroke="var(--color-line)" strokeDasharray="3 3" />
          {roll.faults.map((f, n) => {
            const pts = faultPoints(f[2]);
            const r = 5 + pts * 2;
            const cx = sx(f[1] / 1000);
            const cy = f[3] === undefined ? pad.t + H + lane - 12 : sy(Math.min(widthCm, f[3]));
            return (
              <g key={n} tabIndex={0} role="img" aria-label={`${defects.get(f[0])?.name ?? "Fault"} at ${fmtQty(f[1], 1)} metres${f[3] === undefined ? "" : `, ${f[3]} cm from the left`}, ${pts} points`} onMouseEnter={() => setAt(n)} onFocus={() => setAt(n)} onBlur={() => setAt(null)} className="outline-none">
                <circle cx={cx} cy={cy} r={r + 4} fill="transparent" />
                <circle cx={cx} cy={cy} r={at === n ? r + 2 : r} fill="var(--color-card)" stroke={colour(f[0])} strokeWidth={3.5} />
                <text x={cx} y={cy + 3.5} textAnchor="middle" className="pointer-events-none fill-[var(--color-ink)] text-[10px] font-semibold">
                  {pts}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
      {hit && (
        <div className="pointer-events-none absolute top-0 right-0 rounded-xl border border-line bg-card px-3 py-2 text-[12.5px] shadow-sm">
          <span className="block font-medium">{defects.get(hit[0])?.name}</span>
          <span className="block">
            {fmtQty(hit[1], 1)} m along{hit[3] === undefined ? "" : `, ${hit[3]} cm from the left`}
          </span>
          <span className="block text-muted">
            {hit[2]} mm long, {faultPoints(hit[2])} points
          </span>
        </div>
      )}
      <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-[12.5px] text-muted">
        {kinds.map((k) => (
          <span key={k} className="inline-flex items-center gap-1.5">
            <i className="inline-block size-3 rounded-full border-[3px] bg-card" style={{ borderColor: colour(k) }} /> {defects.get(k)?.name ?? k}
          </span>
        ))}
      </div>
      <p className="mt-2 text-[12.5px] text-muted">
        The figure in each mark is its points: 1 up to 3 inches, 2 up to 6, 3 up to 9, 4 beyond, and no yard counts more than 4. The width is drawn taller than it is so the faults can be told apart. {noted < roll.faults.length && `${roll.faults.length - noted} of ${roll.faults.length} faults have no position across, so they sit on the line below.`} First quality is {GRADE_LIMIT.A / 100} points or fewer a hundred square yards.
      </p>
    </div>
  );
}
