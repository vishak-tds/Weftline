"use client";

import { DoorOpen, PackagePlus } from "lucide-react";
import { diffDays, fmtDay, fmtMoment } from "@/engine/dates";
import { fmtQty, fmtQu } from "@/engine/num";
import { gateIn, gateOut } from "@/domain/procurement/commands";
import { lineOpen } from "@/domain/procurement/queries";
import type { GateEntry } from "@/domain/schema";
import { Button, ButtonLink, Drawer } from "@/ui/kit";
import { FDate, FNum, FPick, FText, useForm } from "@/ui/fields";
import { formKeys } from "@/ui/form";
import { List, type Column } from "@/ui/list";
import { AreaPage } from "@/ui/page";
import { Facts, FormError, History, Lines, useParam } from "@/ui/parts";
import { useCan, useMe, useQuery, useRun } from "@/ui/provider";
import { Status, statusOptions, statusText } from "@/ui/status";

interface Shown {
  g: GateEntry;
  party: string;
  unit: string;
  po: string;
}

export default function GatePage() {
  const { tenant } = useMe();
  const can = useCan();
  const [id, setId] = useParam("id");
  const [fresh, setFresh] = useParam("new");
  const rows = useQuery(
    (r) =>
      r
        .all("gateEntries")
        .filter((g) => g.tenantId === tenant.id)
        .map((g): Shown => ({ g, party: r.get("parties", g.partyId)?.name ?? "", unit: r.get("units", g.unitId)?.name ?? "", po: r.get("purchaseOrders", g.poId)?.number ?? "" }))
        .sort((a, b) => (a.g.number < b.g.number ? 1 : -1)),
    [tenant.id],
  );
  const columns: Column<Shown>[] = [
    { key: "number", label: "Entry", value: (x) => x.g.number },
    { key: "vehicle", label: "Vehicle", value: (x) => x.g.vehicle },
    { key: "party", label: "Supplier", value: (x) => x.party },
    { key: "challan", label: "Challan", value: (x) => x.g.challan },
    { key: "unit", label: "Unit", value: (x) => x.unit, wideOnly: true },
    { key: "in", label: "Came", value: (x) => x.g.inAt, cell: (x) => fmtMoment(x.g.inAt) },
    { key: "net", label: "Net weight", right: true, value: (x) => (x.g.gross - x.g.tare) / 1000, cell: (x) => (x.g.gross ? `${fmtQty(x.g.gross - x.g.tare)} kg` : "–") },
    { key: "status", label: "Status", value: (x) => statusText("gate", x.g.status), cell: (x) => <Status of="gate" value={x.g.status} /> },
  ];
  const open = rows.find((x) => x.g.id === id);
  return (
    <AreaPage
      area="supply"
      title="Gate entry"
      sub="Vehicles in and out. Goods are received against a gate entry."
      access={{ module: "procurement" }}
      tools={
        can("procurement", "create") && (
          <Button variant="dark" onClick={() => setFresh("1")}>
            <DoorOpen size={16} aria-hidden /> Vehicle in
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
        searchHint="Search vehicles, challans"
        filters={[
          { key: "status", label: "Status", options: statusOptions("gate"), test: (x, v) => x.g.status === v },
          { key: "unit", label: "Unit", options: [...new Map(rows.map((x) => [x.g.unitId, x.unit]))].map(([value, label]) => ({ value, label })), test: (x, v) => x.g.unitId === v },
        ]}
        exportName={can("procurement", "export") ? "gate-entries" : undefined}
      />
      <Drawer open={!!open} onClose={() => setId("")} width={600} title={open?.g.vehicle ?? ""} sub={open && `${open.g.number} · ${open.party}`}>
        {open && <View x={open} />}
      </Drawer>
      <Drawer open={!!fresh && can("procurement", "create")} onClose={() => setFresh("")} width={600} title="Vehicle in">
        {fresh && <Form poId={fresh === "1" ? "" : fresh} onDone={setId} />}
      </Drawer>
    </AreaPage>
  );
}

function View({ x }: { x: Shown }) {
  const { g } = x;
  const run = useRun();
  const can = useCan();
  const { today } = useMe();
  const grns = useQuery((r) => r.by("grns", "gate", g.id).map((d) => ({ id: d.id, number: d.number, status: d.status })), [g.id]);
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <Status of="gate" value={g.status} />
        <span className="flex-1" />
        {g.status === "inside" && can("inventory", "post") && (
          <ButtonLink small variant="dark" href={`/supply/receipts/new?gate=${g.id}`}>
            <PackagePlus size={15} aria-hidden /> Receive the goods
          </ButtonLink>
        )}
        {g.status === "received" && can("procurement", "create") && (
          <Button small variant="dark" onClick={() => run(gateOut, { id: g.id }, "Vehicle marked as left.")}>
            Vehicle out
          </Button>
        )}
      </div>
      <Facts
        rows={[
          ["Purchase order", x.po],
          ["Challan", g.challan],
          ["Came", fmtMoment(g.inAt)],
          ["Left", g.outAt ? fmtMoment(g.outAt) : g.status === "inside" && diffDays(today, g.date) > 0 ? `Inside ${diffDays(today, g.date)} days` : "Still inside"],
          ["Driver", g.driver],
          ["Unit", x.unit],
          ["Loaded", g.gross ? `${fmtQty(g.gross)} kg` : ""],
          ["Empty", g.tare ? `${fmtQty(g.tare)} kg` : ""],
          ["Net on the weighbridge", g.gross ? `${fmtQty(g.gross - g.tare)} kg` : "Not weighed"],
        ]}
      />
      <div className="flex flex-wrap gap-2">
        <ButtonLink small href={`/supply/orders/${g.poId}`}>
          Open {x.po}
        </ButtonLink>
        {can("inventory") &&
          grns.map((d) => (
            <ButtonLink key={d.id} small href={`/supply/receipts/${d.id}`}>
              Receipt {d.number}
              {d.status === "cancelled" ? ", cancelled" : ""}
            </ButtonLink>
          ))}
      </div>
      <div>
        <h3 className="mb-3 text-[15px] font-medium">History</h3>
        <History id={g.id} />
      </div>
    </div>
  );
}

function Form({ poId, onDone }: { poId: string; onDone: (id: string) => void }) {
  const run = useRun();
  const { today, tenant } = useMe();
  const { pos, options } = useQuery(
    (r) => {
      const pos = r
        .by("purchaseOrders", "status", "open")
        .filter((p) => p.tenantId === tenant.id)
        .sort((a, b) => (a.dueOn < b.dueOn ? -1 : 1));
      return { pos: new Map(pos.map((p) => [p.id, { p, lines: p.lines.map((l) => ({ l, item: r.get("items", l.itemId) })) }])), options: pos.map((p) => ({ value: p.id, label: p.number, note: `${r.get("parties", p.partyId)?.name}, due ${fmtDay(p.dueOn)}` })) };
    },
    [tenant.id],
  );
  const form = useForm({ date: today, poId: pos.has(poId) ? poId : "", challan: "", vehicle: "", driver: "", gross: undefined as number | undefined, tare: undefined as number | undefined });
  const { v, f, errors } = form;
  const po = pos.get(v.poId);
  const save = () => {
    const res = run(gateIn, { ...v, gross: v.gross ?? 0, tare: v.tare ?? 0 }, "Vehicle entered.");
    if (res.ok) onDone(res.out.id);
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <form noValidate onSubmit={(e) => (e.preventDefault(), save())} onKeyDown={formKeys(save)} className="space-y-5">
      <FormError message={errors[""]} />
      <FPick label="Purchase order" required options={options} {...f("poId")} />
      {po && <Lines label="Goods still to come" head={["Goods", "Still to come"]} right={[1]} rows={po.lines.map(({ l, item }) => ({ key: l.id, cells: [item?.name, fmtQu(lineOpen(l), item?.uom)] }))} />}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FText label="Vehicle number" required placeholder="GJ 03 AB 1234" {...f("vehicle")} />
        <FText label="Supplier's challan" required {...f("challan")} />
        <FText label="Driver" {...f("driver")} />
        <FDate label="Date" required max={today} {...f("date")} />
        <FNum label="Loaded weight" scale={1000} unit="kg" {...f("gross")} />
        <FNum label="Empty weight" scale={1000} unit="kg" {...f("tare")} />
      </div>
      <Button variant="dark" type="submit">
        Save gate entry
      </Button>
    </form>
  );
}
