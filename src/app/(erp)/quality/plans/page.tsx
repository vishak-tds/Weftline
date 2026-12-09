"use client";

import { useState } from "react";
import Link from "next/link";
import { Plus, Trash2 } from "lucide-react";
import { addDays, fmtDayShort } from "@/engine/dates";
import { fmtPct, ratioBp } from "@/engine/num";
import { DEPTS, DEPT_INFO } from "@/config/modules";
import { ITEM_KIND_NAME } from "@/domain/inventory/queries";
import { saveQcPlan } from "@/domain/quality/commands";
import { STAGE_NAME, limitText } from "@/domain/quality/queries";
import type { QcPlan } from "@/domain/schema";
import { Button, Drawer, Pill, Round, Toggle } from "@/ui/kit";
import { FArea, FSelect, FText, useForm } from "@/ui/fields";
import { NumInput } from "@/ui/form";
import { List, type Column } from "@/ui/list";
import { Figure } from "@/ui/make";
import { AreaPage } from "@/ui/page";
import { Facts, FormError, History, Lines, useParam } from "@/ui/parts";
import { useCan, useMe, useQuery, useRun } from "@/ui/provider";

type Check = QcPlan["checks"][number];
const stages = (Object.keys(STAGE_NAME) as QcPlan["stage"][]).map((s) => ({ value: s, label: STAGE_NAME[s] }));

export default function PlansPage() {
  return (
    <AreaPage area="quality" title="Quality plans" sub="What is checked, how, how often and the limits, for each stage and kind of goods. Checks are recorded against a plan." access={{ module: "quality" }}>
      <Plans />
    </AreaPage>
  );
}

interface Row {
  x: QcPlan;
  done: number;
  passed: number;
  last: string;
}
function Plans() {
  const can = useCan();
  const { tenant, today } = useMe();
  const [id, setId] = useParam("id");
  const [adding, setAdding] = useParam("new");
  const rows = useQuery(
    (r) => {
      const from = addDays(today, -30);
      const checks = r.all("qcChecks").filter((c) => c.tenantId === tenant.id);
      return r
        .all("qcPlans")
        .filter((p) => p.tenantId === tenant.id)
        .sort((a, b) => (a.code < b.code ? -1 : 1))
        .map((x): Row => {
          const mine = checks.filter((c) => c.planId === x.id);
          const recent = mine.filter((c) => c.date >= from);
          return { x, done: recent.length, passed: recent.filter((c) => c.result === "pass").length, last: mine.reduce((a, c) => (c.date > a ? c.date : a), "") };
        });
    },
    [tenant.id, today],
  );
  const columns: Column<Row>[] = [
    { key: "code", label: "Code", value: (x) => x.x.code },
    { key: "name", label: "Plan", value: (x) => x.x.name },
    { key: "stage", label: "Stage", value: (x) => STAGE_NAME[x.x.stage] },
    { key: "for", label: "For", value: (x) => [x.x.dept ? DEPT_INFO[x.x.dept].name : "", x.x.itemKind ? ITEM_KIND_NAME[x.x.itemKind] : ""].filter(Boolean).join(", ") || "Any", wideOnly: true },
    { key: "checks", label: "Checks", right: true, value: (x) => x.x.checks.length },
    { key: "done", label: "Used, 30 days", right: true, value: (x) => x.done, roomy: true },
    { key: "active", label: "In use", value: (x) => (x.x.active ? "Yes" : "No"), cell: (x) => (x.x.active ? "Yes" : <Pill>Retired</Pill>) },
  ];
  const open = rows.find((x) => x.x.id === id);
  return (
    <>
      <List
        rows={rows}
        columns={columns}
        rowKey={(x) => x.x.id}
        rowLabel={(x) => x.x.name}
        onOpen={(x) => setId(x.x.id)}
        searchHint="Search plans"
        filters={[
          { key: "stage", label: "Stage", options: stages, test: (x, v) => x.x.stage === v },
          { key: "active", label: "In use", options: [{ value: "yes", label: "In use" }, { value: "no", label: "Retired" }], test: (x, v) => x.x.active === (v === "yes") },
        ]}
        exportName={can("quality", "export") ? "quality-plans" : undefined}
        actions={
          can("quality", "edit") && (
            <Button variant="dark" onClick={() => setAdding("1")}>
              <Plus size={16} aria-hidden /> New plan
            </Button>
          )
        }
      />
      <Drawer open={!!open} onClose={() => setId("")} width={760} title={open ? `${open.x.code} · ${open.x.name}` : ""} sub={open ? STAGE_NAME[open.x.stage] : undefined}>
        {open && <One row={open} />}
      </Drawer>
      <Drawer open={adding === "1" && can("quality", "edit")} onClose={() => setAdding("")} width={820} title="New quality plan">
        {adding === "1" && <PlanForm onDone={(i) => (setAdding(""), setId(i))} />}
      </Drawer>
    </>
  );
}

