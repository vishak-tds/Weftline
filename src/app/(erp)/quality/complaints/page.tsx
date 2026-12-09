"use client";

import { useState } from "react";
import Link from "next/link";
import { Plus } from "lucide-react";
import { diffDays, fmtDay, fmtDayShort } from "@/engine/dates";
import { fmtInt } from "@/engine/num";
import { fmtCur } from "@/domain/money";
import { answerComplaint, closeComplaint, linkComplaint, logComplaint } from "@/domain/quality/commands";
import { COMPLAINT_KIND, complaintsOf } from "@/domain/quality/queries";
import type { Complaint } from "@/domain/schema";
import { Button, ButtonLink, Drawer } from "@/ui/kit";
import { FArea, FDate, FNum, FPick, FSelect, FText, useForm } from "@/ui/fields";
import { formKeys } from "@/ui/form";
import { List, type Column } from "@/ui/list";
import { Figure } from "@/ui/make";
import { useOptions } from "@/ui/options";
import { AreaPage } from "@/ui/page";
import { Facts, FormError, History, Steps, useParam, type Step } from "@/ui/parts";
import { useCan, useMe, useQuery, useRun } from "@/ui/provider";
import { Status, statusOptions, statusText } from "@/ui/status";

const FLOW: Complaint["status"][] = ["open", "investigating", "answered", "closed"];
const kinds = Object.entries(COMPLAINT_KIND).map(([value, label]) => ({ value, label }));

export default function ComplaintsPage() {
  return (
    <AreaPage area="quality" title="Buyer complaints" sub="What the buyer reported, the report that looks for the cause, the answer sent, and what was settled." access={{ module: "quality" }}>
      <Complaints />
    </AreaPage>
  );
}

interface Row {
  x: Complaint;
  party: string;
  order: string;
  item: string;
  ncr: string;
}
function Complaints() {
  const can = useCan();
  const { tenant } = useMe();
  const [id, setId] = useParam("id");
  const [adding, setAdding] = useParam("new");
  const rows = useQuery(
    (r) =>
      complaintsOf(r, tenant.id).map(
        (x): Row => ({ x, party: r.get("parties", x.partyId)?.name ?? "", order: x.orderId ? (r.get("salesOrders", x.orderId)?.buyerPo ?? "") : "", item: x.itemId ? (r.get("items", x.itemId)?.name ?? "") : "", ncr: x.ncrId ? (r.get("ncrs", x.ncrId)?.number ?? "") : "" }),
      ),
    [tenant.id],
  );
  const columns: Column<Row>[] = [
    { key: "number", label: "Complaint", value: (x) => x.x.number },
    { key: "date", label: "Date", value: (x) => x.x.date, cell: (x) => fmtDayShort(x.x.date) },
    { key: "party", label: "Buyer", value: (x) => x.party },
    { key: "kind", label: "About", value: (x) => COMPLAINT_KIND[x.x.category], roomy: true },
    { key: "what", label: "What", value: (x) => x.x.what, wideOnly: true },
    { key: "claim", label: "Claim", right: true, value: (x) => x.x.claim, cell: (x) => (x.x.claim ? fmtCur(x.x.claim, x.x.currency) : "–") },
    { key: "status", label: "Status", value: (x) => statusText("complaint", x.x.status), cell: (x) => <Status of="complaint" value={x.x.status} /> },
  ];
  const open = rows.find((x) => x.x.id === id);
  return (
    <>
      <List
        rows={rows}
        columns={columns}
        rowKey={(x) => x.x.id}
        rowLabel={(x) => x.x.number}
        onOpen={(x) => setId(x.x.id)}
        searchHint="Search complaints"
        filters={[
          { key: "status", label: "Status", options: statusOptions("complaint"), test: (x, v) => x.x.status === v },
          { key: "kind", label: "About", options: kinds, test: (x, v) => x.x.category === v },
          { key: "severity", label: "Severity", options: statusOptions("severity"), test: (x, v) => x.x.severity === v },
        ]}
        exportName={can("quality", "export") ? "complaints" : undefined}
        actions={
          can("quality", "create") && (
            <Button variant="dark" onClick={() => setAdding("1")}>
              <Plus size={16} aria-hidden /> Log a complaint
            </Button>
          )
        }
      />
      <Drawer open={!!open} onClose={() => setId("")} width={720} title={open ? `Complaint ${open.x.number}` : ""} sub={open ? `${open.party}: ${open.x.what}` : undefined}>
        {open && <One row={open} />}
      </Drawer>
      <Drawer open={adding === "1" && can("quality", "create")} onClose={() => setAdding("")} width={680} title="Log a complaint">
        {adding === "1" && <LogForm onDone={(i) => (setAdding(""), setId(i))} />}
      </Drawer>
    </>
  );
}

