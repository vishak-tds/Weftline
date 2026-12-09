"use client";

import { useState } from "react";
import { shiftMoment, type Day } from "@/engine/dates";
import { fmtInt, fmtPct, ratioBp } from "@/engine/num";
import { HOURS } from "@/domain/garments/commands";
import { hoursOver, lineRows, planTarget, type LineRow } from "@/domain/garments/queries";
import type { Unit } from "@/domain/schema";
import { Card, CardHead, Empty, Modal, cx } from "@/ui/kit";
import { DayStep, NoUnit, useUnit } from "@/ui/make";
import { HourForm } from "./form";
import { AreaPage } from "@/ui/page";
import { useCan, useMe, useNow, useQuery } from "@/ui/provider";

export default function HourlyPage() {
  const u = useUnit("garments");
  return (
    <AreaPage area="garments" title="Hourly board" sub="Pieces off each line hour by hour against its target, and faults found at the line end. Choose an hour to enter or correct it." access={{ module: "garments" }}>
      {u ? <HourBoard unit={u.unit} mine={u.mine} /> : <NoUnit dept="garments" />}
    </AreaPage>
  );
}

interface Cell {
  row: LineRow;
  hour: number;
}
function HourBoard({ unit, mine }: { unit: Unit; mine: boolean }) {
  const { today } = useMe();
  const now = useNow();
  const can = useCan();
  const [day, setDay] = useState<Day>(today);
  const [cell, setCell] = useState<Cell>();
  const rows = useQuery((r) => lineRows(r, unit.id, day, now).filter((x) => x.plan || x.day).map((x) => ({ ...x, style: r.get("items", x.day?.itemId ?? x.plan?.itemId ?? "")?.name ?? "", perHour: x.day?.target ?? (x.plan ? planTarget(r, x.plan) : 0) })), [unit.id, day, now]);
  const over = hoursOver(day, now);
  const may = mine && can("garments", "create");
  const made = rows.reduce((a, x) => a + x.made, 0);
  const target = rows.reduce((a, x) => a + x.target, 0);
  return (
    <div className="space-y-5">
      <Card>
        <CardHead
          title={`${fmtInt(made)} pieces${target ? ` of ${fmtInt(target)}` : ""}`}
          sub={target ? `${fmtPct(ratioBp(made, target), 0)} of target for the hours gone, across ${rows.length} lines.` : `${rows.length} lines running.`}
          action={<DayStep day={day} onDay={setDay} max={today} />}
        />
        {rows.length === 0 ? (
          <Empty title="No line is set up">Set up a style on a line in Line balance first.</Empty>
        ) : (
          <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Hourly board, scrolls sideways">
            <table className="w-full min-w-[920px] border-separate border-spacing-1 text-[13px]">
              <caption className="sr-only">Pieces made each hour on each line, against the hourly target</caption>
              <thead>
                <tr className="text-left text-[12.5px] text-muted">
                  <th scope="col" className="w-[150px] font-normal">Line</th>
                  {HOURS.map((h) => (
                    <th key={h} scope="col" className="text-center font-normal">
                      {h}
                    </th>
                  ))}
                  <th scope="col" className="text-right font-normal">Day</th>
                  <th scope="col" className="text-right font-normal">Faults</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((x) => (
                  <tr key={x.line.id}>
                    <th scope="row" className="pr-2 text-left align-middle font-normal">
                      <span className="block text-[13.5px] font-medium">{x.line.code}</span>
                      <span className="block max-w-[150px] truncate text-[12px] text-muted">
                        {x.style}, {x.perHour} an hour
                      </span>
                    </th>
                    {HOURS.map((h, n) => {
                      // An hour is stored as 0 until the supervisor enters it, the same rule the targets use.
                      const pcs = x.day?.hours[n] || undefined;
                      const faults = x.day?.defects[n] ?? 0;
                      const started = `${day}T${h}` < now;
                      const done = n < over;
                      const share = pcs !== undefined && x.perHour ? ratioBp(pcs, x.perHour) : 0;
                      const tone = pcs === undefined || !done ? "" : share >= 10_000 ? "good" : share >= 8500 ? "warn" : "bad";
                      const label = `${x.line.code} ${h}: ${pcs === undefined ? "nothing entered" : `${pcs} pieces of ${x.perHour}, ${faults} faults`}`;
                      const body = (
                        <>
                          <span className="block text-[15px] font-medium tnum">{pcs ?? (started ? "–" : "")}</span>
                          {pcs !== undefined && done && <span className="block text-[11.5px]">{fmtPct(share, 0)}</span>}
                        </>
                      );
                      const cls = cx("h-[52px] w-full rounded-xl text-center", tone === "good" && "bg-good-bg text-good-ink", tone === "warn" && "bg-warn-bg text-warn-ink", tone === "bad" && "bg-bad-bg text-bad-ink", !tone && "bg-well text-ink");
                      return (
                        <td key={h} className="p-0">
                          {may && started ? (
                            <button type="button" className={cx(cls, "hover:outline hover:outline-1 hover:outline-mid")} aria-label={`${label}. Enter`} onClick={() => setCell({ row: x, hour: n })}>
                              {body}
                            </button>
                          ) : (
                            <div className={cx(cls, "relative grid place-items-center")}>
                              <span className="sr-only">{label}</span>
                              <div aria-hidden>{body}</div>
                            </div>
                          )}
                        </td>
                      );
                    })}
                    <td className="pl-2 text-right align-middle tnum">
                      <span className="block font-medium">
                        {x.made} / {x.target || "–"}
                      </span>
                      <span className="block text-[12px] text-muted">{x.target ? `${fmtPct(x.effBp, 0)} efficient` : ""}</span>
                    </td>
                    <td className="pl-2 text-right align-middle tnum">
                      <span className="block font-medium">{x.day ? (x.dhu / 100).toFixed(1) : "–"}</span>
                      <span className="block text-[12px] text-muted">a hundred</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-3 text-[12.5px] text-muted">Each hour shows pieces made and the share of the hourly target: at or above target, within 15% of it, or further behind. Faults are counted for every hundred pieces. Lunch is from one to two.</p>
      </Card>
      <Modal open={!!cell} onClose={() => setCell(undefined)} title={cell ? `${cell.row.line.code}, ${HOURS[cell.hour]} to ${shiftMoment(`${day}T${HOURS[cell.hour]}`, 60).slice(11)}` : ""}>
        {cell && <HourForm day={day} row={cell.row} hour={cell.hour} onDone={() => setCell(undefined)} />}
      </Modal>
    </div>
  );
}
