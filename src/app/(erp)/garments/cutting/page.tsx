"use client";

import { useState } from "react";
import Link from "next/link";
import { Plus } from "lucide-react";
import { fmtDayShort } from "@/engine/dates";
import { fmtInt, fmtPct, fmtQty, fmtQu, milli, MILLI, type Milli } from "@/engine/num";
import { cancelLay, cutLay, layCloth, planLay } from "@/domain/garments/commands";
import { garmentOrders, layRows, type LayRow } from "@/domain/garments/queries";
import { findPlace } from "@/domain/org/places";
import { metreGrams } from "@/domain/production/weight";
import { sizesOf } from "@/domain/sales/queries";
import type { Lay, Unit } from "@/domain/schema";
import { Button, ButtonLink, Drawer, cx } from "@/ui/kit";
import { FArea, FNum, FPick, FSelect, useForm } from "@/ui/fields";
import { NumInput } from "@/ui/form";
import { List, type Column } from "@/ui/list";
import { EntryDrawer, Figure, NoUnit, shiftOptions, useShiftNow, useUnit } from "@/ui/make";
import { AreaPage } from "@/ui/page";
import { Facts, FormError, History, Lines, ReasonButton, Swatch, useParam } from "@/ui/parts";
import { useCan, useMe, useQuery, useRun } from "@/ui/provider";
import { Status, statusOptions, statusText } from "@/ui/status";

/** The band value for rolls whose shade band was never measured. */
const NO_BAND = "none";

export default function CuttingPage() {
  const u = useUnit("garments");
  return (
    <AreaPage area="garments" title="Cutting" sub="A lay spreads rolls of one shade band ply on ply under the marker. Cutting turns it into numbered bundles, size by size; the rest is weighed as cutting waste." access={{ module: "garments" }}>
      {u ? <Cutting unit={u.unit} mine={u.mine} /> : <NoUnit dept="garments" />}
    </AreaPage>
  );
}

function Cutting({ unit, mine }: { unit: Unit; mine: boolean }) {
  const can = useCan();
  const { tenant } = useMe();
  const [id, setId] = useParam("id");
  const [adding, setAdding] = useParam("new");
  const [editing, setEditing] = useState("");
  const rows = useQuery((r) => layRows(r, unit.id), [unit.id, tenant.id]);
  const columns: Column<LayRow>[] = [
    { key: "number", label: "Lay", value: (x) => x.lay.number },
    { key: "order", label: "Order", value: (x) => x.order?.buyerPo ?? "", roomy: true },
    { key: "item", label: "Style", value: (x) => x.item?.name ?? "" },
    { key: "shade", label: "Colour", value: (x) => x.shade?.name ?? "", cell: (x) => (x.shade ? <span className="inline-flex items-center gap-2"><Swatch hex={x.shade.hex} /> {x.shade.name}, band {x.lay.band || "–"}</span> : "–"), wideOnly: true },
    { key: "pcs", label: "Pieces", right: true, value: (x) => x.lay.pcs, cell: (x) => fmtInt(x.lay.pcs) },
    { key: "date", label: "Planned", value: (x) => x.lay.date, cell: (x) => fmtDayShort(x.lay.date), wideOnly: true },
    { key: "status", label: "Status", value: (x) => statusText("lay", x.lay.status), cell: (x) => <Status of="lay" value={x.lay.status} /> },
  ];
  const open = rows.find((x) => x.lay.id === id);
  const edit = rows.find((x) => x.lay.id === editing);
  return (
    <>
      <List
        rows={rows}
        columns={columns}
        rowKey={(x) => x.lay.id}
        rowLabel={(x) => x.lay.number}
        onOpen={(x) => setId(x.lay.id)}
        searchHint="Search lays, orders or styles"
        filters={[{ key: "status", label: "Status", options: statusOptions("lay"), test: (x, v) => x.lay.status === v }]}
        exportName={can("garments", "export") ? "lays" : undefined}
        actions={
          can("garments", "create") &&
          mine && (
            <Button variant="dark" onClick={() => setAdding("1")}>
              <Plus size={16} aria-hidden /> Plan a lay
            </Button>
          )
        }
      />
      <Drawer open={!!open} onClose={() => setId("")} width={760} title={open ? `Lay ${open.lay.number}` : ""} sub={open?.item?.name}>
        {open && <One x={open} unit={unit} mine={mine} onEdit={() => (setId(""), setEditing(open.lay.id))} />}
      </Drawer>
      <Drawer open={adding === "1"} onClose={() => setAdding("")} width={760} title="Plan a lay" sub={unit.name}>
        {adding === "1" && <LayForm unit={unit} onDone={(i) => (setAdding(""), setId(i))} />}
      </Drawer>
      <Drawer open={!!edit} onClose={() => setEditing("")} width={760} title={`Change ${edit?.lay.number ?? ""}`} sub={edit?.item?.name}>
        {edit && <LayForm unit={unit} was={edit.lay} onDone={(i) => (setEditing(""), setId(i))} />}
      </Drawer>
    </>
  );
}

