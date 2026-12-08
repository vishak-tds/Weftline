"use client";

import { useState } from "react";
import { useParams } from "next/navigation";
import { Boxes, CalendarClock, ClipboardList, Factory, Pencil, ShoppingCart, SwatchBook, Truck } from "lucide-react";
import { fmtDay, nDays } from "@/engine/dates";
import { fmtMoneyShort, fmtPct, fmtQty, fmtQu, ratioBp } from "@/engine/num";
import { fmtCur } from "@/domain/money";
import { cancelOrder, confirmOrder } from "@/domain/sales/commands";
import { KIND_NAME, commissionOf, credit, daysLeft, lineValue, matrixOf, orderInr, orderNeeds, orderQty, orderValue, quoteMargin, uomOf } from "@/domain/sales/queries";
import { orderCover } from "@/domain/inventory/queries";
import { orderOnFloor } from "@/domain/floor/queries";
import { poInr } from "@/domain/procurement/queries";
import { SAMPLE_NAME } from "@/domain/pd/commands";
import type { SalesOrder } from "@/domain/schema";
import { orderDoc } from "@/outputs/docs";
import { Button, ButtonLink, Card, CardHead, Empty, Pill, Segmented } from "@/ui/kit";
import { AreaPage } from "@/ui/page";
import { Facts, History, Lines, PdfButton, ReasonButton, Steps, Swatch, useParam, type Step } from "@/ui/parts";
import { useCan, useMe, useQuery, useRun, useToast } from "@/ui/provider";
import { Status } from "@/ui/status";
import { useRouter } from "next/navigation";
import { OrderForm } from "../form";
import { Materials } from "./materials";
import { Changes } from "./changes";

const VIEWS = [
  { value: "summary", label: "Summary" },
  { value: "materials", label: "Materials" },
  { value: "samples", label: "Samples" },
  { value: "buying", label: "Buying" },
  { value: "changes", label: "Changes" },
  { value: "history", label: "History" },
] as const;
type View = (typeof VIEWS)[number]["value"];

export default function OrderPage() {
  const { id } = useParams<{ id: string }>();
  const order = useQuery((r) => r.get("salesOrders", id), [id]);
  const { tenant } = useMe();
  if (!order || order.tenantId !== tenant.id)
    return (
      <AreaPage area="orders" tab="/orders/book" title="Order not found" access={{ module: "sales" }}>
        <div className="card">
          <Empty title="There is no such order" action={<ButtonLink href="/orders/book">Open the order book</ButtonLink>} />
        </div>
      </AreaPage>
    );
  return <Order o={order} />;
}

