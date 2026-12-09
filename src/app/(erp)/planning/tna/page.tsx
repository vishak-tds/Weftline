"use client";

import { useState } from "react";
import Link from "next/link";
import { Plus } from "lucide-react";
import { addDays, diffDays, fmtDay, fmtDayShort, nDays } from "@/engine/dates";
import { fmtQu } from "@/engine/num";
import { DEPT_INFO } from "@/config/modules";
import { markTask, planOrder, replanTask } from "@/domain/planning/commands";
import { EVENT_RULE, planFor, planView, plansOf, type PlanView, type TaskView } from "@/domain/planning/tna";
import type { SalesOrder } from "@/domain/schema";
import { Button, Drawer, Modal, Toggle } from "@/ui/kit";
import { FDate, FPick, FText, useForm } from "@/ui/fields";
import { List, type Column } from "@/ui/list";
import { Figure } from "@/ui/make";
import { AreaPage } from "@/ui/page";
import { Facts, FormError, History, Lines, useParam } from "@/ui/parts";
import { useCan, useMe, useQuery, useRun } from "@/ui/provider";
import { Status, statusOptions, statusText } from "@/ui/status";

export default function TnaPage() {
  return (
    <AreaPage area="planning" title="Time and action" sub="Each order's dates, counted back from the ship date. Tasks tick themselves off when the records show they happened; a delay can be passed down to every task after it." access={{ module: "planning" }}>
      <Plans />
    </AreaPage>
  );
}

interface Row {
  v: PlanView;
  buyer: string;
}
function Plans() {
  const can = useCan();
  const { tenant, today } = useMe();
  const [id, setId] = useParam("id");
  const [adding, setAdding] = useParam("new");
  const rows = useQuery((r) => plansOf(r, tenant.id).flatMap((p) => planView(r, p, today) ?? []).map((v): Row => ({ v, buyer: r.get("parties", v.order.partyId)?.name ?? "" })), [tenant.id, today]);
  const columns: Column<Row>[] = [
    { key: "order", label: "Order", value: (x) => x.v.order.number },
    { key: "buyer", label: "Buyer", value: (x) => x.buyer },
    { key: "po", label: "Buyer PO", value: (x) => x.v.order.buyerPo, roomy: true },
    { key: "ship", label: "Ships", value: (x) => x.v.order.shipDate, cell: (x) => fmtDayShort(x.v.order.shipDate) },
    { key: "next", label: "Next task", value: (x) => x.v.next?.t.name ?? "", cell: (x) => (x.v.next ? `${x.v.next.t.name}, ${fmtDayShort(x.v.next.t.planned)}` : "All done"), wideOnly: true },
    { key: "late", label: "Late tasks", right: true, value: (x) => x.v.late.length },
    { key: "buffer", label: "Spare days", right: true, value: (x) => x.v.buffer },
    { key: "risk", label: "Status", value: (x) => statusText("plan", x.v.risk), cell: (x) => <Status of="plan" value={x.v.risk} /> },
  ];
  const open = rows.find((x) => x.v.plan.id === id);
  return (
    <>
      <List
        rows={rows}
        columns={columns}
        rowKey={(x) => x.v.plan.id}
        rowLabel={(x) => x.v.order.number}
        onOpen={(x) => setId(x.v.plan.id)}
        searchHint="Search orders"
        initialSort={{ key: "ship", dir: 1 }}
        filters={[
          { key: "risk", label: "Status", options: statusOptions("plan"), test: (x, v) => x.v.risk === v },
          { key: "kind", label: "Kind", options: ["yarn", "grey", "finished", "garment"].map((k) => ({ value: k, label: k[0]!.toUpperCase() + k.slice(1) })), test: (x, v) => x.v.order.kind === v },
        ]}
        exportName={can("planning", "export") ? "time-and-action" : undefined}
        actions={
          can("planning", "create") && (
            <Button variant="dark" onClick={() => setAdding("1")}>
              <Plus size={16} aria-hidden /> Plan an order
            </Button>
          )
        }
      />
      <Drawer open={!!open} onClose={() => setId("")} width={860} title={open ? `Plan for ${open.v.order.number}` : ""} sub={open ? `${open.buyer}, PO ${open.v.order.buyerPo}, ships ${fmtDay(open.v.order.shipDate)}` : undefined}>
        {open && <One v={open.v} />}
      </Drawer>
      <Drawer open={adding === "1" && can("planning", "create")} onClose={() => setAdding("")} width={560} title="Plan an order">
        {adding === "1" && <PlanForm onDone={(p) => (setAdding(""), setId(p))} />}
      </Drawer>
    </>
  );
}

