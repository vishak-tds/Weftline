"use client";

import { Plus, Trash2 } from "lucide-react";
import { DEPTS, DEPT_INFO, type Dept } from "@/config/modules";
import { saveTemplate } from "@/domain/planning/commands";
import { EVENT_NAME } from "@/domain/planning/tna";
import { SALE_KINDS, TNA_EVENTS, type SaleKind, type TnaEvent, type TnaTemplate } from "@/domain/schema";
import { Button, Drawer, Pill, Round, Toggle } from "@/ui/kit";
import { FNum, FSelect, FText, useForm } from "@/ui/fields";
import { formKeys } from "@/ui/form";
import { List, type Column } from "@/ui/list";
import { AreaPage } from "@/ui/page";
import { FormError, History, useParam } from "@/ui/parts";
import { useCan, useMe, useQuery, useRun } from "@/ui/provider";

export default function TemplatesPage() {
  return (
    <AreaPage area="planning" title="Time-and-action templates" sub="The tasks and making stages a new order gets, counted in days before shipping. A short order keeps the same order of steps in the time it has." access={{ module: "planning" }}>
      <Templates />
    </AreaPage>
  );
}

const KIND_NAME: Record<SaleKind, string> = { yarn: "Yarn", grey: "Grey fabric", finished: "Finished fabric", garment: "Garment" };

function Templates() {
  const can = useCan();
  const { tenant } = useMe();
  const [id, setId] = useParam("id");
  const rows = useQuery((r) => r.all("tnaTemplates").filter((t) => t.tenantId === tenant.id), [tenant.id]);
  const used = useQuery((r) => new Map(rows.map((t) => [t.id, r.all("orderPlans").filter((p) => p.templateId === t.id && p.status === "active").length])), [rows]);
  const columns: Column<TnaTemplate>[] = [
    { key: "code", label: "Code", value: (t) => t.code },
    { key: "name", label: "Template", value: (t) => t.name },
    { key: "kind", label: "For orders of", value: (t) => KIND_NAME[t.kind] },
    { key: "lead", label: "Usual lead time", right: true, value: (t) => t.leadDays, cell: (t) => `${t.leadDays} days` },
    { key: "tasks", label: "Tasks", right: true, value: (t) => t.tasks.length },
    { key: "used", label: "Plans using it", right: true, value: (t) => used.get(t.id) ?? 0 },
    { key: "active", label: "In use", value: (t) => (t.active ? "Yes" : "No"), cell: (t) => <Pill tone={t.active ? "good" : "plain"}>{t.active ? "In use" : "Not in use"}</Pill> },
  ];
  const open = rows.find((t) => t.id === id);
  const fresh = id === "new";
  return (
    <>
      <List
        rows={rows}
        columns={columns}
        rowKey={(t) => t.id}
        rowLabel={(t) => t.name}
        onOpen={(t) => setId(t.id)}
        searchHint="Search templates"
        actions={
          can("planning", "edit") && (
            <Button variant="dark" onClick={() => setId("new")}>
              <Plus size={16} aria-hidden /> New template
            </Button>
          )
        }
      />
      <Drawer open={!!open || (fresh && can("planning", "edit"))} onClose={() => setId("")} width={920} title={open ? open.name : "New template"} sub={open ? `${open.code}, changes apply to orders planned from now on` : undefined}>
        {(open || fresh) && <TemplateForm key={open?.id ?? "new"} t={open} onDone={(tid) => setId(tid)} />}
      </Drawer>
    </>
  );
}

interface TaskRow {
  id: string;
  name: string;
  role: string;
  offset: number | undefined;
  event: TnaEvent | "";
  critical: boolean;
}
interface StageRow {
  dept: Dept;
  from: number | undefined;
  to: number | undefined;
}

