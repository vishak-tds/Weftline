"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { addDays, fmtDay, fmtDayShort } from "@/engine/dates";
import { NCR_FLOW, answerNcr, raiseNcr, startNcr, verifyNcr } from "@/domain/quality/commands";
import { NCR_SOURCE, ncrAge, ncrsOf, overdue } from "@/domain/quality/queries";
import type { Ncr } from "@/domain/schema";
import { Button, Drawer, Pill, Segmented } from "@/ui/kit";
import { FArea, FDate, FPick, FSelect, FText, useForm } from "@/ui/fields";
import { List, type Column } from "@/ui/list";
import { Figure } from "@/ui/make";
import { useOptions } from "@/ui/options";
import { AreaPage } from "@/ui/page";
import { Facts, FormError, History, Steps, useParam, type Step } from "@/ui/parts";
import { useCan, useMe, useQuery, useRun } from "@/ui/provider";
import { Status, statusOptions, statusText } from "@/ui/status";

const STEP_NAME: Record<Ncr["status"], string> = { open: "Raised", action: "Being put right", verify: "Checked by quality", closed: "Closed" };

export default function NcrPage() {
  return (
    <AreaPage area="quality" title="Non-conformance and action" sub="What went wrong, how much, what was done at once, the root cause, and what stops it happening again. Quality checks the action worked before a report closes." access={{ module: "quality" }}>
      <Ncrs />
    </AreaPage>
  );
}

interface Row {
  x: Ncr;
  owner: string;
  unit: string;
}
function Ncrs() {
  const can = useCan();
  const { tenant, today } = useMe();
  const [id, setId] = useParam("id");
  const [adding, setAdding] = useParam("new");
  const rows = useQuery((r) => ncrsOf(r, tenant.id).map((x): Row => ({ x, owner: r.get("users", x.ownerId)?.name ?? "", unit: r.get("units", x.unitId)?.name ?? "" })), [tenant.id]);
  const columns: Column<Row>[] = [
    { key: "number", label: "Report", value: (x) => x.x.number },
    { key: "what", label: "What", value: (x) => x.x.what },
    { key: "source", label: "From", value: (x) => NCR_SOURCE[x.x.source], roomy: true },
    { key: "owner", label: "Owner", value: (x) => x.owner, wideOnly: true },
    { key: "due", label: "Due", value: (x) => x.x.dueOn, cell: (x) => (overdue(x.x, today) ? <Pill tone="bad">{fmtDayShort(x.x.dueOn)}, late</Pill> : fmtDayShort(x.x.dueOn)) },
    { key: "status", label: "Status", value: (x) => statusText("ncr", x.x.status), cell: (x) => <Status of="ncr" value={x.x.status} /> },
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
        searchHint="Search reports"
        filters={[
          { key: "status", label: "Status", options: statusOptions("ncr"), test: (x, v) => x.x.status === v },
          { key: "severity", label: "Severity", options: statusOptions("severity"), test: (x, v) => x.x.severity === v },
          { key: "late", label: "Due", options: [{ value: "late", label: "Late" }], test: (x) => overdue(x.x, today) },
        ]}
        exportName={can("quality", "export") ? "non-conformance" : undefined}
        actions={
          can("quality", "create") && (
            <Button variant="dark" onClick={() => setAdding("1")}>
              <Plus size={16} aria-hidden /> Raise a report
            </Button>
          )
        }
      />
      <Drawer open={!!open} onClose={() => setId("")} width={760} title={open ? `Report ${open.x.number}` : ""} sub={open?.x.what}>
        {open && <One row={open} />}
      </Drawer>
      <Drawer open={adding === "1"} onClose={() => setAdding("")} width={720} title="Raise a report">
        {adding === "1" && <RaiseForm onDone={(i) => (setAdding(""), setId(i))} />}
      </Drawer>
    </>
  );
}

function One({ row }: { row: Row }) {
  const can = useCan();
  const run = useRun();
  const { today, user } = useMe();
  const x = row.x;
  const [doing, setDoing] = useState<"" | "answer" | "verify">("");
  const verifier = useQuery((r) => (x.verifiedBy ? (r.get("users", x.verifiedBy)?.name ?? "") : ""), [x.verifiedBy]);
  const at = NCR_FLOW.indexOf(x.status);
  const steps: Step[] = NCR_FLOW.map((s, n) => ({ label: STEP_NAME[s], state: n < at || x.status === "closed" ? "done" : n === at ? "now" : "todo", note: s === "open" ? fmtDayShort(x.date) : s === "closed" && x.closedOn ? fmtDayShort(x.closedOn) : undefined }));
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <Status of="ncr" value={x.status} />
        <Status of="severity" value={x.severity} />
        {overdue(x, today) && <Pill tone="bad">Past due {fmtDayShort(x.dueOn)}</Pill>}
        <span className="flex-1" />
        {x.status === "open" && can("quality", "edit") && (
          <Button small onClick={() => run(startNcr, { id: x.id }, "Work started.")}>
            Start work
          </Button>
        )}
        {(x.status === "open" || x.status === "action") && can("quality", "edit") && (
          <Button small variant="dark" onClick={() => setDoing("answer")}>
            Cause and action
          </Button>
        )}
        {x.status === "verify" && can("quality", "approve") && (
          <Button small variant="dark" disabled={x.ownerId === user.id} onClick={() => setDoing("verify")}>
            Check the action
          </Button>
        )}
      </div>
      <Steps steps={steps} />
      {doing === "answer" && <AnswerForm x={x} onDone={() => setDoing("")} />}
      {doing === "verify" && <VerifyForm x={x} onDone={() => setDoing("")} />}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <Figure label="Open for" value={ncrAge(x, today)} unit={ncrAge(x, today) === 1 ? "day" : "days"} note={x.closedOn ? `Closed ${fmtDayShort(x.closedOn)}` : `Due ${fmtDayShort(x.dueOn)}`} />
        <Figure label="From" value={NCR_SOURCE[x.source]} />
        <Figure label="How much" value={x.qty || "–"} />
        <Figure label="Owner" value={row.owner} />
      </div>
      <Facts
        cols={2}
        rows={[
          ["Unit", row.unit],
          ["Raised", fmtDay(x.date)],
          ["Held at once", x.containment || "–"],
          ["Root cause", x.cause || "Not found yet"],
          ["Put right", x.correction || "–"],
          ["Stops it again", x.corrective || "–"],
          ["Elsewhere too", x.preventive || "–"],
          ["Checked by", verifier || "–"],
        ]}
      />
      <History id={x.id} />
    </div>
  );
}