function One({ v }: { v: PlanView }) {
  const can = useCan();
  const { today } = useMe();
  const [acting, setActing] = useState<{ t: TaskView; how: "done" | "move" }>();
  const names = useQuery((r) => new Map(r.all("users").map((u) => [u.id, u.name])), []);
  const tpl = useQuery((r) => r.get("tnaTemplates", v.plan.templateId)?.name ?? "", [v.plan.templateId]);
  const may = can("planning", "edit");
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <Status of="plan" value={v.risk} />
        <span className="text-[13.5px] text-muted">
          {v.late.length ? `${v.late.length} ${v.late.length === 1 ? "task" : "tasks"} late` : "No task late"}, {v.buffer < 0 ? `last stage ends ${nDays(-v.buffer)} after the ship date` : `${nDays(v.buffer)} spare before shipping`}
        </span>
        <span className="flex-1" />
        <Link href={`/orders/book/${v.order.id}`} className="text-[13.5px] underline underline-offset-2">
          Open the order
        </Link>
      </div>
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <Figure label="Ships in" value={Math.max(0, diffDays(v.order.shipDate, today))} unit="days" />
        <Figure label="Tasks done" value={`${v.tasks.filter((t) => t.doneOn).length} of ${v.tasks.length}`} />
        <Figure label="Key dates late" value={v.critical.length} />
        <Figure label="Times changed" value={v.plan.replans.length} />
      </div>
      <section aria-label="Tasks">
        <h3 className="mb-2 text-[15px] font-medium">Tasks</h3>
        <Lines
          label="Tasks"
          head={["Task", "Planned", "Done", "Status", ""]}
          rows={v.tasks.map((t) => ({
            key: t.t.id,
            note: `${t.t.role}${t.t.critical ? ", key date" : ""}${t.t.planned !== t.t.original ? `, first planned ${fmtDayShort(t.t.original)}` : ""}${t.auto && t.t.event ? `. Ticked by the records: ${EVENT_RULE[t.t.event].toLowerCase()}` : ""}${t.t.done ? `. Ticked by ${names.get(t.t.doneBy) ?? "hand"}${t.t.note ? `: ${t.t.note}` : ""}` : ""}`,
            cells: [
              <span key="n" className="block max-md:min-w-[12rem]">
                {t.t.name}
              </span>,
              <span key="p" className="whitespace-nowrap">
                {fmtDayShort(t.t.planned)}
              </span>,
              <span key="d" className="whitespace-nowrap">
                {t.doneOn ? fmtDayShort(t.doneOn) : "–"}
              </span>,
              <Status key="s" of="task" value={t.state} />,
              may && !t.doneOn ? (
                <span key="a" className="flex justify-end gap-1.5">
                  <Button small onClick={() => setActing({ t, how: "done" })}>
                    Done
                  </Button>
                  <Button small onClick={() => setActing({ t, how: "move" })}>
                    Move
                  </Button>
                </span>
              ) : may && t.t.done ? (
                <span key="a" className="flex justify-end">
                  <Clear v={v} t={t} />
                </span>
              ) : (
                <span key="a" />
              ),
            ],
          }))}
        />
      </section>
      <section aria-label="Stages">
        <h3 className="mb-2 text-[15px] font-medium">Making stages</h3>
        {v.stages.length === 0 ? (
          <p className="text-[13.5px] text-muted">Nothing to make: the goods are in stock and held for the order.</p>
        ) : (
          <Lines
            label="Making stages"
            head={["Department", "Planned days", "Made", "Status"]}
            right={[2]}
            rows={v.stages.map((s) => ({
              key: `${s.s.dept}${s.s.itemId}`,
              note: `${s.item?.name ?? ""}${s.s.start !== s.s.originalStart || s.s.end !== s.s.originalEnd ? `, first planned ${fmtDayShort(s.s.originalStart)} to ${fmtDayShort(s.s.originalEnd)}` : ""}${s.from ? `. Made between ${fmtDayShort(s.from)} and ${fmtDayShort(s.to)}` : ""}`,
              cells: [DEPT_INFO[s.s.dept].name, `${fmtDayShort(s.s.start)} to ${fmtDayShort(s.s.end)}`, `${fmtQu(Math.min(s.made, s.s.qty), s.item?.uom)} of ${fmtQu(s.s.qty, s.item?.uom)}`, <Status key="s" of="stage" value={s.state} />],
            }))}
          />
        )}
        <p className="mt-2 text-[12.5px] text-muted">
          Stages are moved on the{" "}
          <Link href={`/planning/capacity?order=${v.order.id}`} className="underline underline-offset-2">
            capacity plan
          </Link>
          , where the load on each department shows.
        </p>
      </section>
      {v.plan.replans.length > 0 && (
        <section aria-label="Changes">
          <h3 className="mb-2 text-[15px] font-medium">Changes to the plan</h3>
          <ul className="divide-y divide-line rounded-xl border border-line">
            {[...v.plan.replans].reverse().map((p) => (
              <li key={`${p.at}${p.date}${p.reason}`} className="px-3.5 py-2.5 text-[13.5px]">
                <span className="font-medium">{p.at}</span>{" "}
                <span className="text-muted">
                  moved from {fmtDayShort(p.was)} to {fmtDayShort(p.now)} on {fmtDayShort(p.date)} by {names.get(p.by)}
                </span>
                <span className="block">{p.reason}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <Facts
        cols={2}
        rows={[
          ["Template", tpl],
          ["Order confirmed", v.order.confirmedOn ? fmtDay(v.order.confirmedOn) : "–"],
        ]}
      />
      <History id={v.plan.id} />
      <Modal open={!!acting} onClose={() => setActing(undefined)} title={acting ? (acting.how === "done" ? `Mark done: ${acting.t.t.name}` : `Move: ${acting.t.t.name}`) : ""} width={500}>
        {acting && (acting.how === "done" ? <DoneForm v={v} t={acting.t} onDone={() => setActing(undefined)} /> : <MoveForm v={v} t={acting.t} onDone={() => setActing(undefined)} />)}
      </Modal>
    </div>
  );
}

function Clear({ v, t }: { v: PlanView; t: TaskView }) {
  const run = useRun();
  return (
    <Button small onClick={() => run(markTask, { planId: v.plan.id, taskId: t.t.id, done: "", note: "" }, `Tick cleared on ${t.t.name.toLowerCase()}.`)}>
      Clear tick
    </Button>
  );
}

function DoneForm({ v, t, onDone }: { v: PlanView; t: TaskView; onDone: () => void }) {
  const run = useRun();
  const { today } = useMe();
  const form = useForm({ done: today, note: "" });
  const save = () => {
    const res = run(markTask, { planId: v.plan.id, taskId: t.t.id, done: form.v.done, note: form.v.note }, `${t.t.name} marked done.`);
    if (res.ok) onDone();
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <div className="space-y-4">
      {t.t.event && <p className="text-[13.5px] text-muted">This task also ticks itself when {EVENT_RULE[t.t.event].toLowerCase().replace(/\.$/, "")}. Mark it by hand when it happened outside the records, such as an approval by mail.</p>}
      <FDate label="Done on" required max={today} {...form.f("done")} />
      <FText label="Note" placeholder="How you know" {...form.f("note")} />
      <FormError message={form.errors[""]} />
      <div className="flex justify-end gap-2">
        <Button onClick={onDone}>Keep it open</Button>
        <Button variant="dark" onClick={save}>
          Mark done
        </Button>
      </div>
    </div>
  );
}

function MoveForm({ v, t, onDone }: { v: PlanView; t: TaskView; onDone: () => void }) {
  const run = useRun();
  const form = useForm({ date: t.t.planned, carry: true, reason: "" });
  const delta = diffDays(form.v.date || t.t.planned, t.t.planned);
  const after = v.tasks.filter((x) => !x.doneOn && x.t.id !== t.t.id && x.t.event !== "confirm" && x.t.planned > t.t.planned);
  const ship = after.find((x) => x.t.event === "ship");
  const save = () => {
    const res = run(replanTask, { planId: v.plan.id, taskId: t.t.id, date: form.v.date, carry: form.v.carry, reason: form.v.reason }, `${t.t.name} moved.`);
    if (res.ok) onDone();
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <div className="space-y-4">
      <FDate label="New date" required {...form.f("date")} />
      <Toggle label={`Move the ${after.length} open ${after.length === 1 ? "task" : "tasks"} and stages after it by the same days`} checked={form.v.carry} onChange={(carry) => form.set({ carry })} />
      {delta !== 0 && form.v.carry && ship && (
        <p className="rounded-xl bg-well px-3.5 py-2.5 text-[13.5px]">
          Shipping would move to {fmtDay(addDays(ship.t.planned, delta))}
          {addDays(ship.t.planned, delta) > v.order.shipDate ? `, after the buyer's date of ${fmtDay(v.order.shipDate)}.` : ", still on the buyer's date or before."}
        </p>
      )}
      <FText label="Why it moves" required placeholder="What happened" {...form.f("reason")} />
      <FormError message={form.errors[""]} />
      <div className="flex justify-end gap-2">
        <Button onClick={onDone}>Keep the date</Button>
        <Button variant="dark" onClick={save}>
          Move
        </Button>
      </div>
    </div>
  );
}
function PlanForm({ onDone }: { onDone: (planId: string) => void }) {
  const run = useRun();
  const { tenant } = useMe();
  const x = useQuery(
    (r) => ({
      orders: r.all("salesOrders").filter((o) => o.tenantId === tenant.id && o.status === "confirmed" && !planFor(r, o.id)),
      templates: r.all("tnaTemplates").filter((t) => t.tenantId === tenant.id && t.active),
      buyers: new Map(r.all("parties").map((p) => [p.id, p.name])),
    }),
    [tenant.id],
  );
  const form = useForm({ orderId: "", templateId: "" });
  const order: SalesOrder | undefined = x.orders.find((o) => o.id === form.v.orderId);
  const save = () => {
    const res = run(planOrder, form.v, "Order planned.");
    if (res.ok) onDone(res.out.id);
    else form.setErrors({ ...res.fields, "": res.message });
  };
  if (x.orders.length === 0) return <p className="text-muted">Every confirmed order already has a plan. New orders are planned the day they are confirmed.</p>;
  return (
    <div className="space-y-4">
      <FPick label="Order" required options={x.orders.map((o) => ({ value: o.id, label: o.number, note: `${x.buyers.get(o.partyId)}, ships ${fmtDayShort(o.shipDate)}` }))} {...form.f("orderId")} onChange={(orderId) => form.set({ orderId, templateId: x.templates.find((t) => t.kind === x.orders.find((o) => o.id === orderId)?.kind)?.id ?? "" })} />
      <FPick label="Template" required options={x.templates.filter((t) => !order || t.kind === order.kind).map((t) => ({ value: t.id, label: t.name, note: `${t.tasks.length} tasks, ${t.leadDays} days` }))} {...form.f("templateId")} />
      <p className="text-[13.5px] text-muted">Dates are counted back from the ship date. Departments are planned only for what free stock does not cover today; a short order keeps the same order of tasks in less time.</p>
      <FormError message={form.errors[""]} />
      <div className="flex justify-end">
        <Button variant="dark" onClick={save}>
          Plan the order
        </Button>
      </div>
    </div>
  );
}
