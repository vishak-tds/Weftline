"use client";

import { useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Plus } from "lucide-react";
import { DEPTS, DEPT_INFO, type Dept } from "@/config/modules";
import { cancelDailyReport, EFF_FLOOR, REJECT_CEILING } from "@/domain/daily";
import { inScope } from "@/domain/core";
import type { DailyReport } from "@/domain/schema";
import { addDays, fmtDay, fmtDayShort, fmtWeekday } from "@/engine/dates";
import { fmtInt, fmtPct, fmtQty, ratioBp } from "@/engine/num";
import { Button, ButtonLink, Drawer, Field, Modal, Pill } from "@/ui/kit";
import { List, type Column, type Filter } from "@/ui/list";
import { Page } from "@/ui/page";
import { useCan, useMe, useQuery, useRun } from "@/ui/provider";
import { toneAbove, toneBelow } from "@/ui/tone";
import { History } from "../masters/[id]/record";

interface Shown {
  d: DailyReport;
  unit: string;
  by: string;
  targetBp: number;
  rejectBp: number;
  stop: number;
}

export default function DailyPage() {
  const params = useSearchParams();
  const router = useRouter();
  const can = useCan();
  const { today } = useMe();
  const asked = params.get("dept");
  const dept = (DEPTS as readonly string[]).includes(asked ?? "") ? (asked as Dept) : undefined;

  const rows = useQuery(
    (r): Shown[] =>
      r
        .all("dailyReports")
        .filter((d) => !dept || d.dept === dept)
        .map((d) => ({
          d,
          unit: r.get("units", d.unitId)?.name ?? "",
          by: r.get("users", d.by)?.name ?? "",
          targetBp: ratioBp(d.qty, d.target),
          rejectBp: ratioBp(d.reject, d.qty),
          stop: d.stops.reduce((a, s) => a + s.minutes, 0),
        }))
        .sort((a, b) => (a.d.date === b.d.date ? (a.d.dept === b.d.dept ? (a.d.shift < b.d.shift ? 1 : -1) : a.d.dept < b.d.dept ? -1 : 1) : a.d.date < b.d.date ? 1 : -1)),
    [dept],
  );

  const columns = useMemo<Column<Shown>[]>(
    () => [
      { key: "number", label: "Report", value: (s) => s.d.number, cell: (s) => <span className="tnum">{s.d.number}</span> },
      { key: "date", label: "Date", value: (s) => s.d.date, cell: (s) => fmtDayShort(s.d.date) },
      { key: "shift", label: "Shift", value: (s) => s.d.shift },
      ...(dept ? [] : [{ key: "dept", label: "Department", value: (s: Shown) => DEPT_INFO[s.d.dept].name }]),
      { key: "qty", label: "Output", right: true, value: (s) => s.d.qty / 1000, cell: (s) => `${fmtQty(s.d.qty)} ${DEPT_INFO[s.d.dept].uom}` },
      { key: "target", label: "Of target", right: true, value: (s) => s.targetBp / 100, cell: (s) => <Pill tone={toneAbove(s.targetBp, 10_000, 300)}>{fmtPct(s.targetBp)}</Pill> },
      { key: "eff", label: "Efficiency", right: true, value: (s) => s.d.effBp / 100, cell: (s) => <Pill tone={toneAbove(s.d.effBp, EFF_FLOOR[s.d.dept], 200)}>{fmtPct(s.d.effBp)}</Pill> },
      { key: "reject", label: "Rejects", right: true, value: (s) => s.rejectBp / 100, cell: (s) => <span className={s.rejectBp > REJECT_CEILING[s.d.dept] ? "font-medium text-bad-ink" : ""}>{fmtPct(s.rejectBp, 2)}</span> },
      { key: "stop", label: "Time lost", right: true, value: (s) => s.stop, cell: (s) => `${fmtInt(s.stop)} min`, wideOnly: true },
      { key: "by", label: "Reported by", value: (s) => s.by, wideOnly: true },
    ],
    [dept],
  );
  const filters = useMemo<Filter<Shown>[]>(
    () => [
      {
        key: "when",
        label: "Period",
        options: [
          { value: "7", label: "Last 7 days" },
          { value: "30", label: "Last 30 days" },
          { value: "month", label: "This month" },
        ],
        test: (s, v) => (v === "month" ? s.d.date.slice(0, 7) === today.slice(0, 7) : s.d.date >= addDays(today, -Number(v))),
      },
      { key: "shift", label: "Shift", options: ["A", "B", "C", "G"].map((x) => ({ value: x, label: `Shift ${x}` })), test: (s, v) => s.d.shift === v },
      {
        key: "state",
        label: "Result",
        options: [
          { value: "short", label: "Below target" },
          { value: "eff", label: "Below efficiency floor" },
          { value: "rej", label: "Above reject ceiling" },
        ],
        test: (s, v) => (v === "short" ? s.targetBp < 10_000 : v === "eff" ? s.d.effBp < EFF_FLOOR[s.d.dept] : s.rejectBp > REJECT_CEILING[s.d.dept]),
      },
    ],
    [today],
  );

  const base = dept ? `/daily?dept=${dept}` : "/daily";
  const openId = params.get("id");
  const open = rows.find((s) => s.d.id === openId);
  const tabs = [{ href: "/daily", label: "All departments" }, ...DEPTS.map((x) => ({ href: `/daily?dept=${x}`, label: DEPT_INFO[x].name }))];

  return (
    <Page tint={dept ?? "group"} title="Daily reports" sub="One report per unit and shift. These feed every production figure in the system." tabs={tabs} activeTab={base} tabsLabel="Departments" access={{ module: "daily" }}>
      <List
        key={base}
        rows={rows}
        columns={columns}
        filters={filters}
        rowKey={(s) => s.d.id}
        rowLabel={(s) => s.d.number}
        onOpen={(s) => router.push(`${base}${dept ? "&" : "?"}id=${s.d.id}`, { scroll: false })}
        searchHint="Search reports"
        exportName={can("daily", "export") ? `daily-reports${dept ? `-${dept}` : ""}` : undefined}
        actions={
          can("daily", "create") && (
            <ButtonLink href={dept ? `/daily/new?dept=${dept}` : "/daily/new"} variant="dark" small className="!h-10">
              <Plus size={16} aria-hidden /> New report
            </ButtonLink>
          )
        }
      />
      <ReportDrawer s={open} onClose={() => router.push(base, { scroll: false })} />
    </Page>
  );
}

