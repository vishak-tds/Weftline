"use client";

import { useMemo, useState } from "react";
import { Wand2 } from "lucide-react";
import { diffDays, fmtDay, fmtDayShort } from "@/engine/dates";
import { fmtMoney0, fmtPct, fmtQty, fmtQu, milli, percentOf, type Milli } from "@/engine/num";
import { pkgsAt } from "@/domain/inventory/packages";
import { findPlace } from "@/domain/org/places";
import { oldestFirst } from "@/domain/production/post";
import { postLaydown } from "@/domain/spinning/commands";
import { fibreOf, laydownFibre, limitsOf, outOf, planBales, type Candidate, type Limit, type PickedLine } from "@/domain/spinning/calc";
import { mixStates } from "@/domain/spinning/queries";
import type { Fibre, Item, Laydown, Pkg, Unit } from "@/domain/schema";
import { laydownDoc } from "@/outputs/make";
import { Button, Card, CardHead, Drawer, Empty, Pill, cx } from "@/ui/kit";
import { FArea, FSelect } from "@/ui/fields";
import { NumInput } from "@/ui/form";
import { List, type Column } from "@/ui/list";
import { EntryDrawer, Figure, NoUnit, shiftOptions, useShiftNow, useUnit } from "@/ui/make";
import { AreaPage } from "@/ui/page";
import { Facts, FormError, Lines, PdfButton, useParam } from "@/ui/parts";
import { useCan, useMe, useQuery, useRun } from "@/ui/provider";

const BALE: Milli = milli(170);

interface LotPool {
  lotId: string;
  code: string;
  itemId: string;
  free: Milli;
  pkgs: Pkg[];
  /** Weight with no bale labels. */
  loose: Milli;
  fibre: Fibre;
  age: number;
}

export default function LaydownPage() {
  const u = useUnit("spinning");
  return (
    <AreaPage area="spinning" title="Laydown planner" sub="Choose bales so that one laydown follows the last closely. Values come from the bale tests." access={{ module: "spinning" }}>
      {u ? <Laydowns unit={u.unit} mine={u.mine} /> : <NoUnit dept="spinning" />}
    </AreaPage>
  );
}

function Laydowns({ unit, mine }: { unit: Unit; mine: boolean }) {
  const { today } = useMe();
  const can = useCan();
  const mixes = useQuery((r) => mixStates(r, unit.id, today), [unit.id, today]);
  const [param, setMix] = useParam("mix");
  // The mixing that runs out first is shown first.
  const mix = mixes.find((m) => m.mix.id === param) ?? [...mixes].filter((m) => m.perDay > 0).sort((a, b) => a.days - b.days)[0] ?? mixes[0];
  return (
    <div className="space-y-5">
      <div className="flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Mixing">
        {mixes.map((m) => (
          <button key={m.mix.id} type="button" aria-current={m.mix.id === mix?.mix.id ? "true" : undefined} onClick={() => setMix(m.mix.id)} className={cx("min-w-[190px] flex-none rounded-[20px] border px-4 py-3 text-left", m.mix.id === mix?.mix.id ? "border-deep bg-white shadow-card" : "border-line bg-white/60 hover:border-mid")}>
            <span className="block font-medium">{m.mix.name}</span>
            <span className="mt-1 flex items-center justify-between gap-2 text-[13px] text-muted">
              {fmtQty(m.wip)} kg in process
              {m.perDay > 0 && <span className={cx("font-medium", m.days < 0.8 ? "text-bad-ink" : m.days < 1.2 ? "text-warn-ink" : "text-good-ink")}>{m.days.toFixed(1)} days</span>}
            </span>
          </button>
        ))}
      </div>
      {mix && can("spinning", "create") && mine && <Planner key={mix.mix.id} unit={unit} mix={mix.mix} last={mix.lastLaydown} perDay={mix.perDay} />}
      <Past unit={unit} />
    </div>
  );
}