function One({ row }: { row: Row }) {
  const can = useCan();
  const { today } = useMe();
  const x = row.x;
  const [doing, setDoing] = useState<"" | "link" | "answer" | "close">("");
  const at = FLOW.indexOf(x.status);
  const steps: Step[] = FLOW.map((s, n) => ({ label: statusText("complaint", s), state: n < at || x.status === "closed" ? "done" : n === at ? "now" : "todo", note: s === "open" ? fmtDayShort(x.date) : s === "closed" && x.closedOn ? fmtDayShort(x.closedOn) : undefined }));
  const live = x.status === "open" || x.status === "investigating";
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <Status of="complaint" value={x.status} />
        <Status of="severity" value={x.severity} />
        <span className="flex-1" />
        {live && !x.ncrId && can("quality", "create") && (
          <ButtonLink small href="/quality/ncr?new=1">
            Raise a report
          </ButtonLink>
        )}
        {live && can("quality", "edit") && (
          <Button small onClick={() => setDoing("link")}>
            Link a report
          </Button>
        )}
        {x.status !== "closed" && can("quality", "edit") && (
          <Button small variant={x.status === "answered" ? "line" : "dark"} onClick={() => setDoing("answer")}>
            {x.status === "answered" ? "Change the answer" : "Answer the buyer"}
          </Button>
        )}
        {x.status === "answered" && can("quality", "approve") && (
          <Button small variant="dark" onClick={() => setDoing("close")}>
            Close
          </Button>
        )}
      </div>
      <Steps steps={steps} />
      {doing === "link" && <LinkForm x={x} onDone={() => setDoing("")} />}
      {doing === "answer" && <AnswerForm x={x} onDone={() => setDoing("")} />}
      {doing === "close" && <CloseForm x={x} onDone={() => setDoing("")} />}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <Figure label="About" value={COMPLAINT_KIND[x.category]} />
        <Figure label="Pieces" value={x.qty ? fmtInt(x.qty) : "–"} />
        <Figure label="Claimed" value={x.claim ? fmtCur(x.claim, x.currency) : "–"} note={x.status === "closed" ? `Settled ${fmtCur(x.settled, x.currency)}` : undefined} />
        <Figure label="Open for" value={diffDays(x.closedOn || today, x.date)} unit={diffDays(x.closedOn || today, x.date) === 1 ? "day" : "days"} />
      </div>
      <Facts
        cols={2}
        rows={[
          ["Buyer", row.party],
          ["Received", fmtDay(x.date)],
          ["Order", row.order ? <Link key="o" className="underline underline-offset-2" href={`/orders/book/${x.orderId}`}>{row.order}</Link> : "–"],
          ["Item", row.item || "–"],
          ["What they say", x.what],
          ["Report", row.ncr ? <Link key="n" className="underline underline-offset-2" href={`/quality/ncr?id=${x.ncrId}`}>{row.ncr}</Link> : "None yet"],
          ["Our answer", x.answer || "Not answered yet"],
        ]}
      />
      <History id={x.id} />
    </div>
  );
}

function useNcrOptions() {
  const { tenant } = useMe();
  return useQuery((r) => r.all("ncrs").filter((n) => n.tenantId === tenant.id).map((n) => ({ value: n.id, label: `${n.number} · ${n.what}`, note: n.status === "closed" ? "Closed" : fmtDayShort(n.date) })), [tenant.id]);
}

function LinkForm({ x, onDone }: { x: Complaint; onDone: () => void }) {
  const run = useRun();
  const ncrs = useNcrOptions();
  const form = useForm({ ncrId: x.ncrId });
  const save = () => {
    const res = run(linkComplaint, { id: x.id, ncrId: form.v.ncrId }, "Report linked.");
    if (res.ok) onDone();
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <form noValidate onSubmit={(e) => (e.preventDefault(), save())} onKeyDown={formKeys(save)} className="space-y-4 rounded-[20px] border border-line p-4" aria-label="Link a report">
      <FPick label="Report that looks for the cause" required options={ncrs} {...form.f("ncrId")} />
      <FormError message={form.errors[""]} />
      <div className="flex justify-end gap-2">
        <Button small type="button" onClick={onDone}>
          Not now
        </Button>
        <Button small variant="dark" type="submit">
          Link
        </Button>
      </div>
    </form>
  );
}

function AnswerForm({ x, onDone }: { x: Complaint; onDone: () => void }) {
  const run = useRun();
  const ncrs = useNcrOptions();
  const form = useForm({ ncrId: x.ncrId, answer: x.answer });
  const save = () => {
    const res = run(answerComplaint, { id: x.id, ...form.v }, "Answer saved.");
    if (res.ok) onDone();
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <form noValidate onSubmit={(e) => (e.preventDefault(), save())} className="space-y-4 rounded-[20px] border border-line p-4" aria-label="Answer the buyer">
      <FPick label="Report" clearable placeholder="None" options={ncrs} {...form.f("ncrId")} />
      <FArea label="Answer to the buyer" required rows={4} hint="What was found and what has changed. Sending it is done outside this system." {...form.f("answer")} />
      <FormError message={form.errors[""]} />
      <div className="flex justify-end gap-2">
        <Button small type="button" onClick={onDone}>
          Not now
        </Button>
        <Button small variant="dark" type="submit">
          Save answer
        </Button>
      </div>
    </form>
  );
}

