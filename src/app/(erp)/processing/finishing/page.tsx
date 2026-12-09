"use client";

import Link from "next/link";
import { Ruler, Scale, Shrink } from "lucide-react";
import { addDays, fmtDayShort } from "@/engine/dates";
import { fmtPct, ratioBp } from "@/engine/num";
import { MAX_LOSS_BP } from "@/domain/processing/commands";
import { procOutput } from "@/domain/processing/queries";
import type { Unit } from "@/domain/schema";
import { Card, CardHead, Empty, Pill } from "@/ui/kit";
import { NoUnit, useUnit } from "@/ui/make";
import { AreaPage } from "@/ui/page";
import { Lines } from "@/ui/parts";
import { useMe, useQuery } from "@/ui/provider";
import { Stat } from "@/ui/stats";

const DAYS = 30;
/** House limits for width and weight against the quality's spec. */
const WIDTH_TOL_BP = 200;
const GSM_TOL_BP = 500;

export default function FinishingPage() {
  const u = useUnit("processing");
  return (
    <AreaPage area="processing" title="Finishing and shrinkage" sub={`Width, weight and residual shrinkage of every batch finished in the last ${DAYS} days, against the quality's spec, and the weight lost from grey to finished.`} access={{ module: "processing" }}>
      {u ? <Finishing unit={u.unit} /> : <NoUnit dept="processing" />}
    </AreaPage>
  );
}

function Finishing({ unit }: { unit: Unit }) {
  const { today } = useMe();
  const x = useQuery(
    (r) => {
      const from = addDays(today, -DAYS);
      const rows = r
        .all("procBatches")
        .filter((b) => b.unitId === unit.id && b.status === "done" && b.finish)
        .map((b) => {
          const p = r.get("productions", b.productionId);
          const item = r.get("items", b.itemId);
          const kgIn = p ? p.inputs.filter((i) => !i.extra).reduce((a, i) => a + (i.kg ?? i.qty), 0) : b.kg;
          const kgOut = p?.outputs.reduce((a, o) => a + o.kg, 0) ?? 0;
          return { b, p, item, kgIn, kgOut, lossBp: ratioBp(kgIn - kgOut, kgIn) };
        })
        .filter((x) => x.p && x.p.date >= from)
        .sort((a, b) => (a.p!.date < b.p!.date ? 1 : -1));
      return { rows, out: procOutput(r, from, today, unit.id) };
    },
    [unit.id, today],
  );
  const checks = x.rows.map((row) => {
    const f = row.b.finish!;
    const specW = Number(row.item?.attrs.widthCm ?? 0) * 100;
    const specG = Number(row.item?.attrs.gsm ?? 0);
    const limL = Math.round(Number(row.item?.attrs.shrinkWarp ?? 0) * 100);
    const limW = Math.round(Number(row.item?.attrs.shrinkWeft ?? 0) * 100);
    const wOk = !specW || Math.abs(f.widthCm - specW) * 10_000 <= specW * WIDTH_TOL_BP;
    const gOk = !specG || Math.abs(f.gsm - specG) * 10_000 <= specG * GSM_TOL_BP;
    // Shrinkage limits are written as the most the cloth may shrink, so a reading below the limit fails.
    const sOk = f.shrinkL >= limL && f.shrinkW >= limW;
    return { row, specW, specG, limL, limW, wOk, gOk, sOk };
  });
  const out = (k: "wOk" | "gOk" | "sOk") => checks.filter((c) => !c[k]).length;
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-3">
        <Stat icon={<Scale />} title={`Weight lost, ${DAYS} days`} value={x.out.batches ? fmtPct(x.out.lossBp, 1) : "–"} tone={!x.out.batches ? undefined : x.out.lossBp <= 800 ? "good" : x.out.lossBp <= 1200 ? "warn" : "bad"} note={`From grey to finished, over ${x.out.batches} batches. Sizing, wax and loose fibre wash out.`} />
        <Stat icon={<Ruler />} title="Width or weight off spec" value={String(checks.filter((c) => !c.wOk || !c.gOk).length)} unit={`of ${checks.length}`} tone={out("wOk") + out("gOk") === 0 ? "good" : "warn"} note={`Width within ${fmtPct(WIDTH_TOL_BP, 0)} and weight within ${fmtPct(GSM_TOL_BP, 0)} of spec.`} />
        <Stat icon={<Shrink />} title="Shrinkage over the limit" value={String(out("sOk"))} unit={`of ${checks.length}`} tone={out("sOk") === 0 ? "good" : "bad"} note="Residual shrinkage after washing, length and width." />
      </div>
      <Card>
        <CardHead title="Batches finished" sub="Newest first. Each figure is shown with its spec beside it." />
        {checks.length === 0 ? (
          <Empty title={`No batch finished in the last ${DAYS} days`} />
        ) : (
          <Lines
            label="Batches finished"
            head={["Batch", "Finished", "Width, cm", "Weight, gsm", "Shrinkage L × W", "Weight lost"]}
            right={[2, 3, 4, 5]}
            rows={checks.map((c) => {
              const f = c.row.b.finish!;
              return {
                key: c.row.b.id,
                note: c.row.item?.name,
                cells: [
                  <Link key="b" className="underline underline-offset-2" href={`/processing/batches?id=${c.row.b.id}`}>{c.row.b.number}</Link>,
                  fmtDayShort(c.row.p!.date),
                  <Off key="w" ok={c.wOk} text={`${(f.widthCm / 100).toFixed(1)} / ${c.specW / 100}`} />,
                  <Off key="g" ok={c.gOk} text={`${f.gsm} / ${c.specG}`} />,
                  <Off key="s" ok={c.sOk} text={`${(f.shrinkL / 100).toFixed(1)} × ${(f.shrinkW / 100).toFixed(1)}% / ${c.limL / 100} × ${c.limW / 100}`} />,
                  <Off key="l" ok={c.row.lossBp <= MAX_LOSS_BP / 2} text={fmtPct(c.row.lossBp, 1)} />,
                ],
              };
            })}
          />
        )}
        <p className="mt-3 text-[13px] text-muted">Width and weight limits are the house&apos;s. Shrinkage limits come from each quality in Masters; buyers may ask for tighter ones on the order.</p>
      </Card>
    </div>
  );
}

function Off({ ok, text }: { ok: boolean; text: string }) {
  return ok ? (
    <span className="tnum">{text}</span>
  ) : (
    <Pill tone="bad" className="tnum">
      {text}, off
    </Pill>
  );
}
