"use client";

import { useState } from "react";
import Link from "next/link";
import { addDays, dayOf, fmtMoment } from "@/engine/dates";
import { fmtQu, type Milli } from "@/engine/num";
import { findPlace } from "@/domain/org/places";
import { weighOut } from "@/domain/processing/commands";
import { kitchenQueue, type KitchenJob } from "@/domain/processing/queries";
import { freeHere } from "@/domain/production/post";
import type { Unit } from "@/domain/schema";
import { Button, Card, CardHead, Empty, Pill, cx } from "@/ui/kit";
import { NumInput } from "@/ui/form";
import { NoUnit, useUnit } from "@/ui/make";
import { AreaPage } from "@/ui/page";
import { FormError, Lines, Swatch, useParam } from "@/ui/parts";
import { useCan, useMe, useNow, useQuery, useRun } from "@/ui/provider";

export default function KitchenPage() {
  const u = useUnit("processing");
  return (
    <AreaPage area="processing" title="Dye kitchen" sub="Recipes and top-ups waiting to be weighed. Each weighing takes dyes and chemicals out of the dye store onto the floor, oldest lot first, and charges them to the batch." access={{ module: "processing" }}>
      {u ? <Kitchen unit={u.unit} mine={u.mine} /> : <NoUnit dept="processing" />}
    </AreaPage>
  );
}

function Kitchen({ unit, mine }: { unit: Unit; mine: boolean }) {
  const { today } = useMe();
  const [id] = useParam("id");
  const x = useQuery(
    (r) => {
      const store = findPlace(r, unit.id, "dyes");
      const queue = kitchenQueue(r, unit.id).sort((a, b) => Number(b.batch.id === id) - Number(a.batch.id === id));
      const from = addDays(today, -6);
      const done = r
        .all("procBatches")
        .filter((b) => b.unitId === unit.id)
        .flatMap((b) => {
          const byAt = new Map<string, { at: string; add: boolean; lines: number }>();
          for (const d of b.doses) {
            if (dayOf(d.at) < from) continue;
            const k = `${d.at}|${d.add}`;
            const had = byAt.get(k);
            byAt.set(k, { at: d.at, add: d.add, lines: (had?.lines ?? 0) + 1 });
          }
          return [...byAt.values()].map((w) => ({ ...w, b }));
        })
        .sort((a, b) => (a.at < b.at ? 1 : -1))
        .slice(0, 30);
      const ids = new Set(queue.flatMap((j) => j.lines.map((l) => l.itemId)));
      const free = new Map([...ids].map((i) => [i, store ? freeHere(r, i, store.id) : 0]));
      return { store, queue, done, items: new Map(r.all("items").map((i) => [i.id, i])), shades: new Map(r.all("shades").map((s) => [s.id, s])), free };
    },
    [unit.id, today, id],
  );
  return (
    <div className="space-y-5">
      {x.queue.length === 0 ? (
        <Card>
          <Empty title="Nothing to weigh">Every running batch has its recipe, and no shade check is waiting for a top-up.</Empty>
        </Card>
      ) : (
        <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-2">
          {x.queue.map((j) => (
            <Job key={`${j.batch.id}${j.add}`} j={j} mine={mine} items={x.items} shade={x.shades.get(j.batch.shadeId)} free={(i) => x.free.get(i) ?? 0} storeName={x.store?.name ?? "the dye store"} />
          ))}
        </div>
      )}
      <Card>
        <CardHead title="Weighed in the last 7 days" sub="Each row is one weighing for one batch." />
        {x.done.length === 0 ? (
          <p className="text-muted">Nothing weighed this week.</p>
        ) : (
          <Lines
            label="Weighed in the last 7 days"
            head={["When", "Batch", "Shade", "Lines", "For"]}
            right={[3]}
            rows={x.done.map((w, n) => ({
              key: String(n),
              cells: [
                fmtMoment(w.at),
                <Link key="b" className="underline underline-offset-2" href={`/processing/batches?id=${w.b.id}`}>{w.b.number}</Link>,
                x.shades.get(w.b.shadeId)?.name ?? "Bleached",
                w.lines,
                w.add ? <Pill key="p" tone="warn">Top-up</Pill> : "Recipe",
              ],
            }))}
          />
        )}
      </Card>
    </div>
  );
}

function Job({ j, mine, items, shade, free, storeName }: { j: KitchenJob; mine: boolean; items: Map<string, { name: string; uom: string; kind: string }>; shade?: { name: string; hex: string; code: string }; free: (itemId: string) => Milli; storeName: string }) {
  const can = useCan();
  const run = useRun();
  const now = useNow();
  const [qty, setQty] = useState<(Milli | undefined)[]>(() => j.lines.map((l) => l.qty));
  const [error, setError] = useState<string>();
  const short = j.lines.some((l, n) => (qty[n] ?? 0) > free(l.itemId));
  const save = () => {
    const res = run(weighOut, { id: j.batch.id, at: now, add: j.add, lines: j.lines.map((l, n) => ({ itemId: l.itemId, qty: qty[n] ?? 0 })).filter((l) => l.qty > 0) }, `${j.add ? "Top-up" : "Recipe"} weighed out for ${j.batch.number}.`);
    if (!res.ok) setError(res.message);
  };
  return (
    <Card>
      <CardHead
        title={`${j.batch.number}${j.add ? ", top-up" : ""}`}
        sub={
          <span className="inline-flex items-center gap-2">
            <Swatch hex={shade?.hex} /> {shade?.code} {shade?.name}, {fmtQu(j.batch.kg, "kg")} of cloth
          </span>
        }
        action={j.add ? <Pill tone="warn">Top-up</Pill> : <Pill tone="info">Recipe</Pill>}
      />
      {j.add && <p className="mb-3 text-[13.5px]">The last shade check was ΔE {((j.batch.checks.at(-1)?.de ?? 0) / 100).toFixed(2)}. The top-up below is a share of the dyes only, larger the further the shade is off.</p>}
      <Lines
        label={`To weigh for ${j.batch.number}`}
        head={["Dye or chemical", "Needed", "In store", "Weigh"]}
        right={[1, 2]}
        rows={j.lines.map((l, n) => {
          const it = items.get(l.itemId);
          const f = free(l.itemId);
          return {
            key: l.itemId,
            cells: [
              it?.name ?? "",
              fmtQu(l.qty, it?.uom),
              <span key="f" className={cx((qty[n] ?? 0) > f && "font-medium text-bad-ink")}>{fmtQu(f, it?.uom)}</span>,
              <NumInput key="q" aria-label={`Weigh ${it?.name ?? ""}`} className="w-[130px]" scale={1000} dp={3} unit={it?.uom} value={qty[n]} onChange={(q) => setQty(qty.map((y, i) => (i === n ? q : y)))} disabled={!mine || !can("processing", "create")} />,
            ],
          };
        })}
      />
      {short && <p className="mt-2 text-[13px] font-medium text-bad-ink">Not enough in {storeName} for a line. Raise an indent or weigh less.</p>}
      <FormError message={error} />
      {mine && can("processing", "create") && (
        <div className="mt-3 flex justify-end">
          <Button variant="dark" onClick={save}>
            Weighed out
          </Button>
        </div>
      )}
    </Card>
  );
}
