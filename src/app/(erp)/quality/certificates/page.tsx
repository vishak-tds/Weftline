"use client";

import { useState } from "react";
import Link from "next/link";
import { Plus } from "lucide-react";
import { diffDays, fmtDay, fmtDayShort } from "@/engine/dates";
import { saveCertificate } from "@/domain/quality/commands";
import { certState } from "@/domain/quality/queries";
import type { Certificate } from "@/domain/schema";
import { Button, Drawer, Segmented, cx } from "@/ui/kit";
import { FArea, FDate, FPick, FText, useForm } from "@/ui/fields";
import { List, type Column } from "@/ui/list";
import { Figure } from "@/ui/make";
import { AreaPage } from "@/ui/page";
import { Facts, FormError, History, useParam } from "@/ui/parts";
import { useCan, useMe, useQuery, useRun } from "@/ui/provider";
import { Status, statusOptions, statusText } from "@/ui/status";

const KIND_NAME: Record<Certificate["kind"], string> = { site: "Site", product: "Shipment" };

export default function CertificatesPage() {
  return (
    <AreaPage area="quality" title="Certificates" sub="Site certificates held by each unit and shipment certificates issued for an order. Renew a site certificate before it ends; buyers ask for it with every order." access={{ module: "quality" }}>
      <Certs />
    </AreaPage>
  );
}

interface Row {
  x: Certificate;
  state: "valid" | "soon" | "ended";
  units: string;
  order: string;
}
function Certs() {
  const can = useCan();
  const { tenant, today } = useMe();
  const [id, setId] = useParam("id");
  const [adding, setAdding] = useParam("new");
  const rows = useQuery(
    (r) =>
      r
        .all("certs")
        .filter((x) => x.tenantId === tenant.id)
        .sort((a, b) => (a.validTo < b.validTo ? -1 : 1))
        .map((x): Row => ({ x, state: certState(x, today), units: x.unitIds.map((u) => r.get("units", u)?.code ?? "").join(", "), order: x.orderId ? (r.get("salesOrders", x.orderId)?.buyerPo ?? "") : "" })),
    [tenant.id, today],
  );
  const columns: Column<Row>[] = [
    { key: "standard", label: "Standard", value: (x) => x.x.standard },
    { key: "kind", label: "Kind", value: (x) => KIND_NAME[x.x.kind], roomy: true },
    { key: "number", label: "Number", value: (x) => x.x.number, wideOnly: true },
    { key: "covers", label: "Covers", value: (x) => (x.x.kind === "site" ? x.units : x.order) },
    { key: "issuer", label: "Issued by", value: (x) => x.x.issuer, wideOnly: true },
    { key: "to", label: "Valid to", value: (x) => x.x.validTo, cell: (x) => fmtDayShort(x.x.validTo) },
    { key: "state", label: "Status", value: (x) => statusText("cert", x.state), cell: (x) => <Status of="cert" value={x.state} /> },
  ];
  const open = rows.find((x) => x.x.id === id);
  const soon = rows.filter((x) => x.state === "soon").length;
  const ended = rows.filter((x) => x.state === "ended").length;
  return (
    <>
      <div className="mb-5 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <Figure label="Site certificates" value={rows.filter((x) => x.x.kind === "site").length} />
        <Figure label="Shipment certificates" value={rows.filter((x) => x.x.kind === "product").length} />
        <Figure label="End within two months" value={soon} />
        <Figure label="Ended" value={ended} />
      </div>
      <List
        rows={rows}
        columns={columns}
        rowKey={(x) => x.x.id}
        rowLabel={(x) => `${x.x.standard} ${x.x.number}`}
        onOpen={(x) => setId(x.x.id)}
        searchHint="Search certificates"
        filters={[
          { key: "state", label: "Status", options: statusOptions("cert"), test: (x, v) => x.state === v },
          { key: "kind", label: "Kind", options: Object.entries(KIND_NAME).map(([value, label]) => ({ value, label })), test: (x, v) => x.x.kind === v },
        ]}
        exportName={can("quality", "export") ? "certificates" : undefined}
        actions={
          can("quality", "edit") && (
            <Button variant="dark" onClick={() => setAdding("1")}>
              <Plus size={16} aria-hidden /> Add a certificate
            </Button>
          )
        }
      />
      <Drawer open={!!open} onClose={() => setId("")} width={680} title={open ? `${open.x.standard}` : ""} sub={open ? `${KIND_NAME[open.x.kind]} certificate ${open.x.number}` : undefined}>
        {open && <One row={open} />}
      </Drawer>
      <Drawer open={adding === "1" && can("quality", "edit")} onClose={() => setAdding("")} width={720} title="Add a certificate">
        {adding === "1" && <CertForm onDone={(i) => (setAdding(""), setId(i))} />}
      </Drawer>
    </>
  );
}