function One({ x, unit, mine, onEdit }: { x: LayRow; unit: Unit; mine: boolean; onEdit: () => void }) {
  const can = useCan();
  const run = useRun();
  const { today } = useMe();
  const now = useShiftNow(unit);
  const [cutting, setCutting] = useState(false);
  const [shift, setShift] = useState(now.date === today ? now.shift : (unit.shifts[0] ?? ""));
  const [note, setNote] = useState("");
  const [entry, setEntry] = useState("");
  const [error, setError] = useState<string>();
  const lay = x.lay;
  const d = useQuery(
    (r) => {
      const p = lay.productionId ? r.get("productions", lay.productionId) : undefined;
      return {
        rolls: lay.rollIds.map((rid) => r.get("pkgs", rid)).filter((k) => !!k),
        p,
        bundles: (p?.outputs.flatMap((o) => o.pieces) ?? []).map((pc) => r.get("pkgs", pc.pkgId)).filter((k) => !!k),
        waste: p?.waste.reduce((a, w) => a + w.qty, 0) ?? 0,
      };
    },
    [lay],
  );
  const cut = () => {
    const res = run(cutLay, { id: lay.id, date: today, shift, note }, `Lay ${lay.number} cut into bundles.`);
    if (res.ok) setCutting(false);
    else setError(res.message);
  };
  const per = lay.ratio.reduce((a, r) => a + r.n, 0);
  const uom = x.fabric?.uom ?? "m";
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <Status of="lay" value={lay.status} />
        <span className="flex-1" />
        {lay.status === "planned" && mine && can("garments", "edit") && (
          <>
            <Button small onClick={onEdit}>
              Change
            </Button>
            <ReasonButton small label="Cancel" variant="bad" title={`Cancel lay ${lay.number}?`} text="Nothing has been cut. Its rolls become free for another lay." confirm="Cancel lay" done="Lay cancelled." onRun={(reason) => run(cancelLay, { id: lay.id, reason })} />
          </>
        )}
        {lay.status === "planned" && mine && can("garments", "create") && !cutting && (
          <Button small variant="dark" onClick={() => setCutting(true)}>
            Cut
          </Button>
        )}
        {d.p && (
          <>
            <Button small onClick={() => setEntry(d.p!.id)}>
              {d.p.number}
            </Button>
            <ButtonLink small href={`/stock/labels?made=${d.p.id}`}>
              Bundle tickets
            </ButtonLink>
            <ButtonLink small href="/garments/bundles">
              Bundles
            </ButtonLink>
          </>
        )}
      </div>
      {cutting && (
        <section className="space-y-4 rounded-[20px] border border-line p-4" aria-label="Cut the lay">
          <p className="text-[14px]">
            Cutting takes {fmtQu(lay.fabricQty, uom)} off {lay.rollIds.length} rolls and makes {fmtInt(lay.pcs)} pieces in bundles of {lay.bundleSize}. A tenth of the making cost goes on now; the rest as good pieces are packed.
          </p>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FSelect label="Shift" required options={shiftOptions(unit)} value={shift} onChange={setShift} />
            <FArea label="Note" value={note} onChange={setNote} />
          </div>
          <FormError message={error} />
          <div className="flex justify-end gap-2">
            <Button small onClick={() => setCutting(false)}>
              Not now
            </Button>
            <Button small variant="dark" onClick={cut}>
              Cut {fmtInt(lay.pcs)} pieces
            </Button>
          </div>
        </section>
      )}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <Figure label="Pieces" value={fmtInt(lay.pcs)} note={`${lay.plies} plies × ${per} a ply`} />
        <Figure label="Cloth" value={fmtQty(lay.fabricQty, 1)} unit={uom} note={`${lay.rollIds.length} rolls`} />
        <Figure label="Marker" value={fmtQty(lay.markerM, 2)} unit="m" note={`${fmtPct(lay.markerEffBp, 0)} used`} />
        <Figure label="Bundles" value={x.bundles || "–"} note={d.waste ? `${fmtQu(d.waste, "kg")} cut bits` : `${lay.bundleSize} pieces each`} />
      </div>
      <Facts
        rows={[
          ["Order", x.order ? <Link key="o" className="underline underline-offset-2" href={`/orders/book/${x.order.id}`}>{x.order.buyerPo}</Link> : ""],
          ["Style", x.item?.name ?? ""],
          ["Fabric", x.fabric?.name ?? ""],
          ["Colour", x.shade ? <span key="s" className="inline-flex items-center gap-2"><Swatch hex={x.shade.hex} /> {x.shade.name}</span> : "–"],
          ["Shade band", lay.band || "–"],
          ["Ratio", lay.ratio.map((r) => `${r.size} × ${r.n}`).join(", ")],
        ]}
      />
      {lay.note && <p className="whitespace-pre-line text-[14px]">{lay.note}</p>}
      <section>
        <h3 className="mb-2 text-[15px] font-medium">Rolls</h3>
        <Lines label="Rolls in the lay" head={["Roll", "Band", "Length or weight", "Now"]} right={[2]} rows={d.rolls.map((k) => ({ key: k.id, cells: [k.code, String(k.attrs.band ?? "–"), fmtQu(k.qty, uom), statusText("pkg", k.status)] }))} />
      </section>
      {d.bundles.length > 0 && (
        <section>
          <h3 className="mb-2 text-[15px] font-medium">Bundles cut</h3>
          <Lines label="Bundles cut" head={["Bundle", "No.", "Size", "Pieces", "Where"]} right={[1, 3]} rows={d.bundles.map((k) => ({ key: k.id, cells: [k.code, String(k.attrs.no ?? ""), String(k.attrs.size ?? ""), Math.round(k.qty / MILLI), k.status === "open" ? <Status key="s" of="bundle" value={String(k.attrs.stage ?? "cut")} /> : <Status key="s" of="bundle" value="packed" />] }))} />
        </section>
      )}
      <History id={lay.id} />
      <EntryDrawer id={entry} onClose={() => setEntry("")} />
    </div>
  );
}

