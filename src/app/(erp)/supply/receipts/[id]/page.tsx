"use client";

import { useParams, useRouter } from "next/navigation";
import { Barcode, PackageCheck, Undo2 } from "lucide-react";
import { fmtDay, fmtMoment } from "@/engine/dates";
import { fmtMoney, fmtMoney0, fmtQ, fmtQu } from "@/engine/num";
import { PKG_NAME, attrFacts } from "@/domain/inventory/packages";
import { cancelGrn } from "@/domain/procurement/commands";
import type { Grn } from "@/domain/schema";
import { grnDoc } from "@/outputs/docs";
import { MovesCard, VoucherCard } from "@/ui/docs";
import { ButtonLink, Card, CardHead, Empty, Pill } from "@/ui/kit";
import { AreaPage } from "@/ui/page";
import { Facts, History, Lines, PdfButton, ReasonButton } from "@/ui/parts";
import { useCan, useMe, useQuery, useRun } from "@/ui/provider";
import { Status } from "@/ui/status";

export default function ReceiptPage() {
  const { id } = useParams<{ id: string }>();
  const { tenant } = useMe();
  const g = useQuery((r) => r.get("grns", id), [id]);
  if (!g || g.tenantId !== tenant.id)
    return (
      <AreaPage area="supply" tab="/supply/receipts" title="Receipt not found" access={{ module: "inventory" }}>
        <div className="card">
          <Empty title="There is no such receipt" action={<ButtonLink href="/supply/receipts">Open goods receipts</ButtonLink>} />
        </div>
      </AreaPage>
    );
  return <Receipt g={g} />;
}

