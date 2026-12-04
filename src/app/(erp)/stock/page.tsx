"use client";

import { useRouter } from "next/navigation";
import { Boxes, Lock, TriangleAlert, Truck } from "lucide-react";
import { diffDays, fmtDay } from "@/engine/dates";
import { fmtMoney, fmtMoney0, fmtMoneyShort, fmtQ, fmtQty, fmtQu } from "@/engine/num";
import { PKG_NAME, attrFacts } from "@/domain/inventory/packages";
import { ITEM_KIND_NAME, stockByItem, stockRows, type ItemStock, type StockRow } from "@/domain/inventory/queries";
import { OWN } from "@/domain/ledgers/stock";
import { ITEM_KINDS, type Lot } from "@/domain/schema";
import { TickBar } from "@/ui/charts";
import { ButtonLink, Drawer, Pill, Segmented } from "@/ui/kit";
import { List, type Column } from "@/ui/list";
import { AreaPage } from "@/ui/page";
import { Facts, Lines, useParam } from "@/ui/parts";
import { useCan, useMe, useQuery } from "@/ui/provider";
import { Stat } from "@/ui/stats";
import { Status } from "@/ui/status";

export default function StockPage() {
  const { tenant, today } = useMe();
  const can = useCan();
  const [view, setView] = useParam("view");
  const [itemId, setItem] = useParam("item");
  const [lotCode, setLot] = useParam("lot");
  const { items, rows, lot, total, held, transit, low, theirs } = useQuery(
    (r) => {
      const rows = stockRows(r, tenant.id, today);
      const items = stockByItem(r, tenant.id, today);
      const own = rows.filter((s) => s.ownerId === OWN);
      return {
        rows,
        items,
        lot: lotCode ? r.all("lots").find((l) => l.tenantId === tenant.id && l.code.toLowerCase() === lotCode.toLowerCase()) : undefined,
        total: own.reduce((a, s) => a + s.value, 0),
        held: own.filter((s) => s.reserved > 0).reduce((a, s) => a + (s.qty ? Math.round((s.value * s.reserved) / s.qty) : 0), 0),
        transit: own.filter((s) => s.location.kind === "transit").reduce((a, s) => a + s.value, 0),
        low: items.filter((i) => i.low).length,
        theirs: rows.filter((s) => s.ownerId !== OWN).length,
      };
    },
    [tenant.id, today, lotCode],
  );
  const byLot = view === "lots";
  const itemCols: Column<ItemStock>[] = [
    { key: "code", label: "Item", value: (s) => s.item.code },
    { key: "name", label: "Name", value: (s) => s.item.name },
    { key: "kind", label: "Kind", value: (s) => ITEM_KIND_NAME[s.item.kind], wideOnly: true },
    { key: "qty", label: "On hand", right: true, value: (s) => s.qty / 1000, cell: (s) => `${fmtQty(s.qty)} ${s.item.uom}` },
    { key: "held", label: "Held", right: true, value: (s) => s.reserved / 1000, cell: (s) => (s.reserved ? fmtQty(s.reserved) : "–") },
    { key: "free", label: "Free", right: true, value: (s) => s.free / 1000, cell: (s) => fmtQty(s.free) },
    { key: "lots", label: "Lots", right: true, value: (s) => s.lots, wideOnly: true },
    { key: "value", label: "Value", right: true, value: (s) => s.value / 100, cell: (s) => fmtMoney0(s.value) },
    { key: "level", label: "Level", value: (s) => (s.low ? "Under level" : s.item.reorderLevel ? "Enough" : "Not set"), cell: (s) => (s.low ? <Pill tone="warn">Under {fmtQty(s.item.reorderLevel)}</Pill> : s.item.reorderLevel ? <Pill tone="good">Enough</Pill> : <span className="text-muted">Not set</span>) },
  ];
  const lotCols: Column<StockRow>[] = [
    { key: "item", label: "Item", value: (s) => s.item.name },
    { key: "lot", label: "Lot", value: (s) => s.lot?.code ?? "–" },
    { key: "place", label: "Store", value: (s) => s.location.name },
    { key: "unit", label: "Unit", value: (s) => s.unit.name, wideOnly: true },
    { key: "owner", label: "Owner", value: (s) => s.owner, wideOnly: true },
    { key: "qty", label: "On hand", right: true, value: (s) => s.qty / 1000, cell: (s) => fmtQu(s.qty, s.item.uom) },
    { key: "held", label: "Held", right: true, value: (s) => s.reserved / 1000, cell: (s) => (s.reserved ? fmtQ(s.reserved, s.item.uom) : "–") },
    { key: "value", label: "Value", right: true, value: (s) => s.value / 100, cell: (s) => (s.ownerId === OWN ? fmtMoney0(s.value) : "Not ours") },
    { key: "age", label: "Days", right: true, value: (s) => s.age },
  ];
  const open = items.find((s) => s.item.id === itemId);
  return (
    <AreaPage
      area="stock"
      hub
      art="stock"
      title="Stock on hand"
      sub={`${fmtMoneyShort(total)} of our own stock in ${new Set(rows.map((s) => s.location.id)).size} places.`}
      access={{ module: "inventory" }}
      tools={
        <>
          <ButtonLink href="/stock/scan">Scan a code</ButtonLink>
          {can("inventory", "create") && (
            <ButtonLink href="/stock/transfers?new=1" variant="dark">
              Move stock
            </ButtonLink>
          )}
        </>
      }
    >
      <div className="space-y-4 md:space-y-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 min-[87rem]:grid-cols-4">
          <Stat icon={<Boxes />} title="Value of our stock" href="/stock/ageing" hrefLabel="Open stock ageing" value={fmtMoneyShort(total)}>
            <TickBar label={`${fmtMoneyShort(held)} is held for orders`} value={held} max={Math.max(1, total)} left={`${fmtMoneyShort(held)} held`} right={`${fmtMoneyShort(total - held)} free`} />
          </Stat>
          <Stat icon={<Lock />} title="Held for orders" href="/stock/held" hrefLabel="Open stock held for orders" value={fmtMoneyShort(held)}>
            <p className="text-[13px] text-muted">Nobody else can issue or move it.</p>
          </Stat>
          <Stat icon={<Truck />} title="On the way" href="/stock/transfers" hrefLabel="Open transfers" value={fmtMoneyShort(transit)}>
            <p className="text-[13px] text-muted">Between our own units.</p>
          </Stat>
          <Stat icon={<TriangleAlert />} title="Under reorder level" href="/supply" hrefLabel="Open supply overview" value={String(low)} unit="items" tone={low ? "warn" : "good"}>
            <p className="text-[13px] text-muted">{theirs} lots here belong to others and are not in our value.</p>
          </Stat>
        </div>
        {byLot ? (
          <List
            rows={rows}
            columns={lotCols}
            rowKey={(s) => s.id}
            rowLabel={(s) => `${s.item.name} ${s.lot?.code ?? ""}`}
            onOpen={(s) => (s.lot ? setLot(s.lot.code) : setItem(s.item.id))}
            searchHint="Search item, lot, store"
            filters={[
              { key: "kind", label: "Kind", options: ITEM_KINDS.map((k) => ({ value: k, label: ITEM_KIND_NAME[k] })), test: (s, v) => s.item.kind === v },
              { key: "unit", label: "Unit", options: [...new Map(rows.map((s) => [s.unit.id, s.unit.name]))].map(([value, label]) => ({ value, label })), test: (s, v) => s.unit.id === v },
              {
                key: "owner",
                label: "Owner",
                options: [
                  { value: "own", label: "Ours" },
                  { value: "other", label: "Others" },
                ],
                test: (s, v) => (v === "own") === (s.ownerId === OWN),
              },
            ]}
            actions={<Switch byLot={byLot} set={setView} />}
            exportName={can("inventory", "export") ? "stock-by-lot" : undefined}
          />
        ) : (
          <List
            rows={items}
            columns={itemCols}
            rowKey={(s) => s.item.id}
            rowLabel={(s) => s.item.name}
            onOpen={(s) => setItem(s.item.id)}
            searchHint="Search items"
            filters={[
              { key: "kind", label: "Kind", options: ITEM_KINDS.map((k) => ({ value: k, label: ITEM_KIND_NAME[k] })), test: (s, v) => s.item.kind === v },
              { key: "low", label: "Level", options: [{ value: "low", label: "Under level" }], test: (s) => s.low },
            ]}
            actions={<Switch byLot={byLot} set={setView} />}
            initialSort={{ key: "value", dir: -1 }}
            exportName={can("inventory", "export") ? "stock-by-item" : undefined}
          />
        )}
      </div>
      <Drawer open={!!open && !lot} onClose={() => setItem("")} width={720} title={open?.item.name ?? ""} sub={open && `${open.item.code} · ${ITEM_KIND_NAME[open.item.kind]}`}>
        {open && <ItemView s={open} rows={rows.filter((x) => x.item.id === open.item.id)} onLot={setLot} />}
      </Drawer>
      <Drawer open={!!lot} onClose={() => setLot("")} width={720} title={lot ? `Lot ${lot.code}` : ""} sub={rows.find((x) => x.lot?.id === lot?.id)?.item.name}>
        {lot && <LotView lot={lot} rows={rows.filter((x) => x.lot?.id === lot.id)} />}
      </Drawer>
    </AreaPage>
  );
}
function Switch({ byLot, set }: { byLot: boolean; set: (v: string) => void }) {
  return (
    <Segmented
      label="Show stock"
      value={byLot ? "lots" : "items"}
      onChange={(v) => set(v === "lots" ? "lots" : "")}
      options={[
        { value: "items", label: "By item" },
        { value: "lots", label: "By lot" },
      ]}
    />
  );
}

