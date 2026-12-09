"use client";

import Link from "next/link";
import { fmtDay, fmtDayShort } from "@/engine/dates";
import { fmtMoney, fmtQu } from "@/engine/num";
import { MOVE_NAME } from "@/domain/jobwork/queries";
import type { Item, JobMove, JobOrder, Party } from "@/domain/schema";
import { jobChallanDoc } from "@/outputs/docs";
import { Drawer, Pill } from "@/ui/kit";
import { List, type Column } from "@/ui/list";
import { Figure } from "@/ui/make";
import { AreaPage } from "@/ui/page";
import { MovesCard } from "@/ui/docs";
import { Facts, History, PdfButton, useParam } from "@/ui/parts";
import { useCan, useMe, useQuery } from "@/ui/provider";

export default function ChallansPage() {
  return (
    <AreaPage area="jobwork" title="Job work challans" sub="Every movement on a job order: goods sent and received back, and parties' goods taken in, worked on and returned. Printed challans are simulated; no e-way bill is made." access={{ module: "jobwork" }}>
      <Challans />
    </AreaPage>
  );
}

interface Row {
  m: JobMove;
  job?: JobOrder;
  party?: Party;
  item?: Item;
  lot: string;
}
function Challans() {
  const can = useCan();
  const { tenant } = useMe();
  const [id, setId] = useParam("id");
  const rows = useQuery(
    (r) =>
      r
        .all("jobMoves")
        .filter((m) => m.tenantId === tenant.id)
        .map((m): Row => {
          const job = r.get("jobOrders", m.jobId);
          return { m, job, party: job ? r.get("parties", job.partyId) : undefined, item: r.get("items", m.itemId), lot: r.get("lots", m.lotId)?.code ?? "" };
        })
        .sort((a, b) => (a.m.date === b.m.date ? b.m.number.localeCompare(a.m.number) : a.m.date < b.m.date ? 1 : -1)),
    [tenant.id],
  );
  const columns: Column<Row>[] = [
    { key: "number", label: "Challan", value: (x) => x.m.number },
    { key: "date", label: "Date", value: (x) => x.m.date, cell: (x) => fmtDayShort(x.m.date) },
    { key: "kind", label: "What", value: (x) => MOVE_NAME[x.m.kind] },
    { key: "job", label: "Job order", value: (x) => x.job?.number ?? "", roomy: true },
    { key: "party", label: "Party", value: (x) => x.party?.name ?? "" },
    { key: "item", label: "Goods", value: (x) => x.item?.name ?? "", cell: (x) => <span className="block max-md:min-w-[12rem]">{x.item?.name}</span>, wideOnly: true },
    { key: "lot", label: "Lot", value: (x) => x.lot, roomy: true },
    { key: "qty", label: "Quantity", right: true, value: (x) => x.m.qty, cell: (x) => fmtQu(x.m.qty, x.item?.uom) },
    { key: "value", label: "Value", right: true, value: (x) => x.m.value, cell: (x) => (x.job?.way === "out" && x.m.kind === "send" ? fmtMoney(x.m.value) : "–"), roomy: true },
  ];
  const open = rows.find((x) => x.m.id === id);
  return (
    <>
      <List
        rows={rows}
        columns={columns}
        rowKey={(x) => x.m.id}
        rowLabel={(x) => x.m.number}
        onOpen={(x) => setId(x.m.id)}
        searchHint="Search challans"
        filters={[
          { key: "kind", label: "What", options: Object.entries(MOVE_NAME).map(([value, label]) => ({ value, label })), test: (x, v) => x.m.kind === v },
          { key: "way", label: "Way", options: [{ value: "out", label: "Given out" }, { value: "in", label: "Taken in" }], test: (x, v) => x.job?.way === v },
        ]}
        exportName={can("jobwork", "export") ? "job-work-challans" : undefined}
      />
      <Drawer open={!!open} onClose={() => setId("")} width={680} title={open ? `Challan ${open.m.number}` : ""} sub={open ? `${MOVE_NAME[open.m.kind]}, ${open.party?.name}` : undefined}>
        {open && <One x={open} />}
      </Drawer>
    </>
  );
}

function One({ x }: { x: Row }) {
  const m = x.m;
  const out = x.job?.way === "out";
  const prod = useQuery((r) => (m.productionId ? r.get("productions", m.productionId) : undefined), [m.productionId]);
  const bill = useQuery((r) => (m.billId ? r.get("jobBills", m.billId) : undefined), [m.billId]);
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <Pill tone={m.kind === "send" || m.kind === "take" ? "info" : "good"}>{MOVE_NAME[m.kind]}</Pill>
        {m.shortKg > 0 && <Pill tone="warn">{fmtQu(m.shortKg, "kg")} short</Pill>}
        <span className="flex-1" />
        {m.kind !== "work" && <PdfButton small make={(r) => jobChallanDoc(r, m.id)} label="Challan PDF" />}
      </div>
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
        <Figure label="Quantity" value={fmtQu(m.qty, x.item?.uom)} />
        <Figure label="Weight" value={fmtQu(m.kg, "kg")} note={m.lossKg ? `${fmtQu(m.lossKg, "kg")} lost in the work` : undefined} />
        <Figure label={out ? "Value, ours" : "Value"} value={out && m.kind === "send" ? fmtMoney(m.value) : out && m.kind === "receive" ? fmtMoney(prod?.outputs.reduce((a, o) => a + o.value, 0) ?? 0) : "Not ours"} note={out ? undefined : "The party's goods carry no value with us"} />
      </div>
      <Facts
        cols={2}
        rows={[
          ["Date", fmtDay(m.date)],
          ["Job order", x.job ? <Link key="j" href={`/jobwork/orders?id=${x.job.id}`} className="underline underline-offset-2">{x.job.number}</Link> : "–"],
          ["Goods", x.item?.name ?? ""],
          ["Lot", x.lot ? <Link key="l" href={`/stock/trace?code=${encodeURIComponent(x.lot)}`} className="underline underline-offset-2">{x.lot}</Link> : "–"],
          ["Their challan", m.partyRef || "–"],
          ["Vehicle", m.vehicle || "–"],
          ["Making entry", prod ? <Link key="p" href={`/make/register?id=${prod.id}`} className="underline underline-offset-2">{prod.number}</Link> : "–"],
          ["Bill", bill ? <Link key="b" href={`/jobwork/bills?id=${bill.id}`} className="underline underline-offset-2">{bill.number}</Link> : m.kind === (out ? "receive" : "return") ? "Not billed yet" : "–"],
        ]}
      />
      {prod && (
        <section aria-label="What went in">
          <h3 className="mb-2 text-[15px] font-medium">What went in</h3>
          <ul className="space-y-1 text-[13.5px]">
            {prod.inputs.map((i, n) => (
              <li key={n}>
                {fmtQu(i.qty, "kg")} of lot <ItemLot itemId={i.itemId} lotId={i.lotId} />
              </li>
            ))}
          </ul>
        </section>
      )}
      {m.note && <p className="text-[13.5px]">{m.note}</p>}
      <MovesCard type="jobwork" id={m.id} card={false} />
      <History id={m.id} />
    </div>
  );
}

function ItemLot({ itemId, lotId }: { itemId: string; lotId: string }) {
  const t = useQuery((r) => `${r.get("lots", lotId)?.code ?? ""}, ${r.get("items", itemId)?.name ?? ""}`, [itemId, lotId]);
  return <>{t}</>;
}
