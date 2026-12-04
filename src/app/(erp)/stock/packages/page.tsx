"use client";

import { useState } from "react";
import { Barcode, PackagePlus, Scissors, Waypoints } from "lucide-react";
import { fmtQ, fmtQu } from "@/engine/num";
import { packLoose, splitPkg } from "@/domain/inventory/commands";
import { PKG_NAME, attrFacts, looseAt } from "@/domain/inventory/packages";
import { OWN } from "@/domain/ledgers/stock";
import type { Pkg, PkgLink } from "@/domain/schema";
import { Button, ButtonLink, Drawer } from "@/ui/kit";
import { FNum, FPick, FSelect, useForm } from "@/ui/fields";
import { formKeys } from "@/ui/form";
import { List, type Column } from "@/ui/list";
import { AreaPage } from "@/ui/page";
import { Facts, FormError, History, Lines, useParam } from "@/ui/parts";
import { useCan, useMe, useQuery, useRun } from "@/ui/provider";
import { Status, statusOptions, statusText } from "@/ui/status";

interface Shown {
  k: Pkg;
  item: string;
  uom: string;
  lot: string;
  place: string;
  owner: string;
}

export default function PackagesPage() {
  const { tenant } = useMe();
  const can = useCan();
  const [id, setId] = useParam("id");
  const [fresh, setFresh] = useParam("new");
  const rows = useQuery(
    (r) =>
      r
        .all("pkgs")
        .filter((k) => k.tenantId === tenant.id)
        .map((k): Shown => {
          const item = r.get("items", k.itemId);
          return { k, item: item?.name ?? "", uom: item?.uom ?? "", lot: r.get("lots", k.lotId)?.code ?? "", place: r.get("locations", k.locationId)?.name ?? "", owner: k.ownerId === OWN ? "Ours" : (r.get("parties", k.ownerId)?.name ?? "") };
        })
        .sort((a, b) => Number(b.k.status === "open") - Number(a.k.status === "open") || (a.k.code < b.k.code ? 1 : -1)),
    [tenant.id],
  );
  const columns: Column<Shown>[] = [
    { key: "code", label: "Code", value: (x) => x.k.code, cell: (x) => <span className="tnum">{x.k.code}</span> },
    { key: "kind", label: "Kind", value: (x) => PKG_NAME[x.k.kind] },
    { key: "item", label: "Item", value: (x) => x.item },
    { key: "lot", label: "Lot", value: (x) => x.lot },
    { key: "place", label: "Store", value: (x) => x.place, cell: (x) => (x.k.status === "open" ? x.place : "–") },
    { key: "qty", label: "Quantity", right: true, value: (x) => x.k.qty / 1000, cell: (x) => fmtQu(x.k.qty, x.uom) },
    { key: "status", label: "Status", value: (x) => statusText("pkg", x.k.status), cell: (x) => <Status of="pkg" value={x.k.status} /> },
  ];
  const open = rows.find((x) => x.k.id === id);
  return (
    <AreaPage
      area="stock"
      title="Packages"
      sub="Bales, bags, beams, rolls, bundles and cartons, each with its own code."
      access={{ module: "inventory" }}
      tools={
        can("inventory", "create") && (
          <Button variant="dark" onClick={() => setFresh("1")}>
            <PackagePlus size={16} aria-hidden /> Label loose stock
          </Button>
        )
      }
    >
      <List
        rows={rows}
        columns={columns}
        rowKey={(x) => x.k.id}
        rowLabel={(x) => x.k.code}
        onOpen={(x) => setId(x.k.id)}
        searchHint="Search code, item, lot"
        filters={[
          { key: "kind", label: "Kind", options: Object.entries(PKG_NAME).map(([value, label]) => ({ value, label })), test: (x, v) => x.k.kind === v },
          { key: "status", label: "Status", options: statusOptions("pkg"), test: (x, v) => x.k.status === v },
          { key: "place", label: "Store", options: [...new Map(rows.filter((x) => x.k.status === "open").map((x) => [x.k.locationId, x.place]))].map(([value, label]) => ({ value, label })), test: (x, v) => x.k.locationId === v && x.k.status === "open" },
        ]}
        exportName={can("inventory", "export") ? "packages" : undefined}
      />
      <Drawer open={!!open} onClose={() => setId("")} width={620} title={open ? `${PKG_NAME[open.k.kind]} ${open.k.code}` : ""} sub={open?.item}>
        {open && <View key={open.k.id} x={open} onOpen={setId} />}
      </Drawer>
      <Drawer open={fresh === "1" && can("inventory", "create")} onClose={() => setFresh("")} width={560} title="Label loose stock">
        {fresh === "1" && <Form onDone={setId} />}
      </Drawer>
    </AreaPage>
  );
}

