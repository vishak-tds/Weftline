"use client";

import { useMemo, useState } from "react";
import { useParams } from "next/navigation";
import { Contrast, FlipHorizontal, Grid3x3, Palette as PaletteIcon, Plus, Redo2, Ruler, Save, Trash2, Undo2 } from "lucide-react";
import { fmtPct } from "@/engine/num";
import { saveWeave } from "@/domain/pd/commands";
import { MAX_REPEAT, MAX_SHAFTS, PRESETS, colourRuns, expandColours, firmness, floats, fullRepeat, preset, treadling, warpFace, weaveFaults } from "@/domain/pd/weave";
import type { Design, Weave } from "@/domain/schema";
import { weaveDoc } from "@/outputs/docs";
import { Button, ButtonLink, Card, CardHead, Empty, Pill, Round, Segmented } from "@/ui/kit";
import { NumInput } from "@/ui/form";
import { FArea, FNum, FSelect } from "@/ui/fields";
import { AreaPage } from "@/ui/page";
import { Facts, History, PdfButton } from "@/ui/parts";
import { useCan, useMe, useQuery, useRun } from "@/ui/provider";
import { Cloth, PointPaper } from "../canvas";

const START: Weave = { ...preset("plain"), warp: ["#1f4e9e"], weft: ["#ffffff"] };
/** Floats longer than this snag in wear and in processing. */
const LONG_FLOAT = 7;

export default function DesignPage() {
  const { id } = useParams<{ id: string }>();
  const { tenant } = useMe();
  const d = useQuery((r) => r.get("designs", id), [id]);
  if (!d || d.tenantId !== tenant.id || d.kind !== "weave")
    return (
      <AreaPage area="orders" tab="/orders/designs" title="Design not found" access={{ module: "pd" }}>
        <div className="card">
          <Empty title="There is no such weave" action={<ButtonLink href="/orders/designs">Open the design library</ButtonLink>} />
        </div>
      </AreaPage>
    );
  return <Editor key={d.id} d={d} />;
}

