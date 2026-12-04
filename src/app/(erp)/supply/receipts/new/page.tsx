"use client";

import { useRouter } from "next/navigation";
import { FileSpreadsheet, ListTree, PackagePlus, Trash2 } from "lucide-react";
import { fmtDay } from "@/engine/dates";
import { allocate, fmtMoney0, fmtQ, fmtQty, fmtQu, mulDiv, type Milli } from "@/engine/num";
import { PKG_NAME } from "@/domain/inventory/packages";
import { lineAmount, toInr } from "@/domain/money";
import { postGrn } from "@/domain/procurement/commands";
import { lineOpen, poGoods, settleCotton } from "@/domain/procurement/queries";
import type { GateEntry, Item, ItemKind, Pkg, PurchaseOrder } from "@/domain/schema";
import { readPackages, readRows } from "@/outputs/excel";
import { Button, ButtonLink, Card, CardHead, Empty, Pill, Round, cx } from "@/ui/kit";
import { FDate, FNum, FPick, FSelect, FText, useForm } from "@/ui/fields";
import { NumInput, formKeys } from "@/ui/form";
import { useOptions } from "@/ui/options";
import { AreaPage } from "@/ui/page";
import { FileButton, FormError, Lines, useParam } from "@/ui/parts";
import { useMe, useQuery, useRun, useToast } from "@/ui/provider";

/** What is measured when goods come in, by kind. */
const TESTS: Partial<Record<ItemKind, [key: string, label: string, unit: string][]>> = {
  cotton: [
    ["staple", "Staple", "mm"],
    ["mic", "Micronaire", ""],
    ["strength", "Strength", "g/tex"],
    ["trash", "Trash", "%"],
    ["moisture", "Moisture", "%"],
  ],
  yarn: [
    ["count", "Count", "Ne"],
    ["csp", "Count strength product", ""],
  ],
  grey: [
    ["width", "Width", "in"],
    ["gsm", "Weight", "g/m²"],
  ],
  finished: [
    ["width", "Width", "in"],
    ["gsm", "Weight", "g/m²"],
  ],
};
const PACK_AS: Partial<Record<ItemKind, Pkg["kind"]>> = { cotton: "bale", yarn: "bag", grey: "roll", finished: "roll", dye: "drum", chemical: "drum" };
const REASONS = ["Damaged in transit", "Outside agreed quality", "Wrong item or shade", "Short of the challan", "Contaminated", "Expired or near expiry"];

export default function ReceivePage() {
  const [gateId, setGate] = useParam("gate");
  const { tenant } = useMe();
  const inside = useQuery(
    (r) =>
      r
        .by("gateEntries", "status", "inside")
        .filter((g) => g.tenantId === tenant.id && r.get("purchaseOrders", g.poId)?.status === "open")
        .map((g) => ({ g, party: r.get("parties", g.partyId)?.name ?? "", po: r.get("purchaseOrders", g.poId)!, unit: r.get("units", g.unitId)?.name ?? "" })),
    [tenant.id],
  );
  const now = inside.find((x) => x.g.id === gateId);
  return (
    <AreaPage area="supply" tab="/supply/receipts" eyebrow={now ? `${now.g.number} · ${now.unit}` : "Goods receipt"} title={now ? `Receive from ${now.party}` : "Receive goods"} sub={now ? `${now.po.number}, vehicle ${now.g.vehicle}, challan ${now.g.challan}` : "Choose the vehicle that is being unloaded."} access={{ module: "inventory", action: "post" }}>
      {now ? (
        <Form key={now.g.id} gate={now.g} po={now.po} />
      ) : (
        <Card>
          <CardHead icon={<PackagePlus />} title="Vehicles inside" />
          {inside.length === 0 ? (
            <Empty title="No vehicle is waiting" action={<ButtonLink href="/supply/gate">Open gate entry</ButtonLink>}>
              Enter the vehicle at the gate first.
            </Empty>
          ) : (
            <Lines label="Vehicles inside" head={["Vehicle", "Supplier", "Purchase order", "Came", ""]} right={[4]} rows={inside.map((x) => ({ key: x.g.id, note: x.g.number, cells: [<span key="v" className="font-medium">{x.g.vehicle}</span>, x.party, x.po.number, fmtDay(x.g.date), <Button key="b" small variant="dark" onClick={() => setGate(x.g.id)} aria-label={`Receive ${x.g.vehicle}`}>Receive</Button>] }))} />
          )}
        </Card>
      )}
    </AreaPage>
  );
}

