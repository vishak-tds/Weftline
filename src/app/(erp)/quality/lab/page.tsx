"use client";

import { useState } from "react";
import Link from "next/link";
import { Plus, Trash2 } from "lucide-react";
import { addDays, fmtDay, fmtDayShort } from "@/engine/dates";
import { fmtPct, ratioBp } from "@/engine/num";
import { inScope } from "@/domain/core";
import { recordFabricTest } from "@/domain/quality/commands";
import type { FabricTest } from "@/domain/schema";
import { Button, Drawer, Round, Segmented, cx } from "@/ui/kit";
import { FArea, FDate, FPick, FText, useForm } from "@/ui/fields";
import { List, type Column } from "@/ui/list";
import { Figure } from "@/ui/make";
import { AreaPage } from "@/ui/page";
import { Facts, FormError, History, Lines, useParam } from "@/ui/parts";
import { useCan, useMe, useQuery, useRun } from "@/ui/provider";
import { Status, statusOptions, statusText } from "@/ui/status";

/** Common fabric tests and the method usually named for them. What is needed comes from the buyer, so it is left to fill in. */
const PRESETS: { test: string; method: string }[] = [
  { test: "Colour fastness to washing", method: "ISO 105-C06" },
  { test: "Colour fastness to rubbing, dry", method: "ISO 105-X12" },
  { test: "Colour fastness to rubbing, wet", method: "ISO 105-X12" },
  { test: "Colour fastness to light", method: "ISO 105-B02" },
  { test: "Colour fastness to perspiration", method: "ISO 105-E04" },
  { test: "Shrinkage after washing", method: "ISO 6330 / ISO 5077" },
  { test: "Weight, gsm", method: "ISO 3801" },
  { test: "pH of water extract", method: "ISO 3071" },
  { test: "Pilling", method: "ISO 12945-2" },
  { test: "Tear strength", method: "ISO 13937-2" },
];
type Result = FabricTest["results"][number];

export default function LabPage() {
  return (
    <AreaPage area="quality" title="Fabric laboratory" sub="Test reports for fastness, shrinkage, weight and strength, from the house lab or an outside one, against what the buyer needs." access={{ module: "quality" }}>
      <Tests />
    </AreaPage>
  );
}

interface Row {
  x: FabricTest;
  item: string;
  batch: string;
  order: string;
  unit: string;
}
function Tests() {
  const can = useCan();
  const { tenant, today } = useMe();
  const [id, setId] = useParam("id");
  const [adding, setAdding] = useParam("new");
  const rows = useQuery(
    (r) =>
      r
        .all("fabricTests")
        .filter((x) => x.tenantId === tenant.id)
        .sort((a, b) => (a.number < b.number ? 1 : -1))
        .map((x): Row => ({ x, item: r.get("items", x.itemId)?.name ?? "", batch: x.batchId ? (r.get("procBatches", x.batchId)?.number ?? "") : "", order: x.orderId ? (r.get("salesOrders", x.orderId)?.buyerPo ?? "") : "", unit: r.get("units", x.unitId)?.name ?? "" })),
    [tenant.id],
  );
  const recent = rows.filter((x) => x.x.date >= addDays(today, -30));
  const passed = recent.filter((x) => x.x.result === "pass").length;
  const columns: Column<Row>[] = [
    { key: "number", label: "Report", value: (x) => x.x.number },
    { key: "date", label: "Date", value: (x) => x.x.date, cell: (x) => fmtDayShort(x.x.date) },
    { key: "item", label: "Cloth", value: (x) => x.item },
    { key: "batch", label: "Batch", value: (x) => x.batch || "–", roomy: true },
    { key: "order", label: "Order", value: (x) => x.order || "–", wideOnly: true },
    { key: "lab", label: "Lab", value: (x) => x.x.lab, wideOnly: true },
    { key: "result", label: "Result", value: (x) => statusText("result", x.x.result), cell: (x) => <Status of="result" value={x.x.result} /> },
  ];
  const open = rows.find((x) => x.x.id === id);
  return (
    <>
      <div className="mb-5 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <Figure label="Reports, 30 days" value={recent.length} />
        <Figure label="Passed" value={recent.length ? fmtPct(ratioBp(passed, recent.length), 0) : "–"} note={`${passed} of ${recent.length}`} />
        <Figure label="Failed" value={recent.length - passed} />
        <Figure label="Labs used" value={new Set(recent.map((x) => x.x.lab)).size} note="House and outside, 30 days" />
      </div>
      <List
        rows={rows}
        columns={columns}
        rowKey={(x) => x.x.id}
        rowLabel={(x) => x.x.number}
        onOpen={(x) => setId(x.x.id)}
        searchHint="Search test reports"
        filters={[{ key: "result", label: "Result", options: statusOptions("result").filter((o) => o.value !== "hold"), test: (x, v) => x.x.result === v }]}
        exportName={can("quality", "export") ? "fabric-tests" : undefined}
        actions={
          can("quality", "create") && (
            <Button variant="dark" onClick={() => setAdding("1")}>
              <Plus size={16} aria-hidden /> Record a test
            </Button>
          )
        }
      />
      <Drawer open={!!open} onClose={() => setId("")} width={720} title={open ? `Test report ${open.x.number}` : ""} sub={open?.item}>
        {open && <One row={open} />}
      </Drawer>
      <Drawer open={adding === "1" && can("quality", "create")} onClose={() => setAdding("")} width={820} title="Record a test report">
        {adding === "1" && <TestForm onDone={(i) => (setAdding(""), setId(i))} />}
      </Drawer>
    </>
  );
}

