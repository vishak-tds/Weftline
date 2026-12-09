"use client";

import { useState } from "react";
import Link from "next/link";
import { Pipette, RefreshCcw, Target } from "lucide-react";
import { addDays, fmtMoment } from "@/engine/dates";
import { fmtPct, fmtQu, ratioBp } from "@/engine/num";
import { SHADE_TOL, STRIP_FROM } from "@/domain/processing/commands";
import { RESULT_NAME, rightFirstTime, shadePoints, type ShadePoint } from "@/domain/processing/queries";
import { posted, productionsIn } from "@/domain/production/queries";
import type { ShadeCheck, Unit } from "@/domain/schema";
import { Card, CardHead, Empty } from "@/ui/kit";
import { FigureTable, TickBar, useTableView } from "@/ui/charts";
import { NoUnit, useUnit } from "@/ui/make";
import { AreaPage } from "@/ui/page";
import { Lines, Swatch } from "@/ui/parts";
import { useMe, useQuery } from "@/ui/provider";
import { Stat } from "@/ui/stats";
import { toneAbove } from "@/ui/tone";

const DAYS = 30;

export default function ShadePage() {
  const u = useUnit("processing");
  return (
    <AreaPage area="processing" title="Shade panel" sub={`Every shade check of the last ${DAYS} days against its standard, by CMC(2:1). A batch passes at ΔE 1.00 or less, takes a top-up up to 3.00, and is stripped beyond that.`} access={{ module: "processing" }}>
      {u ? <Panel unit={u.unit} /> : <NoUnit dept="processing" />}
    </AreaPage>
  );
}

const RESULT_COLOR: Record<ShadeCheck["result"], string> = { pass: "var(--color-good)", add: "var(--color-warn)", strip: "var(--color-bad)" };

