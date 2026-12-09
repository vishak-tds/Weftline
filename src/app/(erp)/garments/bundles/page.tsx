"use client";

import { useState } from "react";
import { fmtMoment } from "@/engine/dates";
import { fmtInt } from "@/engine/num";
import { issueBundles, pcsOf, rejOf, sewBundles, STAGE_NAME, type BundleStage } from "@/domain/garments/commands";
import { bundleBoard, floorBundles } from "@/domain/garments/queries";
import type { Pkg, Unit } from "@/domain/schema";
import { Button, ButtonLink, Card, Empty, Pill, cx } from "@/ui/kit";
import { FigureTable, useTableView } from "@/ui/charts";
import { NoUnit, useUnit } from "@/ui/make";
import { AreaPage } from "@/ui/page";
import { FormError, Picker } from "@/ui/parts";
import { useCan, useNow, useQuery, useRun } from "@/ui/provider";

export default function BundlesPage() {
  const u = useUnit("garments");
  return (
    <AreaPage area="garments" title="Bundle tracking" sub="Every bundle from the cutting table to packing. Choose bundles to give them to a line or take them off it; sewn bundles go to checking, checked ones to packing." access={{ module: "garments" }}>
      {u ? <Board unit={u.unit} mine={u.mine} /> : <NoUnit dept="garments" />}
    </AreaPage>
  );
}