function Editor({ d }: { d: Design }) {
  const run = useRun();
  const can = useCan();
  const { buyer, item } = useQuery((r) => ({ buyer: r.get("parties", d.partyId)?.name ?? "House design", item: r.get("items", d.itemId) }), [d]);
  const saved = d.weave ?? (d.colours[0] ? { ...START, warp: [d.colours[0]], weft: [d.colours[1] ?? d.colours[0]] } : START);
  // Every change is kept, so drawing can be undone step by step.
  const [past, setPast] = useState<Weave[]>([]);
  const [w, setW] = useState<Weave>(saved);
  const [future, setFuture] = useState<Weave[]>([]);
  const [thread, setThread] = useState<"4" | "7" | "12">("7");
  const edit = can("pd", "edit");
  const change = (next: Weave) => {
    setPast((p) => [...p.slice(-59), w]);
    setFuture([]);
    setW(next);
  };
  const undo = () => {
    const last = past[past.length - 1];
    if (!last) return;
    setFuture((f) => [w, ...f]);
    setPast(past.slice(0, -1));
    setW(last);
  };
  const redo = () => {
    const next = future[0];
    if (!next) return;
    setPast((p) => [...p, w]);
    setFuture(future.slice(1));
    setW(next);
  };
  const faults = useMemo(() => weaveFaults(w), [w]);
  const sound = faults.length === 0;
  const dirty = JSON.stringify(w) !== JSON.stringify(d.weave ?? null);
  const f = floats(w);
  const longest = Math.max(f.warp, f.weft);
  const full = fullRepeat(w);
  const { tieUp } = treadling(w);
  const save = () => {
    if (run(saveWeave, { id: d.id, weave: w }, "Weave saved.").ok) {
      setPast([]);
      setFuture([]);
    }
  };
  const resize = (shafts: number) => {
    const n = Math.max(2, Math.min(MAX_SHAFTS, shafts));
    change({ ...w, shafts: n, threading: w.threading.map((s) => Math.min(s, n - 1)), peg: w.peg.map((r) => (r + "0".repeat(n)).slice(0, n)) });
  };
  const setEnds = (n: number) => change({ ...w, threading: Array.from({ length: Math.max(2, Math.min(MAX_REPEAT, n)) }, (_, i) => w.threading[i] ?? i % w.shafts) });
  const setPicks = (n: number) => change({ ...w, peg: Array.from({ length: Math.max(2, Math.min(MAX_REPEAT, n)) }, (_, i) => w.peg[i] ?? w.peg[i % w.peg.length]!) });
  const verdict = !sound ? (["bad", "Will not weave"] as const) : longest > LONG_FLOAT ? (["warn", "Long floats"] as const) : (["good", "Sound"] as const);

  return (
    <AreaPage
      area="orders"
      tab="/orders/designs"
      eyebrow={`${d.code} · ${buyer}${d.season ? ` · ${d.season}` : ""}`}
      title={d.name}
      sub={item ? `For ${item.code} ${item.name}` : "Click the point paper to lift or lower an end."}
      access={{ module: "pd" }}
      tools={
        <>
          {d.weave && <PdfButton label="Peg plan" make={(r) => weaveDoc(r, d.id)} />}
          {edit && (
            <>
              <Button onClick={undo} disabled={past.length === 0}>
                <Undo2 size={15} aria-hidden /> Undo
              </Button>
              <Button onClick={redo} disabled={future.length === 0}>
                <Redo2 size={15} aria-hidden /> Redo
              </Button>
              <Button variant="dark" onClick={save} disabled={!dirty || !sound}>
                <Save size={15} aria-hidden /> {dirty ? "Save weave" : "Saved"}
              </Button>
            </>
          )}
        </>
      }
    >
      <div className="grid grid-cols-1 items-start gap-4 md:gap-5 xl:grid-cols-[minmax(0,1fr)_420px]">
        <div className="min-w-0 space-y-4 md:space-y-5">
          <Card>
            <CardHead icon={<Grid3x3 />} title="Point paper" sub="Threading on top, weave below, peg plan at the side. A dark square means the warp end is up." />
            {edit && (
              <div className="mb-4 flex flex-wrap items-end gap-3">
                <div className="w-44">
                  <FSelect label="Start from" empty="Choose a weave" options={PRESETS.map((p) => ({ value: p.id, label: p.name }))} value="" onChange={(id) => id && change({ ...w, ...preset(id) })} />
                </div>
                <div className="w-24">
                  <FNum label="Shafts" value={w.shafts} onChange={(n) => n && resize(n)} />
                </div>
                <div className="w-24">
                  <FNum label="Ends" value={w.threading.length} onChange={(n) => n && setEnds(n)} />
                </div>
                <div className="w-24">
                  <FNum label="Picks" value={w.peg.length} onChange={(n) => n && setPicks(n)} />
                </div>
                <Button onClick={() => change({ ...w, peg: w.peg.map((r) => [...r].map((c) => (c === "1" ? "0" : "1")).join("")) })}>
                  <Contrast size={15} aria-hidden /> Swap faces
                </Button>
                <Button onClick={() => change({ ...w, threading: [...w.threading].reverse() })}>
                  <FlipHorizontal size={15} aria-hidden /> Mirror
                </Button>
              </div>
            )}
            <PointPaper weave={w} onChange={edit ? change : undefined} />
            {faults.length > 0 && (
              <ul role="alert" className="mt-4 list-disc rounded-2xl bg-bad-bg py-3 pr-4 pl-8 text-bad-ink">
                {faults.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            )}
          </Card>
          <Card>
            <CardHead icon={<Ruler />} title="The plan as text" sub="The same weave for the keyboard, the dobby or the drawing-in sheet." />
            <AsText w={w} edit={edit} onChange={change} />
          </Card>
        </div>
        <div className="space-y-4 md:space-y-5">
          <Card>
            <CardHead
              title="Cloth face"
              action={
                <Segmented
                  label="Distance"
                  value={thread}
                  onChange={setThread}
                  options={[
                    { value: "4", label: "Far" },
                    { value: "7", label: "Near" },
                    { value: "12", label: "Close" },
                  ]}
                />
              }
            />
            <Cloth weave={w} thread={Number(thread)} height={300} />
            <p className="mt-2 text-[12.5px] text-muted">
              Repeats every {full.ends} ends and {full.picks} picks. Drawn with equal thread widths: it shows the pattern, not the hand of the cloth.
            </p>
          </Card>
          <Card>
            <CardHead title="Worked out" action={<Pill tone={verdict[0]}>{verdict[1]}</Pill>} />
            <Facts
              rows={[
                ["Shafts", w.shafts],
                ["Weave repeat", `${w.threading.length} × ${w.peg.length}`],
                ["Longest warp float", f.warp],
                ["Longest weft float", f.weft],
                ["Warp on the face", fmtPct(Math.round(warpFace(w) * 10_000), 0)],
                ["Firmness, plain is 100%", fmtPct(Math.round(firmness(w) * 10_000), 0)],
                ["Different lifts", tieUp.length],
                ["Item", item ? item.code : "None"],
              ]}
            />
          </Card>
          <Card>
            <CardHead icon={<PaletteIcon />} title="Colour order" sub="Threads in order, then it repeats." />
            <Runs label="Warp" cs={w.warp} edit={edit} onChange={(warp) => change({ ...w, warp })} />
            <div className="mt-5">
              <Runs label="Weft" cs={w.weft} edit={edit} onChange={(weft) => change({ ...w, weft })} />
            </div>
          </Card>
          <Card>
            <CardHead title="History" />
            <History id={d.id} />
          </Card>
        </div>
      </div>
    </AreaPage>
  );
}

/** Colours as runs: so many threads of one, so many of the next. */
function Runs({ label, cs, edit, onChange }: { label: string; cs: string[]; edit: boolean; onChange: (cs: string[]) => void }) {
  const runs = colourRuns(cs);
  const set = (next: [string, number][]) => {
    const out = expandColours(next.filter(([, n]) => n > 0));
    if (out.length > 0 && out.length <= 400) onChange(out);
  };
  return (
    <fieldset disabled={!edit}>
      <legend className="mb-2 text-[13px] font-medium">
        {label}, {cs.length} {cs.length === 1 ? "thread" : "threads"}
      </legend>
      <ul className="space-y-2">
        {runs.map(([hex, n], i) => (
          <li key={i} className="flex items-center gap-2">
            <input type="color" aria-label={`${label} colour ${i + 1}`} value={hex} onChange={(e) => set(runs.map((x, k) => (k === i ? [e.target.value, x[1]] : x)))} className="h-10 w-12 flex-none rounded-xl border border-line-2 bg-white p-1" />
            <span className="tnum w-[68px] text-[13px] text-muted">{hex}</span>
            <span className="min-w-0 flex-1">
              <NumInput aria-label={`${label} threads of colour ${i + 1}`} value={n} onChange={(v) => v && set(runs.map((x, k) => (k === i ? [x[0], Math.min(200, v)] : x)))} unit="threads" />
            </span>
            {runs.length > 1 && edit && (
              <Round label={`Remove ${label.toLowerCase()} colour ${i + 1}`} onClick={() => set(runs.filter((_, k) => k !== i))}>
                <Trash2 size={15} />
              </Round>
            )}
          </li>
        ))}
      </ul>
      {edit && (
        <Button small className="mt-2" onClick={() => set([...runs, [runs[runs.length - 1]![0] === "#ffffff" ? "#1f4e9e" : "#ffffff", 2]])}>
          <Plus size={14} aria-hidden /> Add a {label.toLowerCase()} colour
        </Button>
      )}
    </fieldset>
  );
}

function AsText({ w, edit, onChange }: { w: Weave; edit: boolean; onChange: (w: Weave) => void }) {
  const draft = w.threading.map((s) => s + 1).join(" ");
  const lifts = w.peg.map((r) => [...r].map((c, s) => (c === "1" ? s + 1 : 0)).filter(Boolean).join(" ") || "-").join("\n");
  const [a, setA] = useState<string>();
  const [b, setB] = useState<string>();
  const [bad, setBad] = useState<{ a?: string; b?: string }>({});
  const apply = () => {
    const ends = (a ?? draft).split(/[\s,]+/).filter(Boolean).map(Number);
    const rows = (b ?? lifts)
      .split("\n")
      .map((x) => x.trim())
      .filter(Boolean)
      .map((x) => (x === "-" ? [] : x.split(/[\s,]+/).map(Number)));
    const fits = (n: number) => Number.isInteger(n) && n >= 1 && n <= w.shafts;
    const okA = ends.length >= 2 && ends.length <= MAX_REPEAT && ends.every(fits);
    const okB = rows.length >= 2 && rows.length <= MAX_REPEAT && rows.every((r) => r.every(fits));
    setBad({ a: okA ? undefined : `Use shaft numbers 1 to ${w.shafts}, at least two ends.`, b: okB ? undefined : `Use shaft numbers 1 to ${w.shafts}, one pick to a line.` });
    if (!okA || !okB) return;
    onChange({ ...w, threading: ends.map((n) => n - 1), peg: rows.map((r) => Array.from({ length: w.shafts }, (_, s) => (r.includes(s + 1) ? "1" : "0")).join("")) });
    setA(undefined);
    setB(undefined);
  };
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
      <FArea label="Draft: the shaft of each end" rows={5} value={a ?? draft} onChange={setA} error={bad.a} disabled={!edit} />
      <FArea label="Lift: shafts up on each pick, one pick to a line" rows={5} value={b ?? lifts} onChange={setB} error={bad.b} disabled={!edit} />
      {edit && (a !== undefined || b !== undefined) && (
        <div>
          <Button onClick={apply}>Use this plan</Button>
        </div>
      )}
    </div>
  );
}
