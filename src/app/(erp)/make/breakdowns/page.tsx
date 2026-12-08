"use client";

import { useState } from "react";
import Link from "next/link";
import { addDays, fmtMoment } from "@/engine/dates";
import { closeBreakdown, takeBreakdown } from "@/domain/floor/commands";
import { minutesBetween } from "@/domain/production/shift";
import type { Breakdown } from "@/domain/schema";
import { DEPT_INFO } from "@/config/modules";
import { Button, Drawer } from "@/ui/kit";
import { FArea, FNum, useForm } from "@/ui/fields";
import { List, type Column } from "@/ui/list";
import { Figure } from "@/ui/make";
import { AreaPage } from "@/ui/page";
import { Facts, FormError, History, useParam } from "@/ui/parts";
import { useCan, useMe, useNow, useQuery, useRun } from "@/ui/provider";
import { Status, statusOptions, statusText } from "@/ui/status";
import { spanText } from "@/ui/stops";

interface Shown {
  b: Breakdown;
  machine: string;
  unit: string;
  by: string;
  taker: string;
  closer: string;
  /** Minutes from report to close, or to now while open. */
  took: number;
}
export default function BreakdownsPage() {
  const can = useCan();
  const now = useNow();
  const { today, tenant } = useMe();
  const [id, setId] = useParam("id");
  const rows = useQuery(
    (r) =>
      r
        .all("breakdowns")
        .filter((b) => b.tenantId === tenant.id)
        .map((b): Shown => ({ b, machine: r.get("machines", b.machineId)?.code ?? "", unit: r.get("units", b.unitId)?.name ?? "", by: r.get("users", b.by)?.name ?? "", taker: r.get("users", b.takenBy)?.name ?? "", closer: r.get("users", b.closedBy)?.name ?? "", took: minutesBetween(b.openedAt, b.closedAt || now) }))
        .sort((a, b) => Number(a.b.status === "closed") - Number(b.b.status === "closed") || (a.b.openedAt < b.b.openedAt ? 1 : -1)),
    [tenant.id, now],
  );
  const closed = rows.filter((x) => x.b.status === "closed" && x.b.date >= addDays(today, -30));
  const mttr = closed.length ? Math.round(closed.reduce((a, x) => a + x.took, 0) / closed.length) : 0;
  const columns: Column<Shown>[] = [
    { key: "number", label: "Breakdown", value: (x) => x.b.number },
    { key: "machine", label: "Machine", value: (x) => x.machine },
    { key: "dept", label: "Department", value: (x) => DEPT_INFO[x.b.dept].name, wideOnly: true, roomy: true },
    { key: "what", label: "What happened", value: (x) => x.b.what, cell: (x) => `${x.b.urgent ? "Urgent: " : ""}${x.b.what}`, wideOnly: true },
    { key: "at", label: "Reported", value: (x) => x.b.openedAt, cell: (x) => fmtMoment(x.b.openedAt) },
    { key: "took", label: "Down for", right: true, value: (x) => x.took, cell: (x) => spanText(x.took) },
    { key: "taker", label: "Taken up by", value: (x) => x.taker, roomy: true, wideOnly: true },
    { key: "status", label: "Status", value: (x) => statusText("breakdown", x.b.status), cell: (x) => <Status of="breakdown" value={x.b.status} /> },
  ];
  const open = rows.find((x) => x.b.id === id);
  return (
    <AreaPage area="make" title="Breakdowns" sub="Reported from the floor, taken up by maintenance and closed with what was done." access={{ module: "floor" }}>
      <div className="space-y-5">
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          <Figure className="!bg-white shadow-card" label="Not taken up" value={rows.filter((x) => x.b.status === "open").length} />
          <Figure className="!bg-white shadow-card" label="Being repaired" value={rows.filter((x) => x.b.status === "working").length} />
          <Figure className="!bg-white shadow-card" label="Closed, 30 days" value={closed.length} />
          <Figure className="!bg-white shadow-card" label="Mean time to repair" value={mttr ? spanText(mttr) : "–"} note="Report to close, 30 days" />
        </div>
        <List
          rows={rows}
          columns={columns}
          rowKey={(x) => x.b.id}
          rowLabel={(x) => x.b.number}
          onOpen={(x) => setId(x.b.id)}
          searchHint="Search breakdowns or machines"
          filters={[
            { key: "status", label: "Status", options: statusOptions("breakdown"), test: (x, v) => x.b.status === v },
            { key: "dept", label: "Department", options: (["spinning", "weaving", "knitting"] as const).map((d) => ({ value: d, label: DEPT_INFO[d].name })), test: (x, v) => x.b.dept === v },
          ]}
          exportName={can("floor", "export") ? "breakdowns" : undefined}
        />
        <Drawer open={!!open} onClose={() => setId("")} width={620} title={open?.b.number ?? ""} sub={open && `${open.machine}, ${open.unit}`}>
          {open && <One key={open.b.id} x={open} />}
        </Drawer>
      </div>
    </AreaPage>
  );
}
function One({ x }: { x: Shown }) {
  const can = useCan();
  const run = useRun();
  const now = useNow();
  const { user } = useMe();
  const [closing, setClosing] = useState(false);
  const [error, setError] = useState<string>();
  const { b } = x;
  const may = can("floor", "edit") && (user.unitIds.length === 0 || user.unitIds.includes(b.unitId));
  const form = useForm({ action: "", minutes: Math.max(1, minutesBetween(b.openedAt, now)) as number | undefined });
  const take = () => {
    const res = run(takeBreakdown, { id: b.id, at: now }, `${b.number} taken up.`);
    if (!res.ok) setError(res.message);
  };
  const close = () => {
    const res = run(closeBreakdown, { id: b.id, action: form.v.action, minutes: form.v.minutes ?? 0 }, `${b.number} closed.`);
    if (res.ok) setClosing(false);
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <Status of="breakdown" value={b.status} />
        {b.urgent && <span className="text-[13.5px] font-medium text-bad-ink">Urgent</span>}
        <span className="flex-1" />
        {may && b.status === "open" && (
          <Button small variant="dark" onClick={take}>
            Take it up
          </Button>
        )}
        {may && b.status !== "closed" && !closing && (
          <Button small variant={b.status === "working" ? "dark" : "line"} onClick={() => setClosing(true)}>
            Close
          </Button>
        )}
      </div>
      <FormError message={error} />
      <p className="text-[16px]">{b.what}</p>
      {b.photo && (
        // A data address, so the image component has nothing to optimise.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={b.photo} alt={`Photo of ${x.machine} from the floor`} className="max-h-72 rounded-[18px] border border-line" />
      )}
      <Facts
        rows={[
          ["Machine", <Link key="m" className="underline underline-offset-2" href={`/masters/machines?id=${b.machineId}`}>{x.machine}</Link>],
          ["Reported by", `${x.by}, ${fmtMoment(b.openedAt)}`],
          ["Taken up", b.takenAt ? `${x.taker}, ${fmtMoment(b.takenAt)}` : "Not yet"],
          ["Closed", b.closedAt ? `${x.closer}, ${fmtMoment(b.closedAt)}` : "Not yet"],
          ["Down for", spanText(x.took)],
          ["What was done", b.action || "–"],
        ]}
      />
      {closing && (
        <section className="space-y-4 rounded-[20px] border border-line p-4">
          <h3 className="text-[15px] font-medium">Close the breakdown</h3>
          <FArea label="What was done" required rows={3} {...form.f("action")} />
          <FNum label="Minutes the machine stood" required dp={0} unit="min" hint="From the report to running again." {...form.f("minutes")} />
          <FormError message={form.errors[""]} />
          <div className="flex justify-end gap-2">
            <Button onClick={() => setClosing(false)}>Not yet</Button>
            <Button variant="dark" onClick={close}>
              Close breakdown
            </Button>
          </div>
        </section>
      )}
      <History id={b.id} />
    </div>
  );
}
