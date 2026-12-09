"use client";

import { useState } from "react";
import Link from "next/link";
import { fmtDayShort } from "@/engine/dates";
import { fmtInt, fmtQu, MILLI } from "@/engine/num";
import { bundleStage, packCartons, pcsOf, planCartons, rejOf, techPackOf, trimsFor } from "@/domain/garments/commands";
import { cartonsOf, floorBundles, garmentOrders } from "@/domain/garments/queries";
import { findPlace } from "@/domain/org/places";
import { oldestFirst } from "@/domain/production/post";
import { sizesOf } from "@/domain/sales/queries";
import type { Unit } from "@/domain/schema";
import { Button, ButtonLink, Card, CardHead, Empty, Pill, Segmented, cx } from "@/ui/kit";
import { FArea, FSelect } from "@/ui/fields";
import { NumInput } from "@/ui/form";
import { NoUnit, shiftOptions, useShiftNow, useUnit } from "@/ui/make";
import { AreaPage } from "@/ui/page";
import { FormError, Lines, Picker, Swatch } from "@/ui/parts";
import { useCan, useMe, useQuery, useRun } from "@/ui/provider";

export default function PackingPage() {
  const u = useUnit("garments");
  return (
    <AreaPage area="garments" title="Packing and cartons" sub="Checked bundles of one style and colour are packed into cartons, solid or by ratio. Good pieces go into stock as packed goods with their trims; rejects are weighed out." access={{ module: "garments" }}>
      {u ? <Packing unit={u.unit} mine={u.mine} /> : <NoUnit dept="garments" />}
    </AreaPage>
  );
}

