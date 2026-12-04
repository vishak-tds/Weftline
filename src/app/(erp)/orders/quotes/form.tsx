"use client";

import { Plus, Trash2 } from "lucide-react";
import { addDays } from "@/engine/dates";
import { fmtMoneyShort, fmtPct } from "@/engine/num";
import { fmtCur, lineAmount, toInr } from "@/domain/money";
import { saveQuote } from "@/domain/sales/commands";
import { INCOTERMS, KIND_NAME, MARGIN_FLOOR_BP, makerEntity, marginBp, quoteCost } from "@/domain/sales/queries";
import { SALE_KINDS, type SaleKind } from "@/domain/schema";
import { Button, Pill, Round } from "@/ui/kit";
import { FArea, FDate, FNum, FPick, FSelect, FText, useForm } from "@/ui/fields";
import { formKeys } from "@/ui/form";
import { useOptions } from "@/ui/options";
import { FormError } from "@/ui/parts";
import { useMe, useQuery, useRun } from "@/ui/provider";
import { toneAbove } from "@/ui/tone";

interface Line {
  key: number;
  itemId: string;
  note: string;
  qty?: number;
  rate?: number;
  material?: number;
  making?: number;
  trims?: number;
  overhead?: number;
}
const COSTS = [
  ["material", "Material"],
  ["making", "Making"],
  ["trims", "Trims"],
  ["overhead", "Overhead"],
] as const;

