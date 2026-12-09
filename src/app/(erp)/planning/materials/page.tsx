"use client";

import { useState } from "react";
import Link from "next/link";
import { addDays, diffDays, fmtDay, fmtDayShort } from "@/engine/dates";
import { fmtQu } from "@/engine/num";
import { DEPT_INFO } from "@/config/modules";
import { raiseIndent } from "@/domain/procurement/commands";
import { buyLead, buyingUnit, leftToMake, materialPlan, type MrpRow } from "@/domain/planning/mrp";
import { lineQty } from "@/domain/sales/queries";
import { explode, type BomNode } from "@/domain/textile/bom";
import { Button, Card, CardHead, Drawer, Segmented } from "@/ui/kit";
import { FDate, FNum, FPick, FText, useForm } from "@/ui/fields";
import { List, type Column } from "@/ui/list";
import { Figure } from "@/ui/make";
import { AreaPage } from "@/ui/page";
import { FormError, Lines, useParam } from "@/ui/parts";
import { useCan, useMe, useQuery, useRun } from "@/ui/provider";
import { Status, statusText } from "@/ui/status";

export default function MaterialsPage() {
  return (
    <AreaPage area="planning" title="Material plan" sub="What every open order still needs, level by level down to cotton, netted against goods held for it, free stock and purchase orders, nearest ship date first." access={{ module: "planning" }}>
      <div className="space-y-5">
        <Plan />
        <Tree />
      </div>
    </AreaPage>
  );
}

type Show = "all" | "make" | "buy";
const stateOf = (m: MrpRow, today: string) => (m.late ? "late" : m.toBuy > 0 && diffDays(m.needBy, today) < buyLead(m.item) + 7 ? "soon" : "ok");

function Plan() {
  const can = useCan();
  const { today, tenant } = useMe();
  const [show, setShow] = useParam("show");
  const [id, setId] = useParam("id");
  const rows = useQuery((r) => materialPlan(r, tenant.id, today).filter((m) => m.toMake > 0 || m.toBuy > 0 || m.fromStock > 0), [today, tenant.id]);
  const view = (show === "make" || show === "buy" ? show : "all") as Show;
  const shown = rows.filter((m) => (view === "make" ? m.toMake > 0 : view === "buy" ? m.toBuy > 0 : true));
  const q = (m: MrpRow, v: number) => fmtQu(v, m.item.uom);
  const columns: Column<MrpRow>[] = [
    { key: "item", label: "Item", value: (m) => m.item.name, cell: (m) => <span className="block max-md:min-w-[12rem]">{m.item.name}</span> },
    { key: "by", label: "Made by", value: (m) => (m.maker ? DEPT_INFO[m.maker].name : "Bought") },
    { key: "gross", label: "Needed", right: true, value: (m) => m.gross, cell: (m) => q(m, m.gross) },
    { key: "stock", label: "From stock", right: true, value: (m) => m.fromStock, cell: (m) => q(m, m.fromStock), roomy: true },
    { key: "po", label: "On order", right: true, value: (m) => m.onOrder, cell: (m) => (m.onOrder ? q(m, m.onOrder) : "–"), roomy: true },
    { key: "make", label: "To make", right: true, value: (m) => m.toMake, cell: (m) => (m.toMake ? q(m, m.toMake) : "–") },
    { key: "buy", label: "To buy", right: true, value: (m) => m.toBuy, cell: (m) => (m.toBuy ? q(m, m.toBuy) : "–") },
    { key: "need", label: "First needed", value: (m) => m.needBy, cell: (m) => (m.needBy ? fmtDayShort(m.needBy) : "–") },
    { key: "state", label: "Status", value: (m) => statusText("shortage", stateOf(m, today)), cell: (m) => (m.toMake || m.toBuy ? <Status of="shortage" value={stateOf(m, today)} /> : <span className="text-muted">Covered</span>) },
  ];
  const open = rows.find((m) => m.item.id === id);
  return (
    <>
      <Card>
        <CardHead
          title="Every open order, netted"
          sub="Made goods pass what is left down to what goes into them; bought goods are netted against open purchase orders. Late means needed sooner than a supplier usually brings it, or a making date already past."
          action={<Segmented label="Show" value={view} onChange={(v) => setShow(v === "all" ? "" : v)} options={[{ value: "all", label: "All" }, { value: "make", label: "To make" }, { value: "buy", label: "To buy" }]} />}
        />
        <List rows={shown} columns={columns} rowKey={(m) => m.item.id} rowLabel={(m) => m.item.name} onOpen={(m) => setId(m.item.id)} searchHint="Search items" exportName={can("planning", "export") ? "material-plan" : undefined} />
      </Card>
      <Drawer open={!!open} onClose={() => setId("")} width={720} title={open?.item.name ?? ""} sub={open ? `${open.item.code}, ${open.maker ? `made by ${DEPT_INFO[open.maker].name.toLowerCase()}` : "bought"}` : undefined}>
        {open && <One m={open} />}
      </Drawer>
    </>
  );
}

