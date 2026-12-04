"use client";

import { useState } from "react";
import { Boxes, Lock } from "lucide-react";
import { useRouter } from "next/navigation";
import { fmtQty, type Milli } from "@/engine/num";
import { inScope } from "@/domain/core";
import { releaseStock, reserveStock } from "@/domain/inventory/commands";
import { freeAt, openRes, orderCover, type Cover } from "@/domain/inventory/queries";
import { OWN } from "@/domain/ledgers/stock";
import { orderNeeds } from "@/domain/sales/queries";
import type { SalesOrder } from "@/domain/schema";
import { Button, ButtonLink, Card, CardHead, Empty, Modal, Pill } from "@/ui/kit";
import { FNum, FSelect, useForm } from "@/ui/fields";
import { FormError, Lines } from "@/ui/parts";
import { useCan, useMe, useQuery, useRun } from "@/ui/provider";
import { Status } from "@/ui/status";

const PARTS = [
  { key: "issued", name: "Issued", color: "#14307a" },
  { key: "reserved", name: "Held", color: "#3a6fd0" },
  { key: "onOrder", name: "On order", color: "#a9c6f2" },
] as const;

/** How each material is covered. The bar repeats what the numbers beside it say. */
function CoverBar({ c }: { c: Cover }) {
  const total = Math.max(c.need, c.issued + c.reserved + c.onOrder, 1);
  return (
    <span className="flex h-2.5 w-full min-w-[120px] overflow-hidden rounded-full bg-[#e9eef5]" aria-hidden>
      {PARTS.map((p) => (c[p.key] > 0 ? <span key={p.key} className="border-r-2 border-white last:border-0" style={{ width: `${(c[p.key] / total) * 100}%`, background: p.color }} /> : null))}
    </span>
  );
}

export function Materials({ o }: { o: SalesOrder }) {
  const can = useCan();
  const router = useRouter();
  const run = useRun();
  const { user } = useMe();
  const [holding, setHolding] = useState("");
  const { cover, held } = useQuery(
    (r) => {
      const needs = orderNeeds(r, o);
      return {
        cover: orderCover(r, o.id, needs).map((c) => ({ c, item: r.get("items", c.itemId)!, why: needs.find((n) => n.itemId === c.itemId)?.why ?? "" })),
        held: r
          .by("reservations", "order", o.id)
          .map((v) => ({ v, item: r.get("items", v.itemId), lot: r.get("lots", v.lotId)?.code ?? "", loc: r.get("locations", v.locationId) }))
          .sort((a, b) => Number(b.v.status === "active") - Number(a.v.status === "active")),
      };
    },
    [o],
  );
  const short = cover.filter((x) => x.c.short > 0);
  const open = o.status === "confirmed";
  return (
    <div className="space-y-4 md:space-y-5">
      <Card>
        <CardHead
          icon={<Boxes />}
          title="What this order needs"
          sub="One level down: cloth and trims for garments, grey for finished cloth, yarn for grey. Extra for process loss is a planning assumption."
          action={
            open &&
            short.length > 0 &&
            can("procurement", "create") && (
              <ButtonLink small variant="dark" href={`/supply/indents?new=${o.id}`}>
                Indent what is short
              </ButtonLink>
            )
          }
        />
        {cover.length === 0 ? (
          <Empty title="Nothing to list">These goods have no bill of materials yet.</Empty>
        ) : (
          <>
            <ul className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-[12.5px] text-muted" aria-label="Key">
              {PARTS.map((p) => (
                <li key={p.key} className="flex items-center gap-1.5">
                  <span className="h-2 w-4 rounded-full" style={{ background: p.color }} aria-hidden /> {p.name}
                </li>
              ))}
              <li className="flex items-center gap-1.5">
                <span className="h-2 w-4 rounded-full bg-[#e9eef5]" aria-hidden /> Short
              </li>
            </ul>
            <Lines
              label="Material cover"
              head={["Material", "Cover", "Needed", "Issued", "Held", "On order", "Short", "Free in stock", ""]}
              right={[2, 3, 4, 5, 6, 7]}
              rows={cover.map(({ c, item, why }) => ({
                key: c.itemId,
                note: `${item.code} · ${why}`,
                cells: [
                  item.name,
                  <CoverBar key="b" c={c} />,
                  `${fmtQty(c.need)} ${item.uom}`,
                  fmtQty(c.issued),
                  fmtQty(c.reserved),
                  fmtQty(c.onOrder),
                  c.short > 0 ? (
                    <Pill key="s" tone="warn">
                      {fmtQty(c.short)}
                    </Pill>
                  ) : (
                    <Pill key="s" tone="good">
                      None
                    </Pill>
                  ),
                  fmtQty(c.free),
                  open && c.free > 0 && c.reserved + c.issued < c.need && can("inventory", "create") ? (
                    <Button key="h" small onClick={() => setHolding(c.itemId)}>
                      Hold stock
                    </Button>
                  ) : (
                    ""
                  ),
                ],
              }))}
            />
          </>
        )}
      </Card>
      <Card>
        <CardHead icon={<Lock />} title="Stock held for this order" sub="No other order can use it until it is released." />
        {held.length === 0 ? (
          <p className="text-muted">Nothing is held yet.</p>
        ) : (
          <Lines
            label="Held stock"
            head={["Material", "Lot", "Where", "Held", "Issued", "Status", ""]}
            right={[3, 4]}
            rows={held.map(({ v, item, lot, loc }) => ({
              key: v.id,
              cells: [
                item?.name,
                lot,
                loc?.name,
                `${fmtQty(openRes(v))} ${item?.uom}`,
                fmtQty(v.used),
                <Status key="s" of="reservation" value={v.status} />,
                v.status === "active" && can("inventory", "edit") && loc && inScope(user, loc.unitId) ? (
                  <Button key="r" small onClick={() => run(releaseStock, { id: v.id }, "Released.")}>
                    Release
                  </Button>
                ) : (
                  ""
                ),
              ],
            }))}
          />
        )}
        {open && held.some((h) => h.v.status === "active") && can("inventory", "post") && (
          <Button small className="mt-4" onClick={() => router.push(`/stock/issues?new=${o.id}`)}>
            Issue to production
          </Button>
        )}
      </Card>
      <HoldModal key={holding} o={o} cover={cover.find((x) => x.c.itemId === holding)?.c} itemId={holding} onClose={() => setHolding("")} />
    </div>
  );
}

