"use client";

import { useState } from "react";
import { ArrowUpFromLine } from "lucide-react";
import { addDays } from "@/engine/dates";
import { fmtPct, fmtQty, fmtQu } from "@/engine/num";
import { floorIssue } from "@/domain/floor/commands";
import { programmeRows, yarnNeeds, yarnUse } from "@/domain/knitting/queries";
import { findPlace } from "@/domain/org/places";
import type { Unit } from "@/domain/schema";
import { Button, Card, CardHead, Drawer, Empty, Pill, Segmented } from "@/ui/kit";
import { FArea, FDate, useForm } from "@/ui/fields";
import { Figure, NoUnit, useUnit } from "@/ui/make";
import { AreaPage } from "@/ui/page";
import { FormError, Lines, useParam } from "@/ui/parts";
import { useCan, useMe, useQuery, useRun } from "@/ui/provider";
import { StockLines, blank, toLines } from "../../stock/lines";

export default function KnitYarnPage() {
  const u = useUnit("knitting");
  return (
    <AreaPage area="knitting" title="Yarn for knitting" sub="What the programmes still need, what is on the floor, and what was wasted." access={{ module: "knitting" }}>
      {u ? <Yarn unit={u.unit} mine={u.mine} /> : <NoUnit dept="knitting" />}
    </AreaPage>
  );
}
function Yarn({ unit, mine }: { unit: Unit; mine: boolean }) {
  const can = useCan();
  const { today, tenant } = useMe();
  const [issuing, setIssuing] = useParam("issue");
  const [span, setSpan] = useState<"7" | "30">("7");
  const x = useQuery(
    (r) => {
      const rows = programmeRows(r, tenant.id, today).filter((p) => p.run.unitId === unit.id);
      return { needs: yarnNeeds(r, unit.id, rows), use: yarnUse(r, addDays(today, -Number(span)), addDays(today, -1)), floor: findPlace(r, unit.id, "floor"), store: findPlace(r, unit.id, "yarn") };
    },
    [tenant.id, today, unit.id, span],
  );
  const used = x.use.reduce((a, y) => a + y.used, 0);
  const waste = x.use.reduce((a, y) => a + y.waste, 0);
  const short = x.needs.filter((y) => y.short > 0);
  const may = mine && can("floor", "create") && !!x.floor && !!x.store;
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <Figure className="!bg-white shadow-card" label="Still to knit" value={fmtQty(x.needs.reduce((a, y) => a + y.need, 0))} unit="kg of yarn" />
        <Figure className="!bg-white shadow-card" label="On the floor" value={fmtQty(x.needs.reduce((a, y) => a + y.floor, 0))} unit="kg" />
        <Figure className="!bg-white shadow-card" label="Yarns short" value={short.length} unit={`of ${x.needs.length}`} />
        <Figure className="!bg-white shadow-card" label={`Waste, ${span} days`} value={used ? fmtPct(Math.round((waste * 10_000) / used), 2) : "–"} />
      </div>
      <Card>
        <CardHead
          title="Yarn needed"
          sub="For what running programmes still have to knit, and for planned ones."
          action={
            may && (
              <Button small variant="dark" onClick={() => setIssuing("1")}>
                <ArrowUpFromLine size={15} aria-hidden /> Issue to the floor
              </Button>
            )
          }
        />
        {x.needs.length === 0 ? (
          <Empty title="No programme needs yarn" />
        ) : (
          <Lines
            label="Yarn needed"
            head={["Yarn", "Running", "Planned", "On the floor", "In the store", "Cover"]}
            right={[1, 2, 3, 4]}
            rows={x.needs.map((y) => ({
              key: y.item.id,
              note: y.item.code,
              cells: [y.item.name, y.need ? fmtQu(y.need, "kg") : "–", y.planned ? fmtQu(y.planned, "kg") : "–", fmtQu(y.floor, "kg"), fmtQu(y.store, "kg"), y.short ? <Pill key="s" tone="bad">{fmtQu(y.short, "kg")} short</Pill> : y.floor < y.need ? <Pill key="s" tone="warn">Issue from store</Pill> : <Pill key="s" tone="good">Enough</Pill>],
            }))}
          />
        )}
        <p className="mt-3 text-[13px] text-muted">Running means the programme has started; planned means it has not. Short is what neither the floor nor the store holds today, so it has to come from spinning or a purchase.</p>
      </Card>
      <Card>
        <CardHead title="Yarn used" sub="Taken from the floor against the fabric it became." action={<Segmented label="Period" value={span} onChange={setSpan} options={[{ value: "7", label: "7 days" }, { value: "30", label: "30 days" }]} />} />
        {x.use.length === 0 ? (
          <Empty title="Nothing knitted in this period" />
        ) : (
          <Lines
            label="Yarn used"
            head={["Yarn", "Taken", "In the fabric", "Waste", "Waste share"]}
            right={[1, 2, 3, 4]}
            rows={x.use.map((y) => ({ key: y.itemId, cells: [y.name, fmtQu(y.used, "kg"), fmtQu(y.made, "kg"), fmtQu(y.waste, "kg"), fmtPct(y.wasteBp, 2)] }))}
            foot={["All yarn", fmtQu(used, "kg"), fmtQu(used - waste, "kg"), fmtQu(waste, "kg"), used ? fmtPct(Math.round((waste * 10_000) / used), 2) : "–"]}
          />
        )}
      </Card>
      <Drawer open={issuing === "1"} onClose={() => setIssuing("")} width={680} title="Issue yarn to the floor" sub={unit.name}>
        {issuing === "1" && x.store && x.floor && <IssueForm fromId={x.store.id} toId={x.floor.id} fromName={x.store.name} toName={x.floor.name} onDone={() => setIssuing("")} />}
      </Drawer>
    </div>
  );
}
function IssueForm({ fromId, toId, fromName, toName, onDone }: { fromId: string; toId: string; fromName: string; toName: string; onDone: () => void }) {
  const run = useRun();
  const { today } = useMe();
  const form = useForm({ date: today, lines: [blank(0)], note: "" });
  const { v, errors } = form;
  const save = () => {
    const res = run(floorIssue, { date: v.date, fromId, toId, vehicle: "", note: v.note, lines: toLines(v.lines) }, "Yarn issued.");
    if (res.ok) onDone();
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <div className="space-y-5">
      <p className="text-[14px]">
        From <span className="font-medium">{fromName}</span> to <span className="font-medium">{toName}</span>.
      </p>
      <FDate label="Date" required max={today} {...form.f("date")} />
      <StockLines locationId={fromId} lines={v.lines} errors={errors} onChange={(lines) => form.set({ lines })} />
      <FArea label="Note" {...form.f("note")} />
      <FormError message={errors[""] ?? errors.lines} />
      <div className="flex justify-end">
        <Button variant="dark" onClick={save}>
          Issue yarn
        </Button>
      </div>
    </div>
  );
}