function One({ m }: { m: MrpRow }) {
  const can = useCan();
  const { today } = useMe();
  const [raising, setRaising] = useState(false);
  const q = (v: number) => fmtQu(v, m.item.uom);
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        {m.toMake || m.toBuy ? <Status of="shortage" value={stateOf(m, today)} /> : <span className="text-muted">Covered by stock</span>}
        <span className="flex-1" />
        {m.toBuy > 0 && can("procurement", "create") && !raising && (
          <Button small variant="dark" onClick={() => setRaising(true)}>
            Raise an indent
          </Button>
        )}
      </div>
      {raising && <IndentForm m={m} onDone={() => setRaising(false)} />}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <Figure label="Needed" value={q(m.gross)} />
        <Figure label="From stock" value={q(m.fromStock)} note={`${q(m.stock)} in stock now`} />
        <Figure label="On order" value={q(m.onOrder)} note={m.open ? `${q(m.open)} open in all` : undefined} />
        <Figure label={m.maker ? "To make" : "To buy"} value={q(m.maker ? m.toMake : m.toBuy)} note={m.needBy ? `First by ${fmtDayShort(m.needBy)}` : undefined} />
      </div>
      {!m.maker && m.toBuy > 0 && <p className="text-[13.5px] text-muted">Suppliers usually take {buyLead(m.item)} days for this item, so an order placed today arrives about {fmtDay(addDays(today, buyLead(m.item)))}.</p>}
      <section aria-label="Orders short">
        <h3 className="mb-2 text-[15px] font-medium">{m.orders.length ? "Orders still short" : "No order is short"}</h3>
        {m.orders.length > 0 && (
          <Lines
            label="Orders still short"
            head={["Order", "Buyer PO", m.maker ? "To make" : "To buy", "Needed by"]}
            right={[2]}
            rows={m.orders.map((o) => ({
              key: o.orderId,
              cells: [
                <Link key="o" href={`/orders/book/${o.orderId}`} className="underline underline-offset-2">
                  {o.number}
                </Link>,
                o.buyerPo,
                q(o.qty),
                <span key="n" className={o.needBy < today ? "font-medium text-bad" : ""}>
                  {fmtDayShort(o.needBy)}
                  {o.needBy < today ? ", past" : ""}
                </span>,
              ],
            }))}
          />
        )}
      </section>
    </div>
  );
}