function Order({ o }: { o: SalesOrder }) {
  const run = useRun();
  const toast = useToast();
  const can = useCan();
  const { today } = useMe();
  const [asked, setView] = useParam("view");
  const [mode, setMode] = useState<"" | "edit" | "amend">("");
  const view: View = VIEWS.some((v) => v.value === asked) ? (asked as View) : "summary";
  const d = useQuery(
    (r) => {
      const needs = orderNeeds(r, o);
      const cover = orderCover(r, o.id, needs);
      const samples = r.by("samples", "order", o.id).filter((s) => s.status !== "dropped");
      return {
        party: r.get("parties", o.partyId),
        agent: r.get("parties", o.agentId)?.name ?? "",
        quote: o.quoteId ? r.get("quotes", o.quoteId) : undefined,
        term: r.get("payTerms", o.payTermId)?.name ?? "",
        entity: r.get("entities", o.entityId)?.name ?? "",
        uom: uomOf(r, o),
        cover,
        samples,
        waiting: r.all("approvals").filter((a) => a.docId === o.id && a.status === "pending").map((a) => ({ id: a.id, title: a.title, detail: a.detail, role: r.get("roles", a.roleId)?.name ?? "" })),
        amending: r.by("amendments", "order", o.id).filter((a) => a.status === "waiting").length,
        credit: credit(r, o.partyId),
      };
    },
    [o],
  );
  const left = daysLeft(o, today);
  const coverBp = d.cover.length === 0 ? 10_000 : Math.round(d.cover.reduce((a, c) => a + Math.min(10_000, ratioBp(c.reserved + c.issued, c.need)), 0) / d.cover.length);
  const okSamples = d.samples.filter((s) => s.status === "approved").length;
  const live = o.status === "confirmed" || o.status === "shipped";
  const steps: Step[] = [
    { label: "Ordered", state: "done", note: fmtDay(o.date) },
    { label: "Confirmed", state: o.status === "cancelled" ? "bad" : live ? "done" : "now", note: o.status === "cancelled" ? "Cancelled" : live ? fmtDay(o.confirmedOn) : o.status === "waiting" ? "Waiting for approval" : "Still a draft" },
    { label: "Samples", state: !live ? "todo" : okSamples === d.samples.length ? "done" : "now", note: d.samples.length ? `${okSamples} of ${d.samples.length} approved` : "None asked for" },
    { label: "Materials", state: !live ? "todo" : coverBp >= 10_000 ? "done" : "now", note: live ? `${fmtPct(coverBp, 0)} in hand` : "After confirming" },
    { label: "Shipped", state: o.status === "shipped" ? "done" : "todo", note: `By ${fmtDay(o.shipDate)}` },
  ];

  if (mode)
    return (
      <AreaPage area="orders" tab="/orders/book" title={mode === "amend" ? `Amend ${o.buyerPo}` : `Change ${o.number}`} sub={d.party?.name} access={{ module: "sales", action: mode === "amend" ? "edit" : "create" }} tools={<Button onClick={() => setMode("")}>Back to the order</Button>}>
        <OrderForm mode={mode} order={o} />
      </AreaPage>
    );
  return (
    <AreaPage
      area="orders"
      tab="/orders/book"
      eyebrow={`${o.number}${o.revision ? `, revision ${o.revision}` : ""} · ${d.party?.name ?? ""}`}
      title={o.buyerPo}
      sub={`${fmtQty(orderQty(o))} ${d.uom} of ${KIND_NAME[o.kind].toLowerCase()}, ${fmtCur(orderValue(o), o.currency)}${o.status === "confirmed" ? (left < 0 ? `, ${nDays(-left)} late` : left === 0 ? ", ships today" : `, ships in ${nDays(left)}`) : ""}`}
      access={{ module: "sales" }}
      tools={
        <>
          {o.status === "draft" && can("sales", "create") && (
            <Button onClick={() => setMode("edit")}>
              <Pencil size={15} aria-hidden /> Change
            </Button>
          )}
          {o.status === "confirmed" && can("sales", "edit") && d.amending === 0 && (
            <Button onClick={() => setMode("amend")}>
              <Pencil size={15} aria-hidden /> Amend
            </Button>
          )}
          <PdfButton make={(r) => orderDoc(r, o.id)} />
          {(o.status === "draft" || o.status === "waiting" || o.status === "confirmed") && can("sales", "cancel") && (
            <ReasonButton label="Cancel order" title={`Cancel ${o.buyerPo}?`} text="Stock held for it is released and its open samples are dropped. Purchase orders stay open: deal with those in Supply." confirm="Cancel the order" done="Order cancelled." variant="line" onRun={(reason) => run(cancelOrder, { id: o.id, reason })} />
          )}
          {o.status === "draft" && can("sales", "post") && (
            <Button
              variant="dark"
              onClick={() => {
                const res = run(confirmOrder, { id: o.id });
                if (res.ok) toast("good", res.out.status === "waiting" ? "The order needs approval before it is confirmed." : "Order confirmed.");
              }}
            >
              Confirm order
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4 md:space-y-5">
        <Card>
          <Steps steps={steps} />
          {d.waiting.map((a) => (
            <p key={a.id} className="mt-4 rounded-[18px] bg-warn-bg px-4 py-3 text-warn-ink">
              Waiting for the {a.role.toLowerCase()}: {a.title}. {a.detail}
            </p>
          ))}
        </Card>
        <div className="overflow-x-auto pb-1">
          <Segmented label="Order sections" value={view} onChange={(v) => setView(v === "summary" ? "" : v)} options={VIEWS.map((x) => ({ ...x, label: x.value === "changes" && d.amending ? "Changes (1 waiting)" : x.label }))} />
        </div>
        {view === "summary" && (
          <div className="grid grid-cols-1 items-start gap-4 md:gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
            <div className="min-w-0 space-y-4 md:space-y-5">
              <Goods o={o} />
              <MaterialSummary o={o} onOpen={() => setView("materials")} cover={d.cover} />
              <OnFloor o={o} />
            </div>
            <div className="space-y-4 md:space-y-5">
              <Card>
                <CardHead icon={<CalendarClock />} title="Terms" action={<Status of="order" value={o.status} />} />
                <Facts
                  rows={[
                    ["Ship by", fmtDay(o.shipDate)],
                    ["Destination", o.destination],
                    ["Delivery", o.incoterm],
                    ["Payment", d.term],
                    ["Our company", d.entity],
                    ["Exchange rate", o.currency === "INR" ? "Rupees" : `${fmtCur(o.fx, "INR")} for 1 ${o.currency}`],
                  ]}
                />
                {o.note && <p className="mt-3 rounded-[18px] bg-well px-4 py-3 whitespace-pre-line">{o.note}</p>}
              </Card>
              <Card>
                <CardHead icon={<ShoppingCart />} title="Money" />
                <Facts
                  rows={[
                    ["Order value", fmtMoneyShort(orderInr(o))],
                    ["Margin in the quote", d.quote ? fmtPct(quoteMargin(d.quote)) : "No quote"],
                    ["Agent", d.agent || "None"],
                    ["Commission", o.commissionBp ? `${fmtMoneyShort(commissionOf(o))} (${fmtPct(o.commissionBp, 2)})` : "None"],
                    ["Buyer's credit limit", fmtMoneyShort(d.credit.limit)],
                    ["Used, with all orders", fmtMoneyShort(d.credit.used)],
                  ]}
                />
              </Card>
            </div>
          </div>
        )}
        {view === "materials" && <Materials o={o} />}
        {view === "samples" && <Samples o={o} />}
        {view === "buying" && <Buying o={o} />}
        {view === "changes" && <Changes o={o} onAmend={o.status === "confirmed" && can("sales", "edit") && d.amending === 0 ? () => setMode("amend") : undefined} />}
        {view === "history" && (
          <Card>
            <CardHead icon={<ClipboardList />} title="History" />
            <History id={o.id} />
          </Card>
        )}
      </div>
    </AreaPage>
  );
}

function Goods({ o }: { o: SalesOrder }) {
  const lines = useQuery((r) => o.lines.map((l) => ({ l, item: r.get("items", l.itemId), design: r.get("designs", l.designId), m: matrixOf(r, l) })), [o]);
  return (
    <>
      {lines.map(({ l, item, design, m }) => {
        const plain = m.sizes.length === 1 && m.sizes[0] === "";
        const uom = item?.uom ?? "";
        return (
          <Card key={l.id}>
            <CardHead title={item?.name ?? ""} sub={`${item?.code}${design ? ` · design ${design.code}` : ""} · ${fmtCur(l.rate, o.currency)} per ${uom} · ${fmtCur(lineValue(l), o.currency)}`} />
            <Lines
              label={`${item?.name} by colour and size`}
              head={[m.rows[0]?.shadeId ? "Colour" : "Goods", ...(plain ? ["Quantity"] : [...m.sizes, "Total"])]}
              right={Array.from({ length: m.sizes.length + 1 }, (_, i) => i + 1)}
              rows={m.rows.map((row) => ({
                key: row.shadeId || "plain",
                cells: [
                  row.shade ? (
                    <span className="flex items-center gap-2 whitespace-nowrap">
                      <Swatch hex={row.shade.hex} /> {row.shade.code} {row.shade.name}
                    </span>
                  ) : (
                    "Not dyed"
                  ),
                  ...(plain ? [`${fmtQty(row.total)} ${uom}`] : [...row.cells.map((c) => (c ? fmtQty(c) : "–")), fmtQty(row.total)]),
                ],
              }))}
              foot={m.rows.length > 1 ? ["Total", ...(plain ? [`${fmtQty(m.total)} ${uom}`] : [...m.bySize.map((c) => fmtQty(c)), fmtQty(m.total)])] : undefined}
            />
          </Card>
        );
      })}
    </>
  );
}

function MaterialSummary({ o, cover, onOpen }: { o: SalesOrder; cover: ReturnType<typeof orderCover>; onOpen: () => void }) {
  const short = cover.filter((c) => c.short > 0).length;
  if (o.status === "cancelled" || cover.length === 0) return null;
  return (
    <Card>
      <CardHead icon={<Boxes />} title="Materials" sub={short ? `${short} of ${cover.length} still short` : "Everything is held or on order"} action={<Button small onClick={onOpen}>Open materials</Button>} />
      <Pill tone={short ? "warn" : "good"}>{short ? `${short} short` : "Covered"}</Pill>
    </Card>
  );
}

function OnFloor({ o }: { o: SalesOrder }) {
  const { today } = useMe();
  const router = useRouter();
  const f = useQuery((r) => orderOnFloor(r, o.id, today), [o.id, today]);
  const any = f.sets.made || f.looms.now.length || f.looms.planned || f.looms.woven || f.programmes.length || f.last;
  if (!any && o.kind === "yarn") return null;
  return (
    <Card>
      <CardHead icon={<Factory />} title="On the floor" sub={f.last ? `Last entry ${f.last.number}, ${fmtDay(f.last.date)}` : undefined} />
      {!any ? (
        <Empty title="Nothing made for this order yet">Warp sets, looms and knitting programmes show here once they are planned for it.</Empty>
      ) : (
        <div className="space-y-4">
          <Facts
            rows={[
              ...(f.sets.made || f.looms.woven || f.looms.now.length
                ? ([
                    ["Warp sets", f.sets.made ? `${f.sets.made}, ${fmtQu(f.sets.metres, "m")} of warp` : "None yet"],
                    ["Looms weaving it now", f.looms.now.length ? f.looms.now.map((m) => m.code).join(", ") : "None"],
                    ["Woven so far", fmtQu(f.looms.woven, "m")],
                    ["Left on the beams", f.looms.now.length ? fmtQu(f.looms.left, "m") : "–"],
                  ] as [string, string][])
                : []),
              ...(f.inspected.qty ? ([["First quality", `${fmtPct(f.inspected.firstBp)} of what was inspected`]] as [string, string][]) : []),
            ]}
          />
          {f.programmes.length > 0 && (
            <Lines
              label="Knit programmes for this order"
              head={["Knit programme", "Done", "Due"]}
              onRow={(id) => router.push(`/knitting/programmes?id=${id}`)}
              rows={f.programmes.map((p) => ({
                key: p.run.id,
                cells: [p.run.number, `${fmtQu(p.done, "kg")}, ${fmtPct(p.doneBp, 0)}`, `${fmtDay(p.run.dueOn)}${p.late ? ", late" : ""}`],
              }))}
            />
          )}
        </div>
      )}
    </Card>
  );
}
function Samples({ o }: { o: SalesOrder }) {
  const router = useRouter();
  const can = useCan();
  const rows = useQuery((r) => r.by("samples", "order", o.id).map((s) => ({ s, item: r.get("items", s.itemId)?.name ?? "", shade: r.get("shades", s.shadeId) })), [o.id]);
  return (
    <Card>
      <CardHead icon={<SwatchBook />} title="Samples for this order" action={can("pd", "create") && <ButtonLink small href={`/orders/samples?new=${o.id}`}>Ask for a sample</ButtonLink>} />
      {rows.length === 0 ? (
        <Empty title="No samples yet">Lab dips, fit and pre-production samples asked for this order appear here.</Empty>
      ) : (
        <Lines
          label="Samples"
          head={["Sample", "For", "Round", "Due", "Status"]}
          right={[2]}
          onRow={(id) => router.push(`/orders/samples?id=${id}`)}
          rows={rows.map(({ s, item, shade }) => ({
            key: s.id,
            note: s.number,
            cells: [
              <span key="n" className="font-medium">
                {SAMPLE_NAME[s.type]}
              </span>,
              shade ? (
                <span className="flex items-center gap-2">
                  <Swatch hex={shade.hex} /> {shade.name}
                </span>
              ) : (
                `${item}${s.size ? `, ${s.size}` : ""}`
              ),
              s.rounds.length || "–",
              fmtDay(s.dueOn),
              <Status key="s" of="sample" value={s.status} />,
            ],
          }))}
        />
      )}
    </Card>
  );
}

function Buying({ o }: { o: SalesOrder }) {
  const router = useRouter();
  const can = useCan();
  const d = useQuery(
    (r) => ({
      indents: r.by("indents", "order", o.id).map((i) => ({ i, items: i.lines.map((l) => r.get("items", l.itemId)?.name ?? "").join(", ") })),
      pos: r.by("purchaseOrders", "order", o.id).map((p) => ({ p, party: r.get("parties", p.partyId)?.name ?? "", items: p.lines.map((l) => r.get("items", l.itemId)?.name ?? "").join(", ") })),
      issues: r.by("stockIssues", "order", o.id).map((s) => ({ s, value: s.lines.reduce((a, l) => a + l.value, 0), from: r.get("locations", s.locationId)?.name ?? "" })),
    }),
    [o.id],
  );
  return (
    <div className="grid grid-cols-1 items-start gap-4 md:gap-5 lg:grid-cols-2">
      <Card>
        <CardHead icon={<ClipboardList />} title="Indents" />
        {d.indents.length === 0 ? <p className="text-muted">Nothing has been asked for.</p> : <Lines label="Indents" head={["Indent", "Needed by", "Status"]} onRow={can("procurement") ? (id) => router.push(`/supply/indents?id=${id}`) : undefined} rows={d.indents.map(({ i, items }) => ({ key: i.id, note: items, cells: [<span key="n" className="font-medium">{i.number}</span>, fmtDay(i.needBy), <Status key="s" of="indent" value={i.status} />] }))} />}
      </Card>
      <Card>
        <CardHead icon={<Truck />} title="Purchase orders" />
        {d.pos.length === 0 ? <p className="text-muted">Nothing has been ordered.</p> : <Lines label="Purchase orders" head={["Order", "Due", "Value", "Status"]} right={[2]} onRow={can("procurement") ? (id) => router.push(`/supply/orders/${id}`) : undefined} rows={d.pos.map(({ p, party, items }) => ({ key: p.id, note: `${party}: ${items}`, cells: [<span key="n" className="font-medium">{p.number}</span>, fmtDay(p.dueOn), fmtMoneyShort(poInr(p)), <Status key="s" of="po" value={p.status} />] }))} />}
      </Card>
      <Card>
        <CardHead icon={<Boxes />} title="Issued for this order" />
        {d.issues.length === 0 ? <p className="text-muted">Nothing has been issued.</p> : <Lines label="Issues" head={["Issue", "Date", "From", "Value"]} right={[3]} onRow={can("inventory") ? (id) => router.push(`/stock/issues?id=${id}`) : undefined} rows={d.issues.map(({ s, value, from }) => ({ key: s.id, cells: [<span key="n" className="font-medium">{s.number}</span>, fmtDay(s.date), from, fmtMoneyShort(value)] }))} />}
      </Card>
    </div>
  );
}