function One({ row }: { row: Row }) {
  const can = useCan();
  const x = row.x;
  const [editing, setEditing] = useState(false);
  if (editing) return <PlanForm plan={x} onDone={() => setEditing(false)} onCancel={() => setEditing(false)} />;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        {x.active ? <Pill tone="good">In use</Pill> : <Pill>Retired</Pill>}
        <span className="flex-1" />
        <Link className="text-[13.5px] underline underline-offset-2" href="/quality/checks?new=1">
          Record a check
        </Link>
        {can("quality", "edit") && (
          <Button small onClick={() => setEditing(true)}>
            Change
          </Button>
        )}
      </div>
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
        <Figure label="Checks in the plan" value={x.checks.length} />
        <Figure label="Used, 30 days" value={row.done} note={row.last ? `Last ${fmtDayShort(row.last)}` : "Never used"} />
        <Figure label="Passed, 30 days" value={row.done ? fmtPct(ratioBp(row.passed, row.done), 0) : "–"} />
      </div>
      <Facts
        cols={2}
        rows={[
          ["Stage", STAGE_NAME[x.stage]],
          ["Department", x.dept ? DEPT_INFO[x.dept].name : "Any"],
          ["Goods", x.itemKind ? ITEM_KIND_NAME[x.itemKind] : "Any"],
          ["About", x.about || "–"],
        ]}
      />
      <Lines label="Checks" head={["Check", "Limits", "How often"]} rows={x.checks.map((c, n) => ({ key: `${n}`, note: c.method || undefined, cells: [c.name, limitText(c), c.every || "–"] }))} />
      <History id={x.id} />
    </div>
  );
}

const blank = (): Check => ({ name: "", method: "", unit: "", every: "" });

