"use client";

import { useState } from "react";
import Link from "next/link";
import { Plus } from "lucide-react";
import { diffDays, fmtDay, fmtDayShort } from "@/engine/dates";
import { fmtQu } from "@/engine/num";
import { inScope } from "@/domain/core";
import { pkgsAt } from "@/domain/inventory/packages";
import { stockRows } from "@/domain/inventory/queries";
import { OWN } from "@/domain/ledgers/stock";
import { decideHold, placeHold } from "@/domain/quality/commands";
import { holdsOf } from "@/domain/quality/queries";
import type { Hold, Item } from "@/domain/schema";
import { Button, Drawer, Pill, Segmented, cx } from "@/ui/kit";
import { FDate, FNum, FPick, FText, useForm } from "@/ui/fields";
import { formKeys } from "@/ui/form";
import { List, type Column } from "@/ui/list";
import { Figure } from "@/ui/make";
import { AreaPage } from "@/ui/page";
import { Facts, FormError, History, useParam } from "@/ui/parts";
import { useCan, useMe, useQuery, useRun } from "@/ui/provider";
import { Status, statusOptions, statusText } from "@/ui/status";

export default function HoldsPage() {
  return (
    <AreaPage area="quality" title="Holds" sub="Goods set aside until quality decides. Held stock moves to the unit's hold store and cannot be issued; released goods go back, rejected goods go to the waste yard." access={{ module: "quality" }}>
      <Holds />
    </AreaPage>
  );
}

interface Row {
  x: Hold;
  item?: Item;
  lot: string;
  unit: string;
  from: string;
  ncr: string;
}
function Holds() {
  const can = useCan();
  const { tenant, today } = useMe();
  const [id, setId] = useParam("id");
  const [adding, setAdding] = useParam("new");
  const rows = useQuery(
    (r) =>
      holdsOf(r, tenant.id).map(
        (x): Row => ({ x, item: r.get("items", x.itemId), lot: r.get("lots", x.lotId)?.code ?? "", unit: r.get("units", x.unitId)?.name ?? "", from: r.get("locations", x.fromId)?.name ?? "", ncr: x.ncrId ? (r.get("ncrs", x.ncrId)?.number ?? "") : "" }),
      ),
    [tenant.id],
  );
  const columns: Column<Row>[] = [
    { key: "number", label: "Hold", value: (x) => x.x.number },
    { key: "date", label: "Since", value: (x) => x.x.date, cell: (x) => fmtDayShort(x.x.date) },
    { key: "item", label: "Item", value: (x) => x.item?.name ?? "" },
    { key: "lot", label: "Lot", value: (x) => x.lot, roomy: true },
    { key: "qty", label: "Quantity", right: true, value: (x) => x.x.qty, cell: (x) => fmtQu(x.x.qty, x.item?.uom) },
    { key: "reason", label: "Why", value: (x) => x.x.reason, wideOnly: true },
    { key: "status", label: "Status", value: (x) => statusText("hold", x.x.status), cell: (x) => <Status of="hold" value={x.x.status} /> },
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
        searchHint="Search holds"
        filters={[
          { key: "status", label: "Status", options: statusOptions("hold"), test: (x, v) => x.x.status === v },
          { key: "age", label: "Waiting", options: [{ value: "week", label: "More than a week" }], test: (x) => x.x.status === "held" && diffDays(today, x.x.date) > 7 },
        ]}
        exportName={can("quality", "export") ? "holds" : undefined}
        actions={
          can("quality", "create") && (
            <Button variant="dark" onClick={() => setAdding("1")}>
              <Plus size={16} aria-hidden /> Hold goods
            </Button>
          )
        }
      />
      <Drawer open={!!open} onClose={() => setId("")} width={720} title={open ? `Hold ${open.x.number}` : ""} sub={open ? `${open.item?.name}, lot ${open.lot}` : undefined}>
        {open && <One row={open} />}
      </Drawer>
      <Drawer open={adding === "1" && can("quality", "create")} onClose={() => setAdding("")} width={680} title="Hold goods">
        {adding === "1" && <HoldForm onDone={(i) => (setAdding(""), setId(i))} />}
      </Drawer>
    </>
  );
}