/* ---------- plan a lay ---------- */
function LayForm({ unit, was, onDone }: { unit: Unit; was?: Lay; onDone: (id: string) => void }) {
  const run = useRun();
  const { today, tenant } = useMe();
  const k = useQuery(
    (r) => {
      const orders = garmentOrders(r, tenant.id);
      const store = findPlace(r, unit.id, "finished");
      const busy = new Set(r.by("lays", "status", "planned").filter((l) => l.id !== was?.id).flatMap((l) => l.rollIds));
      const rolls = store ? r.by("pkgs", "open", store.id).filter((x) => x.kind === "roll" && !busy.has(x.id)) : [];
      return {
        orders: orders.map((o) => ({ o, party: r.get("parties", o.partyId)?.name ?? "" })),
        items: new Map(r.all("items").filter((i) => i.tenantId === tenant.id).map((i) => [i.id, i])),
        shades: new Map(r.all("shades").filter((s) => s.tenantId === tenant.id).map((s) => [s.id, s])),
        rolls,
        sizes: new Map(r.by("items", "kind", "garment").filter((i) => i.tenantId === tenant.id).map((i) => [i.id, sizesOf(r, i)])),
      };
    },
    [tenant.id, unit.id, was?.id],
  );
  const form = useForm({
    orderId: was?.orderId ?? "",
    itemId: was?.itemId ?? "",
    shadeId: was?.shadeId ?? "",
    band: was ? was.band || NO_BAND : "",
    rollIds: was?.rollIds ?? ([] as string[]),
    markerM: was?.markerM as Milli | undefined,
    markerEffBp: (was?.markerEffBp ?? 8200) as number | undefined,
    plies: was?.plies as number | undefined,
    ratio: was?.ratio ?? ([] as { size: string; n: number }[]),
    bundleSize: (was?.bundleSize ?? 20) as number | undefined,
    note: was?.note ?? "",
  });
  const { v, errors } = form;
  const order = k.orders.find((x) => x.o.id === v.orderId)?.o;
  const styles = (order?.lines ?? []).map((l) => k.items.get(l.itemId)).filter((i) => i?.kind === "garment");
  const item = k.items.get(v.itemId);
  const fabric = item ? [...k.items.values()].find((i) => i.kind === "finished" && i.code === item.attrs.fabricCode) : undefined;
  const line = order?.lines.find((l) => l.itemId === v.itemId);
  const shadeIds = [...new Set((line?.cells ?? []).map((c) => c.shadeId).filter(Boolean))];
  const shade = k.shades.get(v.shadeId);
  // Opening stock was taken in without its shade; it is offered under every colour, as rolls with no band recorded.
  const fit = k.rolls.filter((x) => fabric && x.itemId === fabric.id && (!shade || !x.attrs.shade || String(x.attrs.shade) === shade.code));
  const bandOf = (x: { attrs: Record<string, unknown> }) => String(x.attrs.band ?? "") || NO_BAND;
  const bands = [...new Set(fit.map(bandOf))].sort();
  const inBand = fit.filter((x) => bandOf(x) === v.band).sort((a, b) => (a.code < b.code ? -1 : 1));
  const per = v.ratio.reduce((a, x) => a + x.n, 0);
  const need = fabric && v.markerM && v.plies ? layCloth(fabric, v.markerM, v.plies) : 0;
  const have = inBand.filter((x) => v.rollIds.includes(x.id)).reduce((a, x) => a + x.qty, 0);
  const orderFor = (shadeId: string, size: string) => (line?.cells ?? []).filter((c) => c.shadeId === shadeId && c.size === size).reduce((a, c) => a + c.qty, 0) / MILLI;
  const markerFor = (itemId: string, ratio: { n: number }[]) => {
    const it = k.items.get(itemId);
    const fab = it ? [...k.items.values()].find((i) => i.kind === "finished" && i.code === it.attrs.fabricCode) : undefined;
    const cons = Number(it?.attrs.consumption ?? 0);
    const pcs = ratio.reduce((a, x) => a + x.n, 0);
    if (!fab || !cons || !pcs) return undefined;
    // Consumption is per piece in the fabric's own unit; knits are turned into marker metres from their weight.
    return fab.uom === "m" ? milli(cons * pcs) : Math.round((cons * pcs * 1e6) / Math.max(1, metreGrams(fab)));
  };
  const setUp = (orderId: string, itemId: string, shadeId: string) => {
    const o = k.orders.find((x) => x.o.id === orderId)?.o;
    const l = o?.lines.find((x) => x.itemId === itemId);
    const counts = (k.sizes.get(itemId) ?? [""]).map((size) => ({ size, q: (l?.cells ?? []).filter((c) => c.shadeId === shadeId && c.size === size).reduce((a, c) => a + c.qty, 0) / MILLI }));
    const least = Math.min(...counts.filter((c) => c.q > 0).map((c) => c.q));
    const ratio = counts.map((c) => ({ size: c.size, n: c.q > 0 && Number.isFinite(least) ? Math.max(1, Math.min(4, Math.round(c.q / least))) : 0 }));
    return { ratio, markerM: markerFor(itemId, ratio) };
  };
  const pickOrder = (orderId: string) => {
    const o = k.orders.find((x) => x.o.id === orderId)?.o;
    const first = o?.lines.find((l) => k.items.get(l.itemId)?.kind === "garment");
    const sh = first?.cells.find((c) => c.shadeId)?.shadeId ?? "";
    form.set({ orderId, itemId: first?.itemId ?? "", shadeId: sh, band: "", rollIds: [], ...(first ? setUp(orderId, first.itemId, sh) : {}) });
  };
  const pickItem = (itemId: string) => {
    const l = order?.lines.find((x) => x.itemId === itemId);
    const sh = l?.cells.find((c) => c.shadeId)?.shadeId ?? "";
    form.set({ itemId, shadeId: sh, band: "", rollIds: [], ...setUp(v.orderId, itemId, sh) });
  };
  const pickShade = (shadeId: string) => form.set({ shadeId, band: "", rollIds: [], ...setUp(v.orderId, v.itemId, shadeId) });
  const pickBand = (band: string) => form.set({ band, rollIds: [] });
  const fill = () => {
    let left = need;
    const ids: string[] = [];
    for (const x of inBand) {
      if (left <= 0) break;
      ids.push(x.id);
      left -= x.qty;
    }
    form.set({ rollIds: ids });
  };
  const save = () => {
    const res = run(planLay, { id: was?.id ?? "", date: was?.date ?? today, unitId: unit.id, orderId: v.orderId, itemId: v.itemId, shadeId: v.shadeId, rollIds: v.rollIds, markerM: v.markerM ?? 0, markerEffBp: v.markerEffBp ?? 0, plies: v.plies ?? 0, ratio: v.ratio, bundleSize: v.bundleSize ?? 0, note: v.note }, was ? "Lay changed." : "Lay planned.");
    if (res.ok) onDone(res.out.id);
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FPick label="Order" required options={k.orders.map(({ o, party }) => ({ value: o.id, label: `${o.number} · ${o.buyerPo}`, note: `${party}, ships ${fmtDayShort(o.shipDate)}` }))} value={v.orderId} onChange={pickOrder} error={errors.orderId} />
        <FPick label="Style" required disabled={!order} options={styles.map((i) => ({ value: i!.id, label: i!.name, note: i!.code }))} value={v.itemId} onChange={pickItem} error={errors.itemId} />
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FPick label="Colour" required disabled={!line} options={shadeIds.map((id) => ({ value: id, label: `${k.shades.get(id)?.code ?? ""} ${k.shades.get(id)?.name ?? ""}` }))} value={v.shadeId} onChange={pickShade} error={errors.shadeId} />
        <FPick label="Shade band" required disabled={!bands.length} placeholder={fabric && !bands.length ? "No rolls of this colour in store" : "Choose"} options={bands.map((b) => ({ value: b, label: b === NO_BAND ? "No band recorded" : `Band ${b}`, note: `${fit.filter((x) => bandOf(x) === b).length} rolls` }))} value={v.band} onChange={pickBand} />
      </div>
      {fabric && <p className="-mt-2 text-[13px] text-muted">Cut from {fabric.name}. Rolls of one band only, so the panels of a garment match.</p>}
      <fieldset>
        <legend className="mb-2 text-[13px] font-medium">Size ratio, pieces a ply</legend>
        {v.ratio.length === 0 ? (
          <p className="text-[13.5px] text-muted">Choose the order, style and colour.</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {v.ratio.map((x, n) => (
              <label key={x.size} className="flex flex-col gap-1 text-[12.5px]">
                <span>
                  {x.size || "One size"} <span className="text-muted">({fmtInt(orderFor(v.shadeId, x.size))} ordered)</span>
                </span>
                <NumInput aria-label={`Size ${x.size}`} className="w-[96px]" dp={0} value={x.n} onChange={(q) => { const ratio = v.ratio.map((y, i) => (i === n ? { ...y, n: q ?? 0 } : y)); form.set({ ratio, markerM: markerFor(v.itemId, ratio) ?? v.markerM }); }} />
              </label>
            ))}
          </div>
        )}
        {errors.ratio && <p className="mt-2 text-[13px] text-bad-ink">{errors.ratio}</p>}
      </fieldset>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <FNum label="Marker length" required scale={1000} dp={2} unit="m" {...form.f("markerM")} />
        <FNum label="Marker used" required scale={100} dp={0} unit="%" {...form.f("markerEffBp")} />
        <FNum label="Plies" required dp={0} {...form.f("plies")} />
        <FNum label="Bundle size" required dp={0} unit="pcs" {...form.f("bundleSize")} />
      </div>
      <fieldset>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <legend className="text-[13px] font-medium">Rolls{v.band && v.band !== NO_BAND ? ` in band ${v.band}` : ""}</legend>
          {inBand.length > 0 && need > 0 && (
            <Button small onClick={fill}>
              Take enough rolls
            </Button>
          )}
        </div>
        {inBand.length === 0 ? (
          <p className="text-[13.5px] text-muted">{v.band ? "No free rolls in this band." : "Choose a shade band to see its rolls."}</p>
        ) : (
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {inBand.map((x) => {
              const on = v.rollIds.includes(x.id);
              return (
                <li key={x.id}>
                  <label className={cx("flex cursor-pointer items-start gap-2 rounded-2xl border px-3 py-2", on ? "border-ink bg-well" : "border-line")}>
                    <input type="checkbox" className="mt-0.5 size-4 accent-[var(--deep)]" checked={on} onChange={(e) => form.set({ rollIds: e.target.checked ? [...v.rollIds, x.id] : v.rollIds.filter((y) => y !== x.id) })} />
                    <span className="min-w-0">
                      <span className="block text-[13.5px] font-medium">{x.code}</span>
                      <span className="block text-[12px] text-muted">{fmtQu(x.qty, fabric?.uom)}</span>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        )}
        {errors.rollIds && <p className="mt-2 text-[13px] text-bad-ink">{errors.rollIds}</p>}
      </fieldset>
      <p className="rounded-2xl bg-well px-4 py-3 text-[13.5px]">
        {per && v.plies ? `${fmtInt(per * v.plies)} pieces. ` : ""}
        {need ? (
          <>
            The lay needs {fmtQu(need, fabric?.uom)}; the chosen rolls hold {fmtQu(have, fabric?.uom)}.
            {have < need && <span className="font-medium text-bad-ink"> Not enough.</span>}
          </>
        ) : (
          "Enter the marker and plies to see the cloth needed."
        )}
      </p>
      <FArea label="Note" {...form.f("note")} />
      <FormError message={errors[""]} />
      <div className="flex justify-end">
        <Button variant="dark" onClick={save}>
          {was ? "Save changes" : "Plan lay"}
        </Button>
      </div>
    </div>
  );
}
