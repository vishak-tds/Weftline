"use client";

import { useState } from "react";
import Link from "next/link";
import { Plus, Trash2 } from "lucide-react";
import { fmtDayShort } from "@/engine/dates";
import { fmtInt, MILLI } from "@/engine/num";
import { garmentOrders } from "@/domain/garments/queries";
import { AQL_LEVELS, aqlPlan, recordAql } from "@/domain/quality/commands";
import { aqlPassRate, aqlsOf } from "@/domain/quality/queries";
import type { AqlInspection } from "@/domain/schema";
import { Button, Card, CardHead, Drawer, Pill, Round, cx } from "@/ui/kit";
import { FArea, FNum, FPick, FSelect, FText, useForm } from "@/ui/fields";
import { NumInput } from "@/ui/form";
import { List, type Column } from "@/ui/list";
import { Figure } from "@/ui/make";
import { AreaPage } from "@/ui/page";
import { Facts, FormError, History, Lines, Picker, useParam } from "@/ui/parts";
import { useCan, useMe, useQuery, useRun } from "@/ui/provider";
import { Status, statusOptions, statusText } from "@/ui/status";

const aqlText = (v: number) => (v / 100).toFixed(1);

export default function AqlPage() {
  return (
    <AreaPage area="quality" title="Final inspection" sub="Each packed lot is sampled before it ships. The sample size and the faults allowed come from the lot size and the acceptable quality level the buyer asked for." access={{ module: "quality" }}>
      <Aql />
    </AreaPage>
  );
}

interface Row {
  x: AqlInspection;
  order: string;
  item: string;
  unit: string;
}
function Aql() {
  const can = useCan();
  const { tenant } = useMe();
  const [id, setId] = useParam("id");
  const [adding, setAdding] = useParam("new");
  const rows = useQuery((r) => aqlsOf(r, tenant.id).map((x): Row => ({ x, order: r.get("salesOrders", x.orderId)?.buyerPo ?? "", item: r.get("items", x.itemId)?.name ?? "", unit: r.get("units", x.unitId)?.code ?? "" })), [tenant.id]);
  const rate = aqlPassRate(rows.map((r) => r.x));
  const columns: Column<Row>[] = [
    { key: "number", label: "Inspection", value: (x) => x.x.number },
    { key: "date", label: "Day", value: (x) => x.x.date, cell: (x) => fmtDayShort(x.x.date) },
    { key: "order", label: "Order", value: (x) => x.order },
    { key: "item", label: "Style", value: (x) => x.item, roomy: true },
    { key: "lot", label: "Lot", right: true, value: (x) => x.x.lotQty, cell: (x) => `${fmtInt(x.x.lotQty)} pcs`, wideOnly: true },
    { key: "sample", label: "Sample", right: true, value: (x) => x.x.sample, wideOnly: true },
    { key: "result", label: "Result", value: (x) => statusText("result", x.x.result), cell: (x) => <Status of="result" value={x.x.result} /> },
  ];
  const open = rows.find((x) => x.x.id === id);
  return (
    <div className="space-y-5">
      <Calculator />
      <List
        rows={rows}
        columns={columns}
        rowKey={(x) => x.x.id}
        rowLabel={(x) => x.x.number}
        onOpen={(x) => setId(x.x.id)}
        searchHint="Search inspections, orders or styles"
        filters={[{ key: "result", label: "Result", options: statusOptions("result").filter((o) => o.value !== "hold"), test: (x, v) => x.x.result === v }]}
        exportName={can("quality", "export") ? "final-inspections" : undefined}
        actions={
          <>
            <span className="text-[13.5px] text-muted">{rate.lots ? `${rate.passed} of ${rate.lots} passed` : ""}</span>
            {can("quality", "create") && (
              <Button variant="dark" onClick={() => setAdding("1")}>
                <Plus size={16} aria-hidden /> Inspect a lot
              </Button>
            )}
          </>
        }
      />
      <Drawer open={!!open} onClose={() => setId("")} width={720} title={open ? `Final inspection ${open.x.number}` : ""} sub={open ? `${open.order}, ${open.item}` : undefined}>
        {open && <One row={open} />}
      </Drawer>
      <Drawer open={adding === "1"} onClose={() => setAdding("")} width={760} title="Inspect a lot">
        {adding === "1" && <Form onDone={(i) => (setAdding(""), setId(i))} />}
      </Drawer>
    </div>
  );
}