function TemplateForm({ t, onDone }: { t?: TnaTemplate; onDone: (id: string) => void }) {
  const run = useRun();
  const can = useCan();
  const may = can("planning", "edit");
  const form = useForm({
    code: t?.code ?? "",
    name: t?.name ?? "",
    kind: (t?.kind ?? "garment") as SaleKind,
    leadDays: (t?.leadDays ?? 90) as number | undefined,
    active: t?.active ?? true,
    tasks: (t?.tasks ?? [{ id: "", name: "Order confirmed", role: "Merchandising", offset: -90, event: "confirm", critical: true }]).map((x): TaskRow => ({ ...x })),
    stages: (t?.stages ?? []).map((s): StageRow => ({ ...s })),
  });
  const v = form.v;
  const setTask = (n: number, patch: Partial<TaskRow>) => form.set({ tasks: v.tasks.map((x, i) => (i === n ? { ...x, ...patch } : x)) });
  const setStage = (n: number, patch: Partial<StageRow>) => form.set({ stages: v.stages.map((x, i) => (i === n ? { ...x, ...patch } : x)) });
  const save = () => {
    const res = run(
      saveTemplate,
      { id: t?.id ?? "", code: v.code, name: v.name, kind: v.kind, leadDays: v.leadDays ?? 0, active: v.active, tasks: v.tasks.map((x) => ({ ...x, offset: x.offset ?? 0 })), stages: v.stages.map((s) => ({ dept: s.dept, from: s.from ?? 0, to: s.to ?? 0 })) },
      "Template saved.",
    );
    if (res.ok) onDone(res.out.id);
    else form.setErrors({ ...res.fields, "": res.message });
  };
  const err = (k: string) => form.errors[k];
  const sorted = v.tasks.map((x, n) => ({ x, n })).sort((a, b) => (a.x.offset ?? 0) - (b.x.offset ?? 0));
  const unusedDepts = DEPTS.filter((d) => !v.stages.some((s) => s.dept === d));
  return (
    <div className="space-y-6" onKeyDown={formKeys(save)}>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
        <FText label="Code" required disabled={!may} {...form.f("code")} />
        <div className="sm:col-span-2">
          <FText label="Name" required disabled={!may} {...form.f("name")} />
        </div>
        <FNum label="Usual lead time" required unit="days" dp={0} disabled={!may} {...form.f("leadDays")} />
        <FSelect label="For orders of" disabled={!may} options={SALE_KINDS.map((k) => ({ value: k, label: KIND_NAME[k] }))} value={v.kind} onChange={(kind) => form.set({ kind: kind as SaleKind })} />
        <div className="flex items-end pb-2 sm:col-span-3">
          <Toggle label="In use for new orders" disabled={!may} checked={v.active} onChange={(active) => form.set({ active })} />
        </div>
      </div>
      <section aria-label="Tasks">
        <div className="mb-2 flex items-center justify-between gap-3">
          <h3 className="text-[15px] font-medium">Tasks</h3>
          {may && (
            <Button small onClick={() => form.set({ tasks: [...v.tasks, { id: "", name: "", role: "Merchandising", offset: -30, event: "", critical: false }] })}>
              <Plus size={14} aria-hidden /> Add a task
            </Button>
          )}
        </div>
        {err("tasks") && <p className="mb-2 text-[13px] text-bad">{err("tasks")}</p>}
        <div className="-mx-1 overflow-x-auto px-1" tabIndex={0} role="region" aria-label="Tasks, scrolls sideways">
          <table className="tbl min-w-[760px]">
            <thead>
              <tr>
                <th scope="col">Task</th>
                <th scope="col">Who</th>
                <th scope="col" className="r">
                  Days before shipping
                </th>
                <th scope="col">Ticked by the records when</th>
                <th scope="col">Key date</th>
                <th scope="col">
                  <span className="sr-only">Remove</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {sorted.map(({ x, n }) => (
                <tr key={n}>
                  <td>
                    <input className="input" aria-label={`Task ${n + 1} name`} disabled={!may} value={x.name} onChange={(e) => setTask(n, { name: e.target.value })} />
                    {err(`tasks.${n}.name`) && <span className="block text-[12.5px] text-bad">{err(`tasks.${n}.name`)}</span>}
                  </td>
                  <td>
                    <input className="input" aria-label={`Task ${n + 1}, who does it`} disabled={!may} value={x.role} onChange={(e) => setTask(n, { role: e.target.value })} />
                  </td>
                  <td className="r">
                    <input className="input w-24 text-right" type="number" step={1} min={0} aria-label={`Task ${n + 1}, days before shipping`} disabled={!may} value={x.offset === undefined ? "" : -x.offset} onChange={(e) => setTask(n, { offset: e.target.value === "" ? undefined : -Math.abs(Math.trunc(Number(e.target.value))) })} />
                    {err(`tasks.${n}.offset`) && <span className="block text-[12.5px] text-bad">{err(`tasks.${n}.offset`)}</span>}
                  </td>
                  <td>
                    <select className="input" aria-label={`Task ${n + 1}, ticked when`} disabled={!may} value={x.event} onChange={(e) => setTask(n, { event: e.target.value as TnaEvent | "" })}>
                      <option value="">By hand only</option>
                      {TNA_EVENTS.map((ev) => (
                        <option key={ev} value={ev}>
                          {EVENT_NAME[ev]}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <input type="checkbox" className="size-4 accent-[var(--deep)]" aria-label={`Task ${n + 1} is a key date`} disabled={!may} checked={x.critical} onChange={(e) => setTask(n, { critical: e.target.checked })} />
                  </td>
                  <td className="r">{may && v.tasks.length > 1 && <Round label={`Remove task ${x.name || n + 1}`} onClick={() => form.set({ tasks: v.tasks.filter((_, i) => i !== n) })}><Trash2 size={15} /></Round>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-[12.5px] text-muted">A key date that is missed puts the order behind plan. Lab dip tasks are left out for undyed goods, and garment tasks for fabric and yarn orders.</p>
      </section>
      <section aria-label="Making stages">
        <div className="mb-2 flex items-center justify-between gap-3">
          <h3 className="text-[15px] font-medium">Making stages</h3>
          {may && unusedDepts.length > 0 && (
            <Button small onClick={() => form.set({ stages: [...v.stages, { dept: unusedDepts[0]!, from: -40, to: -20 }] })}>
              <Plus size={14} aria-hidden /> Add a stage
            </Button>
          )}
        </div>
        {err("stages") && <p className="mb-2 text-[13px] text-bad">{err("stages")}</p>}
        {v.stages.length === 0 ? (
          <p className="text-[13.5px] text-muted">No stages: orders planned from this template put no load on the floor.</p>
        ) : (
          <div className="-mx-1 overflow-x-auto px-1" tabIndex={0} role="region" aria-label="Making stages, scrolls sideways">
            <table className="tbl min-w-[560px]">
              <thead>
                <tr>
                  <th scope="col">Department</th>
                  <th scope="col" className="r">
                    Starts, days before shipping
                  </th>
                  <th scope="col" className="r">
                    Ends, days before shipping
                  </th>
                  <th scope="col">
                    <span className="sr-only">Remove</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {v.stages.map((s, n) => (
                  <tr key={n}>
                    <td>
                      <select className="input" aria-label={`Stage ${n + 1} department`} disabled={!may} value={s.dept} onChange={(e) => setStage(n, { dept: e.target.value as Dept })}>
                        {DEPTS.map((d) => (
                          <option key={d} value={d}>
                            {DEPT_INFO[d].name}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="r">
                      <input className="input w-24 text-right" type="number" min={0} step={1} aria-label={`Stage ${n + 1} starts, days before shipping`} disabled={!may} value={s.from === undefined ? "" : -s.from} onChange={(e) => setStage(n, { from: e.target.value === "" ? undefined : -Math.abs(Math.trunc(Number(e.target.value))) })} />
                      {err(`stages.${n}.from`) && <span className="block text-[12.5px] text-bad">{err(`stages.${n}.from`)}</span>}
                    </td>
                    <td className="r">
                      <input className="input w-24 text-right" type="number" min={0} step={1} aria-label={`Stage ${n + 1} ends, days before shipping`} disabled={!may} value={s.to === undefined ? "" : -s.to} onChange={(e) => setStage(n, { to: e.target.value === "" ? undefined : -Math.abs(Math.trunc(Number(e.target.value))) })} />
                    </td>
                    <td className="r">{may && <Round label={`Remove the ${DEPT_INFO[s.dept].name.toLowerCase()} stage`} onClick={() => form.set({ stages: v.stages.filter((_, i) => i !== n) })}><Trash2 size={15} /></Round>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <FormError message={form.errors[""]} />
      {may && (
        <div className="flex justify-end">
          <Button variant="dark" onClick={save}>
            Save template
          </Button>
        </div>
      )}
      {t && <History id={t.id} />}
    </div>
  );
}