function One({ row }: { row: Row }) {
  const can = useCan();
  const { today } = useMe();
  const x = row.x;
  const [deciding, setDeciding] = useState(false);
  const pkgs = useQuery((r) => x.pkgIds.map((p) => r.get("pkgs", p)).filter((p) => !!p), [x.pkgIds]);
  const decider = useQuery((r) => (x.decidedBy ? (r.get("users", x.decidedBy)?.name ?? "") : ""), [x.decidedBy]);
  const kept = useQuery((r) => x.claims.map((c) => `${r.get("salesOrders", c.orderId)?.buyerPo ?? "?"}, ${fmtQu(c.qty, row.item?.uom)}`).join("; "), [x.claims, row.item?.uom]);
  const days = diffDays(x.decidedOn || today, x.date);
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <Status of="hold" value={x.status} />
        {x.status === "held" && days > 7 && <Pill tone="warn">Waiting {days} days</Pill>}
        <span className="flex-1" />
        {x.status === "held" && can("quality", "approve") && !deciding && (
          <Button small variant="dark" onClick={() => setDeciding(true)}>
            Decide
          </Button>
        )}
      </div>
      {deciding && <DecideForm x={x} onDone={() => setDeciding(false)} />}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
        <Figure label="Held" value={fmtQu(x.qty, row.item?.uom)} />
        <Figure label="Packages" value={String(x.pkgIds.length || "–")} />
        <Figure label={x.status === "held" ? "Waiting" : "Took"} value={days} unit={days === 1 ? "day" : "days"} />
      </div>
      <Facts
        cols={2}
        rows={[
          ["Unit", row.unit],
          ["Held on", fmtDay(x.date)],
          ["Taken from", row.from],
          ["Why", x.reason],
          ["Kept for orders", kept ? `${kept}. ${x.status === "held" ? "Given back if released." : x.status === "released" ? "Given back." : "Not given back: the order needs other goods."}` : "None"],
          ["Report", row.ncr ? <Link key="n" className="underline underline-offset-2" href={`/quality/ncr?id=${x.ncrId}`}>{row.ncr}</Link> : "None"],
          ["Decision", x.decision || "Not decided yet"],
          ["Decided", x.decidedOn ? `${fmtDay(x.decidedOn)}, ${decider}` : "–"],
        ]}
      />
      {pkgs.length > 0 && (
        <section aria-label="Packages on hold">
          <h3 className="mb-2 text-[15px] font-medium">Packages</h3>
          <ul className="flex flex-wrap gap-2">
            {pkgs.map((p) => (
              <li key={p.id}>
                <Link href={`/stock/trace?code=${p.code}`} className="inline-flex items-center gap-2 rounded-full border border-line px-3 py-1 text-[13px] hover:bg-well">
                  <span className="font-medium">{p.code}</span>
                  <span className="text-muted">{fmtQu(p.qty, row.item?.uom)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      <History id={x.id} />
    </div>
  );
}

function DecideForm({ x, onDone }: { x: Hold; onDone: () => void }) {
  const run = useRun();
  const { today } = useMe();
  const [release, setRelease] = useState<"yes" | "no">("yes");
  const form = useForm({ date: today, decision: "" });
  const save = () => {
    const res = run(decideHold, { id: x.id, date: form.v.date, release: release === "yes", decision: form.v.decision }, release === "yes" ? "Released to stock." : "Rejected and moved to the waste yard.");
    if (res.ok) onDone();
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <form noValidate onSubmit={(e) => (e.preventDefault(), save())} onKeyDown={formKeys(save)} className="space-y-4 rounded-[20px] border border-line p-4" aria-label="Decide the hold">
      <div>
        <span className="mb-1.5 block text-[13px] font-medium">What happens to the goods</span>
        <Segmented label="What happens to the goods" value={release} onChange={setRelease} options={[{ value: "yes", label: "Release to stock" }, { value: "no", label: "Reject as seconds" }]} />
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-[180px_1fr]">
        <FDate label="Decided on" required min={x.date} max={today} {...form.f("date")} />
        <FText label="Decision" required placeholder={release === "yes" ? "For example: retested, within shade band" : "For example: holes beyond repair"} {...form.f("decision")} />
      </div>
      <FormError message={form.errors[""]} />
      <div className="flex justify-end gap-2">
        <Button small type="button" onClick={onDone}>
          Not now
        </Button>
        <Button small variant="dark" type="submit">
          {release === "yes" ? "Release" : "Reject"}
        </Button>
      </div>
    </form>
  );
}

function HoldForm({ onDone }: { onDone: (id: string) => void }) {
  const run = useRun();
  const { today, tenant, user } = useMe();
  const form = useForm({ at: "", qty: undefined as number | undefined, pkgIds: [] as string[], reason: "", ncrId: "" });
  const { v, errors } = form;
  const x = useQuery(
    (r) => ({
      stock: stockRows(r, tenant.id, today)
        .filter((s) => s.ownerId === OWN && s.qty > 0 && s.unit.dept !== "office" && s.location.use !== "hold" && s.location.kind !== "transit" && s.location.kind !== "party" && inScope(user, s.unit.id))
        .sort((a, b) => (a.item.name === b.item.name ? (a.lot?.code ?? "").localeCompare(b.lot?.code ?? "") : a.item.name.localeCompare(b.item.name))),
      ncrs: r
        .all("ncrs")
        .filter((n) => n.tenantId === tenant.id && n.status !== "closed")
        .map((n) => ({ value: n.id, label: `${n.number} · ${n.what}`, note: fmtDayShort(n.date) })),
    }),
    [tenant.id, today, user],
  );
  const at = x.stock.find((s) => s.id === v.at);
  const pkgs = useQuery((r) => (at ? pkgsAt(r, { itemId: at.item.id, lotId: at.lot?.id ?? "", locationId: at.location.id }) : []), [at?.id, at?.qty]);
  const uom = at?.item.uom;
  const togglePkg = (pid: string) => {
    const next = v.pkgIds.includes(pid) ? v.pkgIds.filter((p) => p !== pid) : [...v.pkgIds, pid];
    form.set({ pkgIds: next, qty: next.length ? pkgs.filter((p) => next.includes(p.id)).reduce((a, p) => a + p.qty, 0) : v.qty });
  };
  const save = () => {
    if (!at) return form.setErrors({ at: "Choose what to hold." });
    const res = run(placeHold, { date: today, itemId: at.item.id, lotId: at.lot?.id ?? "", fromId: at.location.id, qty: v.qty ?? 0, pkgIds: v.pkgIds, reason: v.reason, ncrId: v.ncrId }, "Moved to the hold store.");
    if (res.ok) onDone(res.out.id);
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <form noValidate onSubmit={(e) => (e.preventDefault(), save())} onKeyDown={formKeys(save)} className="space-y-5">
      <FormError message={errors[""]} />
      <FPick
        label="What to hold"
        required
        placeholder={x.stock.length ? "Choose an item, lot and store" : "No stock in your units"}
        options={x.stock.map((s) => ({ value: s.id, label: `${s.item.name}${s.lot ? `, lot ${s.lot.code}` : ""}`, note: `${s.location.name}, ${fmtQu(s.qty, s.item.uom)}` }))}
        value={v.at}
        error={errors.at || errors.itemId || errors.lotId || errors.fromId}
        onChange={(a) => form.set({ at: a, pkgIds: [], qty: undefined })}
      />
      {at && pkgs.length > 0 && (
        <fieldset>
          <legend className="mb-1.5 text-[13px] font-medium">Packages</legend>
          <p className="mb-2 text-[12.5px] text-muted">Tick the labelled packages to hold; the quantity follows. Leave all unticked to hold loose stock.</p>
          <div className="flex max-h-56 flex-wrap gap-2 overflow-y-auto">
            {pkgs.map((p) => {
              const on = v.pkgIds.includes(p.id);
              return (
                <label key={p.id} className={cx("inline-flex cursor-pointer items-center gap-2 rounded-full border px-3 py-1.5 text-[13px]", on ? "border-[var(--deep)] bg-well font-medium" : "border-line")}>
                  <input type="checkbox" className="size-4 accent-[var(--deep)]" checked={on} onChange={() => togglePkg(p.id)} />
                  {p.code} <span className="text-muted">{fmtQu(p.qty, uom)}</span>
                </label>
              );
            })}
          </div>
        </fieldset>
      )}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FNum label="Quantity" required scale={1000} unit={uom} disabled={!at} hint={at ? `${fmtQu(at.qty - at.reserved, uom)} free of ${fmtQu(at.qty, uom)}` : undefined} {...form.f("qty")} />
        <FPick label="Report" clearable placeholder="None" options={x.ncrs} {...form.f("ncrId")} />
      </div>
      <FText label="Why it is held" required placeholder="For example: shade outside the band, waiting for retest" {...form.f("reason")} />
      <div className="flex justify-end">
        <Button variant="dark" type="submit">
          Hold
        </Button>
      </div>
    </form>
  );
}