interface Part {
  qty: Milli;
  attrs: Record<string, string | number>;
}
interface Draft {
  poLineId: string;
  itemId: string;
  open: Milli;
  rate: number;
  qty?: Milli;
  rejected?: Milli;
  reason: string;
  lot: string;
  tests: Record<string, number | undefined>;
  pkgKind: Pkg["kind"];
  count?: number;
  parts: Part[];
  listed: boolean;
}

function Form({ gate, po }: { gate: GateEntry; po: PurchaseOrder }) {
  const run = useRun();
  const router = useRouter();
  const toast = useToast();
  const { today } = useMe();
  const opt = useOptions();
  const ref = useQuery(
    (r) => {
      const items = Object.fromEntries(po.lines.map((l) => [l.itemId, r.get("items", l.itemId)!])) as Record<string, Item>;
      return { items, contract: r.get("contracts", po.contractId), order: r.get("salesOrders", po.orderId), places: r.by("locations", "unit", po.unitId).filter((l) => l.active && l.kind !== "party" && l.kind !== "transit"), unit: r.get("units", po.unitId)?.name ?? "" };
    },
    [po],
  );
  const form = useForm(() => {
    const first = ref.items[po.lines[0]!.itemId]!;
    // A bale yard for cotton, a dye store for dyes: the first store whose name fits, or simply the first.
    const want = first.kind === "cotton" ? /bale|cotton/i : first.kind === "dye" || first.kind === "chemical" ? /dye|chem/i : first.kind === "trim" || first.kind === "packing" ? /trim/i : /store|yarn|grey/i;
    return {
      date: today,
      locationId: (ref.places.find((l) => want.test(l.name)) ?? ref.places[0])?.id ?? "",
      lines: po.lines
        .filter((l) => lineOpen(l) > 0)
        .map((l): Draft => ({ poLineId: l.id, itemId: l.itemId, open: lineOpen(l), rate: l.rate, qty: gate.gross > 0 && po.lines.length === 1 && ref.items[l.itemId]!.uom === "kg" ? gate.gross - gate.tare : lineOpen(l), reason: "", lot: "", tests: {}, pkgKind: PACK_AS[ref.items[l.itemId]!.kind] ?? "box", parts: [], listed: false })),
    };
  });
  const { v, f, set, errors } = form;
  const put = (id: string, p: Partial<Draft>) => set({ lines: v.lines.map((l) => (l.poLineId === id ? { ...l, ...p } : l)) });
  const goods = poGoods(po);
  const accepted = (l: Draft) => Math.max(0, (l.qty ?? 0) - (l.rejected ?? 0));
  const value = (l: Draft) => {
    const gross = lineAmount(accepted(l), l.rate);
    return toInr(gross + (goods === 0 ? 0 : mulDiv(po.freight, gross, goods)), po.fx);
  };
  const total = v.lines.reduce((a, l) => a + value(l), 0);
  /** Equal packages that add up exactly. */
  const split = (l: Draft) => {
    const n = l.count ?? 0;
    const ok = accepted(l);
    if (n < 1 || n > 400 || ok === 0) return toast("bad", "Enter 1 to 400 packages.");
    put(l.poLineId, { parts: allocate(ok, Array.from({ length: n }, () => 1)).map((qty) => ({ qty, attrs: {} })), listed: false });
  };
  const upload = async (l: Draft, file: File) => {
    try {
      const { rows, errors: bad } = readPackages(await readRows(file));
      if (bad.length) return toast("bad", bad[0]!);
      const sum = rows.reduce((a, x) => a + x.qty, 0);
      put(l.poLineId, { parts: rows, listed: true, qty: sum + (l.rejected ?? 0), count: rows.length });
      toast("good", `${rows.length} packages read, ${fmtQu(sum, ref.items[l.itemId]?.uom)} in all.`);
    } catch {
      toast("bad", "That file could not be read. Use an Excel or CSV file.");
    }
  };
  const save = () => {
    const res = run(
      postGrn,
      {
        gateId: gate.id,
        date: v.date,
        locationId: v.locationId,
        lines: v.lines.map((l) => ({ poLineId: l.poLineId, qty: l.qty ?? 0, rejected: l.rejected ?? 0, reason: l.reason, lot: l.lot, attrs: Object.fromEntries(Object.entries(l.tests).filter((x): x is [string, number] => x[1] !== undefined)), pkgKind: l.pkgKind, parts: l.parts })),
      },
      "Received. Stock and accounts are posted.",
    );
    if (res.ok) router.push(`/supply/receipts/${res.out.id}`);
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <form noValidate onSubmit={(e) => (e.preventDefault(), save())} onKeyDown={formKeys(save)} className="grid grid-cols-1 items-start gap-4 md:gap-5 xl:grid-cols-[minmax(0,1fr)_320px]">
      <div className="min-w-0 space-y-4 md:space-y-5">
        <FormError message={errors[""]} />
        {v.lines.map((l, n) => {
          const it = ref.items[l.itemId]!;
          const tests = TESTS[it.kind] ?? [];
          const sum = l.parts.reduce((a, x) => a + x.qty, 0);
          const t = (k: string) => l.tests[k];
          const cotton = it.kind === "cotton" && ref.contract && tests.every(([k]) => t(k) !== undefined) ? settleCotton(ref.contract.spec, { staple: t("staple")!, mic: t("mic")!, strength: t("strength")!, trash: t("trash")!, moisture: t("moisture")! }, l.qty ?? 0) : undefined;
          return (
            <Card key={l.poLineId}>
              <CardHead title={it.name} sub={`${it.code} · ${fmtQu(l.open, it.uom)} still due`} />
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <FNum label="Received" required scale={1000} unit={it.uom} value={l.qty} error={errors[`lines.${n}.qty`]} onChange={(qty) => put(l.poLineId, { qty, parts: l.listed ? l.parts : [] })} />
                <FNum label="Of that, rejected" scale={1000} unit={it.uom} value={l.rejected} error={errors[`lines.${n}.rejected`]} onChange={(rejected) => put(l.poLineId, { rejected, parts: l.listed ? l.parts : [] })} />
                <FText label="Lot" placeholder="Made for you" value={l.lot} onChange={(lot) => put(l.poLineId, { lot })} />
                <div>
                  <p className="mb-1.5 text-[13px] font-medium">Accepted</p>
                  <p className="tnum pt-1.5 text-[22px] font-light">
                    {fmtQ(accepted(l), it.uom)} <span className="text-[14px] text-muted">{it.uom}</span>
                  </p>
                </div>
                {(l.rejected ?? 0) > 0 && (
                  <div className="sm:col-span-2 lg:col-span-4">
                    <FText label="Why it was rejected" required value={l.reason} error={errors[`lines.${n}.reason`]} onChange={(reason) => put(l.poLineId, { reason })} />
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {REASONS.map((x) => (
                        <button key={x} type="button" aria-pressed={l.reason === x} onClick={() => put(l.poLineId, { reason: x })} className={cx("h-8 rounded-full border px-3 text-[13px]", l.reason === x ? "border-deep bg-deep text-white" : "border-line-2 bg-white hover:border-mid")}>
                          {x}
                        </button>
                      ))}
                    </div>
                    <p className="mt-2 text-[12.5px] text-muted">Rejected goods stay here as the supplier&apos;s property until they go back.</p>
                  </div>
                )}
              </div>
              {tests.length > 0 && (
                <fieldset className="mt-5">
                  <legend className="mb-2 text-[13px] font-medium">Test results</legend>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
                    {tests.map(([k, label, unit]) => (
                      <FNum key={k} label={label} dp={2} unit={unit} value={t(k)} onChange={(x) => put(l.poLineId, { tests: { ...l.tests, [k]: x } })} />
                    ))}
                  </div>
                  {cotton && (
                    <p className={cx("mt-3 rounded-2xl px-4 py-3", cotton.faults.length ? "bg-warn-bg text-warn-ink" : "bg-good-bg text-good-ink")} role="status">
                      {cotton.faults.length === 0 ? `Within contract ${ref.contract!.number}.` : `${cotton.faults.join(". ")}.${cotton.allowance ? ` The claim is ${fmtQty(cotton.allowance)} kg.` : ""}`}
                    </p>
                  )}
                </fieldset>
              )}
              <fieldset className="mt-5 rounded-[20px] bg-well p-4">
                <legend className="sr-only">Labels for {it.name}</legend>
                <div className="flex flex-wrap items-end gap-3">
                  <p className="mr-auto flex items-center gap-2 font-medium">
                    <ListTree size={16} aria-hidden /> Packages
                    {l.parts.length > 0 && <Pill tone={sum === accepted(l) ? "good" : "warn"}>{sum === accepted(l) ? `${l.parts.length} add up` : `${fmtQ(sum, it.uom)} of ${fmtQ(accepted(l), it.uom)}`}</Pill>}
                  </p>
                  <div className="w-32">
                    <FSelect label="Pack" options={Object.entries(PKG_NAME).map(([value, label]) => ({ value, label }))} value={l.pkgKind} onChange={(x) => put(l.poLineId, { pkgKind: x as Pkg["kind"] })} />
                  </div>
                  <div className="w-24">
                    <FNum label="How many" value={l.count} onChange={(count) => put(l.poLineId, { count })} />
                  </div>
                  <Button onClick={() => split(l)}>Split equally</Button>
                  <FileButton
                    label={
                      <>
                        <FileSpreadsheet size={15} aria-hidden /> Read packing list
                      </>
                    }
                    accept=".xlsx,.csv"
                    onFile={(file) => void upload(l, file)}
                  />
                </div>
                {l.parts.length > 0 ? (
                  <details className="mt-3">
                    <summary className="cursor-pointer text-[13px] text-muted">Show the {l.parts.length} packages</summary>
                    <ul className="mt-2 grid grid-cols-1 max-h-[320px] gap-2 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3" tabIndex={0} aria-label="Packages">
                      {l.parts.map((x, i) => (
                        <li key={i} className="flex items-center gap-2">
                          <span className="tnum w-8 text-right text-[13px] text-muted">{i + 1}</span>
                          <span className="flex-1">
                            <NumInput aria-label={`Package ${i + 1}`} scale={1000} unit={it.uom} value={x.qty} onChange={(qty) => put(l.poLineId, { parts: l.parts.map((y, k) => (k === i ? { ...y, qty: qty ?? 0 } : y)), listed: true })} />
                          </span>
                          <Round label={`Remove package ${i + 1}`} onClick={() => put(l.poLineId, { parts: l.parts.filter((_, k) => k !== i), listed: true })}>
                            <Trash2 size={14} />
                          </Round>
                        </li>
                      ))}
                    </ul>
                  </details>
                ) : (
                  <p className="mt-2 text-[12.5px] text-muted">Without packages the stock goes in loose, and can be labelled later. A packing list needs one column headed Net kg, Quantity or Metres; other columns are kept with each package.</p>
                )}
                {errors[`lines.${n}.parts`] && <p className="mt-2 text-[13px] text-bad-ink">{errors[`lines.${n}.parts`]}</p>}
              </fieldset>
            </Card>
          );
        })}
      </div>
      <Card className="xl:sticky xl:top-5">
        <CardHead title="This receipt" />
        <div className="space-y-4">
          <FPick label="Put into" required options={ref.places.map((l) => ({ value: l.id, label: l.name, note: ref.unit }))} {...f("locationId")} />
          <FDate label="Date" required min={gate.date} max={today} {...f("date")} />
        </div>
        <dl className="mt-5 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <dt className="text-muted">Value into stock</dt>
            <dd className="tnum font-medium">{fmtMoney0(total)}</dd>
          </div>
          {gate.gross > 0 && (
            <div className="flex items-center justify-between gap-3">
              <dt className="text-muted">Weighbridge net</dt>
              <dd className="tnum font-medium">{fmtQty(gate.gross - gate.tare)} kg</dd>
            </div>
          )}
        </dl>
        <p className="mt-3 text-[12.5px] text-muted">
          Freight is shared over the goods by value.
          {ref.order ? ` The stock is held for ${ref.order.buyerPo} at once.` : ""}
        </p>
        <div className="mt-6 flex gap-2">
          <Button variant="dark" type="submit" className="flex-1">
            Post receipt
          </Button>
          <ButtonLink href={`/supply/gate?id=${gate.id}`}>Cancel</ButtonLink>
        </div>
        {opt.locations.length === 0 && <p className="mt-3 text-[13px] text-bad-ink">You have no store in your scope.</p>}
      </Card>
    </form>
  );
}
