"use client";

import Link from "next/link";
import { fmtDay, fmtDayShort } from "@/engine/dates";
import { fmtMoney, fmtQu, perUnit } from "@/engine/num";
import type { Item, JobBill, JobOrder, Party } from "@/domain/schema";
import { Drawer, Pill } from "@/ui/kit";
import { VoucherCard } from "@/ui/docs";
import { List, type Column } from "@/ui/list";
import { Figure } from "@/ui/make";
import { AreaPage } from "@/ui/page";
import { Facts, History, Lines, useParam } from "@/ui/parts";
import { useCan, useMe, useQuery } from "@/ui/provider";

export default function JobBillsPage() {
  return (
    <AreaPage area="jobwork" title="Job work bills" sub="Job workers' bills for work done on our goods, and our bills for work done on parties' goods. A shortage beyond the allowance is taken off the bill." access={{ module: "jobwork" }}>
      <Bills />
    </AreaPage>
  );
}

interface Row {
  b: JobBill;
  job?: JobOrder;
  party?: Party;
  get?: Item;
}
function Bills() {
  const can = useCan();
  const { tenant } = useMe();
  const [id, setId] = useParam("id");
  const rows = useQuery(
    (r) =>
      r
        .all("jobBills")
        .filter((b) => b.tenantId === tenant.id)
        .map((b): Row => {
          const job = r.get("jobOrders", b.jobId);
          return { b, job, party: job ? r.get("parties", job.partyId) : undefined, get: job ? r.get("items", job.getItemId) : undefined };
        })
        .sort((a, b) => (a.b.date < b.b.date ? 1 : -1)),
    [tenant.id],
  );
  const columns: Column<Row>[] = [
    { key: "number", label: "Bill", value: (x) => x.b.number },
    { key: "date", label: "Date", value: (x) => x.b.date, cell: (x) => fmtDayShort(x.b.date) },
    { key: "way", label: "Who bills", value: (x) => (x.job?.way === "out" ? "Job worker to us" : "We bill the party") },
    { key: "party", label: "Party", value: (x) => x.party?.name ?? "" },
    { key: "ref", label: "Their bill", value: (x) => x.b.partyRef, roomy: true },
    { key: "qty", label: "Quantity", right: true, value: (x) => x.b.qty, cell: (x) => fmtQu(x.b.qty, x.get?.uom), wideOnly: true },
    { key: "charges", label: "Charges", right: true, value: (x) => x.b.charges, cell: (x) => fmtMoney(x.b.charges) },
    { key: "recovery", label: "Shortage", right: true, value: (x) => x.b.recovery, cell: (x) => (x.b.recovery ? fmtMoney(x.b.recovery) : "–"), roomy: true },
    { key: "net", label: "Net", right: true, value: (x) => x.b.net, cell: (x) => fmtMoney(x.b.net) },
  ];
  const open = rows.find((x) => x.b.id === id);
  return (
    <>
      <List
        rows={rows}
        columns={columns}
        rowKey={(x) => x.b.id}
        rowLabel={(x) => x.b.number}
        onOpen={(x) => setId(x.b.id)}
        searchHint="Search bills"
        filters={[{ key: "way", label: "Who bills", options: [{ value: "out", label: "Job worker to us" }, { value: "in", label: "We bill the party" }], test: (x, v) => x.job?.way === v }]}
        exportName={can("jobwork", "export") ? "job-work-bills" : undefined}
      />
      <Drawer open={!!open} onClose={() => setId("")} width={720} title={open ? `Bill ${open.b.number}` : ""} sub={open ? `${open.party?.name}${open.b.partyRef ? `, their bill ${open.b.partyRef}` : ""}` : undefined}>
        {open && <One x={open} />}
      </Drawer>
    </>
  );
}

function One({ x }: { x: Row }) {
  const b = x.b;
  const out = x.job?.way === "out";
  const moves = useQuery((r) => b.moveIds.map((m) => r.get("jobMoves", m)).filter((m) => !!m), [b.moveIds]);
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <Pill tone="good">Booked</Pill>
        <span className="text-[13.5px] text-muted">{out ? "Owed to the job worker." : "Owed to us."} Tax on job work charges is added with the GST registers in the next milestone.</span>
      </div>
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <Figure label="Quantity" value={fmtQu(b.qty, x.get?.uom)} />
        <Figure label="Charges" value={fmtMoney(b.charges)} note={`At ${fmtMoney(b.rate)} ${perUnit(x.get?.uom)}`} />
        <Figure label="Shortage recovered" value={fmtMoney(b.recovery)} />
        <Figure label="Net" value={fmtMoney(b.net)} />
      </div>
      <Facts
        cols={2}
        rows={[
          ["Date", fmtDay(b.date)],
          ["Job order", x.job ? <Link key="j" href={`/jobwork/orders?id=${x.job.id}`} className="underline underline-offset-2">{x.job.number}</Link> : "–"],
          ["Process", x.job?.process ?? ""],
          ["Their bill", b.partyRef || "–"],
        ]}
      />
      <section aria-label="Challans billed">
        <h3 className="mb-2 text-[15px] font-medium">Challans billed</h3>
        <Lines
          label="Challans billed"
          head={["Challan", "Date", "Quantity", "Short"]}
          right={[2, 3]}
          rows={moves.map((m) => ({
            key: m.id,
            cells: [
              <Link key="c" href={`/jobwork/challans?id=${m.id}`} className="underline underline-offset-2">
                {m.number}
              </Link>,
              fmtDayShort(m.date),
              fmtQu(m.qty, x.get?.uom),
              m.shortKg ? fmtQu(m.shortKg, "kg") : "–",
            ],
          }))}
        />
      </section>
      <VoucherCard type="jobbill" id={b.id} card={false} />
      <History id={b.id} />
    </div>
  );
}