function ReportDrawer({ s, onClose }: { s?: Shown; onClose: () => void }) {
  const can = useCan();
  const run = useRun();
  const { user } = useMe();
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string>();
  const stops = useQuery((r) => (s ? [...s.d.stops].sort((a, b) => b.minutes - a.minutes).map((x) => ({ ...x, name: r.get("stopReasons", x.reasonId)?.name ?? "Unknown" })) : []), [s]);
  if (!s) return <Drawer open={false} onClose={onClose} title="Report">{null}</Drawer>;
  const { d } = s;
  const info = DEPT_INFO[d.dept];
  const mayCancel = can("daily", "cancel") && inScope(user, d.unitId);
  const maxStop = Math.max(1, ...stops.map((x) => x.minutes));
  return (
    <Drawer
      open
      onClose={onClose}
      title={d.number}
      sub={`${s.unit}, shift ${d.shift} · ${fmtWeekday(d.date)}, ${fmtDay(d.date)} · ${s.by}`}
      footer={mayCancel ? <Button onClick={() => setAsking(true)}>Cancel this report</Button> : undefined}
    >
      <div className="grid grid-cols-2 gap-3">
        <Fig label="Output" value={`${fmtQty(d.qty)} ${info.uom}`} note={<Pill tone={toneAbove(s.targetBp, 10_000, 300)}>{fmtPct(s.targetBp)} of target</Pill>} />
        <Fig label="Efficiency" value={fmtPct(d.effBp)} note={<Pill tone={toneAbove(d.effBp, EFF_FLOOR[d.dept], 200)}>Floor {fmtPct(EFF_FLOOR[d.dept], 0)}</Pill>} />
        <Fig label="Rejects" value={`${fmtQty(d.reject)} ${info.uom}`} note={<Pill tone={toneBelow(s.rejectBp, REJECT_CEILING[d.dept], Math.round(REJECT_CEILING[d.dept] * 0.12))}>{fmtPct(s.rejectBp, 2)}</Pill>} />
        <Fig label="Waste" value={`${fmtQty(d.waste)} kg`} />
        <Fig label={`${info.machines.charAt(0).toUpperCase()}${info.machines.slice(1)} running`} value={`${d.running} of ${d.installed}`} />
        <Fig label="People" value={fmtInt(d.manpower)} />
        <Fig label="Power" value={`${fmtQty(d.powerKwh)} kWh`} note={<span className="text-[13px] text-muted">{d.qty ? (d.powerKwh / d.qty).toFixed(2) : "–"} per {info.uom}</span>} />
        <Fig label="Target" value={`${fmtQty(d.target)} ${info.uom}`} />
      </div>
      {d.remark && <p className="mt-4 rounded-[18px] bg-well px-4 py-3">{d.remark}</p>}
      <h3 className="mt-7 mb-3 text-[16px] font-medium">Time lost, {fmtInt(s.stop)} machine minutes</h3>
      <ul className="space-y-2.5">
        {stops.map((x) => (
          <li key={x.reasonId} className="grid grid-cols-[130px_1fr_84px] items-center gap-3 text-[13.5px]">
            <span className="truncate">{x.name}</span>
            <span className="h-2 rounded-full bg-[#e9eef5]">
              <span className="block h-2 rounded-full bg-deep" style={{ width: `${(x.minutes / maxStop) * 100}%` }} />
            </span>
            <span className="tnum text-right">{fmtInt(x.minutes)} min</span>
          </li>
        ))}
        {stops.length === 0 && <li className="text-muted">No stops were reported.</li>}
      </ul>
      <h3 className="mt-7 mb-3 text-[16px] font-medium">History</h3>
      <History id={d.id} />
      <Modal
        open={asking}
        onClose={() => setAsking(false)}
        title={`Cancel ${d.number}?`}
        footer={
          <>
            <Button onClick={() => setAsking(false)}>Keep it</Button>
            <Button
              variant="bad"
              onClick={() => {
                const res = run(cancelDailyReport, { id: d.id, reason }, `${d.number} cancelled.`);
                if (res.ok) {
                  setAsking(false);
                  onClose();
                } else setError(res.fields.reason ?? res.message);
              }}
            >
              Cancel report
            </Button>
          </>
        }
      >
        <p className="mb-4">The shift opens again for a new report. The number is not reused, and the audit log keeps the reason.</p>
        <Field label="Reason" required error={error}>
          {(p) => <input {...p} className="input" value={reason} onChange={(e) => (setReason(e.target.value), setError(undefined))} />}
        </Field>
      </Modal>
    </Drawer>
  );
}

function Fig({ label, value, note }: { label: string; value: string; note?: React.ReactNode }) {
  return (
    <div className="rounded-[18px] bg-well px-4 py-3">
      <p className="text-[13px] text-muted">{label}</p>
      <p className="num tnum mb-1 text-[24px] leading-tight">{value}</p>
      {note}
    </div>
  );
}