function Planner({ unit, mix, last, perDay }: { unit: Unit; mix: Item; last?: Laydown; perDay: Milli }) {
  const { today } = useMe();
  const run = useRun();
  const now = useShiftNow(unit);
  const { pool, fibres } = useQuery(
    (r) => {
      const godown = findPlace(r, unit.id, "bale");
      const items = r.by("items", "kind", "cotton").filter((i) => i.active);
      const pool: LotPool[] = godown
        ? items.flatMap((i) =>
            oldestFirst(r, i.id, godown.id).map((x): LotPool => {
              const pkgs = pkgsAt(r, { itemId: i.id, lotId: x.lotId, locationId: godown.id }).filter((k) => k.kind === "bale");
              const lot = r.get("lots", x.lotId);
              return { lotId: x.lotId, code: lot?.code ?? "", itemId: i.id, free: x.free, pkgs, loose: Math.max(0, x.free - pkgs.reduce((a, k) => a + k.qty, 0)), fibre: fibreOf(r, i.id, x.lotId), age: lot ? diffDays(today, lot.createdOn) : 0 };
            }),
          )
        : [];
      // What the last laydown used comes first, and bales with labels before loose stock.
      const used = (id: string) => last?.lines.filter((l) => l.itemId === id).reduce((a, l) => a + l.bales, 0) ?? 0;
      pool.sort((a, b) => Number(b.pkgs.length > 0) - Number(a.pkgs.length > 0));
      return { pool, fibres: items.filter((i) => pool.some((p) => p.itemId === i.id)).sort((a, b) => used(b.id) - used(a.id)) };
    },
    [unit.id, today, last],
  );
  const bale = useQuery((r) => new Map(pool.flatMap((p) => p.pkgs.map((k) => [k.id, fibreOf(r, p.itemId, p.lotId, k)] as const))), [pool]);
  const limits = limitsOf(mix);
  const mic = limits.find((l) => l.key === "mic");
  const start = useMemo(() => {
    const out: Record<string, number> = {};
    for (const l of last?.lines ?? []) out[l.itemId] = (out[l.itemId] ?? 0) + l.bales;
    return out;
  }, [last]);
  const [shares, setShares] = useState<Record<string, number | undefined>>(start);
  const [target, setTarget] = useState<number | undefined>(last?.fibre.mic ?? (mic?.min && mic.max ? Math.round((mic.min + mic.max) / 2) : undefined));
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [loose, setLoose] = useState<Record<string, number | undefined>>({});
  const [shift, setShift] = useState(now.shift);
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});

  const lines: PickedLine[] = pool.flatMap((p) => {
    const pkgs = p.pkgs.filter((k) => chosen.has(k.id));
    const n = p.loose >= BALE ? (loose[p.lotId] ?? 0) : 0;
    const qty = pkgs.length ? pkgs.reduce((a, k) => a + k.qty, 0) : n * BALE;
    return pkgs.length || n ? [{ itemId: p.itemId, lotId: p.lotId, bales: pkgs.length || n, qty, pkgs }] : [];
  });
  const result = useQuery((r) => (lines.length ? laydownFibre(r, lines) : undefined), [chosen, loose, pool]);
  const qty = lines.reduce((a, l) => a + l.qty, 0);
  const bales = lines.reduce((a, l) => a + l.bales, 0);
  const real = Math.round(Number(mix.attrs.realisation ?? 75) * 100);
  const value = useQuery((r) => lines.reduce((a, l) => a + Math.round((l.qty / 1000) * (r.by("stockBals", "item", l.itemId).filter((b) => b.lotId === l.lotId && b.qty > 0).map((b) => b.value / (b.qty / 1000))[0] ?? 0)), 0), [chosen, loose, pool]);
  const problems = result ? limits.filter((l) => outOf(l, result.fibre[l.key])) : [];

  const suggest = () => {
    const cands: Candidate[] = pool.flatMap((p) => p.pkgs.map((k) => ({ itemId: p.itemId, lotId: p.lotId, pkgId: k.id, qty: k.qty, fibre: bale.get(k.id)! })));
    const want = fibres.map((f) => ({ itemId: f.id, bales: shares[f.id] ?? 0 })).filter((s) => s.bales > 0);
    const picked = planBales(cands, want, target ?? 0);
    const more: Record<string, number> = {};
    // What the labelled bales cannot fill comes from the older lots without labels.
    for (const s of want) {
      let left = s.bales - picked.filter((c) => c.itemId === s.itemId).length;
      for (const p of pool) {
        if (left <= 0) break;
        if (p.itemId !== s.itemId || p.pkgs.length) continue;
        const n = Math.min(left, Math.floor(p.loose / BALE));
        if (n > 0) more[p.lotId] = n;
        left -= n;
      }
    }
    setChosen(new Set(picked.map((c) => c.pkgId)));
    setLoose(more);
    setErrors({});
  };
  const setLot = (p: LotPool, n: number) => {
    const next = new Set([...chosen].filter((id) => !p.pkgs.some((k) => k.id === id)));
    for (const k of p.pkgs.slice(0, n)) next.add(k.id);
    setChosen(next);
  };
  const toggle = (id: string) => setChosen(chosen.has(id) ? new Set([...chosen].filter((x) => x !== id)) : new Set([...chosen, id]));
  const save = () => {
    const res = run(postLaydown, { date: now.date, shift, unitId: unit.id, mixItemId: mix.id, lines: lines.map((l) => ({ itemId: l.itemId, lotId: l.lotId, bales: l.bales, qty: l.qty, pkgIds: l.pkgs.map((k) => k.id) })), note }, "Laydown posted.");
    if (res.ok) {
      setChosen(new Set());
      setLoose({});
      setNote("");
      setErrors({});
    } else setErrors({ ...res.fields, "": res.message });
  };
  return (
    <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[320px_minmax(0,1fr)_330px]">
      <Card>
        <CardHead title="What to lay" sub={last ? `Filled in from ${last.number}, ${fmtDayShort(last.date)}.` : "No laydown of this mixing yet."} />
        <div className="space-y-3">
          {fibres.map((f) => {
            const free = pool.filter((p) => p.itemId === f.id).reduce((a, p) => a + p.free, 0);
            return (
              <label key={f.id} className="grid grid-cols-[minmax(0,1fr)_118px] items-center gap-3">
                <span className="min-w-0">
                  <span className="block truncate">{f.name}</span>
                  <span className="block text-[12.5px] text-muted">{fmtQty(free)} kg free</span>
                </span>
                <NumInput value={shares[f.id]} unit="bales" onChange={(n) => setShares({ ...shares, [f.id]: n })} aria-label={`Bales of ${f.name}`} />
              </label>
            );
          })}
          <label className="grid grid-cols-[minmax(0,1fr)_118px] items-center gap-3 border-t border-line pt-3">
            <span>
              <span className="block">Micronaire to aim at</span>
              <span className="block text-[12.5px] text-muted">{mic?.min && mic.max ? `Mixing allows ${(mic.min / 100).toFixed(1)} to ${(mic.max / 100).toFixed(1)}` : "No limit set"}</span>
            </span>
            <NumInput value={target} scale={100} dp={2} onChange={setTarget} aria-label="Micronaire to aim at" />
          </label>
          <Button variant="tint" className="w-full" onClick={suggest}>
            <Wand2 size={16} aria-hidden /> Choose bales
          </Button>
          <p className="text-[12.5px] text-muted">Each lot gives in proportion to what is left of it, then bales are swapped until micronaire is nearest the aim. Change any lot by hand.</p>
        </div>
      </Card>

      <Card className="min-w-0">
        <CardHead title="Bales in the godown" sub="Each square is one bale: darker is coarser. Filled squares with a tick are in this laydown." action={bales > 0 && <Button small onClick={() => (setChosen(new Set()), setLoose({}))}>Clear</Button>} />
        <div className="max-h-[620px] space-y-4 overflow-y-auto pr-1" tabIndex={0} role="region" aria-label="Bales in the godown">
          {fibres.map((f) => (
            <section key={f.id}>
              <h3 className="mb-2 text-[14px] font-medium">{f.name}</h3>
              <ul className="space-y-2.5">
                {pool
                  .filter((p) => p.itemId === f.id)
                  .map((p) => (
                    <li key={p.lotId} className="rounded-[18px] bg-well p-3">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                        <span className="font-medium">{p.code}</span>
                        <span className="text-[12.5px] text-muted">
                          {p.age} days, {fmtQty(p.free)} kg, staple {(p.fibre.staple / 100).toFixed(1)}
                          {p.fibre.mic > 0 && `, mic ${(p.fibre.mic / 100).toFixed(2)}`}
                        </span>
                        <span className="ml-auto flex items-center gap-2 text-[12.5px] text-muted">
                          <NumInput className="!min-h-9 w-[74px]" aria-label={`Bales from lot ${p.code}`} value={p.pkgs.length ? p.pkgs.filter((k) => chosen.has(k.id)).length : loose[p.lotId]} onChange={(n) => (p.pkgs.length ? setLot(p, Math.min(p.pkgs.length, n ?? 0)) : setLoose({ ...loose, [p.lotId]: n === undefined ? undefined : Math.min(Math.floor(p.loose / BALE), n) }))} />
                          of {p.pkgs.length || Math.floor(p.loose / BALE)}
                        </span>
                      </div>
                      {p.pkgs.length > 0 ? (
                        <div className="mt-2 flex flex-wrap gap-[3px]" role="group" aria-label={`${p.pkgs.filter((k) => chosen.has(k.id)).length} of ${p.pkgs.length} bales chosen from lot ${p.code}`}>
                          {p.pkgs.map((k) => (
                            <BaleMark key={k.id} pkg={k} mic={bale.get(k.id)?.mic ?? 0} on={chosen.has(k.id)} onClick={() => toggle(k.id)} />
                          ))}
                        </div>
                      ) : (
                        <p className="mt-1 text-[12.5px] text-muted">Not labelled bale by bale. Counted at 170 kg a bale, with the lot&apos;s values.</p>
                      )}
                    </li>
                  ))}
              </ul>
            </section>
          ))}
          {fibres.length === 0 && <Empty title="No fibre in the godown" />}
        </div>
        <MicScale />
      </Card>

      <Card className="xl:sticky xl:top-5">
        <CardHead title="This laydown" sub={bales ? `${bales} bales, ${fmtQu(qty, "kg")}` : "Nothing chosen yet"} />
        {result ? (
          <div className="space-y-4">
            {limits.map((l) => (
              <LimitRow key={l.key} limit={l} value={result.fibre[l.key]} last={last?.fibre[l.key]} />
            ))}
            <div className="grid grid-cols-2 gap-2.5">
              <Figure label="Micronaire spread" value={(result.micCvBp / 100).toFixed(1)} unit="% CV" note={last ? `Last ${(last.micCvBp / 100).toFixed(1)}%` : undefined} />
              <Figure label="Fibre cost" value={qty ? `₹${((value / qty) * 10).toFixed(1)}` : "–"} unit="a kg" note={fmtMoney0(value)} />
              <Figure label="Yarn expected" value={fmtQty(percentOf(qty, real))} unit="kg" note={`At ${fmtPct(real, 0)}`} />
              <Figure label="Lasts" value={perDay ? (qty / perDay).toFixed(1) : "–"} unit="days" note="At this week's use" />
            </div>
            <FSelect label="Shift" options={shiftOptions(unit)} value={shift} onChange={setShift} hint={fmtDay(now.date)} />
            <FArea label={problems.length ? "Why it is used outside the limits" : "Note"} required={problems.length > 0} value={note} onChange={setNote} error={errors.note} />
            <FormError message={errors[""]} />
            <Button variant="dark" className="w-full" onClick={save}>
              Post laydown
            </Button>
          </div>
        ) : (
          <p className="text-muted">Press Choose bales, or enter how many to take from each lot.</p>
        )}
      </Card>
    </div>
  );
}

