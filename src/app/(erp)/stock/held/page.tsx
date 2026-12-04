"use client";

import { Lock } from "lucide-react";
import { diffDays, fmtDay } from "@/engine/dates";
import { fmtMoneyShort, fmtQ, fmtQty, fmtQu } from "@/engine/num";
import { releaseStock, reserveStock } from "@/domain/inventory/commands";
import { freeAt, openRes, orderCover } from "@/domain/inventory/queries";
import { OWN } from "@/domain/ledgers/stock";
import { orderNeeds } from "@/domain/sales/queries";
import type { Reservation } from "@/domain/schema";
import { Button, ButtonLink, Drawer, Pill } from "@/ui/kit";
import { FNum, FPick, useForm } from "@/ui/fields";
import { formKeys } from "@/ui/form";
import { List, type Column } from "@/ui/list";
import { useOptions } from "@/ui/options";
import { AreaPage } from "@/ui/page";
import { FormError, Lines, useParam } from "@/ui/parts";
import { useCan, useMe, useQuery, useRun } from "@/ui/provider";
import { Status, statusOptions, statusText } from "@/ui/status";

interface Shown {
  v: Reservation;
  buyerPo: string;
  buyer: string;
  ship: string;
  item: string;
  code: string;
  uom: string;
  lot: string;
  place: string;
  left: number;
  value: number;
}

export default function HeldPage() {
  const { tenant, today } = useMe();
  const can = useCan();
  const run = useRun();
  const [fresh, setFresh] = useParam("new");
  const rows = useQuery(
    (r) =>
      r
        .all("reservations")
        .filter((v) => v.tenantId === tenant.id)
        .map((v): Shown => {
          const o = r.get("salesOrders", v.orderId);
          const item = r.get("items", v.itemId);
          const bal = r.by("stockBals", "item", v.itemId).find((b) => b.ownerId === OWN && b.lotId === v.lotId && b.locationId === v.locationId);
          const left = openRes(v);
          return { v, buyerPo: o?.buyerPo ?? "", buyer: r.get("parties", o?.partyId ?? "")?.name ?? "", ship: o?.shipDate ?? "", item: item?.name ?? "", code: item?.code ?? "", uom: item?.uom ?? "", lot: r.get("lots", v.lotId)?.code ?? "", place: r.get("locations", v.locationId)?.name ?? "", left, value: bal && bal.qty > 0 ? Math.round((bal.value * left) / bal.qty) : 0 };
        })
        .sort((a, b) => Number(b.v.status === "active") - Number(a.v.status === "active") || (a.ship < b.ship ? -1 : 1)),
    [tenant.id],
  );
  const live = rows.filter((x) => x.v.status === "active");
  const columns: Column<Shown>[] = [
    { key: "order", label: "For order", value: (x) => `${x.buyerPo} ${x.buyer}`, cell: (x) => <span title={x.buyer}>{x.buyerPo}</span> },
    {
      key: "ship",
      label: "Ships",
      value: (x) => x.ship,
      cell: (x) => (
        <span className="inline-flex flex-wrap items-center gap-1.5">
          {fmtDay(x.ship)}
          {x.v.status === "active" && diffDays(x.ship, today) < 0 && <Pill tone="bad">Past</Pill>}
        </span>
      ),
    },
    { key: "item", label: "Item", value: (x) => `${x.code} ${x.item}`, cell: (x) => x.item },
    { key: "lot", label: "Lot", value: (x) => x.lot, cell: (x) => x.lot || "–" },
    { key: "place", label: "Store", value: (x) => x.place },
    { key: "left", label: "Held now", right: true, value: (x) => x.left / 1000, cell: (x) => fmtQu(x.left, x.uom) },
    { key: "used", label: "Issued", right: true, value: (x) => x.v.used / 1000, cell: (x) => fmtQ(x.v.used, x.uom) },
    { key: "status", label: "Status", value: (x) => statusText("reservation", x.v.status), cell: (x) => <Status of="reservation" value={x.v.status} /> },
    ...(can("inventory", "edit")
      ? [
          {
            key: "act",
            label: "Release",
            value: () => "",
            cell: (x: Shown) =>
              x.v.status === "active" ? (
                <Button small onClick={() => run(releaseStock, { id: x.v.id }, "Released. It is free for any order.")} aria-label={`Release ${x.item} held for ${x.buyerPo}`}>
                  Release
                </Button>
              ) : (
                ""
              ),
          } satisfies Column<Shown>,
        ]
      : []),
  ];
  return (
    <AreaPage
      area="stock"
      title="Held for orders"
      sub={`${live.length} ${live.length === 1 ? "line is" : "lines are"} held, worth ${fmtMoneyShort(live.reduce((a, x) => a + x.value, 0))}. Held stock cannot be issued to another order.`}
      access={{ module: "inventory" }}
      tools={
        can("inventory", "create") && (
          <Button variant="dark" onClick={() => setFresh("1")}>
            <Lock size={15} aria-hidden /> Hold stock
          </Button>
        )
      }
    >
      <List
        rows={rows}
        columns={columns}
        rowKey={(x) => x.v.id}
        rowLabel={(x) => `${x.item} held for ${x.buyerPo}`}
        searchHint="Search held stock"
        filters={[
          { key: "status", label: "Status", options: statusOptions("reservation"), test: (x, v) => x.v.status === v },
          { key: "order", label: "Order", options: [...new Map(rows.map((x) => [x.v.orderId, x.buyerPo]))].map(([value, label]) => ({ value, label })), test: (x, v) => x.v.orderId === v },
        ]}
        exportName={can("inventory", "export") ? "held-stock" : undefined}
      />
      <Drawer open={!!fresh && can("inventory", "create")} onClose={() => setFresh("")} width={640} title="Hold stock for an order">
        {fresh && <Form orderId={fresh === "1" ? "" : fresh} />}
      </Drawer>
    </AreaPage>
  );
}