function Packing({ unit, mine }: { unit: Unit; mine: boolean }) {
  const can = useCan();
  const run = useRun();
  const { today, tenant } = useMe();
  const now = useShiftNow(unit);
  const [orderId, setOrderId] = useState("");
  const [group, setGroup] = useState("");
  const [off, setOff] = useState<string[]>([]);
  const [mode, setMode] = useState<"solid" | "ratio">("solid");
  const [per, setPer] = useState<number | undefined>(24);
  const [ratio, setRatio] = useState<Record<string, number | undefined>>({});
  const [shift, setShift] = useState(now.date === today ? now.shift : (unit.shifts[0] ?? ""));
  const [note, setNote] = useState("");
  const [error, setError] = useState<string>();
  const base = useQuery(
    (r) => {
      const checked = floorBundles(r, unit.id).filter((k) => bundleStage(k) === "checked");
      const orderOf = new Map(checked.map((k) => [k.id, String(r.get("lots", k.lotId)?.attrs.order ?? "")]));
      const orders = garmentOrders(r, tenant.id).filter((o) => checked.some((k) => orderOf.get(k.id) === o.number));
      return { checked, orderOf, orders, items: new Map(r.by("items", "kind", "garment").map((i) => [i.id, i])), shades: new Map(r.all("shades").map((s) => [s.code, s])) };
    },
    [unit.id, tenant.id],
  );
  const order = base.orders.find((o) => o.id === orderId);
  const mineBundles = base.checked.filter((k) => order && base.orderOf.get(k.id) === order.number);
  const groups = [...new Set(mineBundles.map((k) => `${k.itemId}|${String(k.attrs.shade ?? "")}`))];
  const g = group && groups.includes(group) ? group : (groups[0] ?? "");
  const [itemId, shadeCode] = g.split("|") as [string, string];
  const inGroup = mineBundles.filter((k) => `${k.itemId}|${String(k.attrs.shade ?? "")}` === g).sort((a, b) => (a.code < b.code ? -1 : 1));
  const picked = inGroup.filter((k) => !off.includes(k.id));
  const ids = picked.map((k) => k.id);
  const ratioList = Object.entries(ratio).map(([size, n]) => ({ size, n: n ?? 0 }));
  const plan = useQuery(
    (r) => {
      const item = r.get("items", itemId);
      if (!item || !ids.length || !per) return undefined;
      const rows = ids.map((id) => r.get("pkgs", id)!).filter(Boolean);
      const cartons = planCartons(r, item, rows, mode, per, ratioList);
      const good = cartons.reduce((a, c) => a + c.sizes.reduce((s, x) => s + x.pcs, 0), 0);
      const store = findPlace(r, unit.id, "trims");
      const trims = trimsFor(r, techPackOf(r, itemId), good, cartons.length).map((t) => ({ ...t, item: r.get("items", t.itemId), free: store ? oldestFirst(r, t.itemId, store.id, orderId).reduce((a, x) => a + x.free, 0) : 0 }));
      return { cartons, good, trims, sizes: sizesOf(r, item), tp: !!techPackOf(r, itemId) };
    },
    [itemId, ids.join(","), mode, per, JSON.stringify(ratioList), unit.id, orderId],
  );
  const rej = picked.reduce((a, k) => a + rejOf(k), 0);
  const cartons = useQuery(
    (r) =>
      cartonsOf(r, unit.id)
        .slice(0, 40)
        .map((k) => ({ k, item: r.get("items", k.itemId)?.name ?? "" })),
    [unit.id],
  );
  const short = plan?.trims.filter((t) => t.free < t.qty) ?? [];
  const pickOrder = (id: string) => {
    setOrderId(id);
    setGroup("");
    setOff([]);
    setError(undefined);
  };
  const save = () => {
    const res = run(packCartons, { date: today, shift, unitId: unit.id, orderId, pkgIds: ids, mode, perCarton: per ?? 0, ratio: ratioList.filter((x) => x.n > 0), note }, `${plan?.cartons.length ?? 0} cartons packed.`);
    if (res.ok) {
      setOff([]);
      setNote("");
      setError(undefined);
    } else setError(res.message);
  };
  const may = mine && can("garments", "create");
  const shade = base.shades.get(shadeCode);
  return (
    <div className="space-y-5">
      <Card>
        <CardHead title="Pack" sub={base.checked.length ? `${base.checked.length} checked bundles wait for packing.` : "No checked bundle waits for packing."} />
        {base.orders.length === 0 ? (
          <Empty title="Nothing to pack">Bundles come here once they are checked.</Empty>
        ) : (
          <div className="space-y-5">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Picker label="Order" value={orderId} options={base.orders.map((o) => ({ value: o.id, label: `${o.number} · ${o.buyerPo}`, note: `Ships ${fmtDayShort(o.shipDate)}` }))} placeholder="Choose the order" onChange={pickOrder} />
              {groups.length > 1 && <Picker label="Style and colour" value={g} options={groups.map((x) => { const [i, s] = x.split("|"); return { value: x, label: base.items.get(i!)?.name ?? "", note: base.shades.get(s!)?.name ?? "" }; })} onChange={(x) => (setGroup(x), setOff([]))} />}
            </div>
            {order && inGroup.length > 0 && (
              <>
                <p className="flex items-center gap-2 text-[14px]">
                  <Swatch hex={shade?.hex} /> {base.items.get(itemId)?.name}, {shade?.name ?? "one colour"}: {picked.length} of {inGroup.length} bundles chosen, {fmtInt(picked.reduce((a, k) => a + pcsOf(k) - rejOf(k), 0))} good pieces{rej ? `, ${rej} rejected` : ""}.
                </p>
                <ul className="flex flex-wrap gap-2">
                  {inGroup.map((k) => {
                    const on = !off.includes(k.id);
                    return (
                      <li key={k.id}>
                        <label className={cx("flex cursor-pointer items-center gap-2 rounded-full border px-3 py-1.5 text-[13px]", on ? "border-ink bg-well" : "border-line")}>
                          <input type="checkbox" className="size-4 accent-[var(--deep)]" checked={on} onChange={(e) => setOff(e.target.checked ? off.filter((x) => x !== k.id) : [...off, k.id])} />
                          <span className="font-medium">{k.code}</span>
                          <span className="text-muted">
                            {String(k.attrs.size ?? "")} × {pcsOf(k) - rejOf(k)}
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
                <div className="flex flex-wrap items-end gap-4">
                  <div>
                    <span className="mb-1.5 block text-[13px] font-medium">Packing</span>
                    <Segmented label="Packing" value={mode} onChange={setMode} options={[{ value: "solid", label: "Solid, one size" }, { value: "ratio", label: "Ratio" }]} />
                  </div>
                  <label className="text-[13px] font-medium">
                    <span className="mb-1.5 block">Pieces a carton</span>
                    <NumInput aria-label="Pieces a carton" className="w-[110px]" dp={0} value={per} onChange={setPer} />
                  </label>
                  {mode === "ratio" &&
                    (plan?.sizes ?? []).map((s) => (
                      <label key={s} className="text-[13px] font-medium">
                        <span className="mb-1.5 block">{s || "One size"}</span>
                        <NumInput aria-label={`Ratio of size ${s}`} className="w-[80px]" dp={0} value={ratio[s]} onChange={(n) => setRatio({ ...ratio, [s]: n })} />
                      </label>
                    ))}
                </div>
                {plan && (
                  <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
                    <section>
                      <h3 className="mb-2 text-[15px] font-medium">
                        {plan.cartons.length} cartons, {fmtInt(plan.good)} pieces
                      </h3>
                      <Lines label="Cartons to pack" head={["Carton", "Sizes", "Pieces"]} right={[2]} rows={plan.cartons.slice(0, 24).map((c, n) => ({ key: String(n), cells: [n + 1, c.sizes.map((x) => `${x.size} × ${x.pcs}`).join(", "), c.sizes.reduce((a, x) => a + x.pcs, 0)] }))} />
                      {plan.cartons.length > 24 && <p className="mt-2 text-[13px] text-muted">and {plan.cartons.length - 24} more.</p>}
                    </section>
                    <section>
                      <h3 className="mb-2 text-[15px] font-medium">Trims and packing</h3>
                      {!plan.tp ? (
                        <p className="text-[13.5px] font-medium text-bad-ink">The style has no issued tech pack, so no trims are taken.</p>
                      ) : (
                        <Lines label="Trims and packing" head={["Item", "Needed", "In the trim store"]} right={[1, 2]} rows={plan.trims.map((t) => ({ key: t.itemId, cells: [t.item?.name ?? "", fmtQu(t.qty, t.item?.uom), t.free < t.qty ? <Pill key="f" tone="bad">{fmtQu(t.free, t.item?.uom)}, short</Pill> : fmtQu(t.free, t.item?.uom)] }))} />
                      )}
                    </section>
                  </div>
                )}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <FSelect label="Shift" required options={shiftOptions(unit)} value={shift} onChange={setShift} />
                  <FArea label="Note" value={note} onChange={setNote} />
                </div>
                <FormError message={error} />
                {may && (
                  <div className="flex justify-end">
                    <Button variant="dark" disabled={!plan?.cartons.length || short.length > 0} onClick={save}>
                      Pack {plan?.cartons.length ?? 0} cartons
                    </Button>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </Card>
      <Card>
        <CardHead title="Cartons packed" sub="Newest first." />
        {cartons.length === 0 ? (
          <p className="text-muted">No carton packed yet.</p>
        ) : (
          <Lines
            label="Cartons packed"
            head={["Carton", "Order", "Style", "Sizes", "Pieces", "Weight", "Label"]}
            right={[4]}
            rows={cartons.map(({ k, item }) => ({
              key: k.id,
              cells: [
                <Link key="c" className="underline underline-offset-2" href={`/stock/trace?code=${k.code}`}>{k.code}</Link>,
                String(k.attrs.order ?? ""),
                item,
                String(k.attrs.sizes ?? ""),
                Math.round(k.qty / MILLI),
                String(k.attrs.weight ?? ""),
                k.madeIn ? <ButtonLink key="l" small variant="ghost" href={`/stock/labels?made=${k.madeIn}`}>Labels</ButtonLink> : "",
              ],
            }))}
          />
        )}
      </Card>
    </div>
  );
}