const STEPS = ["#f0e4cf", "#dcc39a", "#bf9c66", "#97733f", "#66491f"];
const micStep = (mic: number): number => (mic <= 0 ? -1 : Math.min(4, Math.max(0, Math.floor((mic - 350) / 25))));
function BaleMark({ pkg, mic, on, onClick }: { pkg: Pkg; mic: number; on: boolean; onClick: () => void }) {
  const step = micStep(mic);
  return (
    // Out of the tab order: the number beside the lot does the same from the keyboard.
    <button type="button" tabIndex={-1} aria-pressed={on} onClick={onClick} aria-label={`Bale ${pkg.code}${mic ? `, micronaire ${(mic / 100).toFixed(2)}` : ""}, ${fmtQu(pkg.qty, "kg")}`} title={`${pkg.code}${mic ? `, micronaire ${(mic / 100).toFixed(2)}` : ""}, ${fmtQu(pkg.qty, "kg")}${on ? ", chosen" : ""}`} className={cx("grid size-[22px] place-items-center rounded-[6px] text-[12px] leading-none font-bold transition-transform hover:scale-110", on && "ring-2 ring-[#132033] ring-offset-1")} style={{ background: step < 0 ? "#dfe6ee" : STEPS[step], color: step >= 3 ? "#fff" : "#132033" }}>
      {on ? "✓" : ""}
    </button>
  );
}
function MicScale() {
  return (
    <ul className="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-[12.5px] text-muted" aria-label="Micronaire shades">
      {["below 3.75", "3.75 to 4.00", "4.00 to 4.25", "4.25 to 4.50", "4.50 and over"].map((t, n) => (
        <li key={t} className="flex items-center gap-1.5">
          <span className="size-3.5 rounded-[4px]" style={{ background: STEPS[n] }} aria-hidden />
          {t}
        </li>
      ))}
      <li className="flex items-center gap-1.5">
        <span className="size-3.5 rounded-[4px] bg-[#dfe6ee]" aria-hidden />
        not tested
      </li>
    </ul>
  );
}