function Panel({ unit }: { unit: Unit }) {
  const { today } = useMe();
  const t1 = useTableView("shade-de");
  const t2 = useTableView("shade-dir");
  const x = useQuery(
    (r) => {
      const from = addDays(today, -DAYS);
      const points = shadePoints(r, unit.id, from);
      const batches = r.all("procBatches").filter((b) => b.unitId === unit.id && b.checks.length && b.checks[0]!.at >= from);
      const bands = new Map<string, { shade: string; hex: string; band: string; rolls: number; qty: number; uom: string }>();
      for (const p of posted(productionsIn(r, "processing", from, today, "dye")).filter((p) => p.unitId === unit.id)) {
        for (const o of p.outputs) {
          const uom = r.get("items", o.itemId)?.uom ?? "m";
          for (const pc of o.pieces) {
            const attrs = r.get("pkgs", pc.pkgId)?.attrs ?? {};
            const code = String(attrs.shade ?? "");
            if (!code) continue;
            const s = r.all("shades").find((z) => z.code === code);
            const k = `${code}|${attrs.band ?? ""}|${uom}`;
            const had = bands.get(k) ?? { shade: s ? `${s.code} ${s.name}` : code, hex: s?.hex ?? "", band: String(attrs.band ?? "–"), rolls: 0, qty: 0, uom };
            had.rolls++;
            had.qty += pc.qty;
            bands.set(k, had);
          }
        }
      }
      return { points, rft: rightFirstTime(batches), stripped: batches.filter((b) => b.checks.some((c) => c.result === "strip")).length, shades: new Map(r.all("shades").map((s) => [s.id, s])), bands: [...bands.values()].sort((a, b) => (a.shade === b.shade ? (a.band < b.band ? -1 : 1) : a.shade < b.shade ? -1 : 1)) };
    },
    [unit.id, today],
  );
  const firsts = x.points.filter((p) => p.first);
  const avgFirst = firsts.length ? Math.round(firsts.reduce((a, p) => a + p.check.de, 0) / firsts.length) : 0;
  const latest = [...new Map([...x.points].reverse().map((p) => [p.batch.id, p])).values()];
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-3">
        <Stat icon={<Target />} title="Right first time" value={x.rft.checked ? fmtPct(x.rft.bp) : "–"} tone={x.rft.checked ? toneAbove(x.rft.bp, 8500, 500) : undefined}>
          <TickBar value={x.rft.bp} max={10_000} goal={8500} left={`${x.rft.first} of ${x.rft.checked} batches passed at the first check`} right="Aim 85%" label={`${fmtPct(x.rft.bp)} right first time`} />
        </Stat>
        <Stat icon={<Pipette />} title="ΔE at the first check" value={firsts.length ? (avgFirst / 100).toFixed(2) : "–"} tone={!firsts.length ? undefined : avgFirst <= SHADE_TOL ? "good" : avgFirst <= 150 ? "warn" : "bad"} note={`Average of ${firsts.length} batches. Pass is 1.00 or less.`} />
        <Stat icon={<RefreshCcw />} title="Stripped and dyed again" value={String(x.stripped)} unit={`of ${x.rft.checked}`} tone={!x.rft.checked ? undefined : x.stripped === 0 ? "good" : ratioBp(x.stripped, Math.max(1, x.rft.checked)) <= 300 ? "warn" : "bad"} note="A strip costs the dyes, the water and a day on the machine." />
      </div>
      <Card>
        <CardHead title="Colour difference, check by check" sub="Each mark is one check; the shape says the result. CMC(2:1) up to 1.00 passes and above 3.00 is stripped: the company's own limits, which a buyer may set tighter." action={t1.toggle} />
        {x.points.length === 0 ? (
          <Empty title="No shade checked in this time" />
        ) : t1.asTable ? (
          <FigureTable label="Shade checks" head={["When", "Batch", "Shade", "ΔE CMC", "Result", "Check"]} rows={x.points.map((p) => [fmtMoment(p.check.at), p.batch.number, x.shades.get(p.batch.shadeId)?.name ?? "", (p.check.de / 100).toFixed(2), RESULT_NAME[p.check.result], p.first ? "First" : "Again"])} />
        ) : (
          <DeChart points={[...x.points].reverse()} shadeName={(id) => x.shades.get(id)?.name ?? ""} />
        )}
      </Card>
      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[1fr_1fr]">
        <Card>
          <CardHead title="Which way each batch is off" sub="Latest check of each batch: red against green across, yellow against blue up and down." action={t2.toggle} />
          {latest.length === 0 ? (
            <Empty title="No shade checked in this time" />
          ) : t2.asTable ? (
            <FigureTable label="Direction of each batch" head={["Batch", "ΔL*", "Δa*", "Δb*", "Reads"]} rows={latest.map((p) => [p.batch.number, (p.dL / 100).toFixed(2), (p.da / 100).toFixed(2), (p.db / 100).toFixed(2), p.words.join(", ")])} />
          ) : (
            <Direction points={latest} />
          )}
        </Card>
        <Card>
          <CardHead title="Shade bands made" sub="Finished rolls by shade and band. Rolls of one band can be cut into one garment." />
          {x.bands.length === 0 ? (
            <p className="text-muted">No finished rolls with a shade in this time.</p>
          ) : (
            <Lines label="Shade bands made" head={["Shade", "Band", "Rolls", "Quantity"]} right={[2, 3]} rows={x.bands.map((b) => ({ key: `${b.shade}${b.band}${b.uom}`, cells: [<span key="s" className="inline-flex items-center gap-2"><Swatch hex={b.hex} /> {b.shade}</span>, b.band, b.rolls, fmtQu(b.qty, b.uom)] }))} />
          )}
          <p className="mt-2 text-[13px] text-muted">Band 555 is on the standard. Each figure is one step of 0.4 in lightness, red-green and yellow-blue.</p>
        </Card>
      </div>
      <Card>
        <CardHead title="Checks" sub="Newest first." />
        <Lines
          label="Checks"
          head={["When", "Batch", "Shade", "ΔE CMC", "Reads", "Result"]}
          right={[3]}
          rows={x.points.slice(0, 40).map((p, n) => ({
            key: String(n),
            cells: [
              fmtMoment(p.check.at),
              <Link key="b" className="underline underline-offset-2" href={`/processing/batches?id=${p.batch.id}`}>{p.batch.number}</Link>,
              <span key="s" className="inline-flex items-center gap-2"><Swatch hex={x.shades.get(p.batch.shadeId)?.hex} /> {x.shades.get(p.batch.shadeId)?.name}</span>,
              (p.check.de / 100).toFixed(2),
              p.words.join(", "),
              RESULT_NAME[p.check.result],
            ],
          }))}
        />
      </Card>
    </div>
  );
}

