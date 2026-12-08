"use client";

import { useState } from "react";
import Link from "next/link";
import { Plus } from "lucide-react";
import { fmtDay, fmtDayShort } from "@/engine/dates";
import { fmtPct, fmtQu, ratioBp } from "@/engine/num";
import { closeSpinLot, openSpinLot } from "@/domain/spinning/commands";
import { lotRow, lotRows, type LotRow } from "@/domain/spinning/queries";
import { posted } from "@/domain/production/queries";
import { Button, Drawer } from "@/ui/kit";
import { FArea, FDate, FPick, FText, useForm } from "@/ui/fields";
import { List, type Column } from "@/ui/list";
import { EntryDrawer, Figure, NoUnit, useUnit } from "@/ui/make";
import { useOptions } from "@/ui/options";
import { AreaPage } from "@/ui/page";
import { Facts, FormError, History, Lines, useParam } from "@/ui/parts";
import { useCan, useMe, useQuery, useRun } from "@/ui/provider";
import { Status, statusOptions, statusText } from "@/ui/status";
import type { Unit } from "@/domain/schema";

export default function LotsPage() {
  const u = useUnit("spinning");
  return (
    <AreaPage area="spinning" title="Yarn lots" sub="One count from one mixing, kept apart from start to finish so shade and strength stay the same." access={{ module: "spinning" }}>
      {u ? <Lots unit={u.unit} mine={u.mine} /> : <NoUnit dept="spinning" />}
    </AreaPage>
  );
}
interface Shown extends LotRow {
  yarn: string;
  mix: string;
  order: string;
}
function Lots({ unit, mine }: { unit: Unit; mine: boolean }) {
  const { tenant } = useMe();
  const can = useCan();
  const [id, setId] = useParam("id");
  const [adding, setAdding] = useParam("new");
  const rows = useQuery((r) => lotRows(r, tenant.id).filter((x) => x.lot.unitId === unit.id).map((x): Shown => ({ ...x, yarn: r.get("items", x.lot.itemId)?.name ?? "", mix: r.get("items", x.lot.mixItemId)?.name ?? "", order: r.get("salesOrders", x.lot.orderId)?.buyerPo ?? "" })), [tenant.id, unit.id]);
  const wasteBp = (x: LotRow) => ratioBp(x.waste, x.packed + x.waste);
  const columns: Column<Shown>[] = [
    { key: "code", label: "Lot", value: (x) => x.lot.code },
    { key: "yarn", label: "Yarn", value: (x) => x.yarn },
    { key: "mix", label: "Mixing", value: (x) => x.mix, roomy: true, wideOnly: true },
    { key: "date", label: "Opened", value: (x) => x.lot.date, cell: (x) => fmtDayShort(x.lot.date), wideOnly: true },
    { key: "packed", label: "Packed", right: true, value: (x) => x.packed / 1000, cell: (x) => fmtQu(x.packed, "kg") },
    { key: "waste", label: "Hard waste", right: true, value: (x) => wasteBp(x) / 100, cell: (x) => fmtPct(wasteBp(x), 2), wideOnly: true },
    { key: "test", label: "Last test", value: (x) => (x.test ? statusText("lab", x.test.result) : "Not tested") },
    { key: "order", label: "Order", value: (x) => x.order, cell: (x) => x.order || "Stock", roomy: true, wideOnly: true },
    { key: "status", label: "Status", value: (x) => statusText("spinlot", x.lot.status), cell: (x) => <Status of="spinlot" value={x.lot.status} /> },
  ];
  const open = rows.find((x) => x.lot.id === id);
  return (
    <>
      <List
        rows={rows}
        columns={columns}
        rowKey={(x) => x.lot.id}
        rowLabel={(x) => x.lot.code}
        onOpen={(x) => setId(x.lot.id)}
        searchHint="Search yarn lots"
        filters={[
          { key: "status", label: "Status", options: statusOptions("spinlot"), test: (x, v) => x.lot.status === v },
          { key: "test", label: "Last test", options: statusOptions("lab"), test: (x, v) => x.test?.result === v },
        ]}
        exportName={can("spinning", "export") ? "yarn-lots" : undefined}
        actions={
          can("spinning", "create") &&
          mine && (
            <Button variant="dark" onClick={() => setAdding("1")}>
              <Plus size={16} aria-hidden /> New lot
            </Button>
          )
        }
      />
      <Drawer open={!!open} onClose={() => setId("")} width={720} title={open?.lot.code ?? ""} sub={open?.yarn}>
        {open && <One x={open} mine={mine} />}
      </Drawer>
      <Drawer open={adding === "1"} onClose={() => setAdding("")} width={560} title="New yarn lot">
        {adding === "1" && <NewLot unit={unit} onDone={(i) => (setAdding(""), setId(i))} />}
      </Drawer>
    </>
  );
}
function One({ x, mine }: { x: Shown; mine: boolean }) {
  const can = useCan();
  const run = useRun();
  const { today } = useMe();
  const [entry, setEntry] = useState("");
  const d = useQuery((r) => ({ row: lotRow(r, x.lot), entries: posted(r.by("productions", "ref", x.lot.id)).sort((a, b) => (a.number < b.number ? 1 : -1)).slice(0, 12), tests: [...r.by("labTests", "lot", x.lot.id)].reverse().slice(0, 6), orderId: x.lot.orderId }), [x.lot]);
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <Status of="spinlot" value={x.lot.status} />
        <span className="flex-1" />
        {x.lot.status === "running" && mine && can("spinning", "create") && (
          <Link className="text-[13.5px] font-medium underline underline-offset-4" href={`/spinning/packing?new=${x.lot.id}`}>
            Pack cones
          </Link>
        )}
        {x.lot.status === "running" && mine && can("spinning", "edit") && (
          <Button small onClick={() => run(closeSpinLot, { id: x.lot.id, date: today }, `Lot ${x.lot.code} closed.`)}>
            Close lot
          </Button>
        )}
      </div>
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <Figure label="Packed" value={fmtQu(x.packed, "kg")} />
        <Figure label="Packages" value={x.packages} />
        <Figure label="Hard waste" value={fmtPct(ratioBp(x.waste, x.packed + x.waste), 2)} />
        <Figure label="Last packed" value={x.lastPacked ? fmtDayShort(x.lastPacked) : "–"} />
      </div>
      <Facts
        rows={[
          ["Mixing", x.mix],
          ["Yarn expected from fibre", fmtPct(x.lot.realisationBp)],
          ["Opened", fmtDay(x.lot.date)],
          ["Closed", x.lot.closedOn ? fmtDay(x.lot.closedOn) : ""],
          ["For", x.order || "Stock"],
          ["Note", x.lot.note],
        ]}
      />
      {d.tests.length > 0 && (
        <section>
          <h3 className="mb-2 text-[15px] font-medium">Laboratory</h3>
          <Lines label="Tests" head={["Test", "Date", "Count", "Strength product", "Result"]} right={[2, 3]} rows={d.tests.map((t) => ({ key: t.id, cells: [t.number, fmtDayShort(t.date), t.values.ne ? (t.values.ne / 100).toFixed(2) : "–", t.values.csp ? Math.round(t.values.csp / 100) : "–", <Status key="r" of="lab" value={t.result} />] }))} />
        </section>
      )}
      <section>
        <h3 className="mb-2 text-[15px] font-medium">Last packed</h3>
        <Lines label="Packing entries" head={["Entry", "Date", "Packages", "Weight"]} right={[2, 3]} onRow={setEntry} rows={d.entries.map((p) => ({ key: p.id, cells: [p.number, `${fmtDayShort(p.date)}, ${p.shift}`, p.outputs[0]?.pieces.length ?? 0, fmtQu(p.outputs[0]?.qty ?? 0, "kg")] }))} />
      </section>
      <History id={x.lot.id} />
      <EntryDrawer id={entry} onClose={() => setEntry("")} />
    </div>
  );
}
function NewLot({ unit, onDone }: { unit: Unit; onDone: (id: string) => void }) {
  const run = useRun();
  const { today } = useMe();
  const o = useOptions();
  const form = useForm({ date: today, itemId: "", mixItemId: "", code: "", orderId: "", note: "" });
  const save = () => {
    const res = run(openSpinLot, { ...form.v, unitId: unit.id }, "Yarn lot opened.");
    if (res.ok) onDone(res.out.id);
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <div className="space-y-4">
      <FPick label="Yarn" required options={o.items("yarn")} {...form.f("itemId")} />
      <FPick label="Mixing" required options={o.items("mixing")} {...form.f("mixItemId")} />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FText label="Lot code" required hint="Printed on every bag" {...form.f("code")} />
        <FDate label="Opened on" required max={today} {...form.f("date")} />
      </div>
      <FPick label="For order" clearable placeholder="Stock" options={o.openOrders} {...form.f("orderId")} />
      <FArea label="Note" {...form.f("note")} />
      <FormError message={form.errors[""]} />
      <div className="flex justify-end">
        <Button variant="dark" onClick={save}>
          Open lot
        </Button>
      </div>
    </div>
  );
}
