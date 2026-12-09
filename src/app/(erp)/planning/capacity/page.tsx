"use client";

import { useState } from "react";
import Link from "next/link";
import { addDays, diffDays, fmtDay, fmtDayShort, nDays, type Day } from "@/engine/dates";
import { fmtInt, fmtPct, fmtQu, ratioBp } from "@/engine/num";
import { DEPTS, DEPT_INFO, type Dept } from "@/config/modules";
import { moveStage } from "@/domain/planning/commands";
import { CAPACITY_RULE, LOAD_UNIT, LOAD_UNIT_NAME, fmtLoad, weekStart, weeklyLoad } from "@/domain/planning/capacity";
import { materialPlan } from "@/domain/planning/mrp";
import { planView, plansOf, type PlanView, type StageView } from "@/domain/planning/tna";
import { FigureTable, TickHistogram, useTableView } from "@/ui/charts";
import { Button, Card, CardHead, Modal, Segmented, cx } from "@/ui/kit";
import { FDate, FText, useForm } from "@/ui/fields";
import { AreaPage } from "@/ui/page";
import { FormError, useParam } from "@/ui/parts";
import { useCan, useMe, useQuery, useRun } from "@/ui/provider";
import { statusText } from "@/ui/status";

const WEEKS = 10;
/** The Gantt starts a week back, so stages already running show where they began. */
const BACK = 7;

export default function CapacityPage() {
  return (
    <AreaPage area="planning" title="Capacity plan" sub="How full each department is, week by week, from every order's making stages. Move a stage to even out the load; the order's plan keeps the first dates beside the new ones." access={{ module: "planning" }}>
      <Capacity />
    </AreaPage>
  );
}

const unitText = fmtLoad;