/** A value on its scale, with the allowed part marked and the last laydown beside it. */
function LimitRow({ limit: l, value, last }: { limit: Limit; value: number; last?: number }) {
  const bad = outOf(l, value);
  const lo = Math.min(l.min ?? value, value, last ?? value) * 0.94;
  const hi = Math.max(l.max ?? value, l.min ? l.min * 1.12 : value, value, last ?? value) * 1.04;
  const at = (v: number) => `${Math.min(100, Math.max(0, ((v - lo) / Math.max(1, hi - lo)) * 100))}%`;
  const from = l.min ?? lo;
  const to = l.max ?? hi;
  const rule = l.min !== undefined && l.max !== undefined ? `${(l.min / 100).toFixed(2)} to ${(l.max / 100).toFixed(2)}` : l.min !== undefined ? `at least ${(l.min / 100).toFixed(1)}` : l.max !== undefined ? `at most ${(l.max / 100).toFixed(1)}` : "no limit";
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between gap-3">
        <span className="text-[13.5px]">{l.name}</span>
        <span className="flex items-center gap-2">
          <span className="tnum font-medium">
            {(value / 100).toFixed(2)} {l.unit}
          </span>
          <Pill tone={bad ? "bad" : "good"}>{bad ? "Outside" : "Inside"}</Pill>
        </span>
      </div>
      <div className="relative h-2.5 rounded-full bg-line" aria-hidden>
        <span className="absolute inset-y-0 rounded-full bg-light" style={{ left: at(from), right: `calc(100% - ${at(to)})` }} />
        {last !== undefined && <span className="absolute -inset-y-0.5 w-[2px] rounded bg-faint" style={{ left: at(last) }} />}
        <span className="absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white" style={{ left: at(value), background: bad ? "var(--color-bad)" : "var(--deep)" }} />
      </div>
      <p className="mt-1 text-[12.5px] text-muted">
        Limit {rule}
        {last !== undefined && `, last laydown ${(last / 100).toFixed(2)}`}
      </p>
    </div>
  );
}