function Receipt({ g }: { g: Grn }) {
  const run = useRun();
  const can = useCan();
  const router = useRouter();
  const x = useQuery(
    (r) => ({
      party: r.get("parties", g.partyId)?.name ?? "",
      unit: r.get("units", g.unitId)?.name ?? "",
      place: r.get("locations", g.locationId)?.name ?? "",
      po: r.get("purchaseOrders", g.poId),
      gate: r.get("gateEntries", g.gateId),
      by: r.get("users", g.by)?.name ?? "",
      items: Object.fromEntries(g.lines.map((l) => [l.itemId, r.get("items", l.itemId)])),
      lots: Object.fromEntries(g.lines.map((l) => [l.lotId, r.get("lots", l.lotId)])),
      pkgs: g.lines.flatMap((l) => r.by("pkgs", "lot", l.lotId).filter((k) => k.attrs.grn === g.number)),
      returns: r.by("purchaseReturns", "grn", g.id),
    }),
    [g],
  );
  const live = g.status === "posted";
  const worth = g.lines.reduce((a, l) => a + l.value, 0);
  const rejectedHere = g.lines.some((l) => l.rejected - l.returned > 0);
  return (
    <AreaPage
      area="supply"
      tab="/supply/receipts"
      eyebrow={`${x.unit} · ${x.place}`}
      title={g.number}
      sub={`${x.party} · ${fmtMoney0(worth)} into stock on ${fmtDay(g.date)}`}
      access={{ module: "inventory" }}
      tools={
        <>
          <PdfButton label="Receipt" make={(r) => grnDoc(r, g.id)} />
          {x.pkgs.some((k) => k.status === "open") && (
            <ButtonLink href={`/stock/labels?grn=${g.id}`}>
              <Barcode size={15} aria-hidden /> Labels
            </ButtonLink>
          )}
          {live && can("inventory", "cancel") && g.lines.every((l) => l.returned === 0 && l.returnedGood === 0) && <ReasonButton label="Cancel" title={`Cancel ${g.number}?`} text="Stock and accounts are reversed. This works only while the goods are untouched." confirm="Cancel the receipt" done="Receipt cancelled." onRun={(reason) => run(cancelGrn, { id: g.id, reason })} />}
          {live && can("inventory", "post") && (
            <ButtonLink variant={rejectedHere ? "dark" : "line"} href={`/supply/returns?new=${g.id}`}>
              <Undo2 size={15} aria-hidden /> Return goods
            </ButtonLink>
          )}
        </>
      }
    >
      <div className="grid grid-cols-1 items-start gap-4 md:gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-w-0 space-y-4 md:space-y-5">
          <Card>
            <CardHead icon={<PackageCheck />} title="Received" action={<Status of="grn" value={g.status} />} />
            <Lines
              label="Goods received"
              head={["Item", "Lot", "Received", "Rejected", "Accepted", "Value"]}
              right={[2, 3, 4, 5]}
              onRow={(id) => {
                const lot = x.lots[g.lines.find((l) => l.id === id)!.lotId];
                if (lot) router.push(`/stock?lot=${encodeURIComponent(lot.code)}`);
              }}
              rows={g.lines.map((l) => {
                const it = x.items[l.itemId];
                return { key: l.id, note: l.rejected > 0 ? `${l.reason}${l.rejected - l.returned > 0 ? `. ${fmtQu(l.rejected - l.returned, it?.uom)} still to go back` : ". Sent back"}` : it?.code, cells: [it?.name, x.lots[l.lotId]?.code, fmtQu(l.qty, it?.uom), l.rejected ? fmtQ(l.rejected, it?.uom) : "–", fmtQ(l.qty - l.rejected, it?.uom), fmtMoney(l.value)] };
              })}
              foot={["Total", "", "", "", "", fmtMoney(worth)]}
            />
          </Card>
          <VoucherCard type="grn" id={g.id} />
          <MovesCard type="grn" id={g.id} />
          {x.pkgs.length > 0 && (
            <Card>
              <CardHead title={`${x.pkgs.length} ${PKG_NAME[x.pkgs[0]!.kind].toLowerCase()}${x.pkgs.length === 1 ? "" : "s"}`} sub="Each has its own code and label." />
              <div className="max-h-[360px] overflow-y-auto" tabIndex={0} role="region" aria-label="Packages">
                <Lines label="Packages" head={["Code", "Quantity", "Now"]} right={[1]} onRow={(code) => router.push(`/stock/trace?code=${code}`)} rows={x.pkgs.map((k) => ({ key: k.code, cells: [<span key="c" className="tnum font-medium">{k.code}</span>, fmtQu(k.qty, x.items[k.itemId]?.uom), <Status key="s" of="pkg" value={k.status} />] }))} />
              </div>
            </Card>
          )}
        </div>
        <div className="space-y-4 md:space-y-5">
          <Card>
            <CardHead title="At a glance" />
            <Facts
              rows={[
                ["Challan", g.challan],
                ["Vehicle", x.gate?.vehicle],
                ["Came", x.gate ? fmtMoment(x.gate.inAt) : ""],
                ["Received by", x.by],
              ]}
            />
            <div className="mt-4 flex flex-wrap gap-2">
              {can("procurement") && x.po && (
                <ButtonLink small href={`/supply/orders/${x.po.id}`}>
                  Order {x.po.number}
                </ButtonLink>
              )}
              {can("procurement") && x.gate && (
                <ButtonLink small href={`/supply/gate?id=${x.gate.id}`}>
                  Gate {x.gate.number}
                </ButtonLink>
              )}
            </div>
          </Card>
          {g.lines.map((l) => {
            const lot = x.lots[l.lotId];
            const attrs = attrFacts(lot?.attrs ?? {});
            return attrs.length === 0 ? null : (
              <Card key={l.id}>
                <CardHead title={`Lot ${lot?.code}`} sub="Test results on arrival" />
                <Facts rows={attrs} />
              </Card>
            );
          })}
          {x.returns.length > 0 && (
            <Card>
              <CardHead title="Sent back" />
              <Lines label="Returns" head={["Return", "Date", "Value"]} right={[2]} onRow={(id) => router.push(`/supply/returns?id=${id}`)} rows={x.returns.map((p) => ({ key: p.id, cells: [p.number, fmtDay(p.date), p.lines.every((l) => l.rejected) ? <Pill key="p">Rejected</Pill> : fmtMoney(p.lines.reduce((a, l) => a + l.value, 0))] }))} />
            </Card>
          )}
          <Card>
            <CardHead title="History" />
            <History id={g.id} />
          </Card>
        </div>
      </div>
    </AreaPage>
  );
}
