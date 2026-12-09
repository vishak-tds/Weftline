"use client";

import { useState } from "react";
import Link from "next/link";
import { Plus } from "lucide-react";
import { addDays, fmtDay, fmtDayShort, nDays } from "@/engine/dates";
import { fmtMoney, fmtPct, fmtQu, mulDiv, perUnit } from "@/engine/num";
import { inScope } from "@/domain/core";
import { balanceAt } from "@/domain/inventory/packages";
import { billJob, closeJob, createJob, receiveJob, returnJob, sendJob, takeIn, workJob } from "@/domain/jobwork/commands";
import { MOVE_NAME, jobView, jobsOf, type JobView } from "@/domain/jobwork/queries";
import { placeFor } from "@/domain/org/places";
import { oldestFirst } from "@/domain/production/post";
import { metreGrams } from "@/domain/production/weight";
import type { Item } from "@/domain/schema";
import { Button, Drawer, Modal, Segmented } from "@/ui/kit";
import { FDate, FNum, FPick, FText, useForm } from "@/ui/fields";
import { formKeys } from "@/ui/form";
import { List, type Column } from "@/ui/list";
import { Figure } from "@/ui/make";
import { AreaPage } from "@/ui/page";
import { Facts, FormError, History, Lines, ReasonButton, useParam } from "@/ui/parts";
import { useCan, useMe, useQuery, useRun } from "@/ui/provider";
import { Status, statusOptions, statusText } from "@/ui/status";

export default function JobOrdersPage() {
  return (
    <AreaPage area="jobwork" title="Job orders" sub="Work given to job workers, and parties' goods worked on here. Our goods at a job worker stay in our books at value; a party's goods with us are counted but never valued." access={{ module: "jobwork" }}>
      <Jobs />
    </AreaPage>
  );
}

function Jobs() {
  const can = useCan();
  const { tenant, today } = useMe();
  const [id, setId] = useParam("id");
  const [adding, setAdding] = useParam("new");
  const rows = useQuery((r) => jobsOf(r, tenant.id, today), [tenant.id, today]);
  const columns: Column<JobView>[] = [
    { key: "number", label: "Job order", value: (x) => x.job.number },
    { key: "date", label: "Date", value: (x) => x.job.date, cell: (x) => fmtDayShort(x.job.date) },
    { key: "way", label: "Way", value: (x) => (x.job.way === "out" ? "Given out" : "Taken in") },
    { key: "party", label: "Party", value: (x) => x.party?.name ?? "" },
    { key: "process", label: "Process", value: (x) => x.job.process, roomy: true },
    { key: "send", label: "Goods", value: (x) => `${x.send?.name} to ${x.get?.name}`, cell: (x) => <span className="block max-md:min-w-[14rem]">{x.send?.name} to {x.get?.name}</span>, wideOnly: true },
    { key: "left", label: "At the other side", right: true, value: (x) => x.left, cell: (x) => (x.left ? fmtQu(x.left, x.send?.uom) : "–") },
    { key: "due", label: "Due", value: (x) => x.job.dueOn, cell: (x) => fmtDayShort(x.job.dueOn), roomy: true },
    { key: "state", label: "Status", value: (x) => statusText("job", x.state), cell: (x) => <Status of="job" value={x.state} /> },
  ];
  const open = rows.find((x) => x.job.id === id);
  return (
    <>
      <List
        rows={rows}
        columns={columns}
        rowKey={(x) => x.job.id}
        rowLabel={(x) => x.job.number}
        onOpen={(x) => setId(x.job.id)}
        searchHint="Search job orders"
        filters={[
          { key: "way", label: "Way", options: [{ value: "out", label: "Given out" }, { value: "in", label: "Taken in" }], test: (x, v) => x.job.way === v },
          { key: "state", label: "Status", options: statusOptions("job"), test: (x, v) => x.state === v },
        ]}
        exportName={can("jobwork", "export") ? "job-orders" : undefined}
        actions={
          can("jobwork", "create") && (
            <Button variant="dark" onClick={() => setAdding("1")}>
              <Plus size={16} aria-hidden /> New job order
            </Button>
          )
        }
      />
      <Drawer open={!!open} onClose={() => setId("")} width={820} title={open ? `Job order ${open.job.number}` : ""} sub={open ? `${open.job.way === "out" ? "Given to" : "Taken in from"} ${open.party?.name}, ${open.job.process.toLowerCase()}` : undefined}>
        {open && <One id={open.job.id} />}
      </Drawer>
      <Drawer open={adding === "1" && can("jobwork", "create")} onClose={() => setAdding("")} width={680} title="New job order">
        {adding === "1" && <NewJob onDone={(j) => (setAdding(""), setId(j))} />}
      </Drawer>
    </>
  );
}

