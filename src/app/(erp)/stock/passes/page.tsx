"use client";

import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { addDays, diffDays, fmtDay, nDays } from "@/engine/dates";
import { fmtQ, fmtQu } from "@/engine/num";
import { raiseGatePass, returnGatePass } from "@/domain/inventory/commands";
import type { GatePass } from "@/domain/schema";
import { gatePassDoc } from "@/outputs/docs";
import { Button, Drawer, Field, Pill, Round, Segmented } from "@/ui/kit";
import { FDate, FPick, FText, useForm } from "@/ui/fields";
import { NumInput, formKeys } from "@/ui/form";
import { List, type Column } from "@/ui/list";
import { useOptions } from "@/ui/options";
import { AreaPage } from "@/ui/page";
import { Facts, FormError, History, Lines, PdfButton, useParam } from "@/ui/parts";
import { useCan, useMe, useQuery, useRun } from "@/ui/provider";
import { Status, statusOptions, statusText } from "@/ui/status";

interface Shown {
  g: GatePass;
  party: string;
  unit: string;
  what: string;
  over: number;
}

export default function PassesPage() {
  const { tenant, today } = useMe();
  const can = useCan();
  const [id, setId] = useParam("id");
  const [fresh, setFresh] = useParam("new");
  const rows = useQuery(
    (r) =>
      r
        .all("gatePasses")
        .filter((g) => g.tenantId === tenant.id)
        .map((g): Shown => ({ g, party: r.get("parties", g.partyId)?.name ?? "", unit: r.get("units", g.unitId)?.name ?? "", what: g.lines.map((l) => l.what).join(", "), over: g.status === "out" && g.returnable ? Math.max(0, diffDays(today, g.backBy)) : 0 }))
        .sort((a, b) => Number(b.g.status === "out") - Number(a.g.status === "out") || (a.g.number < b.g.number ? 1 : -1)),
    [tenant.id, today],
  );
  const columns: Column<Shown>[] = [
    { key: "number", label: "Gate pass", value: (x) => x.g.number },
    { key: "date", label: "Date", value: (x) => x.g.date, cell: (x) => fmtDay(x.g.date) },
    { key: "party", label: "To", value: (x) => x.party },
    { key: "what", label: "Goods", value: (x) => x.what },
    { key: "unit", label: "From", value: (x) => x.unit },
    { key: "back", label: "Back by", value: (x) => x.g.backBy, cell: (x) => (x.g.returnable ? fmtDay(x.g.backBy) : "Not returnable") },
    {
      key: "status",
      label: "Status",
      value: (x) => statusText("gatepass", x.g.status),
      cell: (x) => (x.over > 0 ? <Pill tone="bad">Out, {nDays(x.over)} late</Pill> : <Status of="gatepass" value={x.g.status} />),
    },
  ];
  const open = rows.find((x) => x.g.id === id);
  const late = rows.filter((x) => x.over > 0).length;
  return (
    <AreaPage
      area="stock"
      title="Gate passes"
      sub={`Goods sent out for repair, testing or sampling.${late ? ` ${late} ${late === 1 ? "is" : "are"} late coming back.` : ""}`}
      access={{ module: "inventory" }}
      tools={
        can("inventory", "create") && (
          <Button variant="dark" onClick={() => setFresh("1")}>
            <Plus size={16} aria-hidden /> New gate pass
          </Button>
        )
      }
    >
      <List
        rows={rows}
        columns={columns}
        rowKey={(x) => x.g.id}
        rowLabel={(x) => x.g.number}
        onOpen={(x) => setId(x.g.id)}
        searchHint="Search gate passes"
        filters={[
          { key: "status", label: "Status", options: [...statusOptions("gatepass"), { value: "late", label: "Late" }], test: (x, v) => (v === "late" ? x.over > 0 : x.g.status === v) },
          { key: "kind", label: "Kind", options: [{ value: "yes", label: "Returnable" }, { value: "no", label: "Not returnable" }], test: (x, v) => x.g.returnable === (v === "yes") },
        ]}
        exportName={can("inventory", "export") ? "gate-passes" : undefined}
      />
      <Drawer open={!!open} onClose={() => setId("")} width={680} title={open?.g.number ?? ""} sub={open && (open.g.returnable ? "Returnable" : "Not returnable")}>
        {open && <View key={open.g.id} x={open} />}
      </Drawer>
      <Drawer open={fresh === "1" && can("inventory", "create")} onClose={() => setFresh("")} width={680} title="New gate pass">
        {fresh === "1" && <Form onDone={setId} />}
      </Drawer>
    </AreaPage>
  );
}

