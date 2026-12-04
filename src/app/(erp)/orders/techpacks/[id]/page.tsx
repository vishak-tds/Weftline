"use client";

import { useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { Pencil, Plus, Ruler, Scissors, Shirt, Trash2 } from "lucide-react";
import { fmtDay } from "@/engine/dates";
import { fmtPct, fmtQty } from "@/engine/num";
import { issueTechPack, reviseTechPack, saveTechPack } from "@/domain/pd/commands";
import { sizesOf } from "@/domain/sales/queries";
import type { Item, TechPack } from "@/domain/schema";
import { techPackDoc } from "@/outputs/docs";
import { Button, ButtonLink, Card, CardHead, Empty, Round } from "@/ui/kit";
import { FArea, FPick, useForm } from "@/ui/fields";
import { NumInput, formKeys } from "@/ui/form";
import { useOptions } from "@/ui/options";
import { AreaPage } from "@/ui/page";
import { Facts, FormError, History, Lines, PdfButton, Picker } from "@/ui/parts";
import { useCan, useMe, useQuery, useRun } from "@/ui/provider";
import { Status } from "@/ui/status";

export default function TechPackPage() {
  const { id } = useParams<{ id: string }>();
  const { tenant } = useMe();
  const p = useQuery((r) => r.get("techPacks", id), [id]);
  if (!p || p.tenantId !== tenant.id)
    return (
      <AreaPage area="orders" tab="/orders/techpacks" title="Tech pack not found" access={{ module: "pd" }}>
        <div className="card">
          <Empty title="There is no such tech pack" action={<ButtonLink href="/orders/techpacks">Open tech packs</ButtonLink>} />
        </div>
      </AreaPage>
    );
  return <Pack key={p.id} p={p} />;
}

function Pack({ p }: { p: TechPack }) {
  const run = useRun();
  const can = useCan();
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const { item, party, sizes, versions, items } = useQuery(
    (r) => {
      const item = r.get("items", p.itemId);
      return { item, party: r.get("parties", p.partyId)?.name ?? "", sizes: sizesOf(r, item), versions: [...r.by("techPacks", "item", p.itemId)].sort((a, b) => b.version - a.version), items: new Map(r.all("items").map((i): [string, Item] => [i.id, i])) };
    },
    [p],
  );
  const draft = p.status === "draft";
  const smv = p.ops.reduce((a, o) => a + o.smv, 0);
  const issue = () => run(issueTechPack, { id: p.id }, "Issued to the garment floor.");
  const revise = () => {
    const res = run(reviseTechPack, { id: p.id }, "New version started.");
    if (res.ok) router.push(`/orders/techpacks/${res.out.id}`);
  };
  const newer = versions.filter((v) => v.version > p.version);
  const issuedNewer = newer.some((v) => v.status !== "draft");
  const next = newer.find((v) => v.status === "draft");
  return (
    <AreaPage
      area="orders"
      tab="/orders/techpacks"
      eyebrow={`${item?.code ?? ""} · version ${p.version}`}
      title={item?.name ?? "Tech pack"}
      sub={party || "No buyer"}
      access={{ module: "pd" }}
      tools={
        !editing && (
          <>
            <PdfButton label="Tech pack" make={(r) => techPackDoc(r, p.id)} />
            {draft && can("pd", "create") && (
              <Button onClick={() => setEditing(true)}>
                <Pencil size={15} aria-hidden /> Edit
              </Button>
            )}
            {draft && can("pd", "post") && (
              <Button variant="dark" onClick={issue}>
                Issue to the floor
              </Button>
            )}
            {!draft && newer.length === 0 && can("pd", "create") && <Button onClick={revise}>Start version {p.version + 1}</Button>}
          </>
        )
      }
    >
      {editing ? (
        <Editor p={p} sizes={sizes} onDone={() => setEditing(false)} />
      ) : (
        <div className="grid grid-cols-1 items-start gap-4 md:gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
          <div className="min-w-0 space-y-4 md:space-y-5">
            <Card>
              <CardHead icon={<Shirt />} title="Materials for one piece" />
              {p.bom.length === 0 ? (
                <Empty title="No materials yet" />
              ) : (
                <Lines
                  label="Materials"
                  head={["Item", "Where", "Each piece", "Wastage", "With wastage"]}
                  right={[2, 3, 4]}
                  rows={p.bom.map((b) => {
                    const it = items.get(b.itemId);
                    return { key: b.id, cells: [it?.name ?? "", b.placement || "–", `${fmtQty(b.perPc, 3)} ${it?.uom ?? ""}`, fmtPct(b.wastageBp, 1), `${fmtQty(Math.round((b.perPc * (10_000 + b.wastageBp)) / 10_000), 3)} ${it?.uom ?? ""}`], note: it?.code };
                  })}
                />
              )}
            </Card>
            <Card>
              <CardHead icon={<Ruler />} title="Finished measurements" sub="Centimetres" />
              {p.measures.length === 0 ? (
                <Empty title="No measurements yet" />
              ) : (
                <Lines label="Measurements" head={["Point", "Tolerance", ...sizes.map((s) => s || "One size")]} right={[1, ...sizes.map((_, i) => i + 2)]} rows={p.measures.map((m) => ({ key: m.id, cells: [m.point, `± ${(m.tol / 10).toFixed(1)}`, ...sizes.map((s) => (m.bySize[s] ? (m.bySize[s] / 10).toFixed(1) : "–"))] }))} />
              )}
            </Card>
            <Card>
              <CardHead icon={<Scissors />} title="Sewing operations" sub="SMV is the standard minutes for one piece." />
              {p.ops.length === 0 ? (
                <Empty title="No operations yet" />
              ) : (
                <Lines label="Operations" head={["Operation", "Stitch", "Stitches per inch", "SMV"]} right={[2, 3]} rows={p.ops.map((o) => ({ key: o.id, cells: [o.name, o.stitch || "–", o.spi || "–", fmtQty(o.smv, 2)] }))} foot={["Total", "", "", fmtQty(smv, 2)]} />
              )}
            </Card>
          </div>
          <div className="space-y-4 md:space-y-5">
            <Card>
              <CardHead title="At a glance" action={<Status of="techpack" value={p.status} />} />
              <Facts
                rows={[
                  ["Issued", p.issuedOn ? fmtDay(p.issuedOn) : "Not yet"],
                  ["Sewing minutes", fmtQty(smv, 2)],
                  ["Wash care", p.wash],
                  ["Packing", p.packing],
                ]}
              />
              {issuedNewer ? <p className="mt-3 text-[13px] text-muted">A newer version exists. This one is kept for the record.</p> : next && <p className="mt-3 text-[13px] text-muted">Version {next.version} is being written. This one stays in use until it is issued.</p>}
            </Card>
            <Card>
              <CardHead title="Versions" />
              <Lines label="Versions" head={["Version", "Status", "Issued"]} onRow={(id) => id !== p.id && router.push(`/orders/techpacks/${id}`)} rows={versions.map((v) => ({ key: v.id, cells: [v.id === p.id ? `${v.version}, shown` : v.version, <Status key="s" of="techpack" value={v.status} />, v.issuedOn ? fmtDay(v.issuedOn) : "–"] }))} />
            </Card>
            <Card>
              <CardHead title="History" />
              <History id={p.id} />
            </Card>
          </div>
        </div>
      )}
    </AreaPage>
  );
}

type Draft = { key: number };
interface BomDraft extends Draft {
  itemId: string;
  placement: string;
  perPc?: number;
  wastageBp?: number;
}
interface MeasureDraft extends Draft {
  point: string;
  tol?: number;
  bySize: Record<string, number>;
}
interface OpDraft extends Draft {
  name: string;
  stitch: string;
  spi?: number;
  smv?: number;
}

function Editor({ p, sizes, onDone }: { p: TechPack; sizes: string[]; onDone: () => void }) {
  const run = useRun();
  const opt = useOptions();
  const [next, setNext] = useState(1000);
  const form = useForm(() => ({
    partyId: p.partyId,
    wash: p.wash,
    packing: p.packing,
    bom: p.bom.map((b, i): BomDraft => ({ key: i, itemId: b.itemId, placement: b.placement, perPc: b.perPc, wastageBp: b.wastageBp })),
    measures: p.measures.map((m, i): MeasureDraft => ({ key: i, point: m.point, tol: m.tol, bySize: m.bySize })),
    ops: p.ops.map((o, i): OpDraft => ({ key: i, name: o.name, stitch: o.stitch, spi: o.spi, smv: o.smv })),
  }));
  const { v, f, set, errors } = form;
  const key = () => {
    setNext(next + 1);
    return next;
  };
  const save = () => {
    const res = run(
      saveTechPack,
      {
        id: p.id,
        itemId: p.itemId,
        partyId: v.partyId,
        wash: v.wash,
        packing: v.packing,
        bom: v.bom.filter((b) => b.itemId).map((b) => ({ id: "", itemId: b.itemId, placement: b.placement, perPc: b.perPc ?? 0, wastageBp: b.wastageBp ?? 0 })),
        measures: v.measures.filter((m) => m.point.trim()).map((m) => ({ id: "", point: m.point, tol: m.tol ?? 0, bySize: m.bySize })),
        ops: v.ops.filter((o) => o.name.trim()).map((o) => ({ id: "", name: o.name, stitch: o.stitch, spi: o.spi ?? 0, smv: o.smv ?? 0 })),
      },
      "Tech pack saved.",
    );
    if (res.ok) onDone();
    else form.setErrors({ ...res.fields, "": res.message });
  };
  const bom = (k: number, patch: Partial<BomDraft>) => set({ bom: v.bom.map((x) => (x.key === k ? { ...x, ...patch } : x)) });
  const measure = (k: number, patch: Partial<MeasureDraft>) => set({ measures: v.measures.map((x) => (x.key === k ? { ...x, ...patch } : x)) });
  const op = (k: number, patch: Partial<OpDraft>) => set({ ops: v.ops.map((x) => (x.key === k ? { ...x, ...patch } : x)) });
  return (
    <form noValidate onSubmit={(e) => (e.preventDefault(), save())} onKeyDown={formKeys(save)} className="space-y-4 md:space-y-5">
      <FormError message={errors[""]} />
      <Card>
        <CardHead icon={<Shirt />} title="Materials for one piece" />
        <div className="space-y-3">
          {v.bom.map((b, n) => (
            <div key={b.key} className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 md:grid-cols-[minmax(0,2fr)_minmax(0,1.2fr)_130px_120px_auto]">
              <Picker label={`Material ${n + 1}`} value={b.itemId} options={opt.items("finished", "trim", "packing")} onChange={(itemId) => bom(b.key, { itemId })} aria-invalid={errors[`bom.${n}.itemId`] ? true : undefined} />
              <span className="md:order-last">
                <Round label={`Remove material ${n + 1}`} onClick={() => set({ bom: v.bom.filter((x) => x.key !== b.key) })}>
                  <Trash2 size={15} />
                </Round>
              </span>
              <input className="input" aria-label={`Where material ${n + 1} is used`} placeholder="Where" value={b.placement} onChange={(e) => bom(b.key, { placement: e.target.value })} />
              <NumInput aria-label={`Amount of material ${n + 1} in each piece`} scale={1000} dp={3} unit="each" value={b.perPc} onChange={(perPc) => bom(b.key, { perPc })} />
              <NumInput aria-label={`Wastage of material ${n + 1}`} scale={100} unit="% waste" value={b.wastageBp} onChange={(wastageBp) => bom(b.key, { wastageBp })} />
            </div>
          ))}
        </div>
        <Button small className="mt-3" onClick={() => set({ bom: [...v.bom, { key: key(), itemId: "", placement: "" }] })}>
          <Plus size={14} aria-hidden /> Add a material
        </Button>
      </Card>
      <Card>
        <CardHead icon={<Ruler />} title="Finished measurements" sub="Centimetres" />
        <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Measurements">
          <table className="tbl" aria-label="Measurements">
            <thead>
              <tr>
                <th scope="col">Point</th>
                <th scope="col">Tolerance</th>
                {sizes.map((s) => (
                  <th key={s} scope="col">
                    {s || "One size"}
                  </th>
                ))}
                <th scope="col">
                  <span className="sr-only">Action</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {v.measures.map((m, n) => (
                <tr key={m.key}>
                  <td className="min-w-[180px] py-1">
                    <input className="input" aria-label={`Measuring point ${n + 1}`} value={m.point} onChange={(e) => measure(m.key, { point: e.target.value })} />
                  </td>
                  <td className="min-w-[96px] py-1">
                    <NumInput aria-label={`Tolerance of point ${n + 1}`} scale={10} value={m.tol} onChange={(tol) => measure(m.key, { tol })} />
                  </td>
                  {sizes.map((s) => (
                    <td key={s} className="min-w-[88px] py-1">
                      <NumInput aria-label={`Point ${n + 1} in size ${s || "one size"}`} scale={10} value={m.bySize[s]} onChange={(x) => measure(m.key, { bySize: { ...m.bySize, [s]: x ?? 0 } })} />
                    </td>
                  ))}
                  <td className="py-1">
                    <Round label={`Remove point ${n + 1}`} onClick={() => set({ measures: v.measures.filter((x) => x.key !== m.key) })}>
                      <Trash2 size={15} />
                    </Round>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Button small className="mt-3" onClick={() => set({ measures: [...v.measures, { key: key(), point: "", tol: 10, bySize: {} }] })}>
          <Plus size={14} aria-hidden /> Add a point
        </Button>
      </Card>
      <Card>
        <CardHead icon={<Scissors />} title="Sewing operations" sub="In sewing order. SMV is the standard minutes for one piece." />
        <div className="space-y-3">
          {v.ops.map((o, n) => (
            <div key={o.key} className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 md:grid-cols-[minmax(0,2fr)_minmax(0,1.4fr)_120px_120px_auto]">
              <input className="input" aria-label={`Operation ${n + 1}`} placeholder="Operation" value={o.name} onChange={(e) => op(o.key, { name: e.target.value })} />
              <span className="md:order-last">
                <Round label={`Remove operation ${n + 1}`} onClick={() => set({ ops: v.ops.filter((x) => x.key !== o.key) })}>
                  <Trash2 size={15} />
                </Round>
              </span>
              <input className="input" aria-label={`Stitch for operation ${n + 1}`} placeholder="Stitch" value={o.stitch} onChange={(e) => op(o.key, { stitch: e.target.value })} />
              <NumInput aria-label={`Stitches per inch for operation ${n + 1}`} unit="per inch" value={o.spi} onChange={(spi) => op(o.key, { spi })} />
              <NumInput aria-label={`Minutes for operation ${n + 1}`} scale={1000} dp={2} unit="min" value={o.smv} onChange={(smv) => op(o.key, { smv })} />
            </div>
          ))}
        </div>
        <Button small className="mt-3" onClick={() => set({ ops: [...v.ops, { key: key(), name: "", stitch: "" }] })}>
          <Plus size={14} aria-hidden /> Add an operation
        </Button>
      </Card>
      <Card>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <FPick label="Buyer" clearable placeholder="None" options={opt.parties("customer")} {...f("partyId")} />
          <FArea label="Wash care" {...f("wash")} />
          <FArea label="Packing" {...f("packing")} />
        </div>
      </Card>
      <div className="flex flex-wrap gap-2">
        <Button variant="dark" type="submit">
          Save tech pack
        </Button>
        <Button onClick={onDone}>Cancel</Button>
      </div>
    </form>
  );
}
