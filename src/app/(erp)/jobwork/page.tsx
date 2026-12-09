"use client";

import Link from "next/link";
import { ArrowLeftRight, Hourglass, PackageOpen, ReceiptIndianRupee } from "lucide-react";
import { diffDays, fmtDayShort, nDays } from "@/engine/dates";
import { fmtMoney, fmtQu, mulDiv } from "@/engine/num";
import { MOVE_NAME, itc04Period, jobsOf, partyStock } from "@/domain/jobwork/queries";
import { Card, CardHead, Empty, RoundLink } from "@/ui/kit";
import { AreaPage } from "@/ui/page";
import { Lines } from "@/ui/parts";
import { useMe, useQuery } from "@/ui/provider";
import { Stat } from "@/ui/stats";
import { Status } from "@/ui/status";

export default function JobWorkPage() {
  return (
    <AreaPage area="jobwork" title="Job work overview" sub="Our goods out with job workers, parties' goods worked on here, what is still to come back, and what is still to bill." access={{ module: "jobwork" }}>
      <Overview />
    </AreaPage>
  );
}

function Overview() {
  const { today, tenant } = useMe();
  const x = useQuery(
    (r) => {
      const jobs = jobsOf(r, tenant.id, today);
      const stock = partyStock(r, tenant.id, today);
      const moves = r
        .all("jobMoves")
        .filter((m) => m.tenantId === tenant.id)
        .sort((a, b) => (a.date === b.date ? b.number.localeCompare(a.number) : a.date < b.date ? 1 : -1))
        .slice(0, 7)
        .map((m) => {
          const j = r.get("jobOrders", m.jobId);
          return { m, party: j ? (r.get("parties", j.partyId)?.name ?? "") : "", item: r.get("items", m.itemId) };
        });
      return { jobs, stock, moves };
    },
    [today, tenant.id],
  );
  const open = x.jobs.filter((j) => j.job.status === "open");
  const out = x.stock.filter((s) => s.way === "out");
  const inn = x.stock.filter((s) => s.way === "in" && s.jobs.length > 0);
  const outValue = out.reduce((a, s) => a + s.value, 0);
  const oldest = out[0];
  const unbilled = open.flatMap((j) => j.unbilled.map((m) => ({ j, m })));
  const unbilledValue = unbilled.reduce((a, { j, m }) => a + mulDiv(m.qty, j.job.rate, 1000), 0);
  const half = itc04Period(today);
  const attention = open.filter((j) => (j.left > 0 && j.job.dueOn < today) || j.unbilled.length > 0 || (j.job.way === "out" && j.left > 0 && j.daysLeft < 60));
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 2xl:grid-cols-4">
        <Stat icon={<ArrowLeftRight />} title="Open job orders" href="/jobwork/orders" hrefLabel="Job orders" value={String(open.length)} note={`${open.filter((j) => j.job.way === "out").length} given out, ${open.filter((j) => j.job.way === "in").length} taken in`} />
        <Stat icon={<PackageOpen />} title="Ours at job workers" href="/jobwork/stock" hrefLabel="Stock with others" value={fmtMoney(outValue)} tone={oldest && oldest.daysLeft < 60 ? "warn" : out.length ? undefined : "good"} note={oldest ? `Oldest ${nDays(oldest.days)} out, ${nDays(Math.max(0, oldest.daysLeft))} left of the year` : "Nothing out"} />
        <Stat icon={<Hourglass />} title="Theirs with us" href="/jobwork/stock?way=in" hrefLabel="Parties' goods with us" value={fmtQu(inn.reduce((a, s) => a + (s.item?.uom === "kg" ? s.qty : 0), 0), "kg")} note={`${inn.length} ${inn.length === 1 ? "lot" : "lots"} for job work, not valued in our books`} />
        <Stat icon={<ReceiptIndianRupee />} title="Not billed yet" href="/jobwork/bills" hrefLabel="Job work bills" value={fmtMoney(unbilledValue)} tone={unbilled.length ? "warn" : "good"} note={unbilled.length ? `${unbilled.length} ${unbilled.length === 1 ? "challan" : "challans"} back without a bill` : "Every receipt and return is billed"} />
      </div>
      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[1.4fr_1fr]">
        <Card>
          <CardHead title="Job orders that need a look" sub="Past due with goods still out, back but not billed, or near the one-year limit." action={<RoundLink href="/jobwork/orders" label="Job orders" />} />
          {attention.length === 0 ? (
            <Empty title="Nothing needs a look" />
          ) : (
            <Lines
              label="Job orders that need a look"
              head={["Job order", "Party", "What", "Status"]}
              rows={attention.map((j) => ({
                key: j.job.id,
                note: `${j.send?.name} to ${j.get?.name}`,
                cells: [
                  <Link key="j" href={`/jobwork/orders?id=${j.job.id}`} className="whitespace-nowrap underline underline-offset-2">
                    {j.job.number}
                  </Link>,
                  j.party?.name ?? "",
                  <span key="w" className="block max-md:min-w-[13rem]">
                    {[
                      j.left > 0 && j.job.dueOn < today ? `Due ${fmtDayShort(j.job.dueOn)}, ${fmtQu(j.left, j.send?.uom)} still ${j.job.way === "out" ? "out" : "here"}` : j.left > 0 ? `${fmtQu(j.left, j.send?.uom)} ${j.job.way === "out" ? "still at the job worker" : "of theirs still here"}, due ${fmtDayShort(j.job.dueOn)}` : "",
                      j.unbilled.length ? `${j.unbilled.length} ${j.unbilled.length === 1 ? "challan" : "challans"} not billed` : "",
                    ]
                      .filter(Boolean)
                      .join("; ")}
                  </span>,
                  <Status key="s" of="job" value={j.state} />,
                ],
              }))}
            />
          )}
        </Card>
        <Card>
          <CardHead title="ITC-04" sub={`${half.label}, due ${fmtDayShort(half.due)}, in ${nDays(diffDays(half.due, today))}.`} action={<RoundLink href="/jobwork/itc04" label="ITC-04 details" />} />
          <p className="text-[13.5px]">Goods sent to job workers and received back are read from the challans, so the half-year&apos;s details are ready to check at any time. Simulated: nothing is filed.</p>
        </Card>
      </div>
      <Card>
        <CardHead title="Latest challans" action={<RoundLink href="/jobwork/challans" label="Job work challans" />} />
        {x.moves.length === 0 ? (
          <p className="text-muted">No challan yet.</p>
        ) : (
          <Lines
            label="Latest challans"
            head={["Challan", "Date", "What", "Party", "Goods", "Quantity"]}
            right={[5]}
            rows={x.moves.map(({ m, party, item }) => ({
              key: m.id,
              cells: [
                <Link key="c" href={`/jobwork/challans?id=${m.id}`} className="whitespace-nowrap underline underline-offset-2">
                  {m.number}
                </Link>,
                fmtDayShort(m.date),
                MOVE_NAME[m.kind],
                party,
                item?.name ?? "",
                fmtQu(m.qty, item?.uom),
              ],
            }))}
          />
        )}
      </Card>
    </div>
  );
}