function IndentForm({ m, onDone }: { m: MrpRow; onDone: () => void }) {
  const run = useRun();
  const { today, tenant } = useMe();
  const unit = useQuery((r) => buyingUnit(r, tenant.id, m.item), [tenant.id, m.item]);
  const one = m.orders.length === 1 ? m.orders[0]! : undefined;
  const form = useForm({ qty: m.toBuy as number | undefined, needBy: m.needBy > today ? m.needBy : addDays(today, buyLead(m.item)), reason: `Material plan: short for ${m.orders.map((o) => o.number).join(", ")}` });
  const save = () => {
    const res = run(raiseIndent, { unitId: unit?.id ?? "", orderId: one?.orderId ?? "", needBy: form.v.needBy, reason: form.v.reason, lines: [{ itemId: m.item.id, qty: form.v.qty ?? 0, note: "" }] }, "Indent raised.");
    if (res.ok) onDone();
    else form.setErrors({ ...res.fields, qty: res.fields["lines.0.qty"] ?? res.fields.qty ?? "", "": res.message });
  };
  return (
    <div className="space-y-4 rounded-2xl border border-line p-4">
      <p className="text-[13.5px]">
        For {unit?.name ?? "the buying unit"}
        {one ? `, against ${one.number}` : ", for several orders"}. It goes to approval like any indent.
      </p>
      <div className="grid grid-cols-2 gap-3">
        <FNum label="Quantity" required unit={m.item.uom} dp={3} scale={1000} {...form.f("qty")} />
        <FDate label="Needed by" required min={today} {...form.f("needBy")} />
      </div>
      <FText label="Why" required {...form.f("reason")} />
      <FormError message={form.errors[""]} />
      <div className="flex justify-end gap-2">
        <Button onClick={onDone}>Not now</Button>
        <Button variant="dark" onClick={save}>
          Raise indent
        </Button>
      </div>
    </div>
  );
}

function Tree() {
  const { tenant } = useMe();
  const [orderId, setOrderId] = useState("");
  const x = useQuery(
    (r) => {
      const orders = r.all("salesOrders").filter((o) => o.tenantId === tenant.id && o.status === "confirmed").sort((a, b) => (a.shipDate < b.shipDate ? -1 : 1));
      const o = orders.find((y) => y.id === orderId) ?? orders.find((y) => y.kind === "garment") ?? orders[0];
      const trees = o ? o.lines.map((l) => r.get("items", l.itemId)).filter((i) => !!i).map((item) => explode(r, tenant.id, item, o.lines.filter((l) => l.itemId === item.id).reduce((a, l) => a + lineQty(l), 0))) : [];
      const left = o ? leftToMake(r, o) : [];
      return { orders, o, trees, left, items: new Map(r.all("items").map((i) => [i.id, i])), buyers: new Map(r.all("parties").map((p) => [p.id, p.name])) };
    },
    [tenant.id, orderId],
  );
  return (
    <Card>
      <CardHead title="One order, all the way down" sub="The full need before any stock is used: what each level takes from the one below, with the usual waste added." />
      <div className="mb-4 max-w-md">
        <FPick label="Order" value={x.o?.id ?? ""} onChange={setOrderId} options={x.orders.map((o) => ({ value: o.id, label: o.number, note: `${x.buyers.get(o.partyId)}, ${o.kind}, ships ${fmtDayShort(o.shipDate)}` }))} />
      </div>
      {x.o && (
        <p className="mb-3 text-[13.5px] text-muted">
          Still to make: {x.left.length ? x.left.map((l) => `${fmtQu(l.qty, l.item.uom)} of ${l.item.name}`).join(", ") : "nothing, the order is made"}.
        </p>
      )}
      <ul aria-label="Material tree" className="space-y-1">
        {x.trees.map((t) => (
          <Node key={t.itemId} n={t} items={x.items} />
        ))}
      </ul>
    </Card>
  );
}

function Node({ n, items }: { n: BomNode; items: Map<string, { name: string; uom: string; code: string }> }) {
  const it = items.get(n.itemId);
  return (
    <li>
      <div className="flex flex-wrap items-baseline gap-x-3 rounded-lg px-2 py-1.5 hover:bg-well">
        <span className="font-medium">{it?.name ?? n.itemId}</span>
        <span className="tnum">{fmtQu(n.qty, it?.uom)}</span>
        <span className="text-[12.5px] text-muted">
          {n.maker ? `made by ${DEPT_INFO[n.maker].name.toLowerCase()}` : "bought"}
          {n.why ? `, ${n.why}` : ""}
        </span>
      </div>
      {n.children.length > 0 && (
        <ul className="ml-3 border-l border-line pl-2.5">
          {n.children.map((c) => (
            <Node key={c.itemId} n={c} items={items} />
          ))}
        </ul>
      )}
    </li>
  );
}
