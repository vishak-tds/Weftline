"use client";

import { useState } from "react";
import { useParams } from "next/navigation";
import { FileDown, FileUp, ListChecks } from "lucide-react";
import { fmtDay } from "@/engine/dates";
import { fmtMoney, fmtMoney0, fmtQ, fmtQu } from "@/engine/num";
import { isWaiting } from "@/domain/approvals";
import { cancelCount, countDiff, countTotal, saveCount, submitCount } from "@/domain/inventory/commands";
import type { StockCount } from "@/domain/schema";
import { downloadXlsx, readCount, readRows } from "@/outputs/excel";
import { MovesCard, VoucherCard } from "@/ui/docs";
import { Button, ButtonLink, Card, CardHead, Empty, cx } from "@/ui/kit";
import { NumInput, formKeys } from "@/ui/form";
import { AreaPage } from "@/ui/page";
import { Facts, FileButton, FormError, History, ReasonButton } from "@/ui/parts";
import { useCan, useMe, useQuery, useRun, useToast } from "@/ui/provider";
import { Status } from "@/ui/status";

export default function CountPage() {
  const { id } = useParams<{ id: string }>();
  const { tenant } = useMe();
  const c = useQuery((r) => r.get("stockCounts", id), [id]);
  if (!c || c.tenantId !== tenant.id)
    return (
      <AreaPage area="stock" tab="/stock/counts" title="Count not found" access={{ module: "inventory" }}>
        <div className="card">
          <Empty title="There is no such count" action={<ButtonLink href="/stock/counts">Open stock counts</ButtonLink>} />
        </div>
      </AreaPage>
    );
  return <Sheet key={c.id} c={c} />;
}

