"use client";

import { useEffect, useMemo, useState } from "react";
import { Pause, Play, Radio } from "lucide-react";
import { fmtInt, fmtPct } from "@/engine/num";
import { SHIFT_START, minutesBetween } from "@/domain/production/shift";
import { STATE_NAME, readLoom, type LoomState, type Reading } from "@/domain/weaving/live";
import { loomRows, runningOut, type LoomRow } from "@/domain/weaving/queries";
import { Button, Card, CardHead, Empty, Pill, cx } from "@/ui/kit";
import { LoomDrawer } from "@/ui/loom";
import { Figure, NoUnit, useShiftNow, useUnit } from "@/ui/make";
import { AreaPage } from "@/ui/page";
import { useParam } from "@/ui/parts";
import { useMe, useNow, useQuery } from "@/ui/provider";
import type { Unit } from "@/domain/schema";

/** Each state has its own letter and edge, so the wall reads without colour. */
const LOOK: Record<LoomState, { box: string; glyph: string; ink: string }> = {
  running: { box: "border-transparent bg-[var(--deep)]", glyph: "", ink: "text-white" },
  warp: { box: "border-bad bg-bad-bg", glyph: "W", ink: "text-bad-ink" },
  weft: { box: "border-warn bg-warn-bg", glyph: "F", ink: "text-warn-ink" },
  stopped: { box: "border-bad border-2 bg-white", glyph: "×", ink: "text-bad-ink" },
  maintenance: { box: "border-warn border-2 border-dashed bg-white", glyph: "!", ink: "text-warn-ink" },
  idle: { box: "border-line-2 border-dashed bg-transparent", glyph: "–", ink: "text-muted" },
};
const ORDER: LoomState[] = ["running", "warp", "weft", "stopped", "maintenance", "idle"];

