"use client";

import Link from "next/link";
import { Layers, Stamp } from "lucide-react";
import { addDays, fmtDayShort } from "@/engine/dates";
import { fmtQty, fmtQu } from "@/engine/num";
import { batchRows } from "@/domain/processing/queries";
import type { Unit } from "@/domain/schema";
import { Card, CardHead, Empty, RoundLink } from "@/ui/kit";
import { NoUnit, useUnit } from "@/ui/make";
import { AreaPage } from "@/ui/page";
import { Lines, Swatch } from "@/ui/parts";
import { useMe, useQuery } from "@/ui/provider";
import { Stat } from "@/ui/stats";
import { Status } from "@/ui/status";

export default function PrintingPage() {
  const u = useUnit("processing");
  return (
    <AreaPage area="processing" title="Printing" sub="Print batches go through the same pretreatment as dyed cloth, then the rotary printer, washing off and finishing. The buyer approves a strike-off before bulk." access={{ module: "processing" }}>
      {u ? <Printing unit={u.unit} /> : <NoUnit dept="processing" />}
    </AreaPage>
  );
}

function Printing({ unit }: { unit: Unit }) {
  const { today, tenant } = useMe();
  const x = useQuery(
    (r) => {
      const route = r.all("routes").find((v) => v.tenantId === tenant.id && v.code === "R-WPR");
      const rows = batchRows(r, unit.id).filter((b) => b.b.routeId === route?.id && b.b.status !== "cancelled");
      const from = addDays(today, -30);
      const printed = rows.filter((b) => b.b.status === "done" && b.b.date >= from).reduce((a, b) => a + (r.get("productions", b.b.productionId)?.outputs[0]?.qty ?? 0), 0);
      const strikeoffs = r
        .all("samples")
        .filter((s) => s.tenantId === tenant.id && s.type === "strikeoff")
        .sort((a, b) => (a.date < b.date ? 1 : -1))
        .map((s) => ({ s, party: r.get("parties", s.partyId)?.name ?? "", design: s.designId ? r.get("designs", s.designId) : undefined, shade: s.shadeId ? r.get("shades", s.shadeId) : undefined }));
      const designs = r.all("designs").filter((d) => d.tenantId === tenant.id && d.kind === "print" && d.active);
      return { rows, printed, strikeoffs, designs };
    },
    [unit.id, tenant.id, today],
  );
  const onFloor = x.rows.filter((b) => b.b.status === "running" || b.b.status === "planned");
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
        <Stat icon={<Layers />} title="Print batches open" href="/processing/batches" hrefLabel="Batches" value={String(onFloor.length)} note={`${onFloor.filter((b) => b.b.status === "running").length} on the floor, ${onFloor.filter((b) => b.b.status === "planned").length} planned`} />
        <Stat icon={<Stamp />} title="Printed, 30 days" value={fmtQty(x.printed)} unit="m" note={`${x.designs.length} print designs in the library`} />
      </div>
      <Card>
        <CardHead title="Print batches" sub="Newest first." action={<RoundLink href="/processing/batches" label="All batches" />} />
        {x.rows.length === 0 ? (
          <Empty title="No print batch yet" />
        ) : (
          <Lines
            label="Print batches"
            head={["Batch", "Quality", "Colourway", "Grey", "Waiting for", "Status"]}
            right={[3]}
            rows={x.rows.slice(0, 30).map((b) => ({
              key: b.b.id,
              cells: [
                <Link key="n" className="underline underline-offset-2" href={`/processing/batches?id=${b.b.id}`}>{b.b.number}</Link>,
                b.item?.name ?? "",
                <span key="s" className="inline-flex items-center gap-2"><Swatch hex={b.shade?.hex} /> {b.shade?.name ?? ""}</span>,
                fmtQu(b.b.qty, b.uom),
                b.waits,
                <Status key="st" of="batch" value={b.b.status} />,
              ],
            }))}
          />
        )}
      </Card>
      <Card>
        <CardHead title="Strike-offs" sub="A printed swatch sent to the buyer before bulk." action={<RoundLink href="/orders/samples" label="Samples" />} />
        {x.strikeoffs.length === 0 ? (
          <Empty title="No strike-off yet" />
        ) : (
          <Lines
            label="Strike-offs"
            head={["Sample", "Buyer", "Design", "Colourway", "Due", "Status"]}
            rows={x.strikeoffs.map(({ s, party, design, shade }) => ({
              key: s.id,
              cells: [
                <Link key="n" className="underline underline-offset-2" href={`/orders/samples?id=${s.id}`}>{s.number}</Link>,
                party,
                design?.name ?? "",
                shade ? <span key="s" className="inline-flex items-center gap-2"><Swatch hex={shade.hex} /> {shade.name}</span> : "",
                fmtDayShort(s.dueOn),
                <Status key="st" of="sample" value={s.status} />,
              ],
            }))}
          />
        )}
      </Card>
    </div>
  );
}