function Form({ orderId }: { orderId: string }) {
  const run = useRun();
  const can = useCan();
  const opt = useOptions();
  const form = useForm({ orderId, itemId: "", at: "", qty: undefined as number | undefined });
  const { v, f, set, errors } = form;
  const { cover, items, places } = useQuery(
    (r) => {
      const o = r.get("salesOrders", v.orderId);
      const cover = o ? orderCover(r, o.id, orderNeeds(r, o)) : [];
      const mine = new Set(opt.locations.map((l) => l.value));
      return {
        cover,
        items: Object.fromEntries(cover.map((c) => [c.itemId, r.get("items", c.itemId)])),
        places: r
          .by("stockBals", "item", v.itemId)
          .filter((b) => b.ownerId === OWN && mine.has(b.locationId))
          .map((b) => ({ b, free: freeAt(r, b, b.qty), lot: r.get("lots", b.lotId)?.code ?? "", place: r.get("locations", b.locationId)?.name ?? "" }))
          .filter((x) => x.free > 0)
          .sort((a, b) => b.free - a.free),
      };
    },
    [v.orderId, v.itemId, opt.locations],
  );
  const uom = items[v.itemId]?.uom ?? "";
  const at = places.find((p) => `${p.b.lotId}|${p.b.locationId}` === v.at);
  const need = cover.find((c) => c.itemId === v.itemId);
  const want = (p: { free: number } | undefined) => (p && need ? Math.min(p.free, need.short) || undefined : undefined);
  const save = () => {
    const [lotId = "", locationId = ""] = v.at.split("|");
    const res = run(reserveStock, { orderId: v.orderId, itemId: v.itemId, lotId, locationId, qty: v.qty ?? 0 }, "Held.");
    if (res.ok) form.reset({ orderId: v.orderId, itemId: "", at: "", qty: undefined });
    else form.setErrors({ ...res.fields, at: v.at ? "" : "Choose the lot and store.", "": res.message });
  };
  return (
    <form noValidate onSubmit={(e) => (e.preventDefault(), save())} onKeyDown={formKeys(save)} className="space-y-5">
      <FormError message={errors[""]} />
      <FPick label="Order" required options={opt.openOrders} value={v.orderId} error={errors.orderId} onChange={(x) => set({ orderId: x, itemId: "", at: "", qty: undefined })} />
      {v.orderId && (
        <Lines
          label="What the order needs"
          head={["Item", "Needed", "Held", "Coming", "Free", "Short"]}
          right={[1, 2, 3, 4, 5]}
          onRow={(k) => set({ itemId: k, at: "", qty: undefined })}
          rows={cover.map((c) => ({
            key: c.itemId,
            cells: [
              <span key="n" className={c.itemId === v.itemId ? "font-semibold" : ""}>
                {items[c.itemId]?.name}
              </span>,
              `${fmtQty(c.need, 0)} ${items[c.itemId]?.uom}`,
              fmtQty(c.reserved, 0),
              fmtQty(c.onOrder, 0),
              fmtQty(c.free, 0),
              c.short > 0 ? <b key="s" className="text-bad-ink">{fmtQty(c.short, 0)}</b> : "0",
            ],
          }))}
        />
      )}
      {v.orderId && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <FPick label="Item" required options={cover.map((c) => ({ value: c.itemId, label: items[c.itemId]?.name ?? "", note: items[c.itemId]?.code }))} value={v.itemId} error={errors.itemId} onChange={(x) => set({ itemId: x, at: "", qty: undefined })} />
          <FPick
            label="Lot and store"
            required
            disabled={!v.itemId}
            placeholder={v.itemId && places.length === 0 ? "None free" : "Choose"}
            options={places.map((p) => ({ value: `${p.b.lotId}|${p.b.locationId}`, label: `${p.lot ? `${p.lot}, ` : ""}${p.place}`, note: `${fmtQu(p.free, uom)} free` }))}
            value={v.at}
            error={errors.at || errors.locationId}
            onChange={(x) => set({ at: x, qty: want(places.find((p) => `${p.b.lotId}|${p.b.locationId}` === x)) })}
          />
          <FNum label="Quantity" required scale={1000} unit={uom} hint={at ? `${fmtQu(at.free, uom)} free here` : undefined} {...f("qty")} />
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Button variant="dark" type="submit">
          Hold
        </Button>
        {v.orderId && can("sales") && <ButtonLink href={`/orders/book/${v.orderId}?view=materials`}>Open the order</ButtonLink>}
      </div>
    </form>
  );
}
