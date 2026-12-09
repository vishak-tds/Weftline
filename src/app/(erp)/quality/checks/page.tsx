"use client";

import Link from "next/link";
import { Plus } from "lucide-react";
import { addDays, fmtDay, fmtDayShort } from "@/engine/dates";
import { DEPT_INFO } from "@/config/modules";
import { inScope } from "@/domain/core";
import { recordCheck } from "@/domain/quality/commands";
import { STAGE_NAME, hundredths as show, limitText } from "@/domain/quality/queries";
import type { QcCheck, QcPlan } from "@/domain/schema";
import { Button, Drawer, Pill, Segmented } from "@/ui/kit";
import { FArea, FDate, FNum, FPick, useForm } from "@/ui/fields";
import { NumInput } from "@/ui/form";
import { List, type Column } from "@/ui/list";
import { Figure } from "@/ui/make";
import { useOptions } from "@/ui/options";
import { AreaPage } from "@/ui/page";
import { Facts, FormError, History, Lines, useParam } from "@/ui/parts";
import { useCan, useMe, useQuery, useRun } from "@/ui/provider";
import { Status, statusOptions, statusText } from "@/ui/status";

const REF_NAME: Record<QcCheck["refType"], string> = { grn: "Goods receipt", lot: "Lot", batch: "Dye batch", line: "Sewing line", pkg: "Package" };

export default function ChecksPage() {
  return (
    <AreaPage area="quality" title="Incoming and in-process checks" sub="Readings taken against a quality plan, from goods arriving at the gate to work on the machines. A reading outside its limits fails the check and tells the quality team." access={{ module: "quality" }}>
      <Checks />
    </AreaPage>
  );
}

interface Row {
  x: QcCheck;
  plan?: QcPlan;
  unit: string;
  item: string;
  lot: string;
  ref: string;
}
function Checks() {
  const can = useCan();
  const { tenant } = useMe();
  const [id, setId] = useParam("id");
  const [adding, setAdding] = useParam("new");
  const rows = useQuery(
    (r) =>
      r
        .all("qcChecks")
        .filter((x) => x.tenantId === tenant.id)
        .sort((a, b) => (a.number < b.number ? 1 : -1))
        .map((x): Row => {
          const ref = x.refType === "grn" ? r.get("grns", x.refId)?.number : x.refType === "batch" ? r.get("procBatches", x.refId)?.number : x.refType === "line" ? r.get("machines", x.refId)?.code : x.refType === "pkg" ? r.get("pkgs", x.refId)?.code : r.get("lots", x.refId || x.lotId)?.code;
          return { x, plan: r.get("qcPlans", x.planId), unit: r.get("units", x.unitId)?.name ?? "", item: r.get("items", x.itemId)?.name ?? "", lot: r.get("lots", x.lotId)?.code ?? "", ref: ref ?? "" };
        }),
    [tenant.id],
  );
  const columns: Column<Row>[] = [
    { key: "number", label: "Check", value: (x) => x.x.number },
    { key: "date", label: "Date", value: (x) => x.x.date, cell: (x) => fmtDayShort(x.x.date) },
    { key: "plan", label: "Plan", value: (x) => x.plan?.name ?? "" },
    { key: "item", label: "Item", value: (x) => x.item, wideOnly: true },
    { key: "ref", label: "Against", value: (x) => `${REF_NAME[x.x.refType]} ${x.ref}`, roomy: true },
    { key: "stage", label: "Stage", value: (x) => STAGE_NAME[x.x.stage], wideOnly: true },
    { key: "result", label: "Result", value: (x) => statusText("result", x.x.result), cell: (x) => <Status of="result" value={x.x.result} /> },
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
        searchHint="Search checks"
        filters={[
          { key: "result", label: "Result", options: statusOptions("result").filter((o) => o.value !== "hold"), test: (x, v) => x.x.result === v },
          { key: "stage", label: "Stage", options: [{ value: "incoming", label: STAGE_NAME.incoming }, { value: "process", label: STAGE_NAME.process }], test: (x, v) => x.x.stage === v },
        ]}
        exportName={can("quality", "export") ? "quality-checks" : undefined}
        actions={
          can("quality", "create") && (
            <Button variant="dark" onClick={() => setAdding("1")}>
              <Plus size={16} aria-hidden /> Record a check
            </Button>
          )
        }
      />
      <Drawer open={!!open} onClose={() => setId("")} width={680} title={open ? `Check ${open.x.number}` : ""} sub={open?.plan?.name}>
        {open && <One row={open} />}
      </Drawer>
      <Drawer open={adding === "1" && can("quality", "create")} onClose={() => setAdding("")} width={720} title="Record a check">
        {adding === "1" && <CheckForm onDone={(i) => (setAdding(""), setId(i))} />}
      </Drawer>
    </>
  );
}

