"use client";

import { useState } from "react";
import { addDays, fmtMoment } from "@/engine/dates";
import { fmtInt, fmtPct, ratioBp } from "@/engine/num";
import { bundleStage, checkBundles, pcsOf, rejOf } from "@/domain/garments/commands";
import { checkFaults, floorBundles } from "@/domain/garments/queries";
import type { Unit } from "@/domain/schema";
import { Button, Card, CardHead, Empty, cx } from "@/ui/kit";
import { HBars } from "@/ui/charts";
import { NumInput } from "@/ui/form";
import { NoUnit, useUnit } from "@/ui/make";
import { AreaPage } from "@/ui/page";
import { FormError, Picker } from "@/ui/parts";
import { useCan, useMe, useNow, useQuery, useRun } from "@/ui/provider";

export default function CheckingPage() {
  const u = useUnit("garments");
  return (
    <AreaPage area="garments" title="Checking" sub="Every sewn bundle is trimmed and checked piece by piece. Pieces that can be put right go back for rework; the rest are rejected and weighed out at packing." access={{ module: "garments" }}>
      {u ? <Checking unit={u.unit} mine={u.mine} /> : <NoUnit dept="garments" />}
    </AreaPage>
  );
}

interface Entry {
  on: boolean;
  rej?: number;
  rework?: number;
  defectId: string;
}
function Checking({ unit, mine }: { unit: Unit; mine: boolean }) {
  const can = useCan();
  const run = useRun();
  const now = useNow();
  const { today } = useMe();
  const [entries, setEntries] = useState<Record<string, Entry>>({});
  const [error, setError] = useState<string>();
  const x = useQuery(
    (r) => {
      const all = floorBundles(r, unit.id);
      const sewn = all.filter((k) => bundleStage(k) === "sewn").sort((a, b) => (String(a.attrs.sewn ?? "") < String(b.attrs.sewn ?? "") ? -1 : 1));
      const from = addDays(today, -6);
      const checked = r.by("pkgs", "kind", "bundle").filter((k) => {
        const at = String(k.attrs.checked ?? "").slice(0, 10);
        return at >= from && at <= today && r.get("locations", k.locationId)?.unitId === unit.id;
      });
      return {
        sewn,
        orders: new Map(sewn.map((k) => [k.id, String(r.get("lots", k.lotId)?.attrs.order ?? "")])),
        defects: r.all("defects").filter((d) => d.dept === "garments" && d.active),
        faults: checkFaults(r, unit.id, from, today),
        pcs: checked.reduce((a, k) => a + pcsOf(k), 0),
        rej: checked.reduce((a, k) => a + rejOf(k), 0),
        rework: checked.reduce((a, k) => a + Number(k.attrs.rework ?? 0), 0),
      };
    },
    [unit.id, today],
  );
  const may = mine && can("garments", "create");
  const put = (id: string, p: Partial<Entry>) => setEntries({ ...entries, [id]: { on: true, defectId: "", ...entries[id], ...p } });
  const chosen = x.sewn.filter((k) => entries[k.id]?.on);
  const save = () => {
    const res = run(checkBundles, { at: now, rows: chosen.map((k) => ({ pkgId: k.id, rej: entries[k.id]?.rej ?? 0, rework: entries[k.id]?.rework ?? 0, defectId: entries[k.id]?.defectId ?? "" })) }, `${chosen.length} ${chosen.length === 1 ? "bundle" : "bundles"} checked.`);
    if (res.ok) {
      setEntries({});
      setError(undefined);
    } else setError(res.message);
  };
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[1.5fr_1fr]">
        <Card>
          <CardHead title="Sewn, to check" sub={`${x.sewn.length} bundles, oldest off the line first. Leave rejects and rework at nought for a clean bundle.`} />
          {x.sewn.length === 0 ? (
            <Empty title="Nothing waiting to be checked" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-[13.5px]">
                <caption className="sr-only">Sewn bundles to check</caption>
                <thead>
                  <tr className="border-b border-line text-left text-[12.5px] text-muted">
                    <th scope="col" className="w-8 py-2 font-normal"><span className="sr-only">Choose</span></th>
                    <th scope="col" className="py-2 font-normal">Bundle</th>
                    <th scope="col" className="py-2 font-normal">Size</th>
                    <th scope="col" className="py-2 text-right font-normal">Pieces</th>
                    <th scope="col" className="py-2 pl-3 font-normal">Rejected</th>
                    <th scope="col" className="py-2 font-normal">Rework</th>
                    <th scope="col" className="py-2 font-normal">Fault</th>
                  </tr>
                </thead>
                <tbody>
                  {x.sewn.map((k) => {
                    const e = entries[k.id];
                    const bad = (e?.rej ?? 0) + (e?.rework ?? 0) > 0;
                    return (
                      <tr key={k.id} className={cx("border-b border-line", e?.on && "bg-well")}>
                        <td className="py-2">{may && <input type="checkbox" className="size-4 accent-[var(--deep)]" checked={!!e?.on} onChange={(ev) => put(k.id, { on: ev.target.checked })} aria-label={`Choose ${k.code}`} />}</td>
                        <td className="py-2">
                          <span className="block font-medium">{k.code}</span>
                          <span className="block text-[12px] text-muted">
                            {x.orders.get(k.id)} · {String(k.attrs.line ?? "")}, {k.attrs.sewn ? fmtMoment(String(k.attrs.sewn)) : ""}
                          </span>
                        </td>
                        <td className="py-2">{String(k.attrs.size ?? "")}</td>
                        <td className="py-2 text-right tnum">{pcsOf(k)}</td>
                        <td className="py-2 pl-3">
                          <NumInput aria-label={`Rejected in ${k.code}`} className="w-[80px]" dp={0} value={e?.rej} disabled={!may} onChange={(n) => put(k.id, { rej: n })} />
                        </td>
                        <td className="py-2">
                          <NumInput aria-label={`Rework in ${k.code}`} className="w-[80px]" dp={0} value={e?.rework} disabled={!may} onChange={(n) => put(k.id, { rework: n })} />
                        </td>
                        <td className="py-2">
                          <div className="w-[190px]">
                            <Picker label={`Fault in ${k.code}`} value={e?.defectId ?? ""} disabled={!may || !bad} placeholder={bad ? "Say what" : "None"} options={x.defects.map((d) => ({ value: d.id, label: d.name, note: d.severity }))} onChange={(defectId) => put(k.id, { defectId })} />
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <FormError message={error} />
          {may && x.sewn.length > 0 && (
            <div className="mt-3 flex items-center justify-end gap-3">
              <Button small variant="ghost" onClick={() => setEntries(Object.fromEntries(x.sewn.map((k) => [k.id, { defectId: "", ...entries[k.id], on: true }])))}>
                Choose all
              </Button>
              <Button variant="dark" disabled={!chosen.length} onClick={save}>
                Checked {chosen.length || ""} {chosen.length === 1 ? "bundle" : "bundles"}
              </Button>
            </div>
          )}
        </Card>
        <Card>
          <CardHead title="Last 7 days" sub={`${fmtInt(x.pcs)} pieces checked.`} />
          <div className="mb-4 grid grid-cols-2 gap-3 text-[13.5px]">
            <p>
              <span className="block text-[22px] font-light tnum">{fmtPct(ratioBp(x.rej, x.pcs), 1)}</span> rejected, {fmtInt(x.rej)} pieces
            </p>
            <p>
              <span className="block text-[22px] font-light tnum">{fmtPct(ratioBp(x.rework, x.pcs), 1)}</span> sent for rework, {fmtInt(x.rework)} pieces
            </p>
          </div>
          {x.faults.length === 0 ? <p className="text-muted">No fault found.</p> : <HBars label="Faults found at checking" rows={x.faults.slice(0, 8).map((f) => ({ key: f.code, name: f.name, value: f.pcs, text: `${f.pcs} pcs` }))} />}
        </Card>
      </div>
    </div>
  );
}
