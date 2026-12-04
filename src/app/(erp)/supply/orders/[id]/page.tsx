"use client";

import { useParams, useRouter } from "next/navigation";
import { DoorOpen, PackageCheck, ReceiptIndianRupee } from "lucide-react";
import { diffDays, fmtDay, fmtMoment, nDays } from "@/engine/dates";
import { fmtMoney, fmtMoneyShort, fmtPct, fmtQ, fmtQu } from "@/engine/num";
import { isWaiting } from "@/domain/approvals";
import { fmtCur, lineAmount } from "@/domain/money";
import { cancelPo, closePo } from "@/domain/procurement/commands";
import { isLate, lineOpen, poDoneBp, poGoods, poInr, poValue } from "@/domain/procurement/queries";
import type { PurchaseOrder } from "@/domain/schema";
import { poDoc } from "@/outputs/docs";
import { ButtonLink, Card, CardHead, Empty, Pill } from "@/ui/kit";
import { AreaPage } from "@/ui/page";
import { Facts, History, Lines, PdfButton, ReasonButton, Steps, type Step } from "@/ui/parts";
import { useCan, useMe, useQuery, useRun } from "@/ui/provider";
import { Status } from "@/ui/status";

export default function PoPage() {
  const { id } = useParams<{ id: string }>();
  const { tenant } = useMe();
  const p = useQuery((r) => r.get("purchaseOrders", id), [id]);
  if (!p || p.tenantId !== tenant.id)
    return (
      <AreaPage area="supply" tab="/supply/orders" title="Order not found" access={{ module: "procurement" }}>
        <div className="card">
          <Empty title="There is no such purchase order" action={<ButtonLink href="/supply/orders">Open purchase orders</ButtonLink>} />
        </div>
      </AreaPage>
    );
  return <Po p={p} />;
}

