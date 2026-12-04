"use client";

import { Download, FileUp, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { fmtQty } from "@/engine/num";
import { fmtCur, lineAmount } from "@/domain/money";
import { hasShades, sizesOf } from "@/domain/sales/queries";
import type { MatrixCell, OrderLine, SaleKind } from "@/domain/schema";
import { downloadXlsx, readMatrix, readRows } from "@/outputs/excel";
import { Button, Round } from "@/ui/kit";
import { FNum, FPick } from "@/ui/fields";
import { NumInput } from "@/ui/form";
import { useOptions } from "@/ui/options";
import { FileButton, Picker, Swatch } from "@/ui/parts";
import { useMe, useQuery, useToast } from "@/ui/provider";

export interface LineDraft {
  key: number;
  id: string;
  itemId: string;
  designId: string;
  rate?: number;
  rows: { shadeId: string; cells: Record<string, number | undefined> }[];
}
export const blankLine = (key: number, kind: SaleKind): LineDraft => ({ key, id: "", itemId: "", designId: "", rows: hasShades(kind) ? [] : [{ shadeId: "", cells: {} }] });
export function toDraft(l: OrderLine, key: number): LineDraft {
  const rows = new Map<string, Record<string, number | undefined>>();
  for (const c of l.cells) rows.set(c.shadeId, { ...rows.get(c.shadeId), [c.size]: c.qty });
  return { key, id: l.id, itemId: l.itemId, designId: l.designId, rate: l.rate, rows: [...rows].map(([shadeId, cells]) => ({ shadeId, cells })) };
}
export const draftCells = (l: LineDraft): MatrixCell[] => l.rows.flatMap((r) => Object.entries(r.cells).map(([size, qty]) => ({ shadeId: r.shadeId, size, qty: qty ?? 0 })));
export const draftQty = (l: LineDraft): number => draftCells(l).reduce((a, c) => a + c.qty, 0);

export function LineEditor({ n, line, kind, currency, errors, canRemove, onChange, onRemove }: { n: number; line: LineDraft; kind: SaleKind; currency: string; errors: Record<string, string>; canRemove: boolean; onChange: (p: Partial<LineDraft>) => void; onRemove: () => void }) {
  const { tenant } = useMe();
  const toast = useToast();
  const opt = useOptions();
  const [bad, setBad] = useState<string[]>([]);
  const { item, sizes, shades, rates } = useQuery(
    (r) => {
      const item = r.get("items", line.itemId);
      return { item, sizes: sizesOf(r, item), shades: r.all("shades").filter((s) => s.tenantId === tenant.id), rates: Object.fromEntries(r.all("items").map((i) => [i.id, i.stdRate])) };
    },
    [line.itemId, tenant.id],
  );
  const uom = item?.uom ?? "";
  const dyed = hasShades(kind);
  const plain = sizes.length === 1 && sizes[0] === "";
  const setCell = (row: number, size: string, qty: number | undefined) => onChange({ rows: line.rows.map((r, i) => (i === row ? { ...r, cells: { ...r.cells, [size]: qty } } : r)) });
  const total = draftQty(line);
  const rowTotal = (r: LineDraft["rows"][number]) => Object.values(r.cells).reduce<number>((a, q) => a + (q ?? 0), 0);

  const sheet = () =>
    void downloadXlsx(`Order lines ${item?.code ?? ""}`.trim(), [
      {
        name: item?.code ?? "Lines",
        head: [dyed ? "Colour" : "Goods", ...(plain ? ["Quantity"] : sizes)],
        rows: (line.rows.length ? line.rows : shades.slice(0, 3).map((s) => ({ shadeId: s.id, cells: {} as Record<string, number | undefined> }))).map((r) => {
          const s = shades.find((x) => x.id === r.shadeId);
          return [s ? `${s.code} ${s.name}` : (item?.name ?? "Goods"), ...sizes.map((z) => (r.cells[z] ? r.cells[z]! / 1000 : ""))];
        }),
      },
    ]);
  const load = async (f: File) => {
    try {
      const got = readMatrix(await readRows(f), dyed ? shades : [], sizes);
      setBad(got.errors);
      if (got.rows.length === 0) return;
      const rows = new Map<string, Record<string, number | undefined>>();
      for (const c of got.rows) rows.set(c.shadeId, { ...rows.get(c.shadeId), [c.size]: c.qty });
      onChange({ rows: [...rows].map(([shadeId, cells]) => ({ shadeId, cells })) });
      toast("good", `${got.rows.length} quantities read from ${f.name}.`);
    } catch {
      setBad(["That file could not be read. Use an Excel or CSV file."]);
    }
  };
  const cellsError = errors[`lines.${n}.cells`];
  return (
    <div className="rounded-[22px] border border-line p-4 md:p-5">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_minmax(0,1.3fr)_minmax(0,1fr)_auto] lg:items-start">
        <FPick
          label={`Item ${n + 1}`}
          required
          options={opt.items(kind)}
          value={line.itemId}
          error={errors[`lines.${n}.itemId`]}
          onChange={(itemId) => onChange({ itemId, rows: dyed ? [] : [{ shadeId: "", cells: {} }], ...(currency === "INR" && !line.rate ? { rate: rates[itemId] } : {}) })}
        />
        <FPick label="Design" clearable placeholder="None" options={opt.designs} value={line.designId} onChange={(designId) => onChange({ designId })} />
        <FNum label={`Rate${uom ? ` for one ${uom}` : ""}`} required scale={100} unit={currency} error={errors[`lines.${n}.rate`]} value={line.rate} onChange={(rate) => onChange({ rate })} />
        {canRemove && (
          <Round label={`Remove item ${n + 1}`} className="lg:mt-6" onClick={onRemove}>
            <Trash2 size={15} />
          </Round>
        )}
      </div>
      {item ? (
        <div className="mt-4">
          <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={`Quantities of ${item.name}`}>
            <table className="text-[13.5px]">
              <thead>
                <tr className="text-[12px] text-muted">
                  <th className="sticky left-0 z-[1] bg-white pr-3 pb-1.5 text-left font-medium">{dyed ? "Colour" : "Goods"}</th>
                  {sizes.map((z) => (
                    <th key={z} className="px-1 pb-1.5 text-center font-medium">
                      {z || `Quantity, ${uom}`}
                    </th>
                  ))}
                  {!plain && <th className="px-2 pb-1.5 text-right font-medium">Total</th>}
                  {dyed && (
                    <th>
                      <span className="sr-only">Remove</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {line.rows.map((r, i) => {
                  const s = shades.find((x) => x.id === r.shadeId);
                  return (
                    <tr key={r.shadeId || "plain"}>
                      <th scope="row" className="sticky left-0 z-[1] max-w-[200px] min-w-[130px] bg-white py-1 pr-3 text-left font-normal">
                        {s ? (
                          <span className="flex items-center gap-2">
                            <Swatch hex={s.hex} />
                            <span className="truncate">
                              {s.code} {s.name}
                            </span>
                          </span>
                        ) : (
                          item.name
                        )}
                      </th>
                      {sizes.map((z) => (
                        <td key={z} className="p-1">
                          <NumInput aria-label={`${s ? s.name : item.name}${z ? `, size ${z}` : ""}`} aria-invalid={cellsError ? true : undefined} className="!w-[92px] !min-h-9 text-right" scale={1000} value={r.cells[z]} onChange={(q) => setCell(i, z, q)} />
                        </td>
                      ))}
                      {!plain && <td className="tnum px-2 text-right">{fmtQty(rowTotal(r))}</td>}
                      {dyed && (
                        <td>
                          <Round label={`Remove ${s?.name ?? "colour"}`} className="!size-8" onClick={() => onChange({ rows: line.rows.filter((_, k) => k !== i) })}>
                            <Trash2 size={14} />
                          </Round>
                        </td>
                      )}
                    </tr>
                  );
                })}
                {line.rows.length > 1 && (
                  <tr className="font-semibold">
                    <th scope="row" className="sticky left-0 bg-white pt-2 text-left">
                      Total
                    </th>
                    {sizes.map((z) => (
                      <td key={z} className="tnum px-3 pt-2 text-right">
                        {fmtQty(line.rows.reduce((a, r) => a + (r.cells[z] ?? 0), 0))}
                      </td>
                    ))}
                    {!plain && <td className="tnum px-2 pt-2 text-right">{fmtQty(total)}</td>}
                    {dyed && <td />}
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {cellsError && <p className="mt-1 text-[12.5px] text-bad-ink">{cellsError}</p>}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {dyed && (
              <span className="w-56">
                <Picker label="Add a colour" placeholder="Add a colour" value="" options={opt.shades.filter((s) => !line.rows.some((r) => r.shadeId === s.value))} onChange={(shadeId) => onChange({ rows: [...line.rows, { shadeId, cells: {} }] })} />
              </span>
            )}
            <FileButton small accept=".xlsx,.csv" onFile={(x) => void load(x)} label={<><FileUp size={14} aria-hidden /> Read from Excel</>} />
            <Button small variant="ghost" onClick={sheet}>
              <Download size={14} aria-hidden /> Get a sheet to fill
            </Button>
            <span className="tnum ml-auto text-[13.5px]">
              {fmtQty(total)} {uom} · {fmtCur(lineAmount(total, line.rate ?? 0), currency)}
            </span>
          </div>
          {bad.length > 0 && (
            <ul role="alert" className="mt-3 list-disc rounded-2xl bg-warn-bg py-3 pr-4 pl-8 text-warn-ink">
              {bad.slice(0, 5).map((b) => (
                <li key={b}>{b}</li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <p className="mt-3 text-muted">
          <Plus size={14} className="mr-1 inline" aria-hidden />
          Choose an item to enter quantities.
        </p>
      )}
    </div>
  );
}