function CloseForm({ x, onDone }: { x: Complaint; onDone: () => void }) {
  const run = useRun();
  const { today } = useMe();
  const form = useForm({ date: today, settled: x.claim as number | undefined });
  const save = () => {
    const res = run(closeComplaint, { id: x.id, date: form.v.date, settled: form.v.settled ?? 0 }, "Complaint closed.");
    if (res.ok) onDone();
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <form noValidate onSubmit={(e) => (e.preventDefault(), save())} onKeyDown={formKeys(save)} className="space-y-4 rounded-[20px] border border-line p-4" aria-label="Close the complaint">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FDate label="Closed on" required min={x.date} max={today} {...form.f("date")} />
        <FNum label="Settled" required scale={100} dp={2} unit={x.currency} hint={x.claim ? `Claimed ${fmtCur(x.claim, x.currency)}. Enter 0 if nothing was paid.` : "Nothing was claimed."} {...form.f("settled")} />
      </div>
      <FormError message={form.errors[""]} />
      <div className="flex justify-end gap-2">
        <Button small type="button" onClick={onDone}>
          Not now
        </Button>
        <Button small variant="dark" type="submit">
          Close complaint
        </Button>
      </div>
    </form>
  );
}

function LogForm({ onDone }: { onDone: (id: string) => void }) {
  const run = useRun();
  const { today, tenant } = useMe();
  const o = useOptions();
  const form = useForm({ date: today, partyId: "", orderId: "", itemId: "", category: "shade" as Complaint["category"], what: "", qty: undefined as number | undefined, severity: "major" as Complaint["severity"], claim: undefined as number | undefined, currency: "INR" });
  const { v, errors } = form;
  const orders = useQuery(
    (r) =>
      r
        .all("salesOrders")
        .filter((s) => s.tenantId === tenant.id && s.partyId === v.partyId && s.status !== "draft")
        .sort((a, b) => (a.date < b.date ? 1 : -1))
        .map((s) => ({ value: s.id, label: `${s.number} · ${s.buyerPo}`, note: s.currency })),
    [tenant.id, v.partyId],
  );
  const lines = useQuery((r) => [...new Set(r.get("salesOrders", v.orderId)?.lines.map((l) => l.itemId) ?? [])].map((i) => ({ value: i, label: r.get("items", i)?.name ?? "", note: r.get("items", i)?.code })), [v.orderId]);
  const save = () => {
    const res = run(logComplaint, { ...v, qty: v.qty ?? 0, claim: v.claim ?? 0 }, "Complaint logged.");
    if (res.ok) onDone(res.out.id);
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <form noValidate onSubmit={(e) => (e.preventDefault(), save())} className="space-y-5">
      <FormError message={errors[""]} />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-[1fr_180px]">
        <FPick label="Buyer" required options={o.parties("customer")} value={v.partyId} error={errors.partyId} onChange={(p) => form.set({ partyId: p, orderId: "", itemId: "" })} />
        <FDate label="Received" required max={today} {...form.f("date")} />
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FPick
          label="Order"
          clearable
          disabled={!v.partyId}
          placeholder={v.partyId && orders.length === 0 ? "No order from this buyer" : "Choose"}
          options={orders}
          value={v.orderId}
          error={errors.orderId}
          onChange={(id) => form.set({ orderId: id, itemId: "", currency: orders.find((x) => x.value === id)?.note ?? v.currency })}
        />
        <FPick label="Item" clearable disabled={!v.orderId} options={lines} {...form.f("itemId")} />
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <FSelect label="About" required options={kinds} value={v.category} onChange={(c) => form.set({ category: c as Complaint["category"] })} />
        <FSelect label="Severity" required options={statusOptions("severity")} value={v.severity} onChange={(s) => form.set({ severity: s as Complaint["severity"] })} />
        <FNum label="Pieces affected" scale={1} dp={0} unit="pcs" {...form.f("qty")} />
      </div>
      <FText label="What the buyer says" required {...form.f("what")} />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-[1fr_140px]">
        <FNum label="Claim" scale={100} dp={2} unit={v.currency} hint="Leave empty if no money is claimed." {...form.f("claim")} />
        <FSelect label="Currency" required options={o.currencies} value={v.currency} onChange={(c) => form.set({ currency: c })} />
      </div>
      <div className="flex justify-end">
        <Button variant="dark" type="submit">
          Log complaint
        </Button>
      </div>
    </form>
  );
}