function ItemView({ s, rows, onLot }: { s: ItemStock; rows: StockRow[]; onLot: (code: string) => void }) {
  const can = useCan();
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-2">
        <ButtonLink small href={`/stock/ledger?item=${s.item.id}`}>
          Open the ledger
        </ButtonLink>
        {can("procurement", "create") && (
          <ButtonLink small href={`/supply/indents?new=1&item=${s.item.id}`}>
            Raise an indent
          </ButtonLink>
        )}
        {can("masters") && (
          <ButtonLink small href={`/masters/${s.item.kind}?id=${s.item.id}`}>
            Master record
          </ButtonLink>
        )}
      </div>
      <Facts
        cols={3}
        rows={[
          ["On hand", fmtQu(s.qty, s.item.uom)],
          ["Held for orders", fmtQu(s.reserved, s.item.uom)],
          ["Free", fmtQu(s.free, s.item.uom)],
          ["Value", fmtMoney0(s.value)],
          ["Average rate", s.qty ? `${fmtMoney(Math.round((s.value * 1000) / s.qty))} / ${s.item.uom}` : ""],
          ["Reorder level", s.item.reorderLevel ? `${fmtQty(s.item.reorderLevel)} ${s.item.uom}` : "Not set"],
        ]}
      />
      <div>
        <h3 className="mb-2 text-[15px] font-medium">Where it is</h3>
        {rows.length === 0 ? (
          <p className="text-muted">None in stock.</p>
        ) : (
          <Lines
            label="Where it is"
            head={["Store", "Lot", "On hand", "Held", "Days"]}
            right={[2, 3, 4]}
            onRow={(id) => {
              const x = rows.find((y) => y.id === id);
              if (x?.lot) onLot(x.lot.code);
            }}
            rows={rows.map((x) => ({ key: x.id, note: x.ownerId === OWN ? x.unit.name : `Belongs to ${x.owner}`, cells: [x.location.name, x.lot?.code ?? "–", fmtQu(x.qty, x.item.uom), x.reserved ? fmtQ(x.reserved, x.item.uom) : "–", x.age] }))}
          />
        )}
      </div>
    </div>
  );
}