type Act = "send" | "receive" | "take" | "work" | "return" | "bill";
const ACT_TITLE: Record<Act, string> = { send: "Send goods", receive: "Receive goods back", take: "Take in the party's goods", work: "Record work done", return: "Return goods to the party", bill: "Bill" };

function One({ id }: { id: string }) {
  const can = useCan();
  const { today, user } = useMe();
  const run = useRun();
  const v = useQuery((r) => jobView(r, r.get("jobOrders", id)!, today), [id, today]);
  const [act, setAct] = useState<Act>();
  const lots = useQuery((r) => new Map(v.moves.map((m) => [m.lotId, r.get("lots", m.lotId)?.code ?? ""])), [v.moves]);
  const items = useQuery((r) => new Map(v.moves.map((m) => [m.itemId, r.get("items", m.itemId)])), [v.moves]);
  const j = v.job;
  const out = j.way === "out";
  const open = j.status === "open";
  const mine = inScope(user, j.unitId);
  const may = open && mine && can("jobwork", "post");
  const kgSent = v.moves.filter((m) => m.kind === (out ? "send" : "take")).reduce((a, m) => a + m.kg, 0);
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <Status of="job" value={v.state} />
        {open && j.dueOn < today && v.left > 0 && <span className="text-[13.5px] font-medium text-bad">Due {fmtDayShort(j.dueOn)}, {nDays(Math.abs(Math.round((Date.parse(today) - Date.parse(j.dueOn)) / 86_400_000)))} past</span>}
        <span className="flex-1" />
        {may && out && (
          <Button small onClick={() => setAct("send")}>
            Send goods
          </Button>
        )}
        {may && out && v.left > 0 && (
          <Button small onClick={() => setAct("receive")}>
            Receive back
          </Button>
        )}
        {may && !out && (
          <Button small onClick={() => setAct("take")}>
            Take in
          </Button>
        )}
        {may && !out && v.left > 0 && (
          <Button small onClick={() => setAct("work")}>
            Record work
          </Button>
        )}
        {may && !out && v.made > v.returned && (
          <Button small onClick={() => setAct("return")}>
            Return goods
          </Button>
        )}
        {open && mine && can("jobwork", "post") && v.unbilled.length > 0 && (
          <Button small variant="dark" onClick={() => setAct("bill")}>
            {out ? "Book their bill" : "Raise our bill"}
          </Button>
        )}
        {open && mine && can("jobwork", "edit") && (v.moves.length === 0 ? (
          <ReasonButton small label="Cancel" title={`Cancel ${j.number}?`} text="Nothing has moved on it." confirm="Cancel job order" optional onRun={() => run(closeJob, { jobId: j.id, cancel: true }, `${j.number} cancelled.`)} />
        ) : (
          v.left === 0 &&
          v.unbilled.length === 0 && <ReasonButton small label="Close" title={`Close ${j.number}?`} text="Everything has come back and is billed." confirm="Close job order" optional onRun={() => run(closeJob, { jobId: j.id, cancel: false }, `${j.number} closed.`)} />
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <Figure label={out ? "Sent" : "Taken in"} value={fmtQu(v.sent, v.send?.uom)} note={j.qty ? `of ${fmtQu(j.qty, v.send?.uom)} planned` : undefined} />
        <Figure label={out ? "Came back made" : "Made"} value={fmtQu(v.made, v.get?.uom)} note={out ? `from ${fmtQu(v.used, v.send?.uom)} used` : `${fmtQu(v.returned, v.get?.uom)} returned`} />
        <Figure label={out ? "Still at the job worker" : "Their goods still here"} value={fmtQu(v.left, v.send?.uom)} note={v.left ? `${nDays(v.age)}${out ? `, ${nDays(Math.max(0, v.daysLeft))} left of the year` : ""}` : undefined} />
        <Figure label="Short beyond allowance" value={fmtQu(v.shortKg, "kg")} note={v.shortValue ? `${fmtMoney(v.shortValue)} at our cost` : kgSent ? `Allowed ${fmtPct(j.lossBp, 1)}` : undefined} />
      </div>
      <Facts
        cols={2}
        rows={[
          ["Unit", v.unit?.name ?? ""],
          ["Process", j.process],
          ["Goes", v.send?.name ?? ""],
          ["Comes back", v.get?.name ?? ""],
          ["Rate", `${fmtMoney(j.rate)} ${perUnit(v.get?.uom)} made`],
          ["Loss allowed", `${fmtPct(j.lossBp, 1)} of the weight`],
          ["Due back", fmtDay(j.dueOn)],
          ["For order", v.order ? <Link key="o" href={`/orders/book/${v.order.id}`} className="underline underline-offset-2">{v.order.number}</Link> : "Stock"],
          ["Their reference", j.partyRef || "–"],
          ["Charges so far", `${fmtMoney(v.charges)}, ${fmtMoney(v.billed)} billed`],
        ]}
      />
      {j.note && <p className="text-[13.5px]">{j.note}</p>}
      <section aria-label="Challans">
        <h3 className="mb-2 text-[15px] font-medium">Challans</h3>
        {v.moves.length === 0 ? (
          <p className="text-[13.5px] text-muted">Nothing has moved yet.</p>
        ) : (
          <Lines
            label="Challans"
            head={["Challan", "Date", "What", "Goods", "Quantity", "Billed"]}
            right={[4]}
            rows={v.moves.map((m) => ({
              key: m.id,
              note: [m.partyRef && `Their challan ${m.partyRef}`, m.shortKg ? `${fmtQu(m.shortKg, "kg")} short beyond the allowance` : "", m.vehicle && `Vehicle ${m.vehicle}`].filter(Boolean).join(". ") || undefined,
              cells: [
                <Link key="c" href={`/jobwork/challans?id=${m.id}`} className="whitespace-nowrap underline underline-offset-2">
                  {m.number}
                </Link>,
                fmtDayShort(m.date),
                MOVE_NAME[m.kind],
                <span key="g" className="block max-md:min-w-[12rem]">
                  {items.get(m.itemId)?.name}, lot {lots.get(m.lotId)}
                </span>,
                fmtQu(m.qty, items.get(m.itemId)?.uom),
                m.kind === (out ? "receive" : "return") ? (m.billId ? "Yes" : "Not yet") : "–",
              ],
            }))}
          />
        )}
      </section>
      {v.bills.length > 0 && (
        <section aria-label="Bills">
          <h3 className="mb-2 text-[15px] font-medium">Bills</h3>
          <Lines
            label="Bills"
            head={["Bill", "Date", "Charges", "Shortage recovered", "Net"]}
            right={[2, 3, 4]}
            rows={v.bills.map((b) => ({
              key: b.id,
              cells: [
                <Link key="b" href={`/jobwork/bills?id=${b.id}`} className="underline underline-offset-2">
                  {b.number}
                </Link>,
                fmtDayShort(b.date),
                fmtMoney(b.charges),
                fmtMoney(b.recovery),
                fmtMoney(b.net),
              ],
            }))}
          />
        </section>
      )}
      <History id={j.id} />
      <Modal open={!!act} onClose={() => setAct(undefined)} title={act ? `${ACT_TITLE[act]}: ${j.number}` : ""} width={600}>
        {act === "send" && <SendForm v={v} onDone={() => setAct(undefined)} />}
        {act === "receive" && <ReceiveForm v={v} onDone={() => setAct(undefined)} />}
        {act === "take" && <TakeForm v={v} onDone={() => setAct(undefined)} />}
        {act === "work" && <WorkForm v={v} onDone={() => setAct(undefined)} />}
        {act === "return" && <ReturnForm v={v} onDone={() => setAct(undefined)} />}
        {act === "bill" && <BillForm v={v} onDone={() => setAct(undefined)} />}
      </Modal>
    </div>
  );
}

function Actions({ onDone, save, label }: { onDone: () => void; save: () => void; label: string }) {
  return (
    <div className="flex justify-end gap-2">
      <Button onClick={onDone}>Not now</Button>
      <Button variant="dark" onClick={save}>
        {label}
      </Button>
    </div>
  );
}

/** Goods of the same kind as the job's: warp and weft both go on a weaving job. */
function SendForm({ v, onDone }: { v: JobView; onDone: () => void }) {
  const run = useRun();
  const { today } = useMe();
  const form = useForm({ date: today, itemId: v.job.sendItemId, lotId: "", qty: undefined as number | undefined, vehicle: "", note: "" });
  const x = useQuery(
    (r) => {
      const kind = v.send?.kind ?? "yarn";
      const items = r.by("items", "kind", kind).filter((i) => i.tenantId === v.job.tenantId && i.active);
      const item = r.get("items", form.v.itemId);
      let from = "";
      let lots: { value: string; label: string; note: string }[] = [];
      try {
        const loc = placeFor(r, v.job.unitId, kind === "yarn" ? "yarn" : kind === "grey" ? "grey" : kind === "finished" ? "finished" : "stores");
        from = loc.id;
        lots = item ? oldestFirst(r, item.id, loc.id, v.job.orderId).map((l) => ({ value: l.lotId, label: r.get("lots", l.lotId)?.code ?? "", note: `${fmtQu(l.free, item.uom)} free` })) : [];
      } catch {
        from = "";
      }
      return { items, from, lots, fromName: from ? (r.get("locations", from)?.name ?? "") : "" };
    },
    [v.job, form.v.itemId],
  );
  const item = x.items.find((i) => i.id === form.v.itemId);
  const save = () => {
    const res = run(sendJob, { jobId: v.job.id, date: form.v.date, itemId: form.v.itemId, fromId: x.from, lotId: form.v.lotId, qty: form.v.qty ?? 0, pkgIds: [], vehicle: form.v.vehicle, note: form.v.note }, "Goods sent.");
    if (res.ok) onDone();
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <div className="space-y-4" onKeyDown={formKeys(save)}>
      <p className="text-[13.5px] text-muted">From {x.fromName || "the unit's store"} to the job worker. The goods stay ours, at the same value, at a place named for them.</p>
      <div className="grid grid-cols-2 gap-3">
        <FDate label="Date" required max={today} {...form.f("date")} />
        <FPick label="Goods" required options={x.items.map((i) => ({ value: i.id, label: i.name, note: i.code }))} {...form.f("itemId")} onChange={(itemId) => form.set({ itemId, lotId: "" })} />
        <FPick label="Lot" required placeholder={x.lots.length ? "Choose" : "None free"} options={x.lots} {...form.f("lotId")} />
        <FNum label="Quantity" required unit={item?.uom} dp={3} scale={1000} {...form.f("qty")} />
        <FText label="Vehicle" {...form.f("vehicle")} />
        <FText label="Note" {...form.f("note")} />
      </div>
      <FormError message={form.errors[""]} />
      <Actions onDone={onDone} save={save} label="Send goods" />
    </div>
  );
}

function ReceiveForm({ v, onDone }: { v: JobView; onDone: () => void }) {
  const run = useRun();
  const { today } = useMe();
  const there = useQuery(
    (r) => {
      const loc = r.by("locations", "unit", v.job.unitId).find((l) => l.kind === "party" && l.partyId === v.job.partyId);
      // What this order sent of each lot, less what its receipts used: another order may share the lot.
      const mine = new Map<string, number>();
      const add = (k: string, q: number) => mine.set(k, (mine.get(k) ?? 0) + q);
      for (const m of v.moves) {
        if (m.kind === "send") add(`${m.itemId}|${m.lotId}`, m.qty);
        if (m.kind === "receive" && m.productionId) for (const x of r.get("productions", m.productionId)?.inputs ?? []) add(`${x.itemId}|${x.lotId}`, -x.qty);
      }
      const sent = v.moves.filter((m) => m.kind === "send");
      return sent
        .filter((m, i) => sent.findIndex((s) => s.lotId === m.lotId && s.itemId === m.itemId) === i)
        .map((m) => ({ itemId: m.itemId, lotId: m.lotId, item: r.get("items", m.itemId), lot: r.get("lots", m.lotId)?.code ?? "", qty: Math.min(mine.get(`${m.itemId}|${m.lotId}`) ?? 0, loc ? balanceAt(r, { itemId: m.itemId, lotId: m.lotId, locationId: loc.id }) : 0) }))
        .filter((x) => x.qty > 0);
    },
    [v.moves, v.job],
  );
  const form = useForm({ date: today, used: there.map((t) => t.qty as number | undefined), lot: "", qty: undefined as number | undefined, kg: undefined as number | undefined, pieces: undefined as number | undefined, partyRef: "", note: "" });
  const kgIn = form.v.used.reduce<number>((a, q) => a + (q ?? 0), 0);
  const allowed = mulDiv(kgIn, v.job.lossBp, 10_000);
  const loss = Math.max(0, kgIn - (form.v.kg ?? 0));
  const g = v.get ? metreGrams(v.get) : 0;
  const save = () => {
    const res = run(
      receiveJob,
      { jobId: v.job.id, date: form.v.date, used: there.map((t, n) => ({ itemId: t.itemId, lotId: t.lotId, qty: form.v.used[n] ?? 0 })).filter((u) => u.qty > 0), lot: form.v.lot, qty: form.v.qty ?? 0, kg: form.v.kg ?? 0, pieces: form.v.pieces ?? 0, partyRef: form.v.partyRef, note: form.v.note },
      "Goods received back.",
    );
    if (res.ok) onDone();
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <div className="space-y-4" onKeyDown={formKeys(save)}>
      <section aria-label="What they used">
        <h4 className="mb-1.5 text-[14px] font-medium">What they used</h4>
        <div className="grid grid-cols-2 gap-3">
          {there.map((t, n) => (
            <FNum key={t.lotId + t.itemId} label={`${t.item?.name}, lot ${t.lot}`} hint={`${fmtQu(t.qty, t.item?.uom)} there`} unit={t.item?.uom} dp={3} scale={1000} value={form.v.used[n]} onChange={(q) => form.set({ used: form.v.used.map((u, i) => (i === n ? q : u)) })} />
          ))}
        </div>
      </section>
      <div className="grid grid-cols-2 gap-3">
        <FDate label="Date" required max={today} {...form.f("date")} />
        <FText label="Their challan" {...form.f("partyRef")} />
        <FText label="Lot for what came back" required {...form.f("lot")} />
        <FNum label="Pieces" required dp={0} unit={v.get?.kind === "grey" ? "rolls" : "pieces"} {...form.f("pieces")} />
        <FNum label="Came back" required unit={v.get?.uom} dp={3} scale={1000} {...form.f("qty")} onChange={(qty) => form.set({ qty, kg: g > 0 && qty ? Math.round((qty * g) / 1000) : form.v.kg })} />
        <FNum label="Weighing" required unit="kg" dp={3} scale={1000} hint={g ? `About ${Math.round(g)} g a metre` : undefined} {...form.f("kg")} />
      </div>
      <p className="rounded-xl bg-well px-3.5 py-2.5 text-[13.5px]">
        Used {fmtQu(kgIn, "kg")}, loss {fmtQu(loss, "kg")} ({kgIn ? fmtPct(Math.round((loss * 10_000) / kgIn), 1) : "0%"}). Allowed {fmtQu(allowed, "kg")}
        {loss > allowed ? `: ${fmtQu(loss - allowed, "kg")} short, charged to the job worker at our cost.` : ", within the allowance."} Charges {fmtMoney(mulDiv(form.v.qty ?? 0, v.job.rate, 1000))}.
      </p>
      <FormError message={form.errors[""]} />
      <Actions onDone={onDone} save={save} label="Receive" />
    </div>
  );
}

function TakeForm({ v, onDone }: { v: JobView; onDone: () => void }) {
  const run = useRun();
  const { today } = useMe();
  const form = useForm({ date: today, lot: "", qty: undefined as number | undefined, pieces: undefined as number | undefined, partyRef: "", vehicle: "", note: "" });
  const save = () => {
    const res = run(takeIn, { jobId: v.job.id, date: form.v.date, lot: form.v.lot, qty: form.v.qty ?? 0, pieces: form.v.pieces ?? 0, partyRef: form.v.partyRef, vehicle: form.v.vehicle, note: form.v.note }, "Party's goods taken in.");
    if (res.ok) onDone();
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <div className="space-y-4" onKeyDown={formKeys(save)}>
      <p className="text-[13.5px] text-muted">{v.send?.name} from {v.party?.name}. Counted in our stock under their name, with no value: it is not ours.</p>
      <div className="grid grid-cols-2 gap-3">
        <FDate label="Date" required max={today} {...form.f("date")} />
        <FText label="Their challan" {...form.f("partyRef")} />
        <FText label="Their lot" required {...form.f("lot")} />
        <FNum label="Quantity" required unit={v.send?.uom} dp={3} scale={1000} {...form.f("qty")} />
        <FNum label="Bags or pieces" required dp={0} {...form.f("pieces")} />
        <FText label="Vehicle" {...form.f("vehicle")} />
      </div>
      <FormError message={form.errors[""]} />
      <Actions onDone={onDone} save={save} label="Take in" />
    </div>
  );
}

function WorkForm({ v, onDone }: { v: JobView; onDone: () => void }) {
  const run = useRun();
  const { today } = useMe();
  const x = useQuery(
    (r) => {
      const item = r.get("items", v.job.sendItemId);
      const unit = r.get("units", v.job.unitId);
      const lots = r
        .all("stockBals")
        .filter((b) => b.ownerId === v.job.partyId && b.itemId === v.job.sendItemId && b.qty > 0 && r.get("locations", b.locationId)?.unitId === v.job.unitId)
        .map((b) => ({ value: b.lotId, label: r.get("lots", b.lotId)?.code ?? "", note: `${fmtQu(b.qty, item?.uom)} here`, qty: b.qty }));
      return { lots, shifts: unit?.shifts ?? ["A"] };
    },
    [v.job],
  );
  const form = useForm({ date: today, shift: x.shifts[0] ?? "A", lotId: x.lots[0]?.value ?? "", used: undefined as number | undefined, lot: "", qty: undefined as number | undefined, pieces: undefined as number | undefined, note: "" });
  const allowed = mulDiv(form.v.used ?? 0, v.job.lossBp, 10_000);
  const loss = Math.max(0, (form.v.used ?? 0) - (form.v.qty ?? 0));
  const save = () => {
    const res = run(workJob, { jobId: v.job.id, date: form.v.date, shift: form.v.shift, used: [{ lotId: form.v.lotId, qty: form.v.used ?? 0 }], lot: form.v.lot, qty: form.v.qty ?? 0, kg: form.v.qty ?? 0, pieces: form.v.pieces ?? 0, note: form.v.note }, "Work recorded.");
    if (res.ok) onDone();
    else form.setErrors({ ...res.fields, used: res.fields["used.0.qty"] ?? res.fields.used ?? "", "": res.message });
  };
  return (
    <div className="space-y-4" onKeyDown={formKeys(save)}>
      <div className="grid grid-cols-2 gap-3">
        <FDate label="Date" required max={today} {...form.f("date")} />
        <FPick label="Shift" required options={x.shifts.map((s) => ({ value: s, label: `Shift ${s}` }))} {...form.f("shift")} />
        <FPick label="Their lot" required options={x.lots} {...form.f("lotId")} />
        <FNum label="Used" required unit={v.send?.uom} dp={3} scale={1000} {...form.f("used")} />
        <FText label="Lot made" required {...form.f("lot")} />
        <FNum label="Made" required unit={v.get?.uom} dp={3} scale={1000} {...form.f("qty")} />
        <FNum label="Rolls" required dp={0} {...form.f("pieces")} />
      </div>
      <p className="rounded-xl bg-well px-3.5 py-2.5 text-[13.5px]">
        Loss {fmtQu(loss, "kg")}, allowed {fmtQu(allowed, "kg")}. {loss > allowed ? `${fmtQu(loss - allowed, "kg")} short: we make it good on the bill.` : "Within the allowance."} The cloth stays theirs, with no value in our books.
      </p>
      <FormError message={form.errors[""]} />
      <Actions onDone={onDone} save={save} label="Record work" />
    </div>
  );
}

function ReturnForm({ v, onDone }: { v: JobView; onDone: () => void }) {
  const run = useRun();
  const { today } = useMe();
  const lots = useQuery(
    (r) =>
      r
        .all("stockBals")
        .filter((b) => b.ownerId === v.job.partyId && b.itemId === v.job.getItemId && b.qty > 0)
        .map((b) => ({ value: b.lotId, label: r.get("lots", b.lotId)?.code ?? "", note: `${fmtQu(b.qty, v.get?.uom)} here`, qty: b.qty })),
    [v.job],
  );
  const form = useForm({ date: today, lotId: lots[0]?.value ?? "", qty: lots[0]?.qty as number | undefined, vehicle: "", note: "" });
  const save = () => {
    const res = run(returnJob, { jobId: v.job.id, date: form.v.date, lotId: form.v.lotId, qty: form.v.qty ?? 0, pkgIds: [], vehicle: form.v.vehicle, note: form.v.note }, "Goods returned.");
    if (res.ok) onDone();
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <div className="space-y-4" onKeyDown={formKeys(save)}>
      <div className="grid grid-cols-2 gap-3">
        <FDate label="Date" required max={today} {...form.f("date")} />
        <FPick label="Lot" required options={lots} {...form.f("lotId")} onChange={(lotId) => form.set({ lotId, qty: lots.find((l) => l.value === lotId)?.qty })} />
        <FNum label="Quantity" required unit={v.get?.uom} dp={3} scale={1000} {...form.f("qty")} />
        <FText label="Vehicle" {...form.f("vehicle")} />
      </div>
      <FormError message={form.errors[""]} />
      <Actions onDone={onDone} save={save} label="Return goods" />
    </div>
  );
}

function BillForm({ v, onDone }: { v: JobView; onDone: () => void }) {
  const run = useRun();
  const { today } = useMe();
  const out = v.job.way === "out";
  const [picked, setPicked] = useState<string[]>(v.unbilled.map((m) => m.id));
  const chosen = v.unbilled.filter((m) => picked.includes(m.id));
  const charges = chosen.reduce((a, m) => a + mulDiv(m.qty, v.job.rate, 1000), 0);
  const shortValue = chosen.reduce((a, m) => a + m.shortValue, 0);
  const form = useForm({ date: today, recovery: shortValue as number | undefined, partyRef: "" });
  const save = () => {
    const res = run(billJob, { jobId: v.job.id, date: form.v.date, moveIds: picked, recovery: form.v.recovery ?? 0, partyRef: form.v.partyRef }, "Bill booked.");
    if (res.ok) onDone();
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <div className="space-y-4" onKeyDown={formKeys(save)}>
      <fieldset>
        <legend className="mb-1.5 text-[14px] font-medium">{out ? "Receipts on their bill" : "Returns on our bill"}</legend>
        <ul className="space-y-1.5">
          {v.unbilled.map((m) => (
            <li key={m.id}>
              <label className="flex items-center gap-2.5 text-[13.5px]">
                <input type="checkbox" className="size-4 accent-[var(--deep)]" checked={picked.includes(m.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, m.id] : picked.filter((p) => p !== m.id))} />
                <span>
                  {m.number}, {fmtDayShort(m.date)}, {fmtQu(m.qty, v.get?.uom)}
                  {m.shortKg ? `, ${fmtQu(m.shortKg, "kg")} short` : ""}
                </span>
              </label>
            </li>
          ))}
        </ul>
      </fieldset>
      <div className="grid grid-cols-2 gap-3">
        <FDate label="Bill date" required max={today} {...form.f("date")} />
        {out && <FText label="Their bill number" required {...form.f("partyRef")} />}
        <FNum label="Shortage recovered" unit="₹" dp={2} scale={100} hint={out ? `${fmtMoney(shortValue)} at our cost` : "Their goods lost beyond the allowance, at their price"} {...form.f("recovery")} />
      </div>
      <p className="rounded-xl bg-well px-3.5 py-2.5 text-[13.5px]">
        Charges {fmtMoney(charges)} at {fmtMoney(v.job.rate)} {perUnit(v.get?.uom)}, less {fmtMoney(form.v.recovery ?? 0)} recovered: {fmtMoney(charges - (form.v.recovery ?? 0))} {out ? "owed to the job worker" : "owed to us"}. Tax on job work charges is added with the GST registers in the next milestone.
      </p>
      <FormError message={form.errors[""]} />
      <Actions onDone={onDone} save={save} label={out ? "Book bill" : "Raise bill"} />
    </div>
  );
}

function NewJob({ onDone }: { onDone: (id: string) => void }) {
  const run = useRun();
  const { today, tenant, user } = useMe();
  const form = useForm({ way: "out" as "out" | "in", unitId: "", partyId: "", process: "", sendItemId: "", getItemId: "", qty: undefined as number | undefined, rate: undefined as number | undefined, lossBp: 300 as number | undefined, dueOn: addDays(today, 21), orderId: "", partyRef: "", note: "", date: today });
  const x = useQuery(
    (r) => ({
      units: r.all("units").filter((u) => u.tenantId === tenant.id && u.active && u.dept !== "office" && inScope(user, u.id)),
      parties: r.all("parties").filter((p) => p.tenantId === tenant.id && p.status === "approved" && (form.v.way === "out" ? p.kinds.includes("jobworker") : p.kinds.includes("jobworker") || p.kinds.includes("customer"))),
      items: r.all("items").filter((i) => i.tenantId === tenant.id && i.active && ["cotton", "yarn", "grey", "finished", "garment"].includes(i.kind)),
      orders: r.all("salesOrders").filter((o) => o.tenantId === tenant.id && o.status === "confirmed"),
    }),
    [tenant.id, user, form.v.way],
  );
  const opt = (i: Item) => ({ value: i.id, label: i.name, note: i.code });
  const get = x.items.find((i) => i.id === form.v.getItemId);
  const save = () => {
    const res = run(createJob, { ...form.v, qty: form.v.qty ?? 0, rate: form.v.rate ?? 0, lossBp: form.v.lossBp ?? 0 }, "Job order made.");
    if (res.ok) onDone(res.out.id);
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <div className="space-y-4" onKeyDown={formKeys(save)}>
      <Segmented label="Way" value={form.v.way} onChange={(way) => form.set({ way, partyId: "" })} options={[{ value: "out", label: "Give work out" }, { value: "in", label: "Take work in" }]} />
      <p className="text-[13.5px] text-muted">{form.v.way === "out" ? "Our goods go to a job worker and come back made; they stay in our books the whole time." : "A party's goods come in, are worked on here and go back; we bill only the work."}</p>
      <div className="grid grid-cols-2 gap-3">
        <FDate label="Date" required max={today} {...form.f("date")} />
        <FPick label="Unit" required options={x.units.map((u) => ({ value: u.id, label: u.name }))} {...form.f("unitId")} />
        <FPick label={form.v.way === "out" ? "Job worker" : "Party"} required options={x.parties.map((p) => ({ value: p.id, label: p.name, note: p.city }))} {...form.f("partyId")} />
        <FText label="Process" required placeholder="Weaving, knitting, embroidery…" {...form.f("process")} />
        <FPick label="Goes" required options={x.items.map(opt)} {...form.f("sendItemId")} />
        <FPick label="Comes back" required options={x.items.map(opt)} {...form.f("getItemId")} />
        <FNum label="Quantity planned" required unit={x.items.find((i) => i.id === form.v.sendItemId)?.uom} dp={3} scale={1000} {...form.f("qty")} />
        <FNum label="Rate" required unit={`₹ ${perUnit(get?.uom)}`} dp={2} scale={100} {...form.f("rate")} />
        <FNum label="Loss allowed" required unit="%" dp={2} scale={100} {...form.f("lossBp")} />
        <FDate label="Due back" required min={form.v.date} {...form.f("dueOn")} />
        {form.v.way === "out" && <FPick label="For order" clearable placeholder="Stock" options={x.orders.map((o) => ({ value: o.id, label: o.number, note: o.buyerPo }))} {...form.f("orderId")} />}
        <FText label="Their reference" {...form.f("partyRef")} />
      </div>
      <FText label="Note" {...form.f("note")} />
      <FormError message={form.errors[""]} />
      <div className="flex justify-end">
        <Button variant="dark" onClick={save}>
          Make job order
        </Button>
      </div>
    </div>
  );
}