function One({ row }: { row: Row }) {
  const x = row.x;
  const meta = useQuery((r) => ({ by: r.get("users", x.by)?.name ?? "", lot: r.get("lots", x.lotId)?.code ?? "" }), [x.by, x.lotId]);
  const failed = x.results.filter((t) => !t.ok).length;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <Status of="result" value={x.result} />
        {failed > 0 && <span className="text-[13.5px] text-bad-ink">{failed} of {x.results.length} tests failed</span>}
      </div>
      <Lines label="Results" head={["Test", "Result", "Needed", ""]} rows={x.results.map((t, n) => ({ key: `${n}`, note: t.method || undefined, cells: [t.test, t.value, t.need || "–", <Status key="r" of="result" value={t.ok ? "pass" : "fail"} />] }))} />
      <Facts
        cols={2}
        rows={[
          ["Unit", row.unit],
          ["Date", fmtDay(x.date)],
          ["Cloth", row.item],
          ["Lot", meta.lot || "–"],
          ["Batch", row.batch ? <Link key="b" className="underline underline-offset-2" href={`/processing/batches?id=${x.batchId}`}>{row.batch}</Link> : "–"],
          ["Order", row.order ? <Link key="o" className="underline underline-offset-2" href={`/orders/book/${x.orderId}`}>{row.order}</Link> : "–"],
          ["Lab", x.lab],
          ["Entered by", meta.by],
          ["Note", x.note || "–"],
        ]}
      />
      <History id={x.id} />
    </div>
  );
}

const blank = (p?: { test: string; method: string }): Result => ({ test: p?.test ?? "", method: p?.method ?? "", value: "", need: "", ok: true });