function View({ x }: { x: Shown }) {
  const { g } = x;
  const can = useCan();
  const [back, setBack] = useState(false);
  const by = useQuery((r) => r.get("users", g.by)?.name ?? "", [g.by]);
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <Status of="gatepass" value={g.status} />
        {x.over > 0 && <Pill tone="bad">{nDays(x.over)} late</Pill>}
        <span className="flex-1" />
        <PdfButton small label="Gate pass" make={(r) => gatePassDoc(r, g.id)} />
        {g.status === "out" && g.returnable && can("inventory", "edit") && !back && (
          <Button small variant="dark" onClick={() => setBack(true)}>
            Goods came back
          </Button>
        )}
      </div>
      {back && <Back g={g} onDone={() => setBack(false)} />}
      <Facts
        rows={[
          ["To", x.party],
          ["From", x.unit],
          ["Purpose", g.purpose],
          ["Vehicle", g.vehicle],
          ["Date", fmtDay(g.date)],
          ["Back by", g.returnable ? fmtDay(g.backBy) : "Not returnable"],
          ["Raised by", by],
        ]}
      />
      <Lines label="Goods" head={["Goods", "Sent", ...(g.returnable ? ["Came back", "Still out"] : [])]} right={[1, 2, 3]} rows={g.lines.map((l) => ({ key: l.id, cells: [l.what, fmtQu(l.qty, l.uom), ...(g.returnable ? [fmtQ(l.returned, l.uom), fmtQ(l.qty - l.returned, l.uom)] : [])] }))} />
      <div>
        <h3 className="mb-3 text-[15px] font-medium">History</h3>
        <History id={g.id} />
      </div>
    </div>
  );
}

function Back({ g, onDone }: { g: GatePass; onDone: () => void }) {
  const run = useRun();
  const [back, setBack] = useState<(number | undefined)[]>(g.lines.map((l) => l.qty - l.returned));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = () => {
    const res = run(returnGatePass, { id: g.id, back: back.map((n) => n ?? 0) }, "Saved.");
    if (res.ok) onDone();
    else setErrors({ ...res.fields, "": res.message });
  };
  return (
    <form noValidate onSubmit={(e) => (e.preventDefault(), save())} onKeyDown={formKeys(save)} className="space-y-3 rounded-[20px] border border-line p-4" aria-label="Goods that came back">
      <FormError message={errors[""]} />
      {g.lines.map((l, n) => (
        <div key={l.id} className="grid grid-cols-[minmax(0,1fr)_150px] items-center gap-3">
          <span className="min-w-0">
            <span className="block truncate">{l.what}</span>
            <span className="block text-[12.5px] text-muted">
              {fmtQu(l.qty - l.returned, l.uom)} still out
            </span>
          </span>
          <NumInput aria-label={`Came back, ${l.what}`} scale={1000} unit={l.uom} disabled={l.returned === l.qty} value={back[n]} onChange={(v) => setBack(back.map((y, k) => (k === n ? v : y)))} />
        </div>
      ))}
      <div className="flex justify-end gap-2">
        <Button onClick={onDone}>Go back</Button>
        <Button variant="dark" type="submit">
          Save
        </Button>
      </div>
    </form>
  );
}