function AnswerForm({ x, onDone }: { x: Ncr; onDone: () => void }) {
  const run = useRun();
  const form = useForm({ containment: x.containment, cause: x.cause, correction: x.correction, corrective: x.corrective.split("\nNot effective")[0] ?? "", preventive: x.preventive });
  const save = () => {
    const res = run(answerNcr, { id: x.id, ...form.v }, "Sent to quality for checking.");
    if (res.ok) onDone();
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <section className="space-y-4 rounded-[20px] border border-line p-4" aria-label="Cause and action">
      <FArea label="Held at once" hint="What was stopped or set aside straight away" {...form.f("containment")} />
      <FArea label="Root cause" required hint="Ask why until the answer is something you can change" {...form.f("cause")} />
      <FArea label="Put right" required hint="What was done to the goods that went wrong" {...form.f("correction")} />
      <FArea label="Stops it happening again" required {...form.f("corrective")} />
      <FArea label="Elsewhere too" hint="Other machines, lines or styles where the same could happen" {...form.f("preventive")} />
      <FormError message={form.errors[""]} />
      <div className="flex justify-end gap-2">
        <Button small onClick={onDone}>
          Not now
        </Button>
        <Button small variant="dark" onClick={save}>
          Send for checking
        </Button>
      </div>
    </section>
  );
}

function VerifyForm({ x, onDone }: { x: Ncr; onDone: () => void }) {
  const run = useRun();
  const { today } = useMe();
  const [effective, setEffective] = useState<"yes" | "no">("yes");
  const form = useForm({ date: today, note: "" });
  const save = () => {
    const res = run(verifyNcr, { id: x.id, date: form.v.date, effective: effective === "yes", note: form.v.note }, effective === "yes" ? "Report closed." : "Sent back to the owner.");
    if (res.ok) onDone();
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <section className="space-y-4 rounded-[20px] border border-line p-4" aria-label="Check the action">
      <div>
        <span className="mb-1.5 block text-[13px] font-medium">Did the action work?</span>
        <Segmented label="Did the action work?" value={effective} onChange={setEffective} options={[{ value: "yes", label: "Yes, close it" }, { value: "no", label: "No, send it back" }]} />
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FDate label="Checked on" required max={today} {...form.f("date")} />
        <FText label={effective === "yes" ? "Note" : "What is still wrong"} required={effective === "no"} {...form.f("note")} />
      </div>
      <FormError message={form.errors[""]} />
      <div className="flex justify-end gap-2">
        <Button small onClick={onDone}>
          Not now
        </Button>
        <Button small variant="dark" onClick={save}>
          {effective === "yes" ? "Close report" : "Send back"}
        </Button>
      </div>
    </section>
  );
}

function RaiseForm({ onDone }: { onDone: (id: string) => void }) {
  const run = useRun();
  const { today, tenant } = useMe();
  const o = useOptions();
  const users = useQuery((r) => r.all("users").filter((u) => u.tenantId === tenant.id && u.active).map((u) => ({ value: u.id, label: u.name, note: u.title })), [tenant.id]);
  const form = useForm({ unitId: o.units[0]?.value ?? "", source: "inspection" as Ncr["source"], what: "", qty: "", severity: "major" as Ncr["severity"], containment: "", ownerId: "", dueOn: addDays(today, 7) });
  const { v } = form;
  const save = () => {
    const res = run(raiseNcr, { date: today, refId: "", ...v }, "Report raised.");
    if (res.ok) onDone(res.out.id);
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FPick label="Unit" required options={o.allUnits} {...form.f("unitId")} />
        <FSelect label="From" required options={Object.entries(NCR_SOURCE).map(([value, label]) => ({ value, label }))} value={v.source} onChange={(s) => form.set({ source: s as Ncr["source"] })} />
      </div>
      <FText label="What is wrong" required {...form.f("what")} />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FText label="How much" placeholder="For example 4 rolls, 380 m" {...form.f("qty")} />
        <FSelect label="Severity" required options={statusOptions("severity")} value={v.severity} onChange={(s) => form.set({ severity: s as Ncr["severity"] })} />
      </div>
      <FArea label="Held at once" {...form.f("containment")} />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FPick label="Owner" required options={users} {...form.f("ownerId")} />
        <FDate label="Due" required min={today} {...form.f("dueOn")} />
      </div>
      <FormError message={form.errors[""]} />
      <div className="flex justify-end">
        <Button variant="dark" onClick={save}>
          Raise report
        </Button>
      </div>
    </div>
  );
}