export default function ShedPage() {
  const u = useUnit("weaving");
  return (
    <AreaPage area="weaving" title="Live loom shed" sub="Every loom as it runs now. Press a loom to see its cloth, beam and next plan." access={{ module: "weaving" }}>
      {u ? <Shed unit={u.unit} /> : <NoUnit dept="weaving" />}
    </AreaPage>
  );
}
function Shed({ unit }: { unit: Unit }) {
  const { today } = useMe();
  const now = useNow();
  const at = useShiftNow(unit);
  const rows = useQuery((r) => loomRows(r, unit.id, today), [unit.id, today]);
  const [id, setId] = useParam("id");
  const [only, setOnly] = useState<LoomState | "">("");
  const [sort, setSort] = useState("");
  const [live, setLive] = useState(true);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => setTick((n) => n + 3), 3000);
    return () => clearInterval(t);
  }, [live]);
  // Seconds since the shift began when the screen opened; the ticks carry on from there.
  const [from] = useState(() => Math.max(0, minutesBetween(`${at.date}T${SHIFT_START[at.shift] ?? "06:00"}`, now)) * 60);
  const t = from + tick;
  const read = useMemo(() => new Map(rows.map((x) => [x.loom.id, readLoom(x, t)] as const)), [rows, t]);
  const of = (x: LoomRow): Reading => read.get(x.loom.id)!;
  const count = (s: LoomState) => rows.filter((x) => of(x).state === s).length;
  const on = rows.filter((x) => x.run && of(x).effBp > 0);
  const eff = on.length ? Math.round(on.reduce((a, x) => a + of(x).effBp, 0) / on.length) : 0;
  const metres = rows.reduce((a, x) => a + of(x).metres, 0);
  const picks = rows.reduce((a, x) => a + of(x).picks, 0);
  const sorts = [...new Map(rows.filter((x) => x.sort).map((x) => [x.sort!.id, x.sort!])).values()].sort((a, b) => (a.code < b.code ? -1 : 1));
  const shown = rows.filter((x) => (!only || of(x).state === only) && (!sort || x.sort?.id === sort));
  const standing = rows.filter((x) => ["warp", "weft"].includes(of(x).state)).sort((a, b) => of(b).since - of(a).since);
  const ends = runningOut(rows, 2).slice(0, 8);
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex items-center gap-2 rounded-full border border-line bg-white px-3.5 py-2 text-[13.5px]">
          <Radio size={15} aria-hidden /> Simulated readings, shift {at.shift}
        </span>
        <Button small onClick={() => setLive(!live)}>
          {live ? <Pause size={15} aria-hidden /> : <Play size={15} aria-hidden />}
          {live ? "Hold" : "Go on"}
        </Button>
        <span className="flex-1" />
        <label className="flex items-center gap-2 text-[13.5px] text-muted">
          Cloth
          <select className="input !min-h-9 w-auto max-w-[220px]" value={sort} onChange={(e) => setSort(e.target.value)}>
            <option value="">All</option>
            {sorts.map((s) => (
              <option key={s.id} value={s.id}>
                {s.code} · {s.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <Figure className="!bg-white shadow-card" label="Running this moment" value={count("running")} unit={`of ${rows.length}`} />
        <Figure className="!bg-white shadow-card" label="Shed efficiency" value={fmtPct(eff)} />
        <Figure className="!bg-white shadow-card" label="Cloth this shift" value={fmtInt(Math.round(metres))} unit="m" />
        <Figure className="!bg-white shadow-card" label="Picks this shift" value={(picks / 1e6).toFixed(2)} unit="million" />
      </div>
      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_320px]">
        <Card>
          <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="Show looms by state">
            <button type="button" aria-pressed={!only} onClick={() => setOnly("")} className={cx("rounded-full border px-3 py-1.5 text-[13px]", !only ? "border-ink bg-ink text-white" : "border-line hover:border-mid")}>
              All {rows.length}
            </button>
            {ORDER.map((s) => (
              <button key={s} type="button" aria-pressed={only === s} onClick={() => setOnly(only === s ? "" : s)} className={cx("flex items-center gap-2 rounded-full border px-3 py-1.5 text-[13px]", only === s ? "border-ink bg-well font-medium" : "border-line hover:border-mid")}>
                <span className={cx("grid size-4 place-items-center rounded-[5px] border text-[11px] leading-none font-bold", LOOK[s].box, LOOK[s].ink)} aria-hidden>
                  {LOOK[s].glyph}
                </span>
                {STATE_NAME[s]} {count(s)}
              </button>
            ))}
          </div>
          {shown.length === 0 ? (
            <Empty title="No loom in this state now" />
          ) : (
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(84px,1fr))] gap-2">
              {shown.map((x) => (
                <li key={x.loom.id}>
                  <Tile x={x} k={of(x)} onOpen={() => setId(x.loom.id)} />
                </li>
              ))}
            </ul>
          )}
          <p className="mt-4 text-[13px] text-muted">There are no loom sensors in a demo. Running, breaks and speed are worked out from each loom&apos;s last shift. Stoppages, maintenance and beams are the real records. The line under each loom is cloth left on the beam.</p>
        </Card>
        <div className="space-y-5">
          <Card>
            <CardHead title="Standing longest" sub="Waiting for a knot." />
            {standing.length === 0 ? (
              <p className="text-muted">Every loom with a beam is running.</p>
            ) : (
              <ul className="divide-y divide-line">
                {standing.slice(0, 7).map((x) => (
                  <li key={x.loom.id}>
                    <button type="button" onClick={() => setId(x.loom.id)} className="flex w-full items-center justify-between gap-3 py-2 text-left hover:underline">
                      <span>
                        <span className="font-medium">{x.loom.code}</span> <span className="text-muted">{STATE_NAME[of(x).state]}</span>
                      </span>
                      <span className="tnum text-[13.5px]">{of(x).since} s</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card>
            <CardHead title="Beams running out" sub="Within two days, with no beam planned." />
            {ends.length === 0 ? (
              <p className="text-muted">Every beam that ends soon has the next one planned.</p>
            ) : (
              <ul className="divide-y divide-line">
                {ends.map((x) => (
                  <li key={x.loom.id}>
                    <button type="button" onClick={() => setId(x.loom.id)} className="flex w-full items-center justify-between gap-3 py-2 text-left hover:underline">
                      <span className="min-w-0">
                        <span className="font-medium">{x.loom.code}</span> <span className="text-muted">{x.sort?.code}</span>
                      </span>
                      <Pill tone={x.days! < 1 ? "bad" : "warn"}>{x.days!.toFixed(1)} days</Pill>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
      <LoomDrawer id={id} onClose={() => setId("")} />
    </div>
  );
}
function Tile({ x, k, onOpen }: { x: LoomRow; k: Reading; onOpen: () => void }) {
  const look = LOOK[k.state];
  const full = x.run?.metres ?? 0;
  const left = full ? Math.min(1, x.left / full) : 0;
  const runs = k.state === "running";
  return (
    <button type="button" onClick={onOpen} aria-label={`${x.loom.code}, ${STATE_NAME[k.state]}${x.sort ? `, ${x.sort.code}` : ""}`} className={cx("relative flex h-[76px] w-full flex-col rounded-[14px] border p-2 text-left transition-transform hover:-translate-y-0.5", look.box)}>
      <span className="flex items-center justify-between gap-1">
        <span className={cx("text-[12.5px] font-semibold", runs ? "text-white" : "text-ink")}>{x.loom.code}</span>
        {look.glyph && (
          <span className={cx("text-[14px] leading-none font-bold", look.ink)} aria-hidden>
            {look.glyph}
          </span>
        )}
      </span>
      <span className={cx("truncate text-[12px]", runs ? "text-white/90" : "text-muted")}>{x.sort?.code.replace(/^[A-Z]-/, "") ?? STATE_NAME[k.state]}</span>
      <span className={cx("tnum truncate text-[12px]", runs ? "text-white/90" : look.ink)}>{runs ? `${k.rpm} rpm` : k.state === "warp" || k.state === "weft" ? `${k.since} s` : k.state === "idle" ? "" : STATE_NAME[k.state]}</span>
      {full > 0 && (
        <span className={cx("mt-auto block h-1 rounded-full", runs ? "bg-white/25" : "bg-line")} aria-hidden>
          <span className={cx("block h-1 rounded-full", runs ? "bg-white" : "bg-mid")} style={{ width: `${left * 100}%` }} />
        </span>
      )}
    </button>
  );
}
