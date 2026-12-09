"use client";

import Link from "next/link";
import { Award, Hand, ShieldCheck, TriangleAlert } from "lucide-react";
import { addDays, fmtDayShort } from "@/engine/dates";
import { fmtPct, fmtQu } from "@/engine/num";
import { DEPT_INFO } from "@/config/modules";
import { aqlPassRate, aqlsOf, certState, complaintsOf, firstQuality, holdsOf, ncrAge, ncrsOf, overdue } from "@/domain/quality/queries";
import { GRADE_LIMIT } from "@/domain/production/inspect";
import { HBars, TickBar } from "@/ui/charts";
import { Card, CardHead, Empty, Pill, RoundLink } from "@/ui/kit";
import { AreaPage } from "@/ui/page";
import { Lines } from "@/ui/parts";
import { useMe, useQuery } from "@/ui/provider";
import { Stat } from "@/ui/stats";
import { Status } from "@/ui/status";
import { toneAbove } from "@/ui/tone";

export default function QualityPage() {
  return (
    <AreaPage area="quality" title="Quality overview" sub="First quality from every inspection frame, final inspection of garments, and what is still open: reports, holds, certificates and complaints." access={{ module: "quality" }}>
      <Overview />
    </AreaPage>
  );
}

function Overview() {
  const { today, tenant } = useMe();
  const x = useQuery(
    (r) => {
      const aqls = aqlsOf(r, tenant.id).filter((a) => a.date >= addDays(today, -30));
      const ncrs = ncrsOf(r, tenant.id);
      const holds = holdsOf(r, tenant.id).filter((h) => h.status === "held");
      const certs = r.all("certs").filter((c) => c.tenantId === tenant.id);
      return {
        first: firstQuality(r, today, 7),
        aql: aqlPassRate(aqls),
        open: ncrs.filter((n) => n.status !== "closed").map((n) => ({ n, owner: r.get("users", n.ownerId)?.name ?? "", unit: r.get("units", n.unitId)?.code ?? "" })),
        holds: holds.map((h) => ({ h, item: r.get("items", h.itemId), lot: r.get("lots", h.lotId)?.code ?? "", unit: r.get("units", h.unitId)?.code ?? "" })),
        certs: certs.map((c) => ({ c, state: certState(c, today) })).filter((c) => c.state !== "valid").sort((a, b) => (a.c.validTo < b.c.validTo ? -1 : 1)),
        certCount: certs.length,
        complaints: complaintsOf(r, tenant.id).filter((c) => c.status !== "closed").map((c) => ({ c, party: r.get("parties", c.partyId)?.name ?? "" })),
      };
    },
    [today, tenant.id],
  );
  const late = x.open.filter((o) => overdue(o.n, today)).length;
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 2xl:grid-cols-4">
        <Stat icon={<ShieldCheck />} title="Final inspection, 30 days" href="/quality/aql" hrefLabel="Final inspection" value={x.aql.lots ? fmtPct(x.aql.bp, 0) : "–"} tone={x.aql.lots ? toneAbove(x.aql.bp, 9500, 500) : undefined}>
          <TickBar value={x.aql.bp} max={10_000} goal={9500} left={`${x.aql.passed} of ${x.aql.lots} lots passed`} right="Aim 95%" label={`${fmtPct(x.aql.bp, 0)} of lots passed`} />
        </Stat>
        <Stat icon={<TriangleAlert />} title="Open reports" href="/quality/ncr" hrefLabel="Non-conformance" value={String(x.open.length)} tone={late ? "bad" : x.open.length ? "warn" : "good"} note={late ? `${late} past their due date` : "None past its due date"} />
        <Stat icon={<Hand />} title="Goods on hold" href="/quality/holds" hrefLabel="Holds" value={String(x.holds.length)} tone={x.holds.length ? "warn" : "good"} note={x.holds.length ? `Oldest since ${fmtDayShort(x.holds.at(-1)!.h.date)}` : "Nothing waiting for a decision"} />
        <Stat icon={<Award />} title="Certificates" href="/quality/certificates" hrefLabel="Certificates" value={String(x.certCount)} tone={x.certs.some((c) => c.state === "ended") ? "bad" : x.certs.length ? "warn" : "good"} note={x.certs.length ? `${x.certs.filter((c) => c.state === "soon").length} end within two months, ${x.certs.filter((c) => c.state === "ended").length} ended` : "All valid for more than two months"} />
      </div>
      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[1fr_1.4fr]">
        <Card>
          <CardHead title="First quality, 7 days" sub="Share of rolls graded A at each inspection frame." action={<RoundLink href="/quality/fourpoint" label="Four-point map" />} />
          <HBars label="First quality by department" rows={x.first.map((f) => ({ key: f.dept, name: DEPT_INFO[f.dept].name, value: f.bp, text: f.rolls ? fmtPct(f.bp, 1) : "–", note: `${f.rolls} rolls` }))} />
          <p className="mt-3 text-[12.5px] text-muted">A roll is first quality at {GRADE_LIMIT.A / 100} points or fewer for every hundred square yards, the house limit.</p>
        </Card>
        <Card>
          <CardHead title="Open reports" sub="Oldest first." action={<RoundLink href="/quality/ncr" label="Non-conformance" />} />
          {x.open.length === 0 ? (
            <Empty title="No open report" />
          ) : (
            <Lines
              label="Open reports"
              head={["Report", "What", "Owner", "Due", "Status"]}
              rows={[...x.open].reverse().slice(0, 8).map(({ n, owner, unit }) => ({
                key: n.id,
                note: `${unit}, open ${ncrAge(n, today)} ${ncrAge(n, today) === 1 ? "day" : "days"}`,
                cells: [
                  <Link key="n" className="whitespace-nowrap underline underline-offset-2" href={`/quality/ncr?id=${n.id}`}>
                    {n.number}
                  </Link>,
                  <span key="w" className="block max-md:min-w-[15rem]">
                    {n.what}
                  </span>,
                  owner, overdue(n, today) ? <Pill key="d" tone="bad">{fmtDayShort(n.dueOn)}, late</Pill> : fmtDayShort(n.dueOn), <Status key="s" of="ncr" value={n.status} />],
              }))}
            />
          )}
        </Card>
      </div>
      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-3">
        <Card>
          <CardHead title="On hold" action={<RoundLink href="/quality/holds" label="Holds" />} />
          {x.holds.length === 0 ? (
            <p className="text-muted">Nothing on hold.</p>
          ) : (
            <ul className="divide-y divide-line">
              {x.holds.slice(0, 6).map(({ h, item, lot, unit }) => (
                <li key={h.id} className="py-2.5">
                  <Link href={`/quality/holds?id=${h.id}`} className="font-medium underline-offset-2 hover:underline">
                    {h.number}
                  </Link>{" "}
                  <span className="text-muted">
                    {unit}, {item?.name}, lot {lot}, {fmtQu(h.qty, item?.uom)}
                  </span>
                  <span className="block text-[13px]">{h.reason}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card>
          <CardHead title="Buyer complaints" action={<RoundLink href="/quality/complaints" label="Complaints" />} />
          {x.complaints.length === 0 ? (
            <p className="text-muted">No open complaint.</p>
          ) : (
            <ul className="divide-y divide-line">
              {x.complaints.slice(0, 6).map(({ c, party }) => (
                <li key={c.id} className="flex items-start justify-between gap-3 py-2.5">
                  <span className="min-w-0">
                    <Link href={`/quality/complaints?id=${c.id}`} className="font-medium underline-offset-2 hover:underline">
                      {c.number}
                    </Link>{" "}
                    <span className="text-muted">{party}</span>
                    <span className="block truncate text-[13px]">{c.what}</span>
                  </span>
                  <Status of="complaint" value={c.status} />
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card>
          <CardHead title="Certificates to renew" action={<RoundLink href="/quality/certificates" label="Certificates" />} />
          {x.certs.length === 0 ? (
            <p className="text-muted">Every certificate is valid for more than two months.</p>
          ) : (
            <ul className="divide-y divide-line">
              {x.certs.map(({ c, state }) => (
                <li key={c.id} className="flex items-center justify-between gap-3 py-2.5">
                  <span className="min-w-0 truncate">
                    <span className="font-medium">{c.standard}</span> <span className="text-muted">ends {fmtDayShort(c.validTo)}</span>
                  </span>
                  <Status of="cert" value={state} />
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