function One({ row }: { row: Row }) {
  const can = useCan();
  const { today } = useMe();
  const x = row.x;
  const [editing, setEditing] = useState<"" | "edit" | "renew">("");
  const lots = useQuery((r) => x.lotIds.map((l) => r.get("lots", l)?.code ?? "").filter(Boolean), [x.lotIds]);
  const left = diffDays(x.validTo, today);
  if (editing) return <CertForm cert={x} renew={editing === "renew"} onDone={() => setEditing("")} onCancel={() => setEditing("")} />;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <Status of="cert" value={row.state} />
        <span className="flex-1" />
        {can("quality", "edit") && (
          <>
            {x.kind === "site" && row.state !== "valid" && (
              <Button small variant="dark" onClick={() => setEditing("renew")}>
                Renew
              </Button>
            )}
            <Button small onClick={() => setEditing("edit")}>
              Change
            </Button>
          </>
        )}
      </div>
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
        <Figure label="Valid from" value={fmtDayShort(x.validFrom)} />
        <Figure label="Valid to" value={fmtDayShort(x.validTo)} />
        <Figure label={left >= 0 ? "Days left" : "Ended"} value={Math.abs(left)} unit={left >= 0 ? "days" : "days ago"} />
      </div>
      <Facts
        cols={2}
        rows={[
          ["Standard", x.standard],
          ["Number", x.number],
          ["Issued by", x.issuer],
          ["Scope", x.scope || "–"],
          x.kind === "site" ? ["Units", row.units || "–"] : ["Order", row.order ? <Link key="o" className="underline underline-offset-2" href={`/orders/book/${x.orderId}`}>{row.order}</Link> : "–"],
          ...(x.kind === "product" ? [["Lots", lots.join(", ") || "–"] as [string, string]] : []),
          ["Valid", `${fmtDay(x.validFrom)} to ${fmtDay(x.validTo)}`],
          ["Note", x.note || "–"],
        ]}
      />
      <p className="text-[12.5px] text-muted">Certificates here are records of the paper the certifier issued. Nothing is checked with the certifier from this system.</p>
      <History id={x.id} />
    </div>
  );
}

function CertForm({ cert, renew, onDone, onCancel }: { cert?: Certificate; renew?: boolean; onDone: (id: string) => void; onCancel?: () => void }) {
  const run = useRun();
  const { today, tenant } = useMe();
  const start = renew && cert ? (cert.validTo >= today ? cert.validTo : today) : (cert?.validFrom ?? today);
  const form = useForm({
    kind: cert?.kind ?? ("site" as Certificate["kind"]),
    standard: cert?.standard ?? "",
    issuer: cert?.issuer ?? "",
    number: renew ? "" : (cert?.number ?? ""),
    scope: cert?.scope ?? "",
    unitIds: cert?.unitIds ?? ([] as string[]),
    orderId: cert?.orderId ?? "",
    lotIds: cert?.lotIds ?? ([] as string[]),
    validFrom: start,
    validTo: renew ? "" : (cert?.validTo ?? ""),
    note: renew ? "" : (cert?.note ?? ""),
  });
  const { v, errors } = form;
  const x = useQuery(
    (r) => ({
      units: r.all("units").filter((u) => u.tenantId === tenant.id && u.active && u.dept !== "office"),
      orders: r
        .all("salesOrders")
        .filter((s) => s.tenantId === tenant.id && (s.status === "confirmed" || s.status === "shipped"))
        .map((s) => ({ value: s.id, label: `${s.number} · ${s.buyerPo}`, note: r.get("parties", s.partyId)?.name })),
    }),
    [tenant.id],
  );
  const toggleUnit = (u: string) => form.set({ unitIds: v.unitIds.includes(u) ? v.unitIds.filter((k) => k !== u) : [...v.unitIds, u] });
  const save = () => {
    const res = run(saveCertificate, { id: renew ? "" : (cert?.id ?? ""), ...v, unitIds: v.kind === "site" ? v.unitIds : [], orderId: v.kind === "product" ? v.orderId : "", lotIds: v.kind === "product" ? v.lotIds : [] }, renew ? "Renewed certificate saved." : "Certificate saved.");
    if (res.ok) onDone(res.out.id);
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <form noValidate onSubmit={(e) => (e.preventDefault(), save())} className="space-y-5">
      <FormError message={errors[""]} />
      {renew && <p className="text-[13.5px]">The renewed certificate is saved as a new record; the old one stays as it was.</p>}
      <div>
        <span className="mb-1.5 block text-[13px] font-medium">Kind</span>
        <Segmented label="Kind of certificate" value={v.kind} onChange={(k) => form.set({ kind: k })} options={[{ value: "site", label: "Site, held by units" }, { value: "product", label: "Shipment, for an order" }]} />
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FText label="Standard" required placeholder="For example ISO 9001" {...form.f("standard")} />
        <FText label="Issued by" required {...form.f("issuer")} />
        <FText label="Certificate number" required {...form.f("number")} />
        <FText label="Scope" placeholder="What it covers" {...form.f("scope")} />
      </div>
      {v.kind === "site" ? (
        <fieldset>
          <legend className="mb-1.5 text-[13px] font-medium">Units it covers</legend>
          <div className="flex flex-wrap gap-2">
            {x.units.map((u) => {
              const on = v.unitIds.includes(u.id);
              return (
                <label key={u.id} className={cx("inline-flex cursor-pointer items-center gap-2 rounded-full border px-3 py-1.5 text-[13px]", on ? "border-[var(--deep)] bg-well font-medium" : "border-line")}>
                  <input type="checkbox" className="size-4 accent-[var(--deep)]" checked={on} onChange={() => toggleUnit(u.id)} />
                  {u.name}
                </label>
              );
            })}
          </div>
          {errors.unitIds && <p className="mt-1.5 text-[13px] text-bad-ink">{errors.unitIds}</p>}
        </fieldset>
      ) : (
        <FPick label="Order" required options={x.orders} {...form.f("orderId")} />
      )}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FDate label="Valid from" required {...form.f("validFrom")} />
        <FDate label="Valid to" required min={v.validFrom} {...form.f("validTo")} />
      </div>
      <FArea label="Note" {...form.f("note")} />
      <div className="flex justify-end gap-2">
        {onCancel && (
          <Button type="button" onClick={onCancel}>
            Cancel
          </Button>
        )}
        <Button variant="dark" type="submit">
          Save certificate
        </Button>
      </div>
    </form>
  );
}