function Po({ p }: { p: PurchaseOrder }) {
  const run = useRun();
  const can = useCan();
  const router = useRouter();
  const { today } = useMe();
  const x = useQuery(
    (r) => ({
      party: r.get("parties", p.partyId),
      unit: r.get("units", p.unitId)?.name ?? "",
      entity: r.get("entities", p.entityId)?.name ?? "",
      term: r.get("payTerms", p.payTermId)?.name ?? "",
      items: Object.fromEntries(p.lines.map((l) => [l.itemId, r.get("items", l.itemId)])),
      indents: [...new Set(p.lines.map((l) => l.indentId).filter(Boolean))].map((id) => r.get("indents", id)!),
      rfq: r.get("rfqs", p.rfqId),
      contract: r.get("contracts", p.contractId),
      order: r.get("salesOrders", p.orderId),
      gates: [...r.by("gateEntries", "po", p.id)].sort((a, b) => (a.number < b.number ? 1 : -1)),
      grns: [...r.by("grns", "po", p.id)].sort((a, b) => (a.number < b.number ? 1 : -1)),
      waiting: isWaiting(r, "po", p.id),
      by: r.get("users", p.by)?.name ?? "",
    }),
    [p],
  );
  const late = isLate(p, today);
  const got = p.lines.some((l) => l.received > 0);
  const live = p.status === "open" || p.status === "waiting";
  const dead = p.status === "rejected" || p.status === "cancelled";
  const steps: Step[] = [
    ...(x.indents.length ? [{ label: "Indent", note: x.indents.map((d) => d.number.slice(-5)).join(", "), state: "done" as const }] : x.contract ? [{ label: "Contract", note: x.contract.number, state: "done" as const }] : []),
    ...(x.rfq ? [{ label: "Quotes", note: x.rfq.number, state: "done" as const }] : []),
    { label: "Ordered", note: fmtDay(p.date), state: "done" },
    { label: "Approved", note: p.status === "waiting" ? "Waiting" : p.status === "rejected" ? "Rejected" : "", state: p.status === "waiting" ? "now" : p.status === "rejected" ? "bad" : p.status === "cancelled" && x.waiting ? "bad" : "done" },
    { label: "Received", note: p.status === "cancelled" ? "Cancelled" : fmtPct(poDoneBp(p), 0), state: dead ? (p.status === "cancelled" ? "bad" : "todo") : p.status === "received" || p.status === "closed" ? "done" : p.status === "open" ? "now" : "todo" },
    { label: "Billed", note: "With finance", state: "todo" },
  ];
  return (
    <AreaPage
      area="supply"
      tab="/supply/orders"
      eyebrow={x.unit}
      title={p.number}
      sub={`${x.party?.name ?? ""} · ${fmtCur(poValue(p), p.currency)}${p.currency === "INR" ? "" : ` (${fmtMoneyShort(poInr(p))})`}`}
      access={{ module: "procurement" }}
      tools={
        <>
          <PdfButton label="Purchase order" make={(r) => poDoc(r, p.id)} />
          {live && !got && can("procurement", "cancel") && <ReasonButton label="Cancel" title={`Cancel ${p.number}?`} text="Anything taken from an indent goes back to be bought again." confirm="Cancel the order" done="Order cancelled." onRun={(reason) => run(cancelPo, { id: p.id, reason })} />}
          {p.status === "open" && got && can("procurement", "cancel") && <ReasonButton label="Close short" title={`Close ${p.number}?`} text="No more goods will be taken against this order." confirm="Close the order" done="Order closed." onRun={(reason) => run(closePo, { id: p.id, reason })} />}
          {p.status === "open" && can("procurement", "create") && (
            <ButtonLink variant="dark" href={`/supply/gate?new=${p.id}`}>
              <DoorOpen size={15} aria-hidden /> Vehicle has come
            </ButtonLink>
          )}
        </>
      }
    >
      <div className="space-y-4 md:space-y-5">
        <Card>
          <Steps steps={steps} />
        </Card>
        {p.status === "waiting" && (
          <p className="flex flex-wrap items-center justify-between gap-3 rounded-[20px] bg-warn-bg px-5 py-3 text-warn-ink">
            This order waits for approval and is not valid yet.
            {can("overview", "approve") && (
              <ButtonLink small href="/approvals?view=waiting">
                Open approvals
              </ButtonLink>
            )}
          </p>
        )}
        <div className="grid grid-cols-1 items-start gap-4 md:gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
          <div className="min-w-0 space-y-4 md:space-y-5">
            <Card>
              <CardHead icon={<ReceiptIndianRupee />} title="Goods" action={<Status of="po" value={p.status} />} />
              <Lines
                label="Goods ordered"
                head={["Item", "Ordered", "Accepted", "To come", "Rate", "Amount"]}
                right={[1, 2, 3, 4, 5]}
                rows={p.lines.map((l) => {
                  const it = x.items[l.itemId];
                  return { key: l.id, note: it?.code, cells: [it?.name, fmtQu(l.qty, it?.uom), fmtQ(l.accepted, it?.uom), dead ? "–" : fmtQ(lineOpen(l), it?.uom), fmtCur(l.rate, p.currency), fmtCur(lineAmount(l.qty, l.rate), p.currency)] };
                })}
                foot={["Goods", "", "", "", "", fmtCur(poGoods(p), p.currency)]}
              />
              <dl className="mt-3 ml-auto max-w-[300px] space-y-1.5">
                <div className="flex justify-between gap-4">
                  <dt className="text-muted">Freight</dt>
                  <dd className="tnum">{fmtCur(p.freight, p.currency)}</dd>
                </div>
                <div className="flex justify-between gap-4 font-semibold">
                  <dt>Total</dt>
                  <dd className="tnum">{fmtCur(poValue(p), p.currency)}</dd>
                </div>
              </dl>
            </Card>
            <Card>
              <CardHead icon={<PackageCheck />} title="Received" />
              {x.grns.length === 0 ? (
                <Empty title="Nothing received yet">{late ? `This order was due ${fmtDay(p.dueOn)}.` : `Due ${fmtDay(p.dueOn)}.`}</Empty>
              ) : (
                <Lines label="Goods receipts" head={["Receipt", "Date", "Challan", "Value", "Status"]} right={[3]} onRow={can("inventory") ? (id) => router.push(`/supply/receipts/${id}`) : undefined} rows={x.grns.map((g) => ({ key: g.id, cells: [<span key="n" className="font-medium">{g.number}</span>, fmtDay(g.date), g.challan, fmtMoney(g.lines.reduce((a, l) => a + l.value, 0)), <Status key="s" of="grn" value={g.status} />] }))} />
              )}
            </Card>
            {x.gates.length > 0 && (
              <Card>
                <CardHead icon={<DoorOpen />} title="Vehicles" />
                <Lines label="Vehicles" head={["Gate entry", "Vehicle", "Came", "Status"]} onRow={(id) => router.push(`/supply/gate?id=${id}`)} rows={x.gates.map((g) => ({ key: g.id, cells: [g.number, g.vehicle, fmtMoment(g.inAt), <Status key="s" of="gate" value={g.status} />] }))} />
              </Card>
            )}
          </div>
          <div className="space-y-4 md:space-y-5">
            <Card>
              <CardHead title="At a glance" action={late ? <Pill tone="bad">{nDays(diffDays(today, p.dueOn))} late</Pill> : undefined} />
              <Facts
                rows={[
                  ["Deliver by", fmtDay(p.dueOn)],
                  ["Received", fmtPct(poDoneBp(p), 0)],
                  ["Payment", x.term],
                  ["Our company", x.entity],
                  ["Raised by", x.by],
                  ["Contact", x.party?.contact],
                ]}
              />
              <ul className="mt-4 space-y-2">
                {x.order && (
                  <li>
                    {can("sales") ? (
                      <ButtonLink small href={`/orders/book/${x.order.id}`}>
                        For order {x.order.buyerPo}
                      </ButtonLink>
                    ) : (
                      `For order ${x.order.buyerPo}`
                    )}
                  </li>
                )}
                {x.contract && (
                  <li>
                    <ButtonLink small href={`/supply/contracts?id=${x.contract.id}`}>
                      Contract {x.contract.number}
                    </ButtonLink>
                  </li>
                )}
                {x.rfq && (
                  <li>
                    <ButtonLink small href={`/supply/rfqs/${x.rfq.id}`}>
                      Quotes {x.rfq.number}
                    </ButtonLink>
                  </li>
                )}
                {x.indents.map((d) => (
                  <li key={d.id}>
                    <ButtonLink small href={`/supply/indents?id=${d.id}`}>
                      Indent {d.number}
                    </ButtonLink>
                  </li>
                ))}
              </ul>
              {p.note && <p className="mt-4 rounded-[18px] bg-well px-4 py-3 whitespace-pre-line">{p.note}</p>}
            </Card>
            <Card>
              <CardHead title="History" />
              <History id={p.id} />
            </Card>
          </div>
        </div>
      </div>
    </AreaPage>
  );
}