export function HoldModal({ o, cover, itemId, onClose }: { o: SalesOrder; cover?: Cover; itemId: string; onClose: () => void }) {
  const run = useRun();
  const { item, places } = useQuery(
    (r) => ({
      item: r.get("items", itemId),
      places: r
        .by("stockBals", "item", itemId)
        .filter((b) => b.ownerId === OWN && b.qty > 0)
        .map((b) => ({ b, free: freeAt(r, b, b.qty), lot: r.get("lots", b.lotId)?.code ?? "", loc: r.get("locations", b.locationId) }))
        .filter((x) => x.free > 0 && x.loc && x.loc.kind !== "transit")
        .sort((a, b) => b.free - a.free),
    }),
    [itemId],
  );
  const want = cover ? Math.max(0, cover.need - cover.reserved - cover.issued) : 0;
  const form = useForm(() => ({ at: places[0]?.b.id ?? "", qty: Math.min(want, places[0]?.free ?? 0) as Milli | undefined }));
  const { v, f, set, errors } = form;
  const at = places.find((p) => p.b.id === v.at);
  const go = () => {
    if (!at) return;
    const res = run(reserveStock, { orderId: o.id, itemId, lotId: at.b.lotId, locationId: at.b.locationId, qty: v.qty ?? 0 }, "Stock held.");
    if (res.ok) onClose();
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <Modal
      open={!!itemId && !!cover}
      onClose={onClose}
      title={`Hold ${item?.name ?? ""} for ${o.buyerPo}`}
      footer={
        <>
          <Button onClick={onClose}>Go back</Button>
          <Button variant="dark" onClick={go} disabled={!at}>
            Hold stock
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormError message={errors[""]} />
        <p className="text-muted">
          The order still needs {fmtQty(want)} {item?.uom}.
        </p>
        <FSelect label="From" value={v.at} onChange={(id) => set({ at: id, qty: Math.min(want, places.find((p) => p.b.id === id)?.free ?? 0) })} options={places.map((p) => ({ value: p.b.id, label: `${p.loc?.name}, lot ${p.lot}: ${fmtQty(p.free)} ${item?.uom} free` }))} />
        <FNum label="Quantity" scale={1000} unit={item?.uom} {...f("qty")} />
      </div>
    </Modal>
  );
}