function Calculator() {
  const [lot, setLot] = useState<number | undefined>(1200);
  const [aql, setAql] = useState("250");
  const p = lot ? aqlPlan(lot, Number(aql)) : undefined;
  return (
    <Card>
      <CardHead title="Sampling plan" sub="Single sampling, normal inspection, general level II." action={<Pill tone="warn">Not verified</Pill>} />
      <div className="flex flex-wrap items-end gap-4">
        <label className="text-[13px] font-medium">
          <span className="mb-1.5 block">Pieces in the lot</span>
          <NumInput aria-label="Pieces in the lot" className="w-[150px]" dp={0} value={lot} onChange={setLot} />
        </label>
        <div className="w-[160px]">
          <FSelect label="Quality level" options={AQL_LEVELS.map((v) => ({ value: String(v), label: `AQL ${aqlText(v)}` }))} value={aql} onChange={setAql} />
        </div>
        {p && (
          <div className="grid flex-1 grid-cols-2 gap-3 sm:grid-cols-4">
            <Figure label="Code letter" value={p.code} />
            <Figure label="Pieces to check" value={fmtInt(p.sample)} />
            <Figure label="Pass with up to" value={p.ac} note="faults" />
            <Figure label="Fail at" value={p.re} note="faults or more" />
          </div>
        )}
      </div>
      <p className="mt-3 text-[12.5px] text-muted">The table follows ISO 2859-1 as it is widely published. It has not been checked against a licensed copy of the standard, so check the buyer&apos;s own manual before relying on it. See docs/STATUTORY.md.</p>
    </Card>
  );
}

function One({ row }: { row: Row }) {
  const x = row.x;
  const d = useQuery((r) => ({ found: x.found.map((f) => ({ ...f, name: r.get("defects", f.defectId)?.name ?? "" })), cartons: x.pkgIds.map((id) => r.get("pkgs", id)?.code ?? ""), shade: x.shadeId ? r.get("shades", x.shadeId)?.name : "", orderId: x.orderId }), [x]);
  const major = aqlPlan(x.lotQty, x.aqlMajor);
  const minor = aqlPlan(x.lotQty, x.aqlMinor);
  const count = (l: string) => x.found.filter((f) => f.level === l).reduce((a, f) => a + f.count, 0);
  return (
    <div className="space-y-6">
      <Status of="result" value={x.result} />
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <Figure label="Lot" value={fmtInt(x.lotQty)} unit="pcs" note={`${x.cartons} cartons`} />
        <Figure label="Checked" value={fmtInt(x.sample)} unit="pcs" note={`Code ${x.code}`} />
        <Figure label="Major" value={count("major")} note={`Up to ${major.ac} at AQL ${aqlText(x.aqlMajor)}`} />
        <Figure label="Minor" value={count("minor")} note={`Up to ${minor.ac} at AQL ${aqlText(x.aqlMinor)}`} />
      </div>
      <Facts
        rows={[
          ["Order", <Link key="o" className="underline underline-offset-2" href={`/orders/book/${d.orderId}`}>{row.order}</Link>],
          ["Style", row.item],
          ["Colour", d.shade || "–"],
          ["Unit", row.unit],
          ["Inspector", x.inspector],
          ["Critical faults", count("critical") ? `${count("critical")}, none allowed` : "None"],
          ["Cartons opened", d.cartons.join(", ") || "Not noted"],
        ]}
      />
      {d.found.length > 0 && <Lines label="Faults found" head={["Fault", "Level", "Pieces"]} right={[2]} rows={d.found.map((f, n) => ({ key: String(n), cells: [f.name, <Status key="l" of="severity" value={f.level} />, f.count] }))} />}
      {x.note && <p className="whitespace-pre-line text-[14px]">{x.note}</p>}
      <History id={x.id} />
    </div>
  );
}