function LotView({ lot, rows }: { lot: Lot; rows: StockRow[] }) {
  const router = useRouter();
  const can = useCan();
  const { today } = useMe();
  const { item, pkgs, held, grn } = useQuery(
    (r) => {
      const move = r.by("stockMoves", "item", lot.itemId).find((m) => m.lotId === lot.id && m.docType === "grn");
      return {
        item: r.get("items", lot.itemId),
        pkgs: r.by("pkgs", "lot", lot.id),
        held: r.by("reservations", "item", lot.itemId).filter((v) => v.lotId === lot.id && v.status === "active").map((v) => ({ v, order: r.get("salesOrders", v.orderId) })),
        grn: move ? r.get("grns", move.docId) : undefined,
      };
    },
    [lot],
  );
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-2">
        <ButtonLink small href={`/stock/ledger?item=${lot.itemId}&lot=${lot.id}`}>
          Open the ledger
        </ButtonLink>
        {grn && (
          <ButtonLink small href={`/supply/receipts/${grn.id}`}>
            Receipt {grn.number}
          </ButtonLink>
        )}
        {pkgs.some((k) => k.status === "open") && (
          <ButtonLink small href={`/stock/labels?lot=${lot.id}`}>
            Labels
          </ButtonLink>
        )}
      </div>
      <Facts
        rows={[
          ["Item", item?.name],
          ["Since", `${fmtDay(lot.createdOn)}, ${diffDays(today, lot.createdOn)} days`],
          ["On hand", `${fmtQu(rows.reduce((a, x) => a + x.qty, 0), item?.uom)}`],
          ["Value", fmtMoney0(rows.reduce((a, x) => a + x.value, 0))],
          ...attrFacts(lot.attrs),
        ]}
      />
      <div>
        <h3 className="mb-2 text-[15px] font-medium">Where it is</h3>
        {rows.length === 0 ? <p className="text-muted">None of this lot is left.</p> : <Lines label="Where it is" head={["Store", "On hand", "Held", "Value"]} right={[1, 2, 3]} rows={rows.map((x) => ({ key: x.id, note: x.ownerId === OWN ? x.unit.name : `Belongs to ${x.owner}`, cells: [x.location.name, fmtQ(x.qty, item?.uom), x.reserved ? fmtQ(x.reserved, item?.uom) : "–", x.ownerId === OWN ? fmtMoney0(x.value) : "Not ours"] }))} />}
      </div>
      {held.length > 0 && (
        <div>
          <h3 className="mb-2 text-[15px] font-medium">Held for</h3>
          <Lines label="Held for" head={["Order", "Quantity"]} right={[1]} onRow={can("sales") ? (id) => router.push(`/orders/book/${id}?view=materials`) : undefined} rows={held.map(({ v, order }) => ({ key: v.orderId, cells: [order?.buyerPo, fmtQ(v.qty - v.used, item?.uom)] }))} />
        </div>
      )}
      {pkgs.length > 0 && (
        <div>
          <h3 className="mb-2 text-[15px] font-medium">Packages</h3>
          <div className="max-h-[320px] overflow-y-auto" tabIndex={0} role="region" aria-label="Packages">
            <Lines label="Packages" head={["Code", "Kind", "Quantity", "Status"]} right={[2]} onRow={(code) => router.push(`/stock/trace?code=${code}`)} rows={pkgs.map((k) => ({ key: k.code, cells: [<span key="c" className="tnum font-medium">{k.code}</span>, PKG_NAME[k.kind], fmtQ(k.qty, item?.uom), <Status key="s" of="pkg" value={k.status} />] }))} />
          </div>
        </div>
      )}
    </div>
  );
}
