"use client";

import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { fmtDay } from "@/engine/dates";
import { fmtMoney0 } from "@/engine/num";
import { countTotal, startCount } from "@/domain/inventory/commands";
import type { StockCount } from "@/domain/schema";
import { Button, Drawer } from "@/ui/kit";
import { FDate, FPick, useForm } from "@/ui/fields";
import { formKeys } from "@/ui/form";
import { List, type Column } from "@/ui/list";
import { useOptions } from "@/ui/options";
import { AreaPage } from "@/ui/page";
import { FormError, useParam } from "@/ui/parts";
import { useCan, useMe, useQuery, useRun } from "@/ui/provider";
import { Status, statusOptions, statusText } from "@/ui/status";

interface Shown {
  c: StockCount;
  place: string;
  unit: string;
  done: number;
  t: ReturnType<typeof countTotal>;
}

export default function CountsPage() {
  const { tenant } = useMe();
  const can = useCan();
  const router = useRouter();
  const [fresh, setFresh] = useParam("new");
  const rows = useQuery(
    (r) =>
      r
        .all("stockCounts")
        .filter((c) => c.tenantId === tenant.id)
        .map((c): Shown => ({ c, place: r.get("locations", c.locationId)?.name ?? "", unit: r.get("units", c.unitId)?.name ?? "", done: c.lines.filter((l) => l.counted !== null).length, t: countTotal(c) }))
        .sort((a, b) => (a.c.number < b.c.number ? 1 : -1)),
    [tenant.id],
  );
  const columns: Column<Shown>[] = [
    { key: "number", label: "Count", value: (x) => x.c.number },
    { key: "date", label: "Date", value: (x) => x.c.date, cell: (x) => fmtDay(x.c.date) },
    { key: "place", label: "Store", value: (x) => x.place },
    { key: "unit", label: "Unit", value: (x) => x.unit },
    { key: "done", label: "Counted", right: true, value: (x) => x.done, cell: (x) => `${x.done} of ${x.c.lines.length}` },
    { key: "diff", label: "Lines that differ", right: true, value: (x) => x.t.lines },
    { key: "net", label: "Net difference", right: true, value: (x) => x.t.net / 100, cell: (x) => (x.t.lines ? fmtMoney0(x.t.net) : "–") },
    { key: "status", label: "Status", value: (x) => statusText("count", x.c.status), cell: (x) => <Status of="count" value={x.c.status} /> },
  ];
  return (
    <AreaPage
      area="stock"
      title="Stock counts"
      sub="Count a store, explain each difference, and post it. Larger differences wait for approval."
      access={{ module: "inventory" }}
      tools={
        can("inventory", "create") && (
          <Button variant="dark" onClick={() => setFresh("1")}>
            <Plus size={16} aria-hidden /> Start a count
          </Button>
        )
      }
    >
      <List rows={rows} columns={columns} rowKey={(x) => x.c.id} rowLabel={(x) => x.c.number} onOpen={(x) => router.push(`/stock/counts/${x.c.id}`)} searchHint="Search counts" filters={[{ key: "status", label: "Status", options: statusOptions("count"), test: (x, v) => x.c.status === v }]} exportName={can("inventory", "export") ? "stock-counts" : undefined} />
      <Drawer open={fresh === "1" && can("inventory", "create")} onClose={() => setFresh("")} title="Start a count">
        {fresh === "1" && <Form onDone={(id) => router.push(`/stock/counts/${id}`)} />}
      </Drawer>
    </AreaPage>
  );
}

function Form({ onDone }: { onDone: (id: string) => void }) {
  const run = useRun();
  const { today } = useMe();
  const opt = useOptions();
  const form = useForm({ date: today, locationId: "" });
  const { v, f, errors } = form;
  const save = () => {
    const res = run(startCount, v, "Count started.");
    if (res.ok) onDone(res.out.id);
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <form noValidate onSubmit={(e) => (e.preventDefault(), save())} onKeyDown={formKeys(save)} className="space-y-5">
      <FormError message={errors[""]} />
      <FPick label="Store" required options={opt.locations} {...f("locationId")} />
      <FDate label="Date" required max={today} {...f("date")} />
      <p className="text-muted">The books are copied as they stand now. Stop movements in the store until the count is posted.</p>
      <Button variant="dark" type="submit">
        Start
      </Button>
    </form>
  );
}