function refHref(x: QcCheck): string | undefined {
  if (x.refType === "grn") return `/supply/receipts?id=${x.refId}`;
  if (x.refType === "batch") return `/processing/batches?id=${x.refId}`;
  if (x.refType === "line") return `/garments/lines?id=${x.refId}`;
  return undefined;
}

function One({ row }: { row: Row }) {
  const x = row.x;
  const by = useQuery((r) => r.get("users", x.by)?.name ?? "", [x.by]);
  const failed = x.readings.filter((v) => !v.ok).length;
  const href = refHref(x);
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <Status of="result" value={x.result} />
        <Pill>{STAGE_NAME[x.stage]}</Pill>
        {x.result === "fail" && (
          <Link className="ml-auto text-[13.5px] underline underline-offset-2" href="/quality/holds?new=1">
            Hold the goods
          </Link>
        )}
      </div>
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
        <Figure label="Readings" value={x.readings.length} />
        <Figure label="Outside limits" value={failed} />
        <Figure label="Sample" value={x.sample} />
      </div>
      <Lines
        label="Readings"
        head={["Check", "Reading", "Limits", "Result"]}
        right={[1]}
        rows={x.readings.map((v, n) => {
          const c = row.plan?.checks.find((k) => k.name === v.name) ?? row.plan?.checks[n];
          return { key: `${n}`, note: c?.method, cells: [v.name, `${show(v.value)} ${c?.unit ?? ""}`, c ? limitText(c) : "–", <Status key="r" of="result" value={v.ok ? "pass" : "fail"} />] };
        })}
      />
      <Facts
        cols={2}
        rows={[
          ["Unit", row.unit],
          ["Date", fmtDay(x.date)],
          ["Item", row.item || "–"],
          ["Lot", row.lot || "–"],
          ["Against", href ? <Link key="r" className="underline underline-offset-2" href={href}>{`${REF_NAME[x.refType]} ${row.ref}`}</Link> : `${REF_NAME[x.refType]} ${row.ref}`],
          ["Checked by", by],
          ["Note", x.note || "–"],
        ]}
      />
      <History id={x.id} />
    </div>
  );
}