interface Line {
  key: number;
  what: string;
  uom: string;
  qty?: number;
}
function Form({ onDone }: { onDone: (id: string) => void }) {
  const run = useRun();
  const { today } = useMe();
  const opt = useOptions();
  const everyone = useQuery((r) => r.all("parties").filter((p) => p.active && p.status === "approved").map((p) => ({ value: p.id, label: p.name, note: p.city })), []);
  const uoms = useQuery((r) => [...new Set(r.all("uoms").map((u) => u.code))], []);
  const form = useForm(() => ({ date: today, unitId: opt.units[0]?.value ?? "", partyId: "", returnable: true, purpose: "", backBy: addDays(today, 14), vehicle: "", lines: [{ key: 0, what: "", uom: "pcs" }] as Line[] }));
  const { v, f, set, errors } = form;
  const put = (key: number, p: Partial<Line>) => set({ lines: v.lines.map((l) => (l.key === key ? { ...l, ...p } : l)) });
  const save = () => {
    const res = run(raiseGatePass, { date: v.date, unitId: v.unitId, partyId: v.partyId, returnable: v.returnable, purpose: v.purpose, backBy: v.returnable ? v.backBy : "", vehicle: v.vehicle, lines: v.lines.map((l) => ({ what: l.what, uom: l.uom, qty: l.qty ?? 0 })) }, "Gate pass made.");
    if (res.ok) onDone(res.out.id);
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <form noValidate onSubmit={(e) => (e.preventDefault(), save())} onKeyDown={formKeys(save)} className="space-y-5">
      <FormError message={errors[""]} />
      <Field label="Will the goods come back?">{() => <Segmented label="Will the goods come back?" value={v.returnable ? "yes" : "no"} onChange={(x) => set({ returnable: x === "yes" })} options={[{ value: "yes", label: "Returnable" }, { value: "no", label: "Not returnable" }]} />}</Field>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FPick label="To" required options={everyone} {...f("partyId")} />
        <FPick label="From" required options={opt.units} {...f("unitId")} />
        <FText label="Purpose" required placeholder="Motor rewinding" {...f("purpose")} />
        <FText label="Vehicle" {...f("vehicle")} />
        <FDate label="Date" required max={today} {...f("date")} />
        {v.returnable && <FDate label="Back by" required min={v.date} {...f("backBy")} />}
      </div>
      <fieldset>
        <legend className="mb-2 text-[13px] font-medium">Goods</legend>
        <div className="space-y-3">
          {v.lines.map((l, n) => {
            const err = errors[`lines.${n}.what`] ?? errors[`lines.${n}.qty`] ?? errors[`lines.${n}.uom`];
            return (
              <div key={l.key} className="rounded-2xl bg-well p-3">
                <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 sm:grid-cols-[minmax(0,1fr)_120px_96px_auto]">
                  <input className="input col-span-2 sm:col-span-1" aria-label={`Goods ${n + 1}`} placeholder="What is going out" value={l.what} onChange={(e) => put(l.key, { what: e.target.value })} />
                  <NumInput aria-label={`Quantity of goods ${n + 1}`} scale={1000} value={l.qty} onChange={(qty) => put(l.key, { qty })} />
                  <select className="input" aria-label={`Unit of goods ${n + 1}`} value={l.uom} onChange={(e) => put(l.key, { uom: e.target.value })}>
                    {uoms.map((u) => (
                      <option key={u}>{u}</option>
                    ))}
                  </select>
                  <Round label={`Remove goods ${n + 1}`} disabled={v.lines.length === 1} onClick={() => set({ lines: v.lines.filter((y) => y.key !== l.key) })}>
                    <Trash2 size={15} />
                  </Round>
                </div>
                {err && <p className="mt-1 text-[13px] text-bad-ink">{err}</p>}
              </div>
            );
          })}
        </div>
        <Button small className="mt-3" onClick={() => set({ lines: [...v.lines, { key: Math.max(...v.lines.map((y) => y.key)) + 1, what: "", uom: "pcs" }] })}>
          <Plus size={14} aria-hidden /> Add goods
        </Button>
      </fieldset>
      <Button variant="dark" type="submit">
        Make the gate pass
      </Button>
    </form>
  );
}