interface Shown {
  l: Laydown;
  mix: string;
  by: string;
}
function Past({ unit }: { unit: Unit }) {
  const can = useCan();
  const [id, setId] = useParam("id");
  const [entry, setEntry] = useState("");
  const rows = useQuery((r) => r.all("laydowns").filter((l) => l.unitId === unit.id).map((l): Shown => ({ l, mix: r.get("items", l.mixItemId)?.name ?? "", by: r.get("users", l.by)?.name ?? "" })).sort((a, b) => (a.l.number < b.l.number ? 1 : -1)), [unit.id]);
  const n = (v: number, dp = 2) => (v / 100).toFixed(dp);
  const columns: Column<Shown>[] = [
    { key: "number", label: "Laydown", value: (x) => x.l.number },
    { key: "date", label: "Date", value: (x) => x.l.date, cell: (x) => fmtDayShort(x.l.date) },
    { key: "mix", label: "Mixing", value: (x) => x.mix },
    { key: "bales", label: "Bales", right: true, value: (x) => x.l.bales },
    { key: "qty", label: "Weight", right: true, value: (x) => x.l.qty / 1000, cell: (x) => fmtQu(x.l.qty, "kg") },
    { key: "staple", label: "Staple", right: true, value: (x) => x.l.fibre.staple / 100, cell: (x) => n(x.l.fibre.staple, 1), wideOnly: true },
    { key: "mic", label: "Micronaire", right: true, value: (x) => x.l.fibre.mic / 100, cell: (x) => n(x.l.fibre.mic) },
    { key: "strength", label: "Strength", right: true, value: (x) => x.l.fibre.strength / 100, cell: (x) => n(x.l.fibre.strength, 1), wideOnly: true },
    { key: "trash", label: "Trash", right: true, value: (x) => x.l.fibre.trash / 100, cell: (x) => `${n(x.l.fibre.trash)}%`, wideOnly: true, roomy: true },
    { key: "cv", label: "Mic spread", right: true, value: (x) => x.l.micCvBp / 100, cell: (x) => `${n(x.l.micCvBp, 1)}%`, roomy: true, wideOnly: true },
  ];
  const open = rows.find((x) => x.l.id === id);
  return (
    <div>
      <h2 className="mb-3 text-[18px] font-light">Laydowns so far</h2>
      <List rows={rows} columns={columns} rowKey={(x) => x.l.id} rowLabel={(x) => x.l.number} onOpen={(x) => setId(x.l.id)} searchHint="Search laydowns" exportName={can("spinning", "export") ? "laydowns" : undefined} />
      <Drawer open={!!open && !entry} onClose={() => setId("")} width={720} title={open?.l.number ?? ""} sub={open && `${open.mix}, ${fmtDay(open.l.date)}, by ${open.by}`}>
        {open && <One x={open} onEntry={() => setEntry(open.l.productionId)} />}
      </Drawer>
      <EntryDrawer id={entry} onClose={() => setEntry("")} />
    </div>
  );
}
function One({ x, onEntry }: { x: Shown; onEntry: () => void }) {
  const { l } = x;
  const { mix, names } = useQuery((r) => ({ mix: r.get("items", l.mixItemId)!, names: l.lines.map((k) => `${r.get("items", k.itemId)?.name}, lot ${r.get("lots", k.lotId)?.code}`) }), [l]);
  const n = (v: number) => (v / 100).toFixed(2);
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-2">
        <Button small onClick={onEntry}>
          Weights and accounts
        </Button>
        <PdfButton small label="Laydown sheet" make={(r) => laydownDoc(r, l.id)} />
      </div>
      <Facts cols={3} rows={[["Bales", l.bales], ["Weight", fmtQu(l.qty, "kg")], ["Micronaire spread", `${(l.micCvBp / 100).toFixed(1)}% CV`]]} />
      {limitsOf(mix).map((k) => (
        <LimitRow key={k.key} limit={k} value={l.fibre[k.key]} />
      ))}
      <Lines label="Bales by lot" head={["Fibre and lot", "Bales", "Weight", "Staple", "Mic", "Strength", "Trash"]} right={[1, 2, 3, 4, 5, 6]} rows={l.lines.map((k, i) => ({ key: String(i), cells: [names[i], k.bales, fmtQu(k.qty, "kg"), n(k.fibre.staple), n(k.fibre.mic), n(k.fibre.strength), n(k.fibre.trash)] }))} foot={["Average", l.bales, fmtQu(l.qty, "kg"), n(l.fibre.staple), n(l.fibre.mic), n(l.fibre.strength), n(l.fibre.trash)]} />
      {l.note && <p className="rounded-[18px] bg-well px-4 py-3">{l.note}</p>}
    </div>
  );
}