function Sheet({ c }: { c: StockCount }) {
  const run = useRun();
  const can = useCan();
  const toast = useToast();
  const [lines, setLines] = useState(c.lines);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [read, setRead] = useState<string[]>([]);
  const x = useQuery(
    (r) => ({
      place: r.get("locations", c.locationId)?.name ?? "",
      unit: r.get("units", c.unitId)?.name ?? "",
      by: r.get("users", c.by)?.name ?? "",
      items: Object.fromEntries(c.lines.map((l) => [l.itemId, r.get("items", l.itemId)])),
      lots: Object.fromEntries(c.lines.map((l) => [l.lotId, r.get("lots", l.lotId)?.code ?? ""])),
      waiting: isWaiting(r, "count", c.id),
    }),
    [c],
  );
  const open = c.status === "counting" && can("inventory", "edit");
  const shown = open ? lines : c.lines;
  const t = countTotal({ lines: shown });
  const done = shown.filter((l) => l.counted !== null).length;
  const put = (n: number, p: Partial<StockCount["lines"][number]>) => {
    setErrors({});
    setLines(lines.map((l, k) => (k === n ? { ...l, ...p } : l)));
  };
  const save = (): boolean => {
    const res = run(saveCount, { id: c.id, lines: lines.map(({ itemId, lotId, counted, reason }) => ({ itemId, lotId, counted, reason })) }, "Count saved.");
    if (!res.ok) setErrors({ ...res.fields, "": res.message });
    return res.ok;
  };
  const submit = () => {
    const saved = run(saveCount, { id: c.id, lines: lines.map(({ itemId, lotId, counted, reason }) => ({ itemId, lotId, counted, reason })) });
    if (!saved.ok) return setErrors({ ...saved.fields, "": saved.message });
    const res = run(submitCount, { id: c.id });
    if (!res.ok) return setErrors({ ...res.fields, "": res.message });
    toast("good", res.out.status === "waiting" ? "Sent for approval." : "Count posted.");
  };
  const sheet = () =>
    void downloadXlsx(`${c.number.replace(/\//g, "-")}-sheet`, [
      {
        name: "Count",
        head: ["Item", "Name", "Lot", "Unit", "Counted", "Reason"],
        rows: shown.map((l) => [x.items[l.itemId]?.code ?? "", x.items[l.itemId]?.name ?? "", x.lots[l.lotId] ?? "", x.items[l.itemId]?.uom ?? "", l.counted === null ? "" : l.counted / 1000, l.reason]),
        widths: [16, 40, 16, 8, 14, 36],
      },
    ]);
  const load = async (file: File) => {
    try {
      const { rows, errors: bad } = readCount(await readRows(file));
      const miss: string[] = [...bad];
      let n = 0;
      const next = [...lines];
      for (const row of rows) {
        const at = next.findIndex((l) => x.items[l.itemId]?.code.toLowerCase() === row.item.toLowerCase() && (x.lots[l.lotId] ?? "").toLowerCase() === row.lot.toLowerCase());
        if (at < 0) miss.push(`${row.item}${row.lot ? `, lot ${row.lot}` : ""} is not in this count.`);
        else {
          next[at] = { ...next[at]!, counted: row.counted, reason: row.reason || next[at]!.reason };
          n++;
        }
      }
      setLines(next);
      setErrors({});
      setRead([`${n} ${n === 1 ? "line" : "lines"} read from ${file.name}. Save to keep them.`, ...miss]);
    } catch {
      setRead(["That file could not be read. Use the sheet from this screen, or a CSV."]);
    }
  };
  const errAt = Object.keys(errors).find((k) => k.startsWith("lines."))?.split(".")[1];
  return (
    <AreaPage
      area="stock"
      tab="/stock/counts"
      eyebrow={x.unit}
      title={c.number}
      sub={`${x.place} · ${fmtDay(c.date)}`}
      access={{ module: "inventory" }}
      tools={
        <>
          <Button onClick={sheet}>
            <FileDown size={15} aria-hidden /> Count sheet
          </Button>
          {open && <FileButton accept=".xlsx,.csv" onFile={(f) => void load(f)} label={<><FileUp size={15} aria-hidden /> Read a filled sheet</>} />}
          {c.status === "counting" && can("inventory", "cancel") && <ReasonButton label="Cancel" title={`Cancel ${c.number}?`} confirm="Cancel the count" done="Count cancelled." onRun={(reason) => run(cancelCount, { id: c.id, reason })} />}
        </>
      }
    >
      <div className="grid grid-cols-1 items-start gap-4 md:gap-5 xl:grid-cols-[minmax(0,1fr)_320px]">
        <Card className="min-w-0">
          <CardHead icon={<ListChecks />} title="Count" sub={`${done} of ${shown.length} counted`} action={<Status of="count" value={c.status} />} />
          <FormError message={errors[""]} />
          {read.length > 0 && (
            <ul className="mb-3 rounded-[18px] bg-well px-4 py-3" role="status">
              {read.slice(0, 8).map((m) => (
                <li key={m}>{m}</li>
              ))}
            </ul>
          )}
          <form noValidate onSubmit={(e) => (e.preventDefault(), save())} onKeyDown={formKeys(() => void save())}>
            <div className="-mx-1 overflow-x-auto px-1" tabIndex={0} role="region" aria-label="Count lines">
              <table className="block w-full text-left md:table md:min-w-[760px]">
                <thead className="hidden md:table-header-group">
                  <tr className="text-[13px] text-muted">
                    <th className="py-2 pr-3 font-normal">Item</th>
                    <th className="py-2 pr-3 font-normal">Lot</th>
                    <th className="py-2 pr-3 text-right font-normal">In the books</th>
                    <th className="w-[150px] py-2 pr-3 text-right font-normal">Counted</th>
                    <th className="py-2 pr-3 text-right font-normal">Difference</th>
                    <th className="w-[230px] py-2 pl-3 font-normal">Reason</th>
                  </tr>
                </thead>
                <tbody className="block md:table-row-group">
                  {shown.map((l, n) => {
                    const it = x.items[l.itemId];
                    const d = countDiff(l);
                    const name = `${it?.name ?? ""}${x.lots[l.lotId] ? `, lot ${x.lots[l.lotId]}` : ""}`;
                    return (
                      <tr key={`${l.itemId}|${l.lotId}`} className="grid grid-cols-2 items-center gap-x-3 gap-y-2 border-t border-line py-3 align-middle md:table-row">
                        <td className="md:py-2 md:pr-3">
                          <span className="block">{it?.name}</span>
                          <span className="block text-[12.5px] text-muted">{it?.code}</span>
                        </td>
                        <td className="tnum text-right md:py-2 md:pr-3 md:text-left">
                          <span className="block text-[12.5px] text-muted md:hidden">Lot</span>
                          {x.lots[l.lotId] || "–"}
                        </td>
                        <td className="tnum whitespace-nowrap md:py-2 md:pr-3 md:text-right">
                          <span className="block text-[12.5px] text-muted md:hidden">In the books</span>
                          {fmtQu(l.book, it?.uom)}
                        </td>
                        <td className="text-right md:py-2 md:pr-3">{open ? <NumInput aria-label={`Counted, ${name}`} scale={1000} value={l.counted ?? undefined} onChange={(v) => put(n, { counted: v ?? null })} /> : <span className="tnum">{l.counted === null ? "–" : fmtQ(l.counted, it?.uom)}</span>}</td>
                        <td className={cx("tnum whitespace-nowrap max-md:col-span-2 md:py-2 md:pr-3 md:text-right", d.qty === 0 && "max-md:hidden", d.qty < 0 && "text-bad-ink", d.qty > 0 && "text-good-ink")}>
                          {l.counted === null ? (
                            "–"
                          ) : d.qty === 0 ? (
                            "None"
                          ) : (
                            <>
                              {d.qty > 0 ? "Over" : "Short"} {fmtQ(Math.abs(d.qty), it?.uom)}
                              <span className="block text-[12.5px] text-muted">{fmtMoney0(Math.abs(d.value))}</span>
                            </>
                          )}
                        </td>
                        <td className={cx("max-md:col-span-2 md:py-2 md:pl-3", d.qty === 0 && "max-md:hidden")}>
                          {open ? <input className="input" aria-label={`Reason, ${name}`} aria-invalid={errAt === String(n) || undefined} disabled={d.qty === 0} placeholder={d.qty === 0 ? "" : "Why it differs"} value={l.reason} onChange={(e) => put(n, { reason: e.target.value })} /> : l.reason || "–"}
                          {errAt === String(n) && <span className="block text-[13px] text-bad-ink">{errors[`lines.${n}.reason`]}</span>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {open && (
              <div className="mt-4 flex flex-wrap justify-end gap-2">
                <Button type="submit">Save for now</Button>
                {can("inventory", "post") && (
                  <Button variant="dark" onClick={submit}>
                    Finish the count
                  </Button>
                )}
              </div>
            )}
          </form>
        </Card>
        <div className="space-y-4 md:space-y-5 xl:sticky xl:top-5">
          <Card>
            <CardHead title="Difference" />
            <p className="figure text-[34px] leading-none">{fmtMoney0(Math.abs(t.net))}</p>
            <p className="mt-1 text-muted">{t.lines === 0 ? "Nothing differs so far" : t.net < 0 ? "Net short" : t.net > 0 ? "Net over" : "Over and short cancel out"}</p>
            <div className="mt-4">
              <Facts
                rows={[
                  ["Over", fmtMoney(t.over)],
                  ["Short", fmtMoney(t.short)],
                  ["Lines that differ", String(t.lines)],
                  ["Counted by", x.by],
                ]}
              />
            </div>
            {c.status === "waiting" && (
              <div className="mt-4 rounded-[18px] bg-warn-bg px-4 py-3 text-warn-ink">
                <p>The difference waits for approval. Stock changes only after that.</p>
                {can("overview", "approve") && x.waiting && (
                  <ButtonLink small className="mt-2" href="/approvals?view=waiting">
                    Open approvals
                  </ButtonLink>
                )}
              </div>
            )}
          </Card>
          {c.status === "posted" && c.voucherId && <VoucherCard type="count" id={c.id} />}
          {c.status === "posted" && t.lines > 0 && <MovesCard type="count" id={c.id} />}
          <Card>
            <CardHead title="History" />
            <History id={c.id} />
          </Card>
        </div>
      </div>
    </AreaPage>
  );
}
