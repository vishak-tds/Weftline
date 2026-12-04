"use client";

import { Plus, Trash2 } from "lucide-react";
import { fmtQ, fmtQu, type Milli } from "@/engine/num";
import { PKG_NAME, pkgsAt } from "@/domain/inventory/packages";
import { freeAt } from "@/domain/inventory/queries";
import { OWN } from "@/domain/ledgers/stock";
import { Button, Round, cx } from "@/ui/kit";
import { NumInput } from "@/ui/form";
import { Picker } from "@/ui/parts";
import { useQuery } from "@/ui/provider";

export interface LineDraft {
  key: number;
  itemId: string;
  lotId: string;
  qty?: Milli;
  pkgIds: string[];
}
export const blank = (key: number): LineDraft => ({ key, itemId: "", lotId: "", pkgIds: [] });
export const toLines = (lines: LineDraft[]) => lines.filter((l) => l.itemId || l.qty).map((l) => ({ itemId: l.itemId, lotId: l.lotId, qty: l.qty ?? 0, ...(l.pkgIds.length ? { pkgIds: l.pkgIds } : {}) }));

/** Lines taken from what is really in one store. */
export function StockLines({ locationId, orderId = "", lines, errors, onChange }: { locationId: string; orderId?: string; lines: LineDraft[]; errors: Record<string, string>; onChange: (l: LineDraft[]) => void }) {
  const here = useQuery(
    (r) =>
      r
        .by("stockBals", "location", locationId)
        .filter((b) => b.ownerId === OWN && b.qty > 0)
        .map((b) => {
          const item = r.get("items", b.itemId);
          return { key: `${b.itemId}|${b.lotId}`, itemId: b.itemId, lotId: b.lotId, name: item?.name ?? "", code: item?.code ?? "", uom: item?.uom ?? "", lot: r.get("lots", b.lotId)?.code ?? "", free: Math.max(0, freeAt(r, b, b.qty, orderId)), pkgs: pkgsAt(r, b) };
        })
        .sort((a, b) => a.code.localeCompare(b.code)),
    [locationId, orderId],
  );
  const byKey = new Map(here.map((x) => [x.key, x]));
  const options = here.map((x) => ({ value: x.key, label: `${x.code} · ${x.name}${x.lot ? `, lot ${x.lot}` : ""}`, note: `${fmtQu(x.free, x.uom)} free` }));
  const put = (key: number, p: Partial<LineDraft>) => onChange(lines.map((l) => (l.key === key ? { ...l, ...p } : l)));
  return (
    <fieldset>
      <legend className="mb-2 text-[13px] font-medium">Goods</legend>
      {locationId && here.length === 0 && <p className="text-muted">There is nothing in this store.</p>}
      <div className="space-y-3">
        {lines.map((l, n) => {
          const x = byKey.get(`${l.itemId}|${l.lotId}`);
          const err = errors[`lines.${n}.itemId`] ?? errors[`lines.${n}.qty`];
          return (
            <div key={l.key} className="rounded-2xl bg-well p-3">
              <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 sm:grid-cols-[minmax(0,1fr)_160px_auto]">
                <span className="col-span-2 sm:col-span-1">
                  <Picker label={`Goods ${n + 1}`} value={x ? x.key : ""} options={options.filter((o) => o.value === x?.key || !lines.some((y) => `${y.itemId}|${y.lotId}` === o.value))} disabled={!locationId} onChange={(k) => put(l.key, { itemId: byKey.get(k)!.itemId, lotId: byKey.get(k)!.lotId, pkgIds: [] })} />
                </span>
                <NumInput aria-label={`Quantity of goods ${n + 1}`} scale={1000} unit={x?.uom} value={l.qty} onChange={(qty) => put(l.key, { qty, pkgIds: [] })} />
                <Round label={`Remove goods ${n + 1}`} disabled={lines.length === 1} onClick={() => onChange(lines.filter((y) => y.key !== l.key))}>
                  <Trash2 size={15} />
                </Round>
              </div>
              {x && (
                <p className="mt-1.5 text-[12.5px] text-muted">
                  {fmtQu(x.free, x.uom)} free{x.pkgs.length ? `, ${x.pkgs.length} ${PKG_NAME[x.pkgs[0]!.kind].toLowerCase()}${x.pkgs.length === 1 ? "" : "s"}` : ""}.{" "}
                  {x.pkgs.length > 0 && l.pkgIds.length === 0 ? "The oldest packages go first unless you choose." : ""}
                </p>
              )}
              {x && x.pkgs.length > 0 && (
                <details className="mt-2">
                  <summary className="cursor-pointer text-[13px]">{l.pkgIds.length ? `${l.pkgIds.length} chosen` : "Choose packages"}</summary>
                  <div className="mt-2 flex max-h-[180px] flex-wrap gap-1.5 overflow-y-auto" role="group" aria-label={`Packages of goods ${n + 1}`}>
                    {x.pkgs.slice(0, 200).map((k) => {
                      const on = l.pkgIds.includes(k.id);
                      return (
                        <button
                          key={k.id}
                          type="button"
                          aria-pressed={on}
                          onClick={() => {
                            const pkgIds = on ? l.pkgIds.filter((id) => id !== k.id) : [...l.pkgIds, k.id];
                            put(l.key, { pkgIds, qty: pkgIds.length ? x.pkgs.filter((y) => pkgIds.includes(y.id)).reduce((a, y) => a + y.qty, 0) : l.qty });
                          }}
                          className={cx("tnum h-8 rounded-full border px-3 text-[13px]", on ? "border-deep bg-deep text-white" : "border-line-2 bg-white hover:border-mid")}
                        >
                          {k.code} · {fmtQ(k.qty, x.uom)}
                        </button>
                      );
                    })}
                  </div>
                </details>
              )}
              {err && <p className="mt-1 text-[13px] text-bad-ink">{err}</p>}
            </div>
          );
        })}
      </div>
      <Button small className="mt-3" disabled={!locationId} onClick={() => onChange([...lines, blank(Math.max(...lines.map((x) => x.key)) + 1)])}>
        <Plus size={14} aria-hidden /> Add goods
      </Button>
    </fieldset>
  );
}