function TestForm({ onDone }: { onDone: (id: string) => void }) {
  const run = useRun();
  const { today, tenant, user } = useMe();
  const form = useForm({ date: today, unitId: "", itemId: "", lotId: "", batchId: "", orderId: "", lab: "House lab", note: "" });
  const [results, setResults] = useState<Result[]>(PRESETS.slice(0, 4).map(blank));
  const { v, errors } = form;
  const x = useQuery(
    (r) => {
      const units = r.all("units").filter((u) => u.tenantId === tenant.id && u.active && u.dept !== "office" && inScope(user, u.id));
      const items = r.all("items").filter((i) => i.tenantId === tenant.id && i.active && (i.kind === "finished" || i.kind === "grey"));
      const batches = r
        .all("procBatches")
        .filter((b) => b.tenantId === tenant.id && b.status !== "cancelled" && b.date >= addDays(today, -60) && (!v.itemId || b.itemId === v.itemId))
        .sort((a, b) => (a.number < b.number ? 1 : -1))
        .map((b) => ({ value: b.id, label: b.number, note: r.get("items", b.itemId)?.name, itemId: b.itemId, lotId: b.lotId, orderId: b.orderId, unitId: b.unitId }));
      const lots = v.itemId
        ? r
            .by("lots", "item", v.itemId)
            .sort((a, b) => (a.createdOn < b.createdOn ? 1 : -1))
            .slice(0, 60)
            .map((l) => ({ value: l.id, label: l.code, note: fmtDayShort(l.createdOn) }))
        : [];
      const orders = r
        .all("salesOrders")
        .filter((s) => s.tenantId === tenant.id && s.status === "confirmed")
        .map((s) => ({ value: s.id, label: `${s.number} · ${s.buyerPo}`, note: r.get("parties", s.partyId)?.name }));
      return { units: units.map((u) => ({ value: u.id, label: u.name, note: u.city })), items: items.map((i) => ({ value: i.id, label: `${i.code} · ${i.name}`, note: i.uom })), batches, lots, orders };
    },
    [tenant.id, user, today, v.itemId],
  );
  const put = (n: number, patch: Partial<Result>) => setResults((rs) => rs.map((t, k) => (k === n ? { ...t, ...patch } : t)));
  const unused = PRESETS.filter((p) => !results.some((t) => t.test === p.test));
  const save = () => {
    const res = run(recordFabricTest, { ...v, results }, "Test report saved.");
    if (res.ok) onDone(res.out.id);
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <form noValidate onSubmit={(e) => (e.preventDefault(), save())} className="space-y-5">
      <FormError message={errors[""]} />
      <FPick
        label="Dye batch"
        clearable
        placeholder="Choose, or leave empty for cloth not from a batch"
        options={x.batches}
        value={v.batchId}
        error={errors.batchId}
        onChange={(b) => {
          const k = x.batches.find((y) => y.value === b);
          form.set(k ? { batchId: b, itemId: k.itemId, lotId: k.lotId, orderId: k.orderId, unitId: k.unitId } : { batchId: "" });
        }}
      />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FPick label="Cloth" required options={x.items} value={v.itemId} error={errors.itemId} onChange={(i) => form.set({ itemId: i, lotId: "", batchId: "" })} />
        <FPick label="Lot" clearable disabled={!v.itemId} options={x.lots} {...form.f("lotId")} />
        <FPick label="Unit" required options={x.units} {...form.f("unitId")} />
        <FPick label="Order" clearable options={x.orders} {...form.f("orderId")} />
        <FText label="Laboratory" required {...form.f("lab")} />
        <FDate label="Report date" required max={today} {...form.f("date")} />
      </div>
      <fieldset>
        <legend className="mb-1.5 text-[13px] font-medium">Results</legend>
        {errors.results && (
          <p role="alert" className="mb-2 text-[13px] text-bad-ink">
            {errors.results}
          </p>
        )}
        <div className="space-y-3">
          {results.map((t, n) => (
            <div key={n} className={cx("grid grid-cols-2 items-end gap-2 rounded-[16px] border p-3 sm:grid-cols-[1.5fr_1fr_1fr_1fr_auto_auto]", t.ok ? "border-line" : "border-bad bg-bad-bg")}>
              <label className="col-span-2 sm:col-span-1">
                <span className="mb-1 block text-[12px] text-muted">Test</span>
                <input className="input" value={t.test} aria-invalid={errors[`results.${n}.test`] ? true : undefined} onChange={(e) => put(n, { test: e.target.value })} />
              </label>
              <label>
                <span className="mb-1 block text-[12px] text-muted">Method</span>
                <input className="input" value={t.method} onChange={(e) => put(n, { method: e.target.value })} />
              </label>
              <label>
                <span className="mb-1 block text-[12px] text-muted">Result</span>
                <input className="input" value={t.value} placeholder="4-5" aria-invalid={errors[`results.${n}.value`] ? true : undefined} onChange={(e) => put(n, { value: e.target.value })} />
              </label>
              <label>
                <span className="mb-1 block text-[12px] text-muted">Needed</span>
                <input className="input" value={t.need} placeholder="4 or better" onChange={(e) => put(n, { need: e.target.value })} />
              </label>
              <Segmented label={`${t.test || `Test ${n + 1}`} passed?`} value={t.ok ? "pass" : "fail"} onChange={(ok) => put(n, { ok: ok === "pass" })} options={[{ value: "pass", label: "Pass" }, { value: "fail", label: "Fail" }]} />
              <Round label={`Remove ${t.test || `test ${n + 1}`}`} disabled={results.length === 1} onClick={() => setResults((rs) => rs.filter((_, k) => k !== n))}>
                <Trash2 size={16} aria-hidden />
              </Round>
              {!t.ok && <p className="col-span-full text-[13px] text-bad-ink">Fails what is needed, so the whole report fails.</p>}
              {(errors[`results.${n}.test`] || errors[`results.${n}.value`]) && <p className="col-span-full text-[13px] text-bad-ink">{errors[`results.${n}.test`] || errors[`results.${n}.value`]}</p>}
            </div>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {unused.slice(0, 6).map((p) => (
            <Button key={p.test} small onClick={() => setResults((rs) => [...rs, blank(p)])}>
              <Plus size={15} aria-hidden /> {p.test}
            </Button>
          ))}
          <Button small onClick={() => setResults((rs) => [...rs, blank()])}>
            <Plus size={15} aria-hidden /> Another test
          </Button>
        </div>
        <p className="mt-2 text-[12.5px] text-muted">The method names are the usual ones for each test; what is needed comes from the buyer&apos;s own standard.</p>
      </fieldset>
      <FArea label="Note" {...form.f("note")} />
      <div className="flex justify-end">
        <Button variant="dark" type="submit">
          Save report
        </Button>
      </div>
    </form>
  );
}