function CheckForm({ onDone }: { onDone: (id: string) => void }) {
  const run = useRun();
  const { today, tenant, user } = useMe();
  const o = useOptions();
  const form = useForm({ date: today, planId: "", unitId: o.units[0]?.value ?? "", refType: "lot" as QcCheck["refType"], refId: "", itemId: "", lotId: "", sample: 5 as number | undefined, readings: [] as (number | undefined)[], note: "" });
  const { v, errors } = form;
  const plans = useQuery((r) => r.all("qcPlans").filter((p) => p.tenantId === tenant.id && p.active && p.stage !== "final"), [tenant.id]);
  const plan = plans.find((p) => p.id === v.planId);
  const x = useQuery(
    (r) => {
      const from = addDays(today, -60);
      const units = r.all("units").filter((u) => u.tenantId === tenant.id && u.active && u.dept !== "office" && inScope(user, u.id) && (!plan?.dept || u.dept === plan.dept));
      const kindOk = (itemId: string) => !plan?.itemKind || r.get("items", itemId)?.kind === plan.itemKind;
      const items = r.all("items").filter((i) => i.tenantId === tenant.id && i.active && kindOk(i.id));
      const grns = r
        .all("grns")
        .filter((g) => g.tenantId === tenant.id && g.unitId === v.unitId && g.status === "posted" && g.date >= from)
        .flatMap((g) => g.lines.filter((l) => kindOk(l.itemId)).map((l) => ({ value: `${g.id}|${l.id}`, label: `${g.number} · ${r.get("items", l.itemId)?.name ?? ""}`, note: `${fmtDayShort(g.date)}, ${r.get("parties", g.partyId)?.name ?? ""}`, itemId: l.itemId, lotId: l.lotId })))
        .reverse();
      const batches = r
        .all("procBatches")
        .filter((b) => b.tenantId === tenant.id && b.unitId === v.unitId && b.date >= from && b.status !== "cancelled" && kindOk(b.itemId))
        .sort((a, b) => (a.number < b.number ? 1 : -1))
        .map((b) => ({ value: b.id, label: `${b.number} · ${r.get("items", b.itemId)?.name ?? ""}`, note: fmtDayShort(b.date), itemId: b.itemId, lotId: b.lotId }));
      const lines = r
        .by("machines", "unit", v.unitId)
        .filter((m) => m.active && m.dept === "garments")
        .map((m) => ({ value: m.id, label: `${m.code} · ${m.name}` }));
      const lots = v.itemId
        ? r
            .by("lots", "item", v.itemId)
            .sort((a, b) => (a.createdOn < b.createdOn ? 1 : -1))
            .slice(0, 60)
            .map((l) => ({ value: l.id, label: l.code, note: fmtDayShort(l.createdOn) }))
        : [];
      return {
        units: units.map((u) => ({ value: u.id, label: u.name, note: u.dept === "office" ? "" : DEPT_INFO[u.dept].name })),
        items: items.map((i) => ({ value: i.id, label: `${i.code} · ${i.name}`, note: i.uom })),
        grns,
        batches,
        lines,
        lots,
      };
    },
    [tenant.id, user, today, plan, v.unitId, v.itemId],
  );
  const refTypes: QcCheck["refType"][] = plan?.stage === "incoming" ? ["grn", "lot"] : x.lines.length ? ["lot", "batch", "line"] : ["lot", "batch"];
  const choosePlan = (pid: string) => {
    const p = plans.find((k) => k.id === pid);
    form.set({ planId: pid, readings: (p?.checks ?? []).map(() => undefined), refType: p?.stage === "incoming" ? "grn" : "lot", refId: "", itemId: "", lotId: "" });
  };
  const setReading = (n: number, val: number | undefined) => form.set({ readings: v.readings.map((r, k) => (k === n ? val : r)) });
  const results = (plan?.checks ?? []).map((c, n) => {
    const val = v.readings[n];
    return val === undefined ? undefined : (c.min === undefined || val >= c.min) && (c.max === undefined || val <= c.max);
  });
  const save = () => {
    if (v.readings.some((r) => r === undefined)) return form.setErrors({ readings: "Enter every reading." });
    const refId = v.refType === "grn" ? v.refId.split("|")[0]! : v.refType === "lot" ? v.lotId : v.refId;
    const res = run(recordCheck, { ...v, stage: plan?.stage === "incoming" ? "incoming" : "process", refId, sample: v.sample ?? 0, readings: v.readings.map((r) => r ?? 0) }, "Check recorded.");
    if (res.ok) onDone(res.out.id);
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <form noValidate onSubmit={(e) => (e.preventDefault(), save())} className="space-y-5">
      <FormError message={errors[""]} />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-[1fr_180px]">
        <FPick label="Plan" required options={plans.map((p) => ({ value: p.id, label: `${p.code} · ${p.name}`, note: STAGE_NAME[p.stage] }))} value={v.planId} error={errors.planId} onChange={choosePlan} />
        <FDate label="Date" required max={today} {...form.f("date")} />
      </div>
      {plan && (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FPick label="Unit" required options={x.units} value={v.unitId} error={errors.unitId} onChange={(u) => form.set({ unitId: u, refId: "" })} />
            <div>
              <span className="mb-1.5 block text-[13px] font-medium">Checked against</span>
              <Segmented label="Checked against" value={refTypes.includes(v.refType) ? v.refType : refTypes[0]!} onChange={(t) => form.set({ refType: t, refId: "" })} options={refTypes.map((t) => ({ value: t, label: REF_NAME[t] }))} />
            </div>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {v.refType === "grn" && (
              <FPick
                label="Goods receipt"
                required
                placeholder={x.grns.length ? "Choose" : "No receipt in 60 days"}
                options={x.grns}
                value={v.refId}
                error={errors.refId}
                onChange={(k) => {
                  const g = x.grns.find((y) => y.value === k);
                  form.set({ refId: k, itemId: g?.itemId ?? "", lotId: g?.lotId ?? "" });
                }}
              />
            )}
            {v.refType === "batch" && (
              <FPick
                label="Dye batch"
                required
                placeholder={x.batches.length ? "Choose" : "No batch in 60 days"}
                options={x.batches}
                value={v.refId}
                error={errors.refId}
                onChange={(k) => {
                  const b = x.batches.find((y) => y.value === k);
                  form.set({ refId: k, itemId: b?.itemId ?? "", lotId: b?.lotId ?? "" });
                }}
              />
            )}
            {v.refType === "line" && <FPick label="Sewing line" required options={x.lines} {...form.f("refId")} />}
            {(v.refType === "lot" || v.refType === "line") && (
              <>
                <FPick label="Item" required options={x.items} value={v.itemId} error={errors.itemId} onChange={(i) => form.set({ itemId: i, lotId: "" })} />
                <FPick label="Lot" required={v.refType === "lot"} clearable disabled={!v.itemId} options={x.lots} {...form.f("lotId")} />
              </>
            )}
            <FNum label="Sample" required scale={1} dp={0} unit="pieces" hint={plan.checks[0]?.every ? `Plan: ${plan.checks[0].every}` : undefined} {...form.f("sample")} />
          </div>
          <fieldset>
            <legend className="mb-1.5 text-[13px] font-medium">Readings</legend>
            {errors.readings && (
              <p role="alert" className="mb-2 text-[13px] text-bad-ink">
                {errors.readings}
              </p>
            )}
            <div className="divide-y divide-line rounded-[16px] border border-line">
              {plan.checks.map((c, n) => (
                <div key={c.name} className="grid grid-cols-1 items-center gap-2 px-3 py-2.5 sm:grid-cols-[1fr_160px_88px]">
                  <span className="min-w-0">
                    <span className="block font-medium">{c.name}</span>
                    <span className="block text-[12.5px] text-muted">
                      {limitText(c)}
                      {c.method && `, ${c.method}`}
                    </span>
                  </span>
                  <NumInput aria-label={c.name} scale={100} dp={2} unit={c.unit} value={v.readings[n]} onChange={(val) => setReading(n, val)} />
                  <span className="sm:text-right">{results[n] === undefined ? <span className="text-[13px] text-muted">–</span> : <Status of="result" value={results[n] ? "pass" : "fail"} />}</span>
                </div>
              ))}
            </div>
          </fieldset>
          <FArea label="Note" {...form.f("note")} />
          {results.some((ok) => ok === false) && <p className="text-[13.5px] text-bad-ink">This check will fail. The quality team will be told; hold the goods if they should not move on.</p>}
        </>
      )}
      <div className="flex justify-end">
        <Button variant="dark" type="submit" disabled={!plan}>
          Record check
        </Button>
      </div>
    </form>
  );
}