function View({ x, onOpen }: { x: Shown; onOpen: (id: string) => void }) {
  const { k } = x;
  const run = useRun();
  const can = useCan();
  const [splitting, setSplitting] = useState(false);
  const form = useForm({ qty: undefined as number | undefined });
  const { made, used } = useQuery((r) => {
    const row = (l: PkgLink, id: string) => {
      const p = r.get("pkgs", id)!;
      return { l, p, uom: r.get("items", p.itemId)?.uom };
    };
    return { made: r.by("pkgLinks", "to", k.id).map((l) => row(l, l.fromId)), used: r.by("pkgLinks", "from", k.id).map((l) => row(l, l.toId)) };
  }, [k.id]);
  const split = () => {
    const res = run(splitPkg, { id: k.id, qty: form.v.qty ?? 0 }, "Split. The new package has its own code.");
    if (res.ok) onOpen(res.out.id);
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <Status of="pkg" value={k.status} />
        <span className="flex-1" />
        <ButtonLink small variant="dark" href={`/stock/trace?code=${k.code}`}>
          <Waypoints size={15} aria-hidden /> Trace
        </ButtonLink>
        <ButtonLink small href={`/stock/labels?code=${k.code}`}>
          <Barcode size={15} aria-hidden /> Label
        </ButtonLink>
        {k.status === "open" && can("inventory", "create") && !splitting && (
          <Button small onClick={() => setSplitting(true)}>
            <Scissors size={15} aria-hidden /> Split
          </Button>
        )}
      </div>
      {splitting && (
        <form noValidate onSubmit={(e) => (e.preventDefault(), split())} className="flex flex-wrap items-end gap-3 rounded-[20px] border border-line p-4" aria-label="Split the package">
          <div className="w-44">
            <FNum label="Take out" required scale={1000} unit={x.uom} {...form.f("qty")} />
          </div>
          <Button variant="dark" type="submit">
            Split
          </Button>
          <Button onClick={() => setSplitting(false)}>Cancel</Button>
        </form>
      )}
      <Facts
        rows={[
          ["Quantity", fmtQu(k.qty, x.uom)],
          ["Lot", x.lot],
          ["Store", k.status === "open" ? x.place : "Not in stock"],
          ["Owner", x.owner],
          ...attrFacts(k.attrs),
        ]}
      />
      {made.length > 0 && <Lines label="Made from" head={["Made from", "Kind", "Used"]} right={[2]} onRow={onOpen} rows={made.map(({ l, p, uom }) => ({ key: p.id, cells: [<span key="c" className="tnum font-medium">{p.code}</span>, PKG_NAME[p.kind], fmtQu(l.qty, uom)] }))} />}
      {used.length > 0 && <Lines label="Went into" head={["Went into", "Kind", "Quantity"]} right={[2]} onRow={onOpen} rows={used.map(({ l, p, uom }) => ({ key: p.id, cells: [<span key="c" className="tnum font-medium">{p.code}</span>, PKG_NAME[p.kind], fmtQu(l.qty, uom)] }))} />}
      <div>
        <h3 className="mb-3 text-[15px] font-medium">History</h3>
        <History id={k.id} />
      </div>
    </div>
  );
}

function Form({ onDone }: { onDone: (id: string) => void }) {
  const run = useRun();
  const { tenant } = useMe();
  const loose = useQuery(
    (r) =>
      r
        .all("stockBals")
        .filter((b) => b.tenantId === tenant.id && b.ownerId === OWN && b.qty > 0)
        .map((b) => {
          const item = r.get("items", b.itemId);
          return { key: b.id, b, item, left: looseAt(r, b), lot: r.get("lots", b.lotId)?.code ?? "", place: r.get("locations", b.locationId) };
        })
        .filter((x) => x.left > 0 && x.place && x.place.kind !== "transit"),
    [tenant.id],
  );
  const form = useForm({ pick: "", kind: "box" as Pkg["kind"], each: undefined as number | undefined, count: 1 as number | undefined });
  const { v, f, set, errors } = form;
  const x = loose.find((y) => y.key === v.pick);
  const save = () => {
    const res = run(packLoose, { itemId: x?.b.itemId ?? "", lotId: x?.b.lotId ?? "", locationId: x?.b.locationId ?? "", kind: v.kind, each: v.each ?? 0, count: v.count ?? 0 }, "Labelled.");
    if (res.ok) onDone(res.out[0]!.id);
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <form noValidate onSubmit={(e) => (e.preventDefault(), save())} onKeyDown={formKeys(save)} className="space-y-5">
      <FormError message={errors[""]} />
      <FPick
        label="Stock without a label"
        required
        options={loose.map((y) => ({ value: y.key, label: `${y.item?.code} · ${y.item?.name}${y.lot ? `, lot ${y.lot}` : ""}`, note: `${fmtQu(y.left, y.item?.uom)}, ${y.place?.name}` }))}
        value={v.pick}
        error={errors.locationId}
        onChange={(pick) => {
          const kind = loose.find((y) => y.key === pick)?.item?.kind;
          set({ pick, kind: kind === "cotton" ? "bale" : kind === "yarn" ? "bag" : kind === "grey" || kind === "finished" ? "roll" : kind === "garment" ? "carton" : kind === "dye" || kind === "chemical" ? "drum" : "box" });
        }}
      />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <FSelect label="Package" options={Object.entries(PKG_NAME).map(([value, label]) => ({ value, label }))} value={v.kind} onChange={(k) => set({ kind: k as Pkg["kind"] })} />
        <FNum label="In each" required scale={1000} unit={x?.item?.uom} {...f("each")} />
        <FNum label="How many" required {...f("count")} />
      </div>
      {x && v.each && v.count ? (
        <p className="text-muted">
          {fmtQ(v.each * v.count, x.item?.uom)} of {fmtQu(x.left, x.item?.uom)} without a label
        </p>
      ) : null}
      <Button variant="dark" type="submit">
        Make the labels
      </Button>
    </form>
  );
}