interface Found {
  key: number;
  defectId: string;
  level: "critical" | "major" | "minor";
  count?: number;
}
function Form({ onDone }: { onDone: (id: string) => void }) {
  const run = useRun();
  const { today, tenant, user } = useMe();
  const k = useQuery(
    (r) => {
      const orders = garmentOrders(r, tenant.id);
      const units = r.all("units").filter((u) => u.tenantId === tenant.id && u.dept === "garments" && u.active);
      const cartons = r.by("pkgs", "kind", "carton").filter((c) => c.status === "open");
      return {
        orders,
        units,
        cartons: cartons.map((c) => ({ c, order: String(c.attrs.order ?? ""), shade: String(c.attrs.shade ?? "") })),
        items: new Map(r.by("items", "kind", "garment").map((i) => [i.id, i])),
        shades: new Map(r.all("shades").map((s) => [s.id, s])),
        defects: r.all("defects").filter((d) => d.dept === "garments" && d.active),
      };
    },
    [tenant.id],
  );
  const form = useForm({ unitId: k.units[0]?.id ?? "", orderId: "", itemId: "", shadeId: "", lotQty: undefined as number | undefined, cartons: undefined as number | undefined, aqlMajor: "250", aqlMinor: "400", pkgIds: [] as string[], inspector: user.name, note: "", found: [] as Found[] });
  const { v, errors } = form;
  const order = k.orders.find((o) => o.id === v.orderId);
  const styles = (order?.lines ?? []).map((l) => k.items.get(l.itemId)).filter((i) => !!i);
  const line = order?.lines.find((l) => l.itemId === v.itemId);
  const shadeIds = [...new Set((line?.cells ?? []).map((c) => c.shadeId).filter(Boolean))];
  const shade = k.shades.get(v.shadeId);
  const lotCartons = k.cartons.filter((c) => order && c.order === order.number && c.c.itemId === v.itemId && (!shade || c.shade === shade.code));
  const fill = (orderId: string, itemId: string, shadeId: string) => {
    const o = k.orders.find((z) => z.id === orderId);
    const s = k.shades.get(shadeId);
    const cs = k.cartons.filter((c) => o && c.order === o.number && c.c.itemId === itemId && (!s || c.shade === s.code));
    const pcs = cs.reduce((a, c) => a + c.c.qty, 0) / MILLI;
    // Open about the square root of the cartons, spread through the lot.
    const open = Math.max(1, Math.round(Math.sqrt(cs.length)));
    const pick = cs.filter((_, n) => n % Math.max(1, Math.floor(cs.length / open)) === 0).slice(0, open);
    return { lotQty: pcs || undefined, cartons: cs.length || undefined, pkgIds: pick.map((c) => c.c.id) };
  };
  const pickOrder = (orderId: string) => {
    const o = k.orders.find((z) => z.id === orderId);
    const l = o?.lines.find((z) => k.items.get(z.itemId));
    const sh = l?.cells.find((c) => c.shadeId)?.shadeId ?? "";
    form.set({ orderId, itemId: l?.itemId ?? "", shadeId: sh, ...fill(orderId, l?.itemId ?? "", sh) });
  };
  const major = v.lotQty ? aqlPlan(v.lotQty, Number(v.aqlMajor)) : undefined;
  const minor = v.lotQty ? aqlPlan(v.lotQty, Number(v.aqlMinor)) : undefined;
  const count = (l: string) => v.found.filter((f) => f.level === l).reduce((a, f) => a + (f.count ?? 0), 0);
  const pass = major && minor ? count("critical") === 0 && count("major") <= major.ac && count("minor") <= minor.ac : undefined;
  const put = (key: number, p: Partial<Found>) => form.set({ found: v.found.map((f) => (f.key === key ? { ...f, ...p } : f)) });
  const save = () => {
    const res = run(
      recordAql,
      { date: today, unitId: v.unitId, orderId: v.orderId, itemId: v.itemId, shadeId: v.shadeId, lotQty: v.lotQty ?? 0, cartons: v.cartons ?? 0, aqlMajor: Number(v.aqlMajor) as 250 | 400, aqlMinor: Number(v.aqlMinor) as 250 | 400, found: v.found.map((f) => ({ defectId: f.defectId, level: f.level, count: f.count ?? 0 })), pkgIds: v.pkgIds, inspector: v.inspector, note: v.note },
      "Final inspection saved.",
    );
    if (res.ok) onDone(res.out.id);
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FPick label="Order" required options={k.orders.map((o) => ({ value: o.id, label: `${o.number} · ${o.buyerPo}`, note: `Ships ${fmtDayShort(o.shipDate)}` }))} value={v.orderId} onChange={pickOrder} error={errors.orderId} />
        <FPick label="Factory" required options={k.units.map((u) => ({ value: u.id, label: u.name }))} {...form.f("unitId")} />
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FPick label="Style" required disabled={!order} options={styles.map((i) => ({ value: i.id, label: i.name }))} value={v.itemId} onChange={(itemId) => form.set({ itemId, ...fill(v.orderId, itemId, v.shadeId) })} error={errors.itemId} />
        <FPick label="Colour" clearable disabled={!line} options={shadeIds.map((s) => ({ value: s, label: k.shades.get(s)?.name ?? "" }))} value={v.shadeId} onChange={(shadeId) => form.set({ shadeId, ...fill(v.orderId, v.itemId, shadeId) })} />
      </div>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <FNum label="Pieces in the lot" required dp={0} {...form.f("lotQty")} />
        <FNum label="Cartons" required dp={0} {...form.f("cartons")} />
        <FSelect label="AQL, major" options={AQL_LEVELS.map((a) => ({ value: String(a), label: aqlText(a) }))} {...form.f("aqlMajor")} />
        <FSelect label="AQL, minor" options={AQL_LEVELS.map((a) => ({ value: String(a), label: aqlText(a) }))} {...form.f("aqlMinor")} />
      </div>
      {major && minor && (
        <p className="rounded-2xl bg-well px-4 py-3 text-[13.5px]">
          Code {major.code}: check {fmtInt(Math.max(major.sample, minor.sample))} pieces. It passes with no critical fault, up to {major.ac} major and up to {minor.ac} minor. <span className="text-muted">Table not verified.</span>
        </p>
      )}
      <fieldset>
        <legend className="mb-2 text-[13px] font-medium">Cartons opened</legend>
        {lotCartons.length === 0 ? (
          <p className="text-[13.5px] text-muted">No packed carton of this lot is in stock.</p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {lotCartons.map(({ c }) => {
              const on = v.pkgIds.includes(c.id);
              return (
                <li key={c.id}>
                  <label className={cx("flex cursor-pointer items-center gap-2 rounded-full border px-3 py-1.5 text-[13px]", on ? "border-ink bg-well" : "border-line")}>
                    <input type="checkbox" className="size-4 accent-[var(--deep)]" checked={on} onChange={(e) => form.set({ pkgIds: e.target.checked ? [...v.pkgIds, c.id] : v.pkgIds.filter((x) => x !== c.id) })} />
                    {c.code}
                  </label>
                </li>
              );
            })}
          </ul>
        )}
      </fieldset>
      <fieldset>
        <legend className="mb-2 text-[13px] font-medium">Faults found</legend>
        <div className="space-y-2">
          {v.found.map((f, n) => (
            <div key={f.key} className="grid grid-cols-[minmax(0,1fr)_130px_100px_auto] gap-2">
              <Picker label={`Fault ${n + 1}`} value={f.defectId} options={k.defects.map((d) => ({ value: d.id, label: d.name, note: d.severity }))} onChange={(defectId) => put(f.key, { defectId, level: k.defects.find((d) => d.id === defectId)?.severity ?? f.level })} />
              <select aria-label={`Level of fault ${n + 1}`} className="input" value={f.level} onChange={(e) => put(f.key, { level: e.target.value as Found["level"] })}>
                <option value="critical">Critical</option>
                <option value="major">Major</option>
                <option value="minor">Minor</option>
              </select>
              <NumInput aria-label={`Pieces with fault ${n + 1}`} dp={0} unit="pcs" value={f.count} onChange={(count) => put(f.key, { count })} />
              <Round label={`Remove fault ${n + 1}`} onClick={() => form.set({ found: v.found.filter((z) => z.key !== f.key) })}>
                <Trash2 size={15} />
              </Round>
            </div>
          ))}
        </div>
        <Button small className="mt-2" onClick={() => form.set({ found: [...v.found, { key: Math.max(0, ...v.found.map((f) => f.key)) + 1, defectId: "", level: "major" }] })}>
          <Plus size={15} aria-hidden /> Add a fault
        </Button>
        {(errors.found || Object.keys(errors).some((e) => e.startsWith("found."))) && <p className="mt-2 text-[13px] text-bad-ink">{errors.found ?? Object.entries(errors).find(([e]) => e.startsWith("found."))?.[1]}</p>}
      </fieldset>
      {pass !== undefined && (
        <p className="text-[14px]">
          With these faults the lot <span className={cx("font-medium", pass ? "text-good-ink" : "text-bad-ink")}>{pass ? "passes" : "fails"}</span>.
        </p>
      )}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FText label="Inspector" required {...form.f("inspector")} />
        <FArea label="Note" {...form.f("note")} />
      </div>
      <FormError message={errors[""]} />
      <div className="flex justify-end">
        <Button variant="dark" onClick={save}>
          Save inspection
        </Button>
      </div>
    </div>
  );
}