function Capacity() {
  const { today, tenant } = useMe();
  const can = useCan();
  const [orderId] = useParam("order");
  const [deptParam, setDept] = useParam("dept");
  const chart = useTableView("weekly load");
  const gantt = useTableView("stages");
  const [moving, setMoving] = useState<{ v: PlanView; s: StageView }>();
  const x = useQuery(
    (r) => {
      const views = plansOf(r, tenant.id).flatMap((p) => planView(r, p, today) ?? []);
      const mrp = materialPlan(r, tenant.id, today);
      return { views, load: weeklyLoad(r, tenant.id, today, WEEKS, views, mrp), buyers: new Map(views.map((v) => [v.order.id, r.get("parties", v.order.partyId)?.name ?? ""])) };
    },
    [today, tenant.id],
  );
  const picked = x.views.find((v) => v.order.id === orderId);
  const dept: Dept = (DEPTS as readonly string[]).includes(deptParam) ? (deptParam as Dept) : (picked?.stages.find((s) => s.state !== "done")?.s.dept ?? "garments");
  const weeks = x.load.depts[dept];
  const cap = x.load.cap[dept];
  const share = (b: (typeof weeks)[number]) => (b.cap > 0 ? ratioBp(b.load, b.cap) : 0);
  const over = weeks.filter((b) => share(b) > 10_000);
  const from = addDays(weekStart(today), -BACK);
  const days = WEEKS * 7 + BACK;
  const rows = x.views
    .flatMap((v) => v.stages.filter((s) => s.s.dept === dept && s.s.end >= from).map((s) => ({ v, s })))
    .sort((a, b) => (a.s.s.start < b.s.s.start ? -1 : a.s.s.start > b.s.s.start ? 1 : a.v.order.number.localeCompare(b.v.order.number)));
  const may = can("planning", "edit");
  return (
    <div className="space-y-5">
      <Card>
        <CardHead
          title={`${DEPT_INFO[dept].name}: load by week`}
          sub={`Work still to make on every planned order, in ${LOAD_UNIT_NAME[LOAD_UNIT[dept]]}, against a week's capacity. ${over.length ? `${over.length} ${over.length === 1 ? "week is" : "weeks are"} over capacity.` : "No week is over capacity."}`}
          action={
            <div className="flex max-w-full min-w-0 flex-wrap items-center gap-2">
              <Segmented label="Department" value={dept} onChange={(d) => setDept(d)} options={DEPTS.map((d) => ({ value: d, label: DEPT_INFO[d].name }))} />
              {chart.toggle}
            </div>
          }
        />
        {chart.asTable ? (
          <FigureTable
            label={`${DEPT_INFO[dept].name} load by week`}
            head={["Week from", "Load", "Capacity", "Share", "Biggest orders"]}
            rows={weeks.map((b) => [fmtDayShort(b.start), unitText(dept, b.load), unitText(dept, b.cap), fmtPct(share(b), 0), b.orders.slice(0, 3).map((o) => o.number).join(", ") || "–"])}
          />
        ) : (
          <TickHistogram
            label={`${DEPT_INFO[dept].name} load by week against capacity`}
            height={200}
            fmt={(v) => (Math.max(...weeks.map((w) => w.cap)) >= 100_000_000 ? `${fmtInt(Math.round(v / 1_000_000))}k` : fmtInt(Math.round(v / 1000)))}
            bars={weeks.map((b) => ({
              key: b.start,
              label: fmtDayShort(b.start),
              value: b.load,
              goal: b.cap,
              tone: share(b) > 10_000 ? "bad" : share(b) > 8_500 ? "warn" : "none",
              tip: {
                title: `Week from ${fmtDayShort(b.start)}`,
                rows: [
                  { label: "Load", value: unitText(dept, b.load) },
                  { label: "Capacity", value: unitText(dept, b.cap) },
                  { label: "Share", value: `${fmtPct(share(b), 0)}${share(b) > 10_000 ? ", over" : ""}` },
                  ...b.orders.slice(0, 3).map((o) => ({ label: o.number, value: unitText(dept, o.load) })),
                ],
              },
            }))}
          />
        )}
        <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-[12.5px] text-muted">
          <span className="inline-flex items-center gap-1.5"><i className="inline-block h-3 w-2 rounded-sm bg-deep" /> Load, under 85%</span>
          <span className="inline-flex items-center gap-1.5"><i className="inline-block h-3 w-2 rounded-sm bg-[#c98a1b]" /> 85% to 100%</span>
          <span className="inline-flex items-center gap-1.5"><i className="inline-block h-3 w-2 rounded-sm bg-[#c8423b]" /> Over capacity</span>
          <span className="inline-flex items-center gap-1.5"><i className="inline-block h-[2px] w-4 bg-ink" /> Capacity</span>
        </div>
        <p className="mt-2 text-[12.5px] text-muted">
          Capacity: {unitText(dept, cap.perDay)} a day. {CAPACITY_RULE[dept]} The floor really made {unitText(dept, cap.madePerDay)} a day. Load counts only what free stock does not cover, as on the material plan.
        </p>
      </Card>
      <Card>
        <CardHead
          title={`${DEPT_INFO[dept].name}: stages`}
          sub={`${rows.length} ${rows.length === 1 ? "order" : "orders"} from ${fmtDayShort(from)} to ${fmtDayShort(addDays(from, days - 1))}. ${may ? "Choose a stage that is not finished to move it." : ""}`}
          action={gantt.toggle}
        />
        {rows.length === 0 ? (
          <p className="text-muted">No order needs {DEPT_INFO[dept].name.toLowerCase()} in these weeks.</p>
        ) : gantt.asTable ? (
          <FigureTable
            label={`${DEPT_INFO[dept].name} stages`}
            head={["Order", "Item", "Starts", "Ends", "Made", "Status"]}
            rows={rows.map(({ v, s }) => [v.order.number, s.item?.name ?? "", fmtDay(s.s.start), fmtDay(s.s.end), `${fmtQu(Math.min(s.made, s.s.qty), s.item?.uom)} of ${fmtQu(s.s.qty, s.item?.uom)}`, statusText("stage", s.state)])}
          />
        ) : (
          <Gantt rows={rows} from={from} days={days} today={today} buyers={x.buyers} picked={orderId} onMove={may ? (v, s) => setMoving({ v, s }) : undefined} />
        )}
      </Card>
      <Modal open={!!moving} onClose={() => setMoving(undefined)} title={moving ? `Move ${DEPT_INFO[moving.s.s.dept].name.toLowerCase()} for ${moving.v.order.number}` : ""} width={500}>
        {moving && <Move v={moving.v} s={moving.s} onDone={() => setMoving(undefined)} />}
      </Modal>
    </div>
  );
}