function Board({ unit, mine }: { unit: Unit; mine: boolean }) {
  const can = useCan();
  const run = useRun();
  const now = useNow();
  const table = useTableView("bundle-board");
  const [order, setOrder] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [lineId, setLineId] = useState("");
  const [error, setError] = useState<string>();
  const x = useQuery(
    (r) => {
      const all = floorBundles(r, unit.id);
      const lots = new Map(all.map((k) => [k.lotId, r.get("lots", k.lotId)]));
      const items = new Map(all.map((k) => [k.itemId, r.get("items", k.itemId)?.name ?? ""]));
      const po = new Map(r.all("salesOrders").map((o) => [o.number, o.buyerPo]));
      const orders = [...new Set([...lots.values()].map((l) => String(l?.attrs.order ?? "")).filter(Boolean))].sort().map((o) => ({ value: o, label: po.get(o) ? `${o} · ${po.get(o)}` : o }));
      const lines = r
        .by("machines", "unit", unit.id)
        .filter((m) => m.active && m.dept === "garments")
        .sort((a, b) => (a.code < b.code ? -1 : 1))
        .map((m) => {
          const p = r.by("linePlans", "line", m.id).find((z) => z.status === "running");
          return { value: m.id, label: m.code, note: p ? (r.get("items", p.itemId)?.name ?? "") : "Nothing set up" };
        });
      return { all, lots, items, orders, lines };
    },
    [unit.id],
  );
  const orderOf = (k: Pkg) => String(x.lots.get(k.lotId)?.attrs.order ?? "");
  const rows = x.all.filter((k) => !order || orderOf(k) === order);
  const cols = bundleBoard(rows);
  const may = mine && can("garments", "create");
  const stageOfPicked = (rows.find((k) => picked.includes(k.id))?.attrs.stage as BundleStage | undefined) ?? "cut";
  const toggle = (k: Pkg) => {
    const stage = (k.attrs.stage as BundleStage | undefined) ?? "cut";
    setError(undefined);
    if (picked.includes(k.id)) return setPicked(picked.filter((p) => p !== k.id));
    // Bundles move together from one column at a time.
    setPicked(picked.length && stage !== stageOfPicked ? [k.id] : [...picked, k.id]);
  };
  const done = (res: { ok: boolean; message?: string }) => {
    if (res.ok) {
      setPicked([]);
      setError(undefined);
    } else setError(res.message);
  };
  const issue = () => done(run(issueBundles, { at: now, pkgIds: picked, lineId }, `${picked.length} ${picked.length === 1 ? "bundle" : "bundles"} given to the line.`));
  const sew = () => done(run(sewBundles, { at: now, pkgIds: picked }, `${picked.length} ${picked.length === 1 ? "bundle" : "bundles"} off the line.`));
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <div className="w-full sm:w-[320px]">
          <Picker label="Order" value={order} clearable placeholder="All orders" options={x.orders} onChange={(o) => (setOrder(o), setPicked([]))} />
        </div>
        <span className="text-[13.5px] text-muted">
          {rows.length} bundles, {fmtInt(rows.reduce((a, k) => a + pcsOf(k), 0))} pieces on the floor
        </span>
        <span className="flex-1" />
        {table.toggle}
      </div>
      {picked.length > 0 && may && (
        <div className="sticky top-2 z-10 flex flex-wrap items-center gap-3 rounded-[20px] border border-line bg-card px-4 py-3 shadow-sm" role="region" aria-label="Chosen bundles">
          <span className="text-[14px] font-medium">
            {picked.length} chosen, {fmtInt(rows.filter((k) => picked.includes(k.id)).reduce((a, k) => a + pcsOf(k), 0))} pieces
          </span>
          {stageOfPicked === "cut" && (
            <>
              <div className="w-[240px]">
                <Picker label="Line" value={lineId} options={x.lines} placeholder="Give to line" onChange={setLineId} />
              </div>
              <Button small variant="dark" disabled={!lineId} onClick={issue}>
                Give to line
              </Button>
            </>
          )}
          {stageOfPicked === "line" && (
            <Button small variant="dark" onClick={sew}>
              Off the line, sewn
            </Button>
          )}
          {stageOfPicked === "sewn" && (
            <ButtonLink small variant="dark" href="/garments/checking">
              Check them
            </ButtonLink>
          )}
          {stageOfPicked === "checked" && (
            <ButtonLink small variant="dark" href="/garments/packing">
              Pack them
            </ButtonLink>
          )}
          <Button small variant="ghost" onClick={() => setPicked([])}>
            Clear
          </Button>
          <FormError message={error} />
        </div>
      )}
      {table.asTable ? (
        <Card>
          <FigureTable label="Bundles on the floor" head={["Where", "Bundle", "Size", "Pieces", "Order", "Line"]} rows={cols.flatMap((c) => c.bundles.map((k) => [STAGE_NAME[c.stage], k.code, String(k.attrs.size ?? ""), String(pcsOf(k)), orderOf(k), String(k.attrs.line ?? "")]))} />
        </Card>
      ) : rows.length === 0 ? (
        <Card>
          <Empty title="No bundle on the floor">Bundles appear here when a lay is cut.</Empty>
        </Card>
      ) : (
        <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-2 2xl:grid-cols-4">
          {cols.map((c) => (
            <section key={c.stage} className="rounded-[24px] bg-card p-3" aria-label={STAGE_NAME[c.stage]}>
              <header className="mb-2 flex items-baseline justify-between gap-2 px-1">
                <h2 className="text-[15px] font-medium">{STAGE_NAME[c.stage]}</h2>
                <span className="tnum text-[13px] text-muted">
                  {c.bundles.length} · {fmtInt(c.pcs)} pcs
                </span>
              </header>
              {c.bundles.length === 0 ? (
                <p className="px-1 py-6 text-center text-[13px] text-muted">None</p>
              ) : (
                <ul className="max-h-[560px] space-y-2 overflow-y-auto pr-1">
                  {c.bundles.map((k) => {
                    const on = picked.includes(k.id);
                    return (
                      <li key={k.id}>
                        <label className={cx("flex cursor-pointer items-start gap-2.5 rounded-2xl border px-3 py-2.5", on ? "border-ink bg-well" : "border-line hover:border-mid", !may && "cursor-default")}>
                          {may && <input type="checkbox" className="mt-0.5 size-4 accent-[var(--deep)]" checked={on} onChange={() => toggle(k)} aria-label={`Choose bundle ${k.code}`} />}
                          <span className="min-w-0 flex-1">
                            <span className="flex items-baseline justify-between gap-2">
                              <span className="text-[13.5px] font-medium">{k.code}</span>
                              <span className="tnum text-[13px]">
                                {String(k.attrs.size ?? "")} × {pcsOf(k)}
                              </span>
                            </span>
                            <span className="block truncate text-[12px] text-muted">
                              {orderOf(k)} · {x.items.get(k.itemId)} · no. {String(k.attrs.no ?? "")}
                            </span>
                            {(k.attrs.line || rejOf(k) > 0) && (
                              <span className="mt-1 flex flex-wrap items-center gap-1.5 text-[12px]">
                                {k.attrs.line && <span>{String(k.attrs.line)}</span>}
                                {k.attrs.sewn ? <span className="text-muted">sewn {fmtMoment(String(k.attrs.sewn))}</span> : k.attrs.issued ? <span className="text-muted">since {fmtMoment(String(k.attrs.issued))}</span> : null}
                                {rejOf(k) > 0 && <Pill tone="bad">{rejOf(k)} rejected</Pill>}
                              </span>
                            )}
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
