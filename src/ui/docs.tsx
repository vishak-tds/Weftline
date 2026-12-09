"use client";

import Link from "next/link";
import { BookOpen, Boxes } from "lucide-react";
import { fmtDay } from "@/engine/dates";
import { fmtMoney, fmtQu } from "@/engine/num";
import type { R } from "@/domain/core";
import { OWN } from "@/domain/ledgers/stock";
import { Card, CardHead } from "./kit";
import { Lines } from "./parts";
import { useQuery } from "./provider";

export interface DocRef {
  label: string;
  href: string;
}
const NONE: DocRef = { label: "", href: "" };
/** The number of a stock document and where it opens. */
export function docRef(r: R, type: string, id: string): DocRef {
  switch (type) {
    case "grn":
      return { label: r.get("grns", id)?.number ?? "", href: `/supply/receipts/${id}` };
    case "preturn":
      return { label: r.get("purchaseReturns", id)?.number ?? "", href: `/supply/returns?id=${id}` };
    case "issue":
      return { label: r.get("stockIssues", id)?.number ?? "", href: `/stock/issues?id=${id}` };
    case "transfer":
      return { label: r.get("transfers", id)?.number ?? "", href: `/stock/transfers?id=${id}` };
    case "count":
      return { label: r.get("stockCounts", id)?.number ?? "", href: `/stock/counts/${id}` };
    case "production":
      return { label: r.get("productions", id)?.number ?? "", href: `/make/register?id=${id}` };
    case "inspection": {
      const x = r.get("inspections", id);
      return { label: x?.number ?? "", href: `/${x?.dept ?? "weaving"}/inspection?id=${id}` };
    }
    case "batch":
      return { label: r.get("procBatches", id)?.number ?? "", href: `/processing/batches?id=${id}` };
    case "hold":
      return { label: r.get("holds", id)?.number ?? "", href: `/quality/holds?id=${id}` };
    case "jobwork":
      return { label: r.get("jobMoves", id)?.number ?? "", href: `/jobwork/challans?id=${id}` };
    case "jobbill":
      return { label: r.get("jobBills", id)?.number ?? "", href: `/jobwork/bills?id=${id}` };
    case "opening":
      return { label: "Opening stock", href: "" };
    case "daily":
      return { label: "Daily report", href: "/daily" };
    default:
      return NONE;
  }
}

/** The accounting entries a document made. */
export function VoucherCard({ type, id, card = true }: { type: string; id: string; card?: boolean }) {
  const rows = useQuery(
    (r) =>
      r.by("vouchers", "ref", `${type}|${id}`).map((v) => ({
        v,
        entity: r.get("entities", v.entityId)?.name ?? "",
        lines: v.lines.map((l) => ({ ...l, account: r.get("accounts", l.accountId)?.name ?? "", party: r.get("parties", l.partyId)?.name ?? "" })),
      })),
    [type, id],
  );
  const body =
    rows.length === 0 ? (
      <p className="text-muted">No accounting entry: nothing of ours changed in value.</p>
    ) : (
      <div className="space-y-6">
        {rows.map(({ v, entity, lines }) => (
          <div key={v.id}>
            <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3">
              <p className="font-medium">{v.number}</p>
              <p className="text-[13px] text-muted">
                {fmtDay(v.date)} · {entity}
              </p>
            </div>
            <Lines label={`Voucher ${v.number}`} head={["Account", "Debit", "Credit"]} right={[1, 2]} rows={lines.map((l, i) => ({ key: String(i), note: l.party || undefined, cells: [l.account, l.dr ? fmtMoney(l.dr) : "", l.cr ? fmtMoney(l.cr) : ""] }))} foot={["Total", fmtMoney(v.total), fmtMoney(v.total)]} />
            <p className="mt-2 text-[13px] text-muted">{v.narration}</p>
          </div>
        ))}
      </div>
    );
  if (!card)
    return (
      <div>
        <h3 className="mb-2 text-[15px] font-medium">Accounting entry</h3>
        {body}
      </div>
    );
  return (
    <Card>
      <CardHead icon={<BookOpen />} title="Accounting entry" sub="Posted with the document, in the same step." />
      {body}
    </Card>
  );
}

/** What a document did to stock. */
export function MovesCard({ type, id, card = true }: { type: string; id: string; card?: boolean }) {
  const rows = useQuery(
    (r) =>
      r.by("stockMoves", "doc", `${type}|${id}`).map((m) => {
        const item = r.get("items", m.itemId);
        const lot = r.get("lots", m.lotId);
        return { m, item: item?.name ?? "", uom: item?.uom ?? "", lot: lot?.code ?? "", place: r.get("locations", m.locationId)?.name ?? "", owner: m.ownerId === OWN ? "" : (r.get("parties", m.ownerId)?.name ?? "") };
      }),
    [type, id],
  );
  const body =
    rows.length === 0 ? (
      <p className="text-muted">No stock has moved.</p>
    ) : (
      <Lines
        label="Stock movements"
        head={["Item and lot", "Where", "Quantity", "Value"]}
        right={[2, 3]}
        rows={rows.map(({ m, item, uom, lot, place, owner }) => ({
          key: m.id,
          note: (
            <>
              {lot && (
                <Link href={`/stock?lot=${encodeURIComponent(lot)}`} className="underline underline-offset-2 hover:text-ink">
                  Lot {lot}
                </Link>
              )}
              {owner && <span className="block">Belongs to {owner}</span>}
            </>
          ),
          cells: [item, place, `${m.qty > 0 ? "+" : "−"}${fmtQu(Math.abs(m.qty), uom)}`, m.value ? fmtMoney(m.value) : "–"],
        }))}
      />
    );
  if (!card)
    return (
      <div>
        <h3 className="mb-2 text-[15px] font-medium">Stock movements</h3>
        {body}
      </div>
    );
  return (
    <Card>
      <CardHead icon={<Boxes />} title="Stock movements" />
      {body}
    </Card>
  );
}
