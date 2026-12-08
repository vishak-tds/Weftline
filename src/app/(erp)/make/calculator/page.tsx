"use client";

import { useState, type ReactNode } from "react";
import { GRADE_LIMIT } from "@/domain/production/inspect";
import { coverFactor, fourPointScore, knitKgPerHour, loomMetresPerHour, metresPerKg, needleCount, neToDenier, neToNm, neToTex, ringGramsPerSpindle, rollMetres, texToNe, tightnessFactor, warpGramsPerMetre, weftGramsPerMetre, wovenGsm, yarnKg, type WovenSpec } from "@/domain/textile/calc";
import { Card, CardHead } from "@/ui/kit";
import { NumInput } from "@/ui/form";
import { AreaPage } from "@/ui/page";

const nf = (v: number, dp = 2) => (Number.isFinite(v) && v > 0 ? v.toLocaleString("en-IN", { minimumFractionDigits: dp, maximumFractionDigits: dp }) : "–");

/** One number to type, with its label beside it. */
function In({ label, value, onChange, unit }: { label: string; value: number | undefined; onChange: (v: number | undefined) => void; unit?: string }) {
  return (
    <label className="block min-w-0">
      <span className="mb-1 block text-[13px] text-muted">{label}</span>
      <NumInput value={value} onChange={onChange} unit={unit} aria-label={label} />
    </label>
  );
}
function Out({ label, value, unit }: { label: string; value: string; unit?: string }) {
  return (
    <div className="rounded-[18px] bg-well px-4 py-3">
      <p className="text-[13px] text-muted">{label}</p>
      <p className="num tnum text-[22px] leading-tight">
        {value}
        {unit && value !== "–" && <span className="ml-1 text-[13px] text-muted">{unit}</span>}
      </p>
    </div>
  );
}
function Sum({ title, sub, how, children, results }: { title: string; sub: string; how: ReactNode; children: ReactNode; results: ReactNode }) {
  return (
    <Card>
      <CardHead title={title} sub={sub} />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">{children}</div>
      <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">{results}</div>
      <p className="mt-4 text-[13px] text-muted">{how}</p>
    </Card>
  );
}
function useNums<K extends string>(start: Record<K, number>) {
  const [v, setV] = useState<Record<K, number | undefined>>(start);
  const f = (k: K) => ({ value: v[k], onChange: (x: number | undefined) => setV((s) => ({ ...s, [k]: x })) });
  const n = (k: K) => v[k] ?? 0;
  return { f, n };
}

