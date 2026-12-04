"use client";

import { Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { addDays } from "@/engine/dates";
import { fmtMoneyShort, fmtQty } from "@/engine/num";
import { fmtCur, lineAmount, toInr } from "@/domain/money";
import { amendOrder, diffOrder, saveOrder } from "@/domain/sales/commands";
import { INCOTERMS, KIND_NAME, credit, hasShades, makerEntity } from "@/domain/sales/queries";
import { SALE_KINDS, type SaleKind, type SalesOrder } from "@/domain/schema";
import { Button, ButtonLink, Card, CardHead, Pill } from "@/ui/kit";
import { FArea, FDate, FNum, FPick, FSelect, FText, useForm } from "@/ui/fields";
import { formKeys } from "@/ui/form";
import { useOptions } from "@/ui/options";
import { FormError, Lines } from "@/ui/parts";
import { useMe, useQuery, useRun } from "@/ui/provider";
import { LineEditor, blankLine, draftCells, draftQty, toDraft, type LineDraft } from "./matrix";

export type Mode = "new" | "edit" | "amend";

/** One form for a new order, a draft, and an amendment to a confirmed order. */
export function OrderForm({ mode, order, quoteId = "" }: { mode: Mode; order?: SalesOrder; quoteId?: string }) {
  const run = useRun();
  const router = useRouter();
  const { today, tenant } = useMe();
  const opt = useOptions();
  const ref = useQuery(
    (r) => ({
      quote: quoteId ? r.get("quotes", quoteId) : undefined,
      maker: Object.fromEntries(SALE_KINDS.map((k) => [k, makerEntity(r, tenant.id, k)])),
      party: Object.fromEntries(r.all("parties").map((p) => [p.id, { currency: p.currency, term: p.payTermId, city: p.city, country: p.country }])),
      fx: Object.fromEntries([["INR", 100], ...r.all("currencies").map((c) => [c.code, c.rate])]) as Record<string, number>,
      quotes: r
        .all("quotes")
        .filter((q) => q.tenantId === tenant.id && q.status === "sent")
        .map((q) => ({ value: q.id, label: q.number, note: r.get("parties", q.partyId)?.name, partyId: q.partyId })),
    }),
    [quoteId, tenant.id],
  );
  const form = useForm(() => {
    if (order) return { entityId: order.entityId, partyId: order.partyId, agentId: order.agentId, commissionBp: order.commissionBp as number | undefined, quoteId: order.quoteId, buyerPo: order.buyerPo, kind: order.kind, currency: order.currency, payTermId: order.payTermId, incoterm: order.incoterm, destination: order.destination, shipDate: order.shipDate, note: order.note, lines: order.lines.map((l, n) => toDraft(l, n + 1)), reason: "" };
    const q = ref.quote;
    const kind: SaleKind = q?.kind ?? "garment";
    return {
      entityId: q?.entityId ?? ref.maker[kind] ?? "",
      partyId: q?.partyId ?? "",
      agentId: q?.agentId ?? "",
      commissionBp: (q?.agentId ? 300 : 0) as number | undefined,
      quoteId: q?.id ?? "",
      buyerPo: "",
      kind,
      currency: q?.currency ?? "INR",
      payTermId: q?.payTermId ?? "",
      incoterm: q?.incoterm ?? "Ex works",
      destination: q ? (ref.party[q.partyId]?.city ?? "") : "",
      shipDate: addDays(today, 75),
      note: "",
      lines: q ? q.lines.map((l, n): LineDraft => ({ ...blankLine(n + 1, kind), itemId: l.itemId, rate: l.rate, rows: hasShades(kind) ? [] : [{ shadeId: "", cells: { "": l.qty } }] })) : [blankLine(1, kind)],
      reason: "",
    };
  });
  const { v, f, set, errors } = form;
  const fixed = mode === "amend";
  const fx = order && fixed ? order.fx : (ref.fx[v.currency] ?? 100);
  const value = v.lines.reduce((a, l) => a + lineAmount(draftQty(l), l.rate ?? 0), 0);
  const qty = v.lines.reduce((a, l) => a + draftQty(l), 0);
  const lines = v.lines.map((l) => ({ id: l.id, itemId: l.itemId, designId: l.designId, rate: l.rate ?? 0, cells: draftCells(l).filter((c) => c.qty > 0) }));
  const patch = { shipDate: v.shipDate, buyerPo: v.buyerPo, destination: v.destination, payTermId: v.payTermId, incoterm: v.incoterm, lines };
  const cr = useQuery((r) => (v.partyId ? credit(r, v.partyId, { exceptOrder: order?.id ?? "" }) : undefined), [v.partyId, order?.id]);
  const changes = useQuery((r) => (fixed && order ? diffOrder(r, order, patch) : []), [fixed, order, JSON.stringify(patch)]);
  const after = cr ? cr.used + toInr(value, fx) : 0;

  const save = () => {
    const res = fixed && order ? run(amendOrder, { orderId: order.id, reason: v.reason, patch }, "Amendment saved.") : run(saveOrder, { id: order?.id ?? "", entityId: v.entityId, partyId: v.partyId, agentId: v.agentId, commissionBp: v.commissionBp ?? 0, quoteId: v.quoteId, buyerPo: v.buyerPo, kind: v.kind, currency: v.currency, payTermId: v.payTermId, incoterm: v.incoterm, destination: v.destination, shipDate: v.shipDate, note: v.note, lines }, "Order saved as a draft.");
    if (res.ok) router.push(`/orders/book/${fixed && order ? order.id : res.out.id}`);
    else form.setErrors({ ...res.fields, "": res.message });
  };

  return (
    <form noValidate onSubmit={(e) => (e.preventDefault(), save())} onKeyDown={formKeys(save)} className="grid grid-cols-1 items-start gap-4 md:gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
      <div className="min-w-0 space-y-4 md:space-y-5">
        <FormError message={errors[""]} />
        {!fixed && (
          <Card>
            <CardHead title="Buyer" />
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <FPick label="Buyer" required options={opt.parties("customer")} value={v.partyId} error={errors.partyId} onChange={(partyId) => set({ partyId, quoteId: "", currency: ref.party[partyId]?.currency ?? v.currency, payTermId: ref.party[partyId]?.term ?? v.payTermId, destination: v.destination || (ref.party[partyId]?.city ?? "") })} />
              <FText label="Buyer's order number" required {...f("buyerPo")} />
              <FPick label="From quote" clearable placeholder="None" options={ref.quotes.filter((q) => !v.partyId || q.partyId === v.partyId)} {...f("quoteId")} />
              <FSelect label="Kind of goods" options={SALE_KINDS.map((k) => ({ value: k, label: KIND_NAME[k] }))} value={v.kind} onChange={(k) => set({ kind: k as SaleKind, entityId: ref.maker[k] ?? v.entityId, lines: [blankLine(1, k as SaleKind)] })} />
              <FPick label="Agent" clearable placeholder="None" options={opt.parties("agent")} {...f("agentId")} />
              <FNum label="Commission" scale={100} dp={2} unit="%" {...f("commissionBp")} />
            </div>
          </Card>
        )}
        <Card>
          <CardHead title={fixed ? "What is changing" : "Terms and shipment"} sub={fixed ? "Change only what the buyer asked for. The differences are listed on the right." : undefined} />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {fixed && <FText label="Buyer's order number" required {...f("buyerPo")} />}
            <FDate label="Ship by" required min={today} {...f("shipDate")} />
            <FText label="Destination" required {...f("destination")} />
            <FSelect label="Delivery" options={INCOTERMS.map((t) => ({ value: t, label: t }))} {...f("incoterm")} />
            <FSelect label="Payment" required empty="Choose" options={opt.terms} {...f("payTermId")} />
            {!fixed && <FSelect label="Currency" options={opt.currencies} hint={v.currency === "INR" ? undefined : `1 ${v.currency} = ${fmtCur(fx, "INR")}, demo rate`} {...f("currency")} />}
            {!fixed && <FSelect label="Our company" options={opt.entities} {...f("entityId")} />}
          </div>
        </Card>
        <Card>
          <CardHead title="Goods" sub={hasShades(v.kind) ? "Add a colour, then enter quantities by size." : "Yarn and grey goods are sold undyed."} />
          <div className="space-y-4">
            {v.lines.map((l, n) => (
              <LineEditor key={l.key} n={n} line={l} kind={v.kind} currency={v.currency} errors={errors} canRemove={v.lines.length > 1} onChange={(p) => set({ lines: v.lines.map((x) => (x.key === l.key ? { ...x, ...p } : x)) })} onRemove={() => set({ lines: v.lines.filter((x) => x.key !== l.key) })} />
            ))}
          </div>
          <Button small className="mt-4" onClick={() => set({ lines: [...v.lines, blankLine(Math.max(...v.lines.map((x) => x.key)) + 1, v.kind)] })}>
            <Plus size={14} aria-hidden /> Add an item
          </Button>
        </Card>
        <Card>{fixed ? <FArea label="Why is it changing?" required {...f("reason")} /> : <FArea label="Note" {...f("note")} />}</Card>
      </div>
      <Card className="xl:sticky xl:top-5">
        <CardHead title={fixed ? "Changes" : "This order"} />
        {fixed ? (
          changes.length === 0 ? (
            <p className="text-muted">Nothing has changed yet.</p>
          ) : (
            <Lines label="Changes" head={["What", "From", "To"]} rows={changes.map((c) => ({ key: c.label, cells: [c.label, c.from, c.to] }))} />
          )
        ) : null}
        <dl className={fixed ? "mt-5 space-y-3" : "space-y-3"}>
          <Row k="Quantity" v={fmtQty(qty)} />
          <Row k="Value" v={fmtCur(value, v.currency)} />
          <Row k="In rupees" v={fmtMoneyShort(toInr(value, fx))} />
        </dl>
        {cr && (
          <div className="mt-5 rounded-[18px] bg-well px-4 py-3">
            <p className="mb-1 flex items-center justify-between gap-2">
              <span className="text-[13px] text-muted">Credit after this order</span>
              <Pill tone={after > cr.limit ? "bad" : after > cr.limit * 0.9 ? "warn" : "good"}>{after > cr.limit ? "Over the limit" : after > cr.limit * 0.9 ? "Close to the limit" : "Inside the limit"}</Pill>
            </p>
            <p className="tnum">
              {fmtMoneyShort(after)} of {fmtMoneyShort(cr.limit)}
            </p>
            <p className="text-[12.5px] text-muted">
              Owed {fmtMoneyShort(cr.owed)}, other open orders {fmtMoneyShort(cr.open)}
            </p>
          </div>
        )}
        <div className="mt-6 flex gap-2">
          <Button variant="dark" type="submit" className="flex-1" disabled={fixed && changes.length === 0}>
            {fixed ? "Save the amendment" : "Save draft"}
          </Button>
          <ButtonLink href={order ? `/orders/book/${order.id}` : "/orders/book"}>Cancel</ButtonLink>
        </div>
        <p className="mt-3 hidden text-[12.5px] text-muted md:block">Enter moves to the next field. Ctrl+S saves.</p>
      </Card>
    </form>
  );
}
function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="text-muted">{k}</dt>
      <dd className="tnum font-medium">{v}</dd>
    </div>
  );
}