/** A result's mark: a circle passes, a triangle asks for a top-up, a square is stripped. */
function Mark({ result, x, y, size = 9 }: { result: ShadeCheck["result"]; x: number; y: number; size?: number }) {
  const c = RESULT_COLOR[result];
  const ring = { stroke: "var(--color-card)", strokeWidth: 2 };
  if (result === "pass") return <circle cx={x} cy={y} r={size / 2 + 0.5} fill={c} {...ring} />;
  if (result === "add") return <path d={`M${x} ${y - size / 1.6} L${x + size / 1.7} ${y + size / 2.4} L${x - size / 1.7} ${y + size / 2.4} Z`} fill={c} {...ring} />;
  return <rect x={x - size / 2} y={y - size / 2} width={size} height={size} rx={1.5} fill={c} {...ring} />;
}
function MarkLegend() {
  return (
    <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-[12.5px] text-muted">
      {(["pass", "add", "strip"] as const).map((r) => (
        <span key={r} className="inline-flex items-center gap-1.5">
          <svg width="14" height="14" aria-hidden>
            <Mark result={r} x={7} y={7} size={9} />
          </svg>
          {RESULT_NAME[r]}
        </span>
      ))}
    </div>
  );
}

function DeChart({ points, shadeName }: { points: ShadePoint[]; shadeName: (id: string) => string }) {
  const [at, setAt] = useState<number | null>(null);
  const W = 860;
  const H = 220;
  const pad = { l: 40, r: 12, t: 12, b: 24 };
  const top = Math.max(400, ...points.map((p) => p.check.de)) * 1.08;
  const sx = (n: number) => pad.l + ((n + 0.5) / points.length) * (W - pad.l - pad.r);
  const sy = (v: number) => pad.t + (1 - v / top) * (H - pad.t - pad.b);
  const hit = at === null ? undefined : points[at];
  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="group" aria-label={`Colour difference of ${points.length} shade checks. Pass line at 1.00, strip line at 3.00.`} onMouseLeave={() => setAt(null)}>
        {[0, 100, 200, 300, 400].filter((v) => v <= top).map((v) => (
          <g key={v}>
            <line x1={pad.l} x2={W - pad.r} y1={sy(v)} y2={sy(v)} stroke="var(--color-line)" strokeWidth={1} />
            <text x={pad.l - 6} y={sy(v) + 4} textAnchor="end" className="fill-[var(--color-muted)] text-[11px]">{(v / 100).toFixed(1)}</text>
          </g>
        ))}
        <line x1={pad.l} x2={W - pad.r} y1={sy(SHADE_TOL)} y2={sy(SHADE_TOL)} stroke="var(--color-good)" strokeWidth={1.5} strokeDasharray="5 4" />
        <text x={W - pad.r} y={sy(SHADE_TOL) - 5} textAnchor="end" className="fill-[var(--color-good-ink)] text-[11px] font-medium">Pass 1.00</text>
        <line x1={pad.l} x2={W - pad.r} y1={sy(STRIP_FROM)} y2={sy(STRIP_FROM)} stroke="var(--color-bad)" strokeWidth={1.5} strokeDasharray="5 4" />
        <text x={W - pad.r} y={sy(STRIP_FROM) - 5} textAnchor="end" className="fill-[var(--color-bad-ink)] text-[11px] font-medium">Strip 3.00</text>
        {points.map((p, n) => (
          <g key={n} tabIndex={0} role="img" aria-label={`${p.batch.number}, ΔE ${(p.check.de / 100).toFixed(2)}, ${RESULT_NAME[p.check.result]}`} onMouseEnter={() => setAt(n)} onFocus={() => setAt(n)} onBlur={() => setAt(null)} className="outline-none">
            <rect x={sx(n) - Math.max(6, (W - pad.l - pad.r) / points.length / 2)} y={pad.t} width={Math.max(12, (W - pad.l - pad.r) / points.length)} height={H - pad.t - pad.b} fill="transparent" />
            {at === n && <line x1={sx(n)} x2={sx(n)} y1={pad.t} y2={H - pad.b} stroke="var(--color-mid)" strokeWidth={1} />}
            <Mark result={p.check.result} x={sx(n)} y={sy(p.check.de)} size={at === n ? 12 : 9} />
          </g>
        ))}
        <text x={pad.l} y={H - 6} className="fill-[var(--color-muted)] text-[11px]">Older</text>
        <text x={W - pad.r} y={H - 6} textAnchor="end" className="fill-[var(--color-muted)] text-[11px]">Newer</text>
      </svg>
      {hit && (
        <div className="pointer-events-none absolute top-1 left-12 rounded-xl border border-line bg-card px-3 py-2 text-[12.5px] shadow-sm">
          <span className="block font-medium">{hit.batch.number}, {shadeName(hit.batch.shadeId)}</span>
          <span className="block">ΔE {(hit.check.de / 100).toFixed(2)}, {RESULT_NAME[hit.check.result].toLowerCase()}, {hit.first ? "first check" : "checked again"}</span>
          <span className="block text-muted">{fmtMoment(hit.check.at)}: {hit.words.join(", ")}</span>
        </div>
      )}
      <MarkLegend />
    </div>
  );
}