export default function CalculatorPage() {
  return (
    <AreaPage area="make" title="Textile calculator" sub="Counts, cloth weight, cover, loom and machine output, and four-point grading. The same sums the screens use." access={{ module: "daily" }}>
      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-2">
        <Count />
        <Woven />
        <Loom />
        <Knit />
        <Ring />
        <Warp />
        <FourPoint />
      </div>
    </AreaPage>
  );
}
function Count() {
  const [tex, setTex] = useState<number | undefined>(neToTex(30));
  const t = tex ?? 0;
  const ne = t ? texToNe(t) : 0;
  return (
    <Card>
      <CardHead title="Yarn count" sub="Type any one of them; the rest follow." />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <In label="English count" unit="Ne" value={ne ? +ne.toFixed(2) : undefined} onChange={(v) => setTex(v ? neToTex(v) : undefined)} />
        <In label="Tex" unit="g/km" value={t ? +t.toFixed(2) : undefined} onChange={setTex} />
        <In label="Metric count" unit="Nm" value={ne ? +neToNm(ne).toFixed(2) : undefined} onChange={(v) => setTex(v ? 1000 / v : undefined)} />
        <In label="Denier" unit="g/9 km" value={ne ? +neToDenier(ne).toFixed(1) : undefined} onChange={(v) => setTex(v ? v / 9 : undefined)} />
      </div>
      <p className="mt-4 text-[13px] text-muted">Tex = 590.54 ÷ Ne. Nm = 1,000 ÷ tex. Denier = 9 × tex. The constant comes from the definition: 840 yards of yarn to the pound for Ne 1.</p>
    </Card>
  );
}
function Woven() {
  const { f, n } = useNums({ warpNe: 40, weftNe: 40, epi: 132, ppi: 72, widthIn: 63, warpCrimp: 8, weftCrimp: 5 });
  const s: WovenSpec = { warpNe: n("warpNe"), weftNe: n("weftNe"), epi: n("epi"), ppi: n("ppi"), widthIn: n("widthIn"), warpCrimp: n("warpCrimp"), weftCrimp: n("weftCrimp") };
  const ok = s.warpNe > 0 && s.weftNe > 0 && s.widthIn > 0;
  const warp = ok ? warpGramsPerMetre(s) : 0;
  const weft = ok ? weftGramsPerMetre(s) : 0;
  return (
    <Sum
      title="Woven cloth"
      sub="Weight and cover from the construction."
      how="Warp g/m = ends per inch × width × (1 + crimp) × tex ÷ 1,000. Weft g/m = picks per metre × width in metres × (1 + crimp) × tex ÷ 1,000. Cover factor = K1 + K2 − K1 × K2 ÷ 28, with K = threads per inch ÷ √Ne."
      results={
        <>
          <Out label="Warp" value={nf(warp)} unit="g/m" />
          <Out label="Weft" value={nf(weft)} unit="g/m" />
          <Out label="Cloth" value={ok ? nf(wovenGsm(s), 1) : "–"} unit="g/m²" />
          <Out label="Cover factor" value={ok ? nf(coverFactor(s), 1) : "–"} />
        </>
      }
    >
      <In label="Warp count" unit="Ne" {...f("warpNe")} />
      <In label="Weft count" unit="Ne" {...f("weftNe")} />
      <In label="Ends per inch" {...f("epi")} />
      <In label="Picks per inch" {...f("ppi")} />
      <In label="Grey width" unit="in" {...f("widthIn")} />
      <In label="Warp crimp" unit="%" {...f("warpCrimp")} />
      <In label="Weft crimp" unit="%" {...f("weftCrimp")} />
    </Sum>
  );
}
function Loom() {
  const { f, n } = useNums({ rpm: 800, ppi: 72, eff: 88, hours: 8 });
  const mh = n("ppi") ? loomMetresPerHour(n("rpm"), n("ppi"), n("eff")) : 0;
  return (
    <Sum
      title="Loom output"
      sub="Cloth a loom weaves at a speed and efficiency."
      how="Metres an hour = rpm × 60 ÷ picks per metre × efficiency. Picks per metre = picks per inch ÷ 0.0254."
      results={
        <>
          <Out label="An hour" value={nf(mh)} unit="m" />
          <Out label="In the hours" value={nf(mh * n("hours"), 1)} unit="m" />
          <Out label="Picks in the hours" value={nf(n("rpm") * 60 * n("hours") * (n("eff") / 100), 0)} />
          <Out label="A day of 24 h" value={nf(mh * 24, 1)} unit="m" />
        </>
      }
    >
      <In label="Speed" unit="rpm" {...f("rpm")} />
      <In label="Picks per inch" {...f("ppi")} />
      <In label="Efficiency" unit="%" {...f("eff")} />
      <In label="Hours" unit="h" {...f("hours")} />
    </Sum>
  );
}
function Knit() {
  const { f, n } = useNums({ dia: 30, gauge: 28, feeders: 96, rpm: 26, loop: 2.8, ne: 30, eff: 85 });
  const needles = n("dia") && n("gauge") ? needleCount(n("dia"), n("gauge")) : 0;
  const kgh = needles && n("ne") ? knitKgPerHour(n("rpm"), n("feeders"), needles, n("loop"), n("ne"), n("eff")) : 0;
  return (
    <Sum
      title="Circular knitting"
      sub="Needles, output and tightness of a machine."
      how="Needles = π × diameter × gauge. Kg an hour = rpm × 60 × feeders × needles × loop length × tex × efficiency ÷ 10⁹ (loop in mm). Tightness factor = √tex ÷ loop length in cm. The output sum is the published one in Spencer, Knitting Technology, in metric units."
      results={
        <>
          <Out label="Needles" value={nf(needles, 0)} />
          <Out label="An hour" value={nf(kgh)} unit="kg" />
          <Out label="A day of 24 h" value={nf(kgh * 24, 1)} unit="kg" />
          <Out label="Tightness factor" value={n("loop") && n("ne") ? nf(tightnessFactor(n("ne"), n("loop"))) : "–"} />
        </>
      }
    >
      <In label="Diameter" unit="in" {...f("dia")} />
      <In label="Gauge" unit="needles/in" {...f("gauge")} />
      <In label="Feeders" {...f("feeders")} />
      <In label="Speed" unit="rpm" {...f("rpm")} />
      <In label="Loop length" unit="mm" {...f("loop")} />
      <In label="Yarn count" unit="Ne" {...f("ne")} />
      <In label="Efficiency" unit="%" {...f("eff")} />
    </Sum>
  );
}
function Ring() {
  const { f, n } = useNums({ ne: 40, rpm: 18000, tpi: 26, hours: 8, eff: 95 });
  const g = n("tpi") && n("ne") ? ringGramsPerSpindle(n("ne"), n("rpm"), n("tpi"), n("hours"), n("eff")) : 0;
  return (
    <Sum
      title="Ring frame"
      sub="Yarn a spindle spins."
      how="Inches delivered = spindle rpm ÷ twists per inch × 60 × hours × efficiency. Grams = metres × tex ÷ 1,000."
      results={
        <>
          <Out label="A spindle in the hours" value={nf(g, 1)} unit="g" />
          <Out label="1,000 spindles" value={nf(g, 1)} unit="kg" />
          <Out label="Metres a spindle" value={nf(((n("rpm") / Math.max(1, n("tpi"))) * 60 * n("hours") * (n("eff") / 100) * 0.0254), 0)} unit="m" />
          <Out label="Hanks a spindle" value={nf(((n("rpm") / Math.max(1, n("tpi"))) * 60 * n("hours") * (n("eff") / 100) * 0.0254) / 768.1, 2)} />
        </>
      }
    >
      <In label="Yarn count" unit="Ne" {...f("ne")} />
      <In label="Spindle speed" unit="rpm" {...f("rpm")} />
      <In label="Twists per inch" {...f("tpi")} />
      <In label="Hours" unit="h" {...f("hours")} />
      <In label="Efficiency" unit="%" {...f("eff")} />
    </Sum>
  );
}
function Warp() {
  const { f, n } = useNums({ ends: 8316, metres: 1500, ne: 40, kg: 22, gsm: 160, width: 72 });
  return (
    <Sum
      title="Warp and roll"
      sub="Yarn in a warp set, and metres in a knit roll."
      how="Warp kg = ends × metres × tex ÷ 10⁶. Roll metres = kg × 1,000 ÷ (g/m² × width in metres)."
      results={
        <>
          <Out label="Warp yarn" value={n("ne") ? nf(yarnKg(n("ends"), n("metres"), n("ne"))) : "–"} unit="kg" />
          <Out label="Warp metres a kg" value={n("ne") && n("ends") ? nf(metresPerKg(n("ends"), n("ne"))) : "–"} unit="m" />
          <Out label="Metres in the roll" value={n("gsm") && n("width") ? nf(rollMetres(n("kg"), n("gsm"), n("width")), 1) : "–"} unit="m" />
          <Out label="Roll per metre" value={n("gsm") && n("width") ? nf((n("gsm") * n("width") * 0.0254), 0) : "–"} unit="g" />
        </>
      }
    >
      <In label="Ends" {...f("ends")} />
      <In label="Warp length" unit="m" {...f("metres")} />
      <In label="Warp count" unit="Ne" {...f("ne")} />
      <In label="Roll weight" unit="kg" {...f("kg")} />
      <In label="Fabric weight" unit="g/m²" {...f("gsm")} />
      <In label="Fabric width" unit="in" {...f("width")} />
    </Sum>
  );
}
function FourPoint() {
  const { f, n } = useNums({ points: 30, metres: 123.4, width: 58 });
  const score = n("metres") && n("width") ? fourPointScore(n("points"), n("metres"), n("width")) : 0;
  const grade = !score ? "–" : score * 100 <= GRADE_LIMIT.A ? "A, first quality" : score * 100 <= GRADE_LIMIT.B ? "B, with allowance" : "C, seconds";
  return (
    <Sum
      title="Four-point grading"
      sub="Points per 100 square yards, and the house grade."
      how={`Points per 100 sq yd = points × 3,600 ÷ (yards × width in inches). A fault up to 3 in is 1 point, up to 6 in 2, up to 9 in 3, longer 4; no running yard counts more than 4. Rules as published by Cotton Incorporated after ASTM D5430. The grade limits, A up to ${GRADE_LIMIT.A / 100} and B up to ${GRADE_LIMIT.B / 100}, are this company's own.`}
      results={
        <>
          <Out label="Per 100 sq yd" value={nf(score)} />
          <Out label="Grade" value={grade} />
          <Out label="Yards" value={nf(n("metres") / 0.9144, 1)} />
          <Out label="Square yards" value={nf(((n("metres") / 0.9144) * n("width")) / 36, 1)} />
        </>
      }
    >
      <In label="Points" {...f("points")} />
      <In label="Length" unit="m" {...f("metres")} />
      <In label="Width" unit="in" {...f("width")} />
    </Sum>
  );
}
