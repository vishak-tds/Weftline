"use client";

import { Download } from "lucide-react";
import { diffDays, fmtDay, fmtDayShort, nDays } from "@/engine/dates";
import { fmtMoney, fmtQ } from "@/engine/num";
import { itc04Period, itc04Rows, previousPeriod, type Itc04Row } from "@/domain/jobwork/queries";
import { downloadXlsx } from "@/outputs/excel";
import { Button, Card, CardHead, Pill, Segmented } from "@/ui/kit";
import { Figure } from "@/ui/make";
import { AreaPage } from "@/ui/page";
import { Lines, useParam } from "@/ui/parts";
import { useCan, useMe, useQuery } from "@/ui/provider";

export default function Itc04Page() {
  return (
    <AreaPage area="jobwork" title="ITC-04 details" sub="Goods sent to job workers and goods received back, by half-year, read from our own challans. Simulated: nothing is filed, and the file is for checking only." access={{ module: "jobwork" }}>
      <Itc04 />
    </AreaPage>
  );
}

const HEAD_4 = ["Job worker", "GSTIN", "State", "Challan", "Date", "Goods", "HSN", "Quantity", "Unit", "Taxable value"];
const HEAD_5 = ["Job worker", "GSTIN", "State", "Their challan", "Date", "Sent on challan", "Sent on", "Goods", "Quantity", "Unit", "Loss and waste"];

function Itc04() {
  const can = useCan();
  const { tenant, today } = useMe();
  const [which, setWhich] = useParam("half");
  const now = itc04Period(today);
  const before = previousPeriod(today);
  const p = which === "before" ? before : now;
  const x = useQuery(
    (r) => {
      const rows = itc04Rows(r, tenant.id, p.from, p.to);
      const hsn = new Map(rows.map((row) => [row.item?.id ?? "", r.get("hsn", row.item?.hsnId ?? "")?.code ?? ""]));
      return { rows, hsn };
    },
    [tenant.id, p.from, p.to],
  );
  const t4 = x.rows.filter((r) => r.table === "4");
  const t5 = x.rows.filter((r) => r.table === "5A");
  const row4 = (r: Itc04Row) => [r.party?.name ?? "", r.gstin || "Not registered", r.state, r.challan, fmtDay(r.challanDate), r.item?.name ?? "", x.hsn.get(r.item?.id ?? "") ?? "", fmtQ(r.qty, r.uom), r.uom, fmtMoney(r.value)];
  const row5 = (r: Itc04Row) => [r.party?.name ?? "", r.gstin || "Not registered", r.state, r.challan, fmtDay(r.challanDate), r.original, r.originalDate ? fmtDay(r.originalDate) : "", r.item?.name ?? "", fmtQ(r.qty, r.uom), r.uom, fmtQ(r.lossQty, r.uom)];
  const due = diffDays(p.due, today);
  const exportFile = () =>
    downloadXlsx(`ITC-04 ${p.label} (simulated)`, [
      { name: "Table 4 sent", head: HEAD_4, rows: t4.map(row4) },
      { name: "Table 5A received back", head: HEAD_5, rows: t5.map(row5) },
      { name: "About", head: ["Note"], rows: [["Simulated from demo data. Not filed."], ["Columns follow our records and have not been checked against the portal's current format."], [`Period ${p.label}, due ${fmtDay(p.due)}.`]] },
    ]);
  return (
    <div className="space-y-5">
      <Card>
        <CardHead
          title={p.label}
          sub={`Due by ${fmtDay(p.due)}. Half-yearly for a turnover above ₹5 crore, as here, by the 25th of the month after the half ends.`}
          action={
            <div className="flex flex-wrap items-center gap-2">
              <Segmented label="Half-year" value={which === "before" ? "before" : "now"} onChange={(v) => setWhich(v === "now" ? "" : v)} options={[{ value: "before", label: before.label }, { value: "now", label: now.label }]} />
              {can("jobwork", "export") && (
                <Button small onClick={exportFile}>
                  <Download size={15} aria-hidden /> Excel
                </Button>
              )}
            </div>
          }
        />
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          <Figure label="Sent, table 4" value={t4.length} unit={t4.length === 1 ? "challan" : "challans"} note={fmtMoney(t4.reduce((a, r) => a + r.value, 0))} />
          <Figure label="Received back, table 5A" value={t5.length} unit={t5.length === 1 ? "line" : "lines"} />
          <Figure label="Job workers" value={new Set(x.rows.map((r) => r.party?.id)).size} />
          <Figure label="Due" value={due >= 0 ? nDays(due) : `${nDays(-due)} ago`} note={fmtDayShort(p.due)} />
        </div>
        <p className="mt-3 flex flex-wrap items-center gap-2 text-[13px] text-muted">
          <Pill tone="info">Simulated</Pill>
          The table numbers and the half-yearly rhythm were checked on the GST portal&apos;s help pages; the columns follow our records and have not been checked against the portal&apos;s current format.
        </p>
      </Card>
      <Card>
        <CardHead title="Table 4: goods sent to job workers" sub="One line for each challan that took our goods out." />
        {t4.length === 0 ? <p className="text-muted">Nothing was sent in this half-year.</p> : <Lines label="Table 4" head={HEAD_4} right={[7, 9]} rows={t4.map((r) => ({ key: r.moveId + r.item?.id, cells: row4(r) }))} />}
      </Card>
      <Card>
        <CardHead title="Table 5A: goods received back from the job worker" sub="One line for each input that came back made, with the challan it first went out on and its share of the loss." />
        {t5.length === 0 ? <p className="text-muted">Nothing came back in this half-year.</p> : <Lines label="Table 5A" head={HEAD_5} right={[8, 10]} rows={t5.map((r, n) => ({ key: `${r.moveId}${n}`, cells: row5(r) }))} />}
      </Card>
    </div>
  );
}