function Direction({ points }: { points: ShadePoint[] }) {
  const [at, setAt] = useState<number | null>(null);
  const S = 300;
  const c = S / 2;
  const span = Math.max(200, ...points.flatMap((p) => [Math.abs(p.da), Math.abs(p.db)])) * 1.15;
  const sc = (v: number) => (v / span) * (c - 16);
  const hit = at === null ? undefined : points[at];
  return (
    <div className="relative mx-auto max-w-[380px]">
      <svg viewBox={`0 0 ${S} ${S}`} className="w-full" role="group" aria-label={`Direction of ${points.length} batches from their standard`} onMouseLeave={() => setAt(null)}>
        <circle cx={c} cy={c} r={sc(100)} fill="none" stroke="var(--color-line)" strokeWidth={1} />
        <circle cx={c} cy={c} r={sc(200)} fill="none" stroke="var(--color-line)" strokeWidth={1} />
        <line x1={14} x2={S - 14} y1={c} y2={c} stroke="var(--color-mid)" strokeWidth={1} />
        <line y1={14} y2={S - 14} x1={c} x2={c} stroke="var(--color-mid)" strokeWidth={1} />
        <text x={S - 14} y={c - 6} textAnchor="end" className="fill-[var(--color-muted)] text-[11px]">Redder</text>
        <text x={14} y={c - 6} className="fill-[var(--color-muted)] text-[11px]">Greener</text>
        <text x={c + 6} y={22} className="fill-[var(--color-muted)] text-[11px]">Yellower</text>
        <text x={c + 6} y={S - 16} className="fill-[var(--color-muted)] text-[11px]">Bluer</text>
        <text x={c + sc(100) * 0.72 + 2} y={c + sc(100) * 0.72 + 10} className="fill-[var(--color-muted)] text-[10px]">1.0</text>
        <text x={c + sc(200) * 0.72 + 2} y={c + sc(200) * 0.72 + 10} className="fill-[var(--color-muted)] text-[10px]">2.0</text>
        {points.map((p, n) => (
          <g key={p.batch.id} tabIndex={0} role="img" aria-label={`${p.batch.number}: ${p.words.join(", ")}`} onMouseEnter={() => setAt(n)} onFocus={() => setAt(n)} onBlur={() => setAt(null)} className="outline-none">
            <circle cx={c + sc(p.da)} cy={c - sc(p.db)} r={10} fill="transparent" />
            <Mark result={p.check.result} x={c + sc(p.da)} y={c - sc(p.db)} size={at === n ? 12 : 9} />
          </g>
        ))}
      </svg>
      {hit && (
        <div className="pointer-events-none absolute top-1 left-1 rounded-xl border border-line bg-card px-3 py-2 text-[12.5px] shadow-sm">
          <span className="block font-medium">{hit.batch.number}</span>
          <span className="block">
            Δa* {(hit.da / 100).toFixed(2)}, Δb* {(hit.db / 100).toFixed(2)}, ΔL* {(hit.dL / 100).toFixed(2)}
          </span>
          <span className="block text-muted">{hit.words.join(", ")}</span>
        </div>
      )}
      <p className="mt-2 text-[12.5px] text-muted">Rings are one and two units of a* and b* from the standard. They are a guide to direction, not the pass line, which is set by ΔE CMC.</p>
      <MarkLegend />
    </div>
  );
}