export function QuoteForm({ quoteId, inquiryId, onDone }: { quoteId: string; inquiryId: string; onDone: (id: string) => void }) {
  const run = useRun();
  const { today, tenant } = useMe();
  const opt = useOptions();
  const ref = useQuery(
    (r) => ({
      quote: quoteId ? r.get("quotes", quoteId) : undefined,
      inquiry: inquiryId ? r.get("inquiries", inquiryId) : undefined,
      maker: Object.fromEntries(SALE_KINDS.map((k) => [k, makerEntity(r, tenant.id, k)])),
      party: Object.fromEntries(r.all("parties").map((p) => [p.id, { currency: p.currency, term: p.payTermId }])),
      fx: Object.fromEntries([["INR", 100], ...r.all("currencies").map((c) => [c.code, c.rate])]) as Record<string, number>,
      uom: Object.fromEntries(r.all("items").map((i) => [i.id, i.uom])),
      std: Object.fromEntries(r.all("items").map((i) => [i.id, i.stdRate])),
    }),
    [quoteId, inquiryId, tenant.id],
  );
  const form = useForm(() => {
    const q = ref.quote;
    const i = ref.inquiry;
    if (q) return { entityId: q.entityId, inquiryId: q.inquiryId, partyId: q.partyId, agentId: q.agentId, kind: q.kind, currency: q.currency, payTermId: q.payTermId, incoterm: q.incoterm, validTill: q.validTill < today ? addDays(today, 21) : q.validTill, note: q.note, lines: q.lines.map((l, n): Line => ({ ...l, key: n + 1 })) };
    const kind: SaleKind = i?.kind ?? "garment";
    const std = i?.itemId ? (ref.std[i.itemId] ?? 0) : 0;
    return {
      entityId: i?.entityId ?? ref.maker[kind] ?? "",
      inquiryId: i?.id ?? "",
      partyId: i?.partyId ?? "",
      agentId: i?.agentId ?? "",
      kind,
      currency: i?.currency ?? "USD",
      payTermId: i ? (ref.party[i.partyId]?.term ?? "") : "",
      incoterm: i && i.currency === "INR" ? "Ex works" : "FOB",
      validTill: addDays(today, 21),
      note: "",
      // A start only: 55% of the standard rate as material, 25% making, 5% trims, 5% overhead.
      lines: [{ key: 1, itemId: i?.itemId ?? "", note: "", qty: i?.qty, rate: i?.targetRate || undefined, ...guess(std) }] as Line[],
    };
  });
  const { v, f, set, errors } = form;
  const fx = ref.fx[v.currency] ?? 100;
  const items = opt.items(v.kind);
  const setLine = (key: number, patch: Partial<Line>) => set({ lines: v.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)) });
  const cost = (l: Line) => quoteCost({ material: l.material ?? 0, making: l.making ?? 0, trims: l.trims ?? 0, overhead: l.overhead ?? 0 });
  const value = v.lines.reduce((a, l) => a + lineAmount(l.qty ?? 0, l.rate ?? 0), 0);
  const costs = v.lines.reduce((a, l) => a + lineAmount(l.qty ?? 0, cost(l)), 0);
  const margin = marginBp(toInr(value, fx), costs);
  const save = () => {
    const res = run(
      saveQuote,
      { id: quoteId, entityId: v.entityId, inquiryId: v.inquiryId, partyId: v.partyId, agentId: v.agentId, kind: v.kind, currency: v.currency, payTermId: v.payTermId, incoterm: v.incoterm, validTill: v.validTill, note: v.note, lines: v.lines.map((l) => ({ itemId: l.itemId, note: l.note, qty: l.qty ?? 0, rate: l.rate ?? 0, material: l.material ?? 0, making: l.making ?? 0, trims: l.trims ?? 0, overhead: l.overhead ?? 0 })) },
      "Quote saved.",
    );
    if (res.ok) onDone(res.out.id);
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <form noValidate onSubmit={(e) => (e.preventDefault(), save())} onKeyDown={formKeys(save)} className="space-y-6">
      <FormError message={errors[""]} />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <FPick label="Buyer" required options={opt.parties("customer")} disabled={!!v.inquiryId} value={v.partyId} error={errors.partyId} onChange={(partyId) => set({ partyId, currency: ref.party[partyId]?.currency ?? v.currency, payTermId: ref.party[partyId]?.term ?? v.payTermId })} />
        <FSelect label="Kind of goods" disabled={!!v.inquiryId} options={SALE_KINDS.map((k) => ({ value: k, label: KIND_NAME[k] }))} value={v.kind} onChange={(k) => set({ kind: k as SaleKind, entityId: ref.maker[k] ?? v.entityId, lines: [{ key: 1, itemId: "", note: "" }] })} />
        <FSelect label="Currency" options={opt.currencies} hint={v.currency === "INR" ? undefined : `1 ${v.currency} = ${fmtCur(fx, "INR")}, demo rate`} {...f("currency")} />
        <FPick label="Agent" clearable placeholder="None" options={opt.parties("agent")} {...f("agentId")} />
        <FSelect label="Payment" required empty="Choose" options={opt.terms} {...f("payTermId")} />
        <FSelect label="Delivery" options={INCOTERMS.map((t) => ({ value: t, label: t }))} {...f("incoterm")} />
        <FDate label="Valid till" required min={today} {...f("validTill")} />
        <FSelect label="Our company" options={opt.entities} {...f("entityId")} />
      </div>
      <fieldset className="space-y-3">
        <legend className="mb-2 text-[16px] font-medium">Goods and cost</legend>
        {v.lines.map((l, n) => {
          const c = cost(l);
          const m = marginBp(toInr(l.rate ?? 0, fx), c);
          const uom = ref.uom[l.itemId] ?? "";
          return (
            <div key={l.key} className="rounded-[20px] border border-line p-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_1fr_1fr_auto] lg:items-start">
                <FPick label={`Item ${n + 1}`} required options={items} error={errors[`lines.${n}.itemId`]} value={l.itemId} onChange={(itemId) => setLine(l.key, { itemId, ...(c === 0 ? guess(ref.std[itemId] ?? 0) : {}) })} />
                <FNum label="Quantity" required scale={1000} unit={uom} error={errors[`lines.${n}.qty`]} value={l.qty} onChange={(qty) => setLine(l.key, { qty })} />
                <FNum label="Rate" required scale={100} unit={v.currency} error={errors[`lines.${n}.rate`]} value={l.rate} onChange={(rate) => setLine(l.key, { rate })} />
                <div className="flex items-center gap-2 lg:pt-6">
                  <Pill tone={l.rate ? toneAbove(m, 1200, 1200 - MARGIN_FLOOR_BP) : "plain"}>{l.rate && c ? `${fmtPct(m)} margin` : "No margin yet"}</Pill>
                  {v.lines.length > 1 && (
                    <Round label={`Remove item ${n + 1}`} onClick={() => set({ lines: v.lines.filter((x) => x.key !== l.key) })}>
                      <Trash2 size={15} />
                    </Round>
                  )}
                </div>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-5">
                {COSTS.map(([k, label]) => (
                  <FNum key={k} label={`${label}, ₹ each`} scale={100} value={l[k]} onChange={(x) => setLine(l.key, { [k]: x })} />
                ))}
                <FText label="Note" value={l.note} onChange={(note) => setLine(l.key, { note })} />
              </div>
            </div>
          );
        })}
        <Button small onClick={() => set({ lines: [...v.lines, { key: Math.max(...v.lines.map((l) => l.key)) + 1, itemId: "", note: "" }] })}>
          <Plus size={14} aria-hidden /> Add an item
        </Button>
      </fieldset>
      <FArea label="Note for the buyer" {...f("note")} />
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-[20px] bg-well px-5 py-4">
        <p>
          <span className="num tnum text-[24px]">{fmtCur(value, v.currency)}</span>
          <span className="ml-3 text-muted">{fmtMoneyShort(toInr(value, fx))} · {value ? `${fmtPct(margin)} margin` : "no value yet"}</span>
        </p>
        <Button variant="dark" type="submit">
          Save quote
        </Button>
      </div>
      {value > 0 && margin < MARGIN_FLOOR_BP && <p className="text-warn-ink">The margin is under {fmtPct(MARGIN_FLOOR_BP, 0)}, so sending it will need approval.</p>}
    </form>
  );
}
const guess = (std: number): Partial<Line> => (std ? { material: Math.round(std * 0.55), making: Math.round(std * 0.25), trims: Math.round(std * 0.05), overhead: Math.round(std * 0.05) } : {});