function PlanForm({ plan, onDone, onCancel }: { plan?: QcPlan; onDone: (id: string) => void; onCancel?: () => void }) {
  const run = useRun();
  const form = useForm({ code: plan?.code ?? "", name: plan?.name ?? "", stage: plan?.stage ?? ("incoming" as QcPlan["stage"]), dept: (plan?.dept ?? "") as string, itemKind: (plan?.itemKind ?? "") as string, about: plan?.about ?? "", active: plan?.active ?? true });
  const [checks, setChecks] = useState<Check[]>(plan?.checks.length ? plan.checks : [blank()]);
  const { v, errors } = form;
  const put = (n: number, patch: Partial<Check>) => setChecks((cs) => cs.map((c, k) => (k === n ? { ...c, ...patch } : c)));
  const save = () => {
    const res = run(saveQcPlan, { id: plan?.id ?? "", ...v, checks: checks.map((c) => ({ ...c, min: c.min ?? undefined, max: c.max ?? undefined })) }, "Plan saved.");
    if (res.ok) onDone(res.out.id);
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <form noValidate onSubmit={(e) => (e.preventDefault(), save())} className="space-y-5">
      <FormError message={errors[""]} />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-[160px_1fr]">
        <FText label="Code" required {...form.f("code")} />
        <FText label="Name" required {...form.f("name")} />
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <FSelect label="Stage" required options={stages} value={v.stage} onChange={(s) => form.set({ stage: s as QcPlan["stage"] })} />
        <FSelect label="Department" options={[{ value: "", label: "Any" }, ...DEPTS.map((d) => ({ value: d, label: DEPT_INFO[d].name }))]} {...form.f("dept")} />
        <FSelect label="Goods" options={[{ value: "", label: "Any" }, ...Object.entries(ITEM_KIND_NAME).map(([value, label]) => ({ value, label }))]} {...form.f("itemKind")} />
      </div>
      <FArea label="About" {...form.f("about")} />
      <fieldset>
        <legend className="mb-1.5 text-[13px] font-medium">Checks</legend>
        {errors.checks && (
          <p role="alert" className="mb-2 text-[13px] text-bad-ink">
            {errors.checks}
          </p>
        )}
        <div className="space-y-3">
          {checks.map((c, n) => (
            <div key={n} className="grid grid-cols-2 gap-2 rounded-[16px] border border-line p-3 sm:grid-cols-[1.4fr_1fr_80px_100px_100px_1fr_auto]">
              <label className="col-span-2 sm:col-span-1">
                <span className="mb-1 block text-[12px] text-muted">Check</span>
                <input className="input" value={c.name} aria-invalid={errors[`checks.${n}.name`] ? true : undefined} onChange={(e) => put(n, { name: e.target.value })} />
              </label>
              <label className="col-span-2 sm:col-span-1">
                <span className="mb-1 block text-[12px] text-muted">Method</span>
                <input className="input" value={c.method} onChange={(e) => put(n, { method: e.target.value })} />
              </label>
              <label>
                <span className="mb-1 block text-[12px] text-muted">Unit</span>
                <input className="input" value={c.unit} onChange={(e) => put(n, { unit: e.target.value })} />
              </label>
              <label>
                <span className="mb-1 block text-[12px] text-muted">Lowest</span>
                <NumInput scale={100} dp={2} value={c.min} aria-invalid={errors[`checks.${n}.min`] ? true : undefined} onChange={(min) => put(n, { min })} />
              </label>
              <label>
                <span className="mb-1 block text-[12px] text-muted">Highest</span>
                <NumInput scale={100} dp={2} value={c.max} onChange={(max) => put(n, { max })} />
              </label>
              <label>
                <span className="mb-1 block text-[12px] text-muted">How often</span>
                <input className="input" value={c.every} placeholder="Every lot" onChange={(e) => put(n, { every: e.target.value })} />
              </label>
              <span className="flex items-end justify-end">
                <Round label={`Remove check ${n + 1}`} disabled={checks.length === 1} onClick={() => setChecks((cs) => cs.filter((_, k) => k !== n))}>
                  <Trash2 size={16} aria-hidden />
                </Round>
              </span>
              {(errors[`checks.${n}.name`] || errors[`checks.${n}.min`]) && <p className="col-span-full text-[13px] text-bad-ink">{errors[`checks.${n}.name`] || errors[`checks.${n}.min`]}</p>}
            </div>
          ))}
        </div>
        <Button small className="mt-3" onClick={() => setChecks((cs) => [...cs, blank()])}>
          <Plus size={15} aria-hidden /> Add a check
        </Button>
      </fieldset>
      <Toggle label="In use" checked={v.active} onChange={(active) => form.set({ active })} />
      <div className="flex justify-end gap-2">
        {onCancel && (
          <Button type="button" onClick={onCancel}>
            Cancel
          </Button>
        )}
        <Button variant="dark" type="submit">
          Save plan
        </Button>
      </div>
    </form>
  );
}
