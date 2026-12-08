"use client";

import { useState } from "react";
import Link from "next/link";
import { fmtDay, fmtMoment } from "@/engine/dates";
import { closeCheck } from "@/domain/floor/commands";
import type { FloorCheck } from "@/domain/schema";
import { DEPT_INFO } from "@/config/modules";
import { Button, Drawer } from "@/ui/kit";
import { FArea, useForm } from "@/ui/fields";
import { List, type Column } from "@/ui/list";
import { Figure } from "@/ui/make";
import { AreaPage } from "@/ui/page";
import { Facts, FormError, History, useParam } from "@/ui/parts";
import { useCan, useMe, useQuery, useRun } from "@/ui/provider";
import { Status, statusOptions, statusText } from "@/ui/status";

interface Shown {
  c: FloorCheck;
  unit: string;
  machine: string;
  pkg: string;
  defect: string;
  by: string;
  closer: string;
}
export default function ChecksPage() {
  const can = useCan();
  const { tenant } = useMe();
  const [id, setId] = useParam("id");
  const rows = useQuery(
    (r) =>
      r
        .all("floorChecks")
        .filter((c) => c.tenantId === tenant.id)
        .map((c): Shown => ({ c, unit: r.get("units", c.unitId)?.name ?? "", machine: r.get("machines", c.machineId)?.code ?? "", pkg: r.get("pkgs", c.pkgId)?.code ?? "", defect: r.get("defects", c.defectId)?.name ?? "", by: r.get("users", c.by)?.name ?? "", closer: r.get("users", c.closedBy)?.name ?? "" }))
        .sort((a, b) => Number(a.c.status === "closed") - Number(b.c.status === "closed") || (a.c.at < b.c.at ? 1 : -1)),
    [tenant.id],
  );
  const columns: Column<Shown>[] = [
    { key: "number", label: "Note", value: (x) => x.c.number },
    { key: "what", label: "What was seen", value: (x) => x.c.what },
    { key: "defect", label: "Fault", value: (x) => x.defect, cell: (x) => x.defect || "–", wideOnly: true },
    { key: "where", label: "Machine or package", value: (x) => x.machine || x.pkg, cell: (x) => [x.machine, x.pkg].filter(Boolean).join(", ") || "–", wideOnly: true, roomy: true },
    { key: "dept", label: "Department", value: (x) => DEPT_INFO[x.c.dept].name, wideOnly: true, roomy: true },
    { key: "at", label: "Sent", value: (x) => x.c.at, cell: (x) => fmtMoment(x.c.at) },
    { key: "photo", label: "Photo", value: (x) => (x.c.photo ? "Yes" : "No"), wideOnly: true },
    { key: "status", label: "Status", value: (x) => statusText("check", x.c.status), cell: (x) => <Status of="check" value={x.c.status} /> },
  ];
  const open = rows.find((x) => x.c.id === id);
  return (
    <AreaPage area="make" title="Quality notes" sub="What the floor saw and photographed, and what the quality team did about it." access={{ module: "floor" }}>
      <div className="space-y-5">
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          <Figure className="!bg-white shadow-card" label="Open" value={rows.filter((x) => x.c.status === "open").length} />
          <Figure className="!bg-white shadow-card" label="With a photo" value={rows.filter((x) => x.c.photo).length} />
          <Figure className="!bg-white shadow-card" label="Closed" value={rows.filter((x) => x.c.status === "closed").length} />
          <Figure className="!bg-white shadow-card" label="All notes" value={rows.length} />
        </div>
        <List
          rows={rows}
          columns={columns}
          rowKey={(x) => x.c.id}
          rowLabel={(x) => x.c.number}
          onOpen={(x) => setId(x.c.id)}
          searchHint="Search notes"
          filters={[
            { key: "status", label: "Status", options: statusOptions("check"), test: (x, v) => x.c.status === v },
            { key: "dept", label: "Department", options: (["spinning", "weaving", "knitting"] as const).map((d) => ({ value: d, label: DEPT_INFO[d].name })), test: (x, v) => x.c.dept === v },
          ]}
          exportName={can("floor", "export") ? "quality-notes" : undefined}
        />
        <Drawer open={!!open} onClose={() => setId("")} width={620} title={open?.c.number ?? ""} sub={open && `${open.unit}, shift ${open.c.shift}`}>
          {open && <One key={open.c.id} x={open} />}
        </Drawer>
      </div>
    </AreaPage>
  );
}
function One({ x }: { x: Shown }) {
  const can = useCan();
  const run = useRun();
  const { user } = useMe();
  const [closing, setClosing] = useState(false);
  const form = useForm({ action: "" });
  const { c } = x;
  const may = can("floor", "edit") && (user.unitIds.length === 0 || user.unitIds.includes(c.unitId));
  const close = () => {
    const res = run(closeCheck, { id: c.id, action: form.v.action }, `${c.number} closed.`);
    if (res.ok) setClosing(false);
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <Status of="check" value={c.status} />
        <span className="flex-1" />
        {may && c.status === "open" && !closing && (
          <Button small variant="dark" onClick={() => setClosing(true)}>
            Close with action
          </Button>
        )}
      </div>
      <p className="text-[16px]">{c.what}</p>
      {c.photo ? (
        // A data address, so the image component has nothing to optimise.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={c.photo} alt={`Photo sent with ${c.number}`} className="max-h-80 rounded-[18px] border border-line" />
      ) : (
        <p className="text-muted">No photo was sent with this note.</p>
      )}
      <Facts
        rows={[
          ["Fault", x.defect || "Not named"],
          ["Machine", x.machine || "–"],
          ["Package", x.pkg ? <Link key="p" className="underline underline-offset-2" href={`/stock/trace?code=${encodeURIComponent(x.pkg)}`}>{x.pkg}</Link> : "–"],
          ["Sent by", `${x.by}, ${fmtMoment(c.at)}`],
          ["Closed", c.closedOn ? `${x.closer}, ${fmtDay(c.closedOn)}` : "Not yet"],
          ["Action", c.action || "–"],
        ]}
      />
      {closing && (
        <section className="space-y-4 rounded-[20px] border border-line p-4">
          <FArea label="What was done" required rows={3} {...form.f("action")} />
          <FormError message={form.errors[""]} />
          <div className="flex justify-end gap-2">
            <Button onClick={() => setClosing(false)}>Not yet</Button>
            <Button variant="dark" onClick={close}>
              Close note
            </Button>
          </div>
        </section>
      )}
      <History id={c.id} />
    </div>
  );
}