function Gantt({ rows, from, days, today, buyers, picked, onMove }: { rows: { v: PlanView; s: StageView }[]; from: Day; days: number; today: Day; buyers: Map<string, string>; picked: string; onMove?: (v: PlanView, s: StageView) => void }) {
  const pos = (d: Day) => Math.min(days, Math.max(0, diffDays(d, from)));
  const pct = (n: number) => `${(n / days) * 100}%`;
  const weeks = Array.from({ length: Math.ceil(days / 7) }, (_, n) => addDays(from, n * 7));
  const nowAt = diffDays(today, from) + 0.5;
  return (
    <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Stages by order, scrolls sideways">
      <div className="min-w-[920px]">
        <div className="ml-[168px] grid border-b border-line pb-1.5 text-[12.5px] text-muted" style={{ gridTemplateColumns: `repeat(${weeks.length}, 1fr)` }}>
          {weeks.map((w) => (
            <span key={w} className={cx("border-l border-line pl-1.5", w === weekStart(today) && "font-medium text-ink")}>
              {fmtDayShort(w)}
            </span>
          ))}
        </div>
        <ul>
          {rows.map(({ v, s }) => {
            const a = pos(s.s.start);
            const b = pos(addDays(s.s.end, 1));
            const oa = pos(s.s.originalStart);
            const ob = pos(addDays(s.s.originalEnd, 1));
            const moved = s.s.start !== s.s.originalStart || s.s.end !== s.s.originalEnd;
            const made = Math.min(s.made, s.s.qty);
            const label = `${v.order.number}, ${s.item?.name ?? ""}, ${fmtDay(s.s.start)} to ${fmtDay(s.s.end)}, ${statusText("stage", s.state).toLowerCase()}, ${fmtQu(made, s.item?.uom)} of ${fmtQu(s.s.qty, s.item?.uom)} made${moved ? `, first planned ${fmtDayShort(s.s.originalStart)} to ${fmtDayShort(s.s.originalEnd)}` : ""}`;
            const cls = cx(
              "absolute inset-y-2.5 flex min-w-0 items-center gap-1.5 overflow-hidden rounded-lg px-2 text-left text-[12px] font-medium",
              s.state === "running" && "bg-deep text-white",
              s.state === "waiting" && "border border-deep bg-[repeating-linear-gradient(135deg,var(--color-card)_0_4px,color-mix(in_oklab,var(--deep)_14%,var(--color-card))_4px_6px)] text-ink",
              s.state === "late" && "bg-[#b23a33] text-white",
              s.state === "done" && "bg-line-2 text-ink",
            );
            const style = { left: `calc(${pct(a)} + 1px)`, width: `calc(${pct(Math.max(0.6, b - a))} - 2px)` };
            const body = (
              <>
                <span className="truncate">{s.state === "late" ? `Behind ${nDays(s.late)}` : `${Math.round((made / Math.max(1, s.s.qty)) * 100)}% made`}</span>
              </>
            );
            return (
              <li key={`${v.plan.id}${s.s.itemId}`} className={cx("flex items-stretch border-b border-line", picked === v.order.id && "bg-well")}>
                <div className="w-[168px] flex-none py-2 pr-2">
                  <Link href={`/planning/tna?id=${v.plan.id}`} className="block text-[13.5px] font-medium underline-offset-2 hover:underline">
                    {v.order.number}
                  </Link>
                  <span className="block truncate text-[12px] text-muted">
                    {buyers.get(v.order.id)}, ships {fmtDayShort(v.order.shipDate)}
                  </span>
                </div>
                <div className="relative h-[54px] flex-1" style={{ backgroundImage: `repeating-linear-gradient(90deg, var(--color-line) 0 1px, transparent 1px calc(100% / ${weeks.length}))` }}>
                  {moved && ob > oa && <span aria-hidden className="absolute inset-y-1.5 rounded-lg border border-dashed border-muted" style={{ left: pct(oa), width: pct(ob - oa) }} />}
                  {b > 0 && a < days &&
                    (onMove && s.state !== "done" ? (
                      <button type="button" className={cls} style={style} title={label} aria-label={`${label}. Move`} onClick={() => onMove(v, s)}>
                        {body}
                      </button>
                    ) : (
                      <span className={cls} style={style} title={label} role="img" aria-label={label}>
                        {body}
                      </span>
                    ))}
                  {nowAt > 0 && nowAt < days && <span aria-hidden className="pointer-events-none absolute inset-y-0 w-[2px] bg-bad" style={{ left: pct(nowAt) }} />}
                </div>
              </li>
            );
          })}
        </ul>
        <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-[12.5px] text-muted">
          <span className="inline-flex items-center gap-1.5"><i className="inline-block h-3 w-6 rounded bg-deep" /> Running</span>
          <span className="inline-flex items-center gap-1.5"><i className="inline-block h-3 w-6 rounded border border-deep bg-[repeating-linear-gradient(135deg,transparent_0_4px,color-mix(in_oklab,var(--deep)_22%,transparent)_4px_6px)]" /> Not started</span>
          <span className="inline-flex items-center gap-1.5"><i className="inline-block h-3 w-6 rounded bg-[#b23a33]" /> Behind, with the days</span>
          <span className="inline-flex items-center gap-1.5"><i className="inline-block h-3 w-6 rounded bg-line-2" /> Done</span>
          <span className="inline-flex items-center gap-1.5"><i className="inline-block h-3 w-6 rounded border border-dashed border-muted" /> First plan</span>
          <span className="inline-flex items-center gap-1.5"><i className="inline-block h-3 w-[2px] bg-bad" /> Today</span>
        </div>
      </div>
    </div>
  );
}

