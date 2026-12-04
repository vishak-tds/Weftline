"use client";

import { useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { Award, Pencil, Scale } from "lucide-react";
import { fmtDay } from "@/engine/dates";
import { fmtMoney, fmtMoney0, fmtPct, fmtQu } from "@/engine/num";
import { awardRfq, cancelRfq, recordOffer } from "@/domain/procurement/commands";
import { MONEY_COST_BP, compareOffers, lastRate, type Offer } from "@/domain/procurement/queries";
import type { Item, Rfq, SupplierQuote } from "@/domain/schema";
import { Button, ButtonLink, Card, CardHead, Drawer, Empty, Field, Modal, Pill, cx } from "@/ui/kit";
import { FArea, FNum, FSelect, useForm } from "@/ui/fields";
import { NumInput, formKeys } from "@/ui/form";
import { useOptions } from "@/ui/options";
import { AreaPage } from "@/ui/page";
import { Facts, FormError, History, Lines, ReasonButton } from "@/ui/parts";
import { useCan, useMe, useQuery, useRun } from "@/ui/provider";
import { Status } from "@/ui/status";

export default function RfqPage() {
  const { id } = useParams<{ id: string }>();
  const { tenant } = useMe();
  const q = useQuery((r) => r.get("rfqs", id), [id]);
  if (!q || q.tenantId !== tenant.id)
    return (
      <AreaPage area="supply" tab="/supply/rfqs" title="Request not found" access={{ module: "procurement" }}>
        <div className="card">
          <Empty title="There is no such request" action={<ButtonLink href="/supply/rfqs">Open supplier quotes</ButtonLink>} />
        </div>
      </AreaPage>
    );
  return <Compare q={q} />;
}

function Compare({ q }: { q: Rfq }) {
  const run = useRun();
  const can = useCan();
  const router = useRouter();
  const [editing, setEditing] = useState("");
  const [awarding, setAwarding] = useState<Offer>();
  const { cmp, items, unit, parties, terms, last, po } = useQuery(
    (r) => ({
      cmp: compareOffers(r, q),
      items: Object.fromEntries(q.lines.map((l) => [l.itemId, r.get("items", l.itemId)])) as Record<string, Item | undefined>,
      unit: r.get("units", q.unitId)?.name ?? "",
      parties: Object.fromEntries(q.supplierIds.map((s) => [s, r.get("parties", s)?.name ?? ""])),
      terms: Object.fromEntries(r.all("payTerms").map((t) => [t.id, t.name])),
      last: Object.fromEntries(q.lines.map((l) => [l.itemId, lastRate(r, l.itemId)?.rate])),
      po: r.all("purchaseOrders").find((p) => p.rfqId === q.id),
    }),
    [q],
  );
  const { offers, best, bestLine } = cmp;
  const silent = q.supplierIds.filter((s) => !offers.some((o) => o.partyId === s));
  const open = q.status === "open";
  return (
    <AreaPage
      area="supply"
      tab="/supply/rfqs"
      eyebrow={unit}
      title={q.number}
      sub={open ? `Replies by ${fmtDay(q.replyBy)}. ${offers.length} of ${q.supplierIds.length} offers are in.` : q.status === "awarded" ? `Awarded to ${parties[q.awardedTo]}.` : "Cancelled."}
      access={{ module: "procurement" }}
      tools={
        <>
          {po && <ButtonLink href={`/supply/orders/${po.id}`}>Open {po.number}</ButtonLink>}
          {open && can("procurement", "cancel") && <ReasonButton label="Cancel request" title={`Cancel ${q.number}?`} confirm="Cancel the request" done="Request cancelled." onRun={(reason) => run(cancelRfq, { id: q.id, reason })} />}
          {open && best && can("procurement", "post") && (
            <Button variant="dark" onClick={() => setAwarding(best)}>
              <Award size={15} aria-hidden /> Award to {best.name.split(" ")[0]}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4 md:space-y-5">
        <Card>
          <CardHead icon={<Scale />} title="Offers side by side" sub={`Cheapest first, after freight and the worth of the credit given at ${fmtPct(MONEY_COST_BP, 0)} a year (an assumption for this demo). The lowest rate on each line is marked.`} />
          {offers.length === 0 ? (
            <Empty title="No offers yet">Enter each supplier&apos;s reply below as it comes in.</Empty>
          ) : (
            <div className="-mx-1 overflow-x-auto px-1" tabIndex={0} role="region" aria-label="Offers compared">
              <table className="tbl" aria-label="Offers compared">
                <thead>
                  <tr>
                    <th scope="col">Item</th>
                    <th scope="col" className="r">
                      Last paid
                    </th>
                    {offers.map((o) => (
                      <th key={o.partyId} scope="col" className="r min-w-[150px]">
                        {o.name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {q.lines.map((l) => {
                    const it = items[l.itemId];
                    return (
                      <tr key={l.id}>
                        <td className="py-2">
                          {it?.name}
                          <span className="block text-[12.5px] text-muted">
                            {fmtQu(l.qty, it?.uom)}
                          </span>
                        </td>
                        <td className="r">{last[l.itemId] ? fmtMoney(last[l.itemId]!) : "–"}</td>
                        {offers.map((o) => {
                          const x = o.quote.lines.find((y) => y.rfqLineId === l.id);
                          const low = bestLine.get(l.id) === o.partyId;
                          return (
                            <td key={o.partyId} className="r whitespace-nowrap">
                              {x && x.rate > 0 ? (
                                <>
                                  <span className={cx(low && "font-semibold")}>{fmtMoney(x.rate)}</span>
                                  <span className="block text-[12.5px] text-muted">{low ? "lowest, " : ""}{x.leadDays} days</span>
                                </>
                              ) : (
                                <span className="text-muted">No offer</span>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                  {(
                    [
                      ["Goods", (o: Offer) => fmtMoney0(o.goods)],
                      ["Freight", (o: Offer) => (o.freight ? fmtMoney0(o.freight) : "Included")],
                      ["Landed cost", (o: Offer) => fmtMoney0(o.landed)],
                      ["Payment", (o: Offer) => terms[o.quote.payTermId] ?? ""],
                      ["Worth of the credit", (o: Offer) => fmtMoney0(o.landed - o.effective)],
                      ["Compared at", (o: Offer) => fmtMoney0(o.effective)],
                      ["Longest delivery", (o: Offer) => `${o.lead} days`],
                      ["Supplier rating", (o: Offer) => (o.rating === undefined ? "New" : `${Math.round(o.rating / 100)} of 100`)],
                    ] as const
                  ).map(([k, f]) => (
                    <tr key={k} className={k === "Compared at" ? "font-semibold" : undefined}>
                      <th scope="row" colSpan={2} className="!text-left font-normal text-muted">
                        {k}
                      </th>
                      {offers.map((o) => (
                        <td key={o.partyId} className="r whitespace-nowrap">
                          {f(o)}
                        </td>
                      ))}
                    </tr>
                  ))}
                  <tr>
                    <th scope="row" colSpan={2} className="!text-left font-normal text-muted">
                      Result
                    </th>
                    {offers.map((o) => (
                      <td key={o.partyId} className="r py-2">
                        <span className="inline-flex flex-col items-end gap-2">
                          {q.awardedTo === o.partyId ? <Pill tone="good">Awarded</Pill> : !o.complete ? <Pill tone="warn">Not every line</Pill> : o === best ? <Pill tone="good">Lowest</Pill> : <Pill>{fmtMoney0(o.effective - (best?.effective ?? 0))} more</Pill>}
                          {open && o.complete && can("procurement", "post") && (
                            <Button small variant={o === best ? "dark" : "line"} onClick={() => setAwarding(o)} aria-label={`Award to ${o.name}`}>
                              Award
                            </Button>
                          )}
                        </span>
                      </td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
          )}
          {q.awardReason && <p className="mt-4 rounded-[18px] bg-well px-4 py-3">{q.awardReason}</p>}
        </Card>
        <div className="grid grid-cols-1 items-start gap-4 md:gap-5 lg:grid-cols-2">
          <Card>
            <CardHead title="Suppliers asked" />
            <Lines
              label="Suppliers asked"
              head={["Supplier", "Reply", ""]}
              right={[2]}
              rows={q.supplierIds.map((s) => {
                const o = offers.find((x) => x.partyId === s);
                return {
                  key: s,
                  note: o?.quote.note,
                  cells: [
                    parties[s],
                    o ? `${fmtDay(o.quote.date)}` : "Not yet",
                    open && can("procurement", "edit") ? (
                      <Button key="e" small onClick={() => setEditing(s)} aria-label={`${o ? "Change" : "Enter"} the offer from ${parties[s]}`}>
                        <Pencil size={13} aria-hidden /> {o ? "Change" : "Enter offer"}
                      </Button>
                    ) : (
                      ""
                    ),
                  ],
                };
              })}
            />
            {silent.length > 0 && open && <p className="mt-3 text-[13px] text-muted">Waiting for {silent.map((s) => parties[s]).join(", ")}.</p>}
          </Card>
          <Card>
            <CardHead title="Request" action={<Status of="rfq" value={q.status} />} />
            <Facts
              rows={[
                ["Raised", fmtDay(q.date)],
                ["Reply by", fmtDay(q.replyBy)],
                ["Unit", unit],
                ["Lines", q.lines.length],
              ]}
            />
            <div className="mt-6">
              <History id={q.id} />
            </div>
          </Card>
        </div>
      </div>
      <Drawer open={editing !== ""} onClose={() => setEditing("")} width={640} title={`Offer from ${parties[editing] ?? ""}`}>
        {editing && <OfferForm key={editing} q={q} partyId={editing} items={items} had={offers.find((o) => o.partyId === editing)?.quote} onDone={() => setEditing("")} />}
      </Drawer>
      <AwardModal q={q} offer={awarding} best={best} onClose={() => setAwarding(undefined)} onDone={(id) => router.push(`/supply/orders/${id}`)} />
    </AreaPage>
  );
}

function AwardModal({ q, offer, best, onClose, onDone }: { q: Rfq; offer?: Offer; best?: Offer; onClose: () => void; onDone: (id: string) => void }) {
  const run = useRun();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string>();
  const lowest = offer?.partyId === best?.partyId;
  const go = () => {
    if (!offer) return;
    const res = run(awardRfq, { id: q.id, partyId: offer.partyId, reason }, "Awarded. The purchase order is made.");
    if (res.ok) onDone(res.out.id);
    else setError(res.fields.reason ?? res.message);
  };
  return (
    <Modal
      open={!!offer}
      onClose={onClose}
      title={`Award to ${offer?.name ?? ""}?`}
      footer={
        <>
          <Button onClick={onClose}>Go back</Button>
          <Button variant="dark" onClick={go}>
            Award and make the order
          </Button>
        </>
      }
    >
      <p className="mb-4">{lowest ? "This is the lowest complete offer." : `This is ${fmtMoney0((offer?.effective ?? 0) - (best?.effective ?? 0))} more than the lowest offer, from ${best?.name}.`} A purchase order is made at once and goes for approval if its value needs it.</p>
      <Field label="Reason" required={!lowest} error={error}>
        {(p) => <textarea {...p} className="input" rows={3} value={reason} onChange={(e) => (setReason(e.target.value), setError(undefined))} />}
      </Field>
    </Modal>
  );
}

function OfferForm({ q, partyId, items, had, onDone }: { q: Rfq; partyId: string; items: Record<string, Item | undefined>; had?: SupplierQuote; onDone: () => void }) {
  const run = useRun();
  const opt = useOptions();
  const start = useQuery((r) => r.get("parties", partyId)?.payTermId ?? "", [partyId]);
  const form = useForm(() => ({
    payTermId: had?.payTermId ?? start,
    freight: had?.freight as number | undefined,
    note: had?.note ?? "",
    lines: q.lines.map((l) => {
      const x = had?.lines.find((y) => y.rfqLineId === l.id);
      return { rfqLineId: l.id, rate: x?.rate as number | undefined, leadDays: (x?.leadDays ?? 7) as number | undefined };
    }),
  }));
  const { v, f, set, errors } = form;
  const save = () => {
    const res = run(recordOffer, { rfqId: q.id, partyId, payTermId: v.payTermId, freight: v.freight ?? 0, note: v.note, lines: v.lines.map((l) => ({ rfqLineId: l.rfqLineId, rate: l.rate ?? 0, leadDays: l.leadDays ?? 0 })) }, "Offer saved.");
    if (res.ok) onDone();
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <form noValidate onSubmit={(e) => (e.preventDefault(), save())} onKeyDown={formKeys(save)} className="space-y-5">
      <FormError message={errors[""]} />
      <div className="space-y-3">
        {q.lines.map((l, n) => (
          <fieldset key={l.id} className="rounded-2xl bg-well p-3">
            <legend className="sr-only">{items[l.itemId]?.name}</legend>
            <p className="mb-2">
              {items[l.itemId]?.name}
              <span className="ml-2 text-[13px] text-muted">
                {fmtQu(l.qty, items[l.itemId]?.uom)}
              </span>
            </p>
            <div className="grid grid-cols-2 gap-2">
              <NumInput aria-label={`Rate for ${items[l.itemId]?.name}`} scale={100} unit={`₹/${items[l.itemId]?.uom}`} value={v.lines[n]!.rate} onChange={(rate) => set({ lines: v.lines.map((x, k) => (k === n ? { ...x, rate } : x)) })} />
              <NumInput aria-label={`Delivery days for ${items[l.itemId]?.name}`} unit="days" value={v.lines[n]!.leadDays} onChange={(leadDays) => set({ lines: v.lines.map((x, k) => (k === n ? { ...x, leadDays } : x)) })} />
            </div>
          </fieldset>
        ))}
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FSelect label="Payment" required empty="Choose" options={opt.terms} {...f("payTermId")} />
        <FNum label="Freight, whole order" scale={100} unit="₹" hint="Leave empty if it is included" {...f("freight")} />
        <FArea label="Note" wide {...f("note")} />
      </div>
      <Button variant="dark" type="submit">
        Save offer
      </Button>
    </form>
  );
}