function Move({ v, s, onDone }: { v: PlanView; s: StageView; onDone: () => void }) {
  const run = useRun();
  const form = useForm({ start: s.s.start, end: s.s.end, reason: "" });
  const len = form.v.start && form.v.end ? diffDays(form.v.end, form.v.start) + 1 : 0;
  const save = () => {
    const res = run(moveStage, { planId: v.plan.id, dept: s.s.dept, start: form.v.start, end: form.v.end, reason: form.v.reason }, `${DEPT_INFO[s.s.dept].name} moved for ${v.order.number}.`);
    if (res.ok) onDone();
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <div className="space-y-4">
      <p className="text-[13.5px] text-muted">
        {s.item?.name}: {fmtQu(Math.max(0, s.s.qty - s.made), s.item?.uom)} still to make. Ships {fmtDay(v.order.shipDate)}.
      </p>
      <div className="grid grid-cols-2 gap-3">
        <FDate label="Starts" required {...form.f("start")} />
        <FDate label="Ends" required {...form.f("end")} />
      </div>
      <p className="text-[13px] text-muted">
        {len > 0 ? `${nDays(len)}.` : ""} {form.v.end > v.order.shipDate ? "Ends after the ship date." : `${nDays(Math.max(0, diffDays(v.order.shipDate, form.v.end || s.s.end)))} before shipping.`}
      </p>
      <FText label="Why it moves" required placeholder="What makes room, or what is in the way" {...form.f("reason")} />
      <FormError message={form.errors[""]} />
      <div className="flex justify-end gap-2">
        <Button onClick={onDone}>Keep it</Button>
        <Button variant="dark" onClick={save}>
          Move stage
        </Button>
      </div>
    </div>
  );
}
