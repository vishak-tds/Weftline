"use client";

import { useState } from "react";
import Link from "next/link";
import { Plus } from "lucide-react";
import { fmtDayShort, fmtMoment } from "@/engine/dates";
import { fmtPct, fmtQty, fmtQu } from "@/engine/num";
import { SETTING_STEPS, cancelBatch, coloured, isColourStep, nextStep, shadePassed, standardOf, stepsOf } from "@/domain/processing/commands";
import { BATCH_STATUS, batchRows, RESULT_NAME, type BatchRow } from "@/domain/processing/queries";
import { labToHex } from "@/domain/textile/calc";
import type { Unit } from "@/domain/schema";
import { Button, ButtonLink, Drawer } from "@/ui/kit";
import { List, type Column } from "@/ui/list";
import { EntryDrawer, Figure, NoUnit, useUnit } from "@/ui/make";
import { AreaPage } from "@/ui/page";
import { Facts, History, Lines, ReasonButton, Steps, Swatch, useParam, type Step } from "@/ui/parts";
import { useCan, useMe, useQuery, useRun } from "@/ui/provider";
import { Status, statusOptions, statusText } from "@/ui/status";
import { FinishForm, PlanForm, ShadeForm, StageForm, StartForm } from "./forms";

export default function BatchesPage() {
  const u = useUnit("processing");
  return (
    <AreaPage area="processing" title="Process batches" sub="Each batch card follows grey cloth through pretreatment, dyeing or printing and finishing, with the recipe, the shade checks and the rolls made." access={{ module: "processing" }}>
      {u ? <Batches unit={u.unit} mine={u.mine} /> : <NoUnit dept="processing" />}
    </AreaPage>
  );
}

function Batches({ unit, mine }: { unit: Unit; mine: boolean }) {
  const can = useCan();
  const { tenant } = useMe();
  const [id, setId] = useParam("id");
  const [adding, setAdding] = useParam("new");
  const [editing, setEditing] = useState("");
  const rows = useQuery((r) => batchRows(r, unit.id), [unit.id, tenant.id]);
  const columns: Column<BatchRow>[] = [
    { key: "number", label: "Batch", value: (x) => x.b.number },
    { key: "item", label: "Quality", value: (x) => x.item?.name ?? "" },
    {
      key: "shade",
      label: "Shade",
      value: (x) => x.shade?.name ?? "Bleached",
      cell: (x) =>
        x.shade ? (
          <span className="inline-flex items-center gap-2">
            <Swatch hex={x.shade.hex} /> {x.shade.name}
          </span>
        ) : (
          <span className="text-muted">No shade, bleached</span>
        ),
    },
    { key: "machine", label: "Machine", value: (x) => x.machine?.code ?? "", wideOnly: true },
    { key: "qty", label: "Grey", right: true, value: (x) => x.b.qty, cell: (x) => fmtQu(x.b.qty, x.uom) },
    { key: "waits", label: "Waiting for", value: (x) => x.waits, roomy: true },
    { key: "status", label: "Status", value: (x) => statusText("batch", x.b.status), cell: (x) => <Status of="batch" value={x.b.status} /> },
  ];
  const open = rows.find((x) => x.b.id === id);
  const edit = rows.find((x) => x.b.id === editing);
  return (
    <>
      <List
        rows={rows}
        columns={columns}
        rowKey={(x) => x.b.id}
        rowLabel={(x) => x.b.number}
        onOpen={(x) => setId(x.b.id)}
        searchHint="Search batches, quality or shade"
        filters={[
          { key: "status", label: "Status", options: statusOptions("batch"), test: (x, v) => x.b.status === v },
          { key: "kind", label: "Cloth", options: [{ value: "m", label: "Woven, metres" }, { value: "kg", label: "Knit, kg" }], test: (x, v) => x.uom === v },
        ]}
        exportName={can("processing", "export") ? "process-batches" : undefined}
        actions={
          can("processing", "create") &&
          mine && (
            <Button variant="dark" onClick={() => setAdding("1")}>
              <Plus size={16} aria-hidden /> Plan a batch
            </Button>
          )
        }
      />
      <Drawer open={!!open} onClose={() => setId("")} width={800} title={open ? `Batch ${open.b.number}` : ""} sub={open?.item?.name}>
        {open && <One x={open} unit={unit} mine={mine} onEdit={() => (setId(""), setEditing(open.b.id))} />}
      </Drawer>
      <Drawer open={adding === "1"} onClose={() => setAdding("")} width={720} title="Plan a batch" sub={unit.name}>
        {adding === "1" && <PlanForm unit={unit} onDone={(i) => (setAdding(""), setId(i))} />}
      </Drawer>
      <Drawer open={!!edit} onClose={() => setEditing("")} width={720} title={`Change ${edit?.b.number ?? ""}`} sub={edit?.item?.name}>
        {edit && <PlanForm unit={unit} was={edit.b} onDone={(i) => (setEditing(""), setId(i))} />}
      </Drawer>
    </>
  );
}

type Doing = "" | "start" | "stage" | "shade" | "finish";
function One({ x, unit, mine, onEdit }: { x: BatchRow; unit: Unit; mine: boolean; onEdit: () => void }) {
  const can = useCan();
  const run = useRun();
  const [doing, setDoing] = useState<Doing>("");
  const [entry, setEntry] = useState("");
  const b = x.b;
  const d = useQuery(
    (r) => {
      const steps = stepsOf(r, b);
      const next = b.status === "running" ? nextStep(r, b) : undefined;
      const recipe = b.recipeId ? r.get("recipes", b.recipeId) : undefined;
      const machines = new Map(r.by("machines", "unit", unit.id).map((m) => [m.id, m.code]));
      return {
        steps: steps.map((pid, n) => ({ name: r.get("processes", pid)?.name ?? "", stage: b.stages[n], pid })),
        next,
        nextName: next ? (r.get("processes", next)?.name ?? "") : "",
        needsDose: !!next && isColourStep(r, next) && !!b.shadeId && !b.doses.some((z) => !z.add),
        // The stenter sets the shade for good, so it waits for the shade to pass; the wash-off does not.
        setting: !!next && SETTING_STEPS.includes(r.get("processes", next)?.code ?? ""),
        coloured: coloured(r, b),
        std: standardOf(r, b),
        recipe,
        route: r.get("routes", b.routeId)?.name ?? "",
        lot: r.get("lots", b.lotId)?.code ?? "",
        grey: b.grey.map((g) => ({ ...g, lot: r.get("lots", g.lotId)?.code ?? "" })),
        labels: b.pkgIds.map((p) => r.get("pkgs", p)?.code ?? ""),
        doses: b.doses.map((z) => ({ ...z, item: r.get("items", z.itemId) })),
        machines,
        prod: b.productionId ? r.get("productions", b.productionId) : undefined,
      };
    },
    [b, unit.id],
  );
  const create = mine && can("processing", "create");
  const may = mine && can("processing", "edit");
  const passed = shadePassed(b);
  const out = d.prod?.outputs[0];
  const steps: Step[] = [
    { label: "Grey taken in", state: b.status === "planned" ? "now" : b.status === "cancelled" ? "bad" : "done", note: b.grey.length ? `${fmtQu(b.qty, x.uom)}` : undefined },
    ...d.steps.map(
      (s): Step => ({
        label: s.name,
        state: s.stage ? "done" : s.pid === d.next ? "now" : "todo",
        note: s.stage ? `${fmtMoment(s.stage.at)}${s.stage.machineId ? `, ${d.machines.get(s.stage.machineId) ?? ""}` : ""}` : undefined,
      }),
    ),
    { label: "Finished", state: b.status === "done" ? "done" : b.status === "running" && !d.next ? "now" : "todo", note: out ? fmtQu(out.qty, x.item?.uom) : undefined },
  ];
  const close = () => setDoing("");
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <Status of="batch" value={b.status} />
        <span className="text-[13.5px] text-muted">{x.waits !== BATCH_STATUS[b.status] && x.waits}</span>
        <span className="flex-1" />
        {b.status === "planned" && may && (
          <>
            <Button small onClick={onEdit}>
              Change
            </Button>
            <ReasonButton small label="Cancel" title={`Cancel batch ${b.number}?`} text="No grey has been taken in. The batch stays on record as cancelled." confirm="Cancel batch" variant="bad" done="Batch cancelled." onRun={(reason) => run(cancelBatch, { id: b.id, reason })} />
          </>
        )}
        {b.status === "planned" && create && (
          <Button small variant="dark" onClick={() => setDoing("start")}>
            Take in grey
          </Button>
        )}
        {b.status === "running" && create && (
          <>
            {(d.needsDose || x.waits.startsWith("Top-up")) && (
              <ButtonLink small href={`/processing/kitchen?id=${b.id}`}>
                Dye kitchen
              </ButtonLink>
            )}
            {d.coloured && !passed && (
              <Button small variant={d.next ? "line" : "dark"} onClick={() => setDoing("shade")}>
                Shade check
              </Button>
            )}
            {d.next && (!d.coloured || passed || !d.setting) && (
              <Button small variant="dark" disabled={d.needsDose} onClick={() => setDoing("stage")}>
                {d.nextName} done
              </Button>
            )}
            {!d.next && passed && (
              <Button small variant="dark" onClick={() => setDoing("finish")}>
                Finish batch
              </Button>
            )}
          </>
        )}
        {d.prod && (
          <>
            <Button small onClick={() => setEntry(d.prod!.id)}>
              {d.prod.number}
            </Button>
            <ButtonLink small href="/processing/inspection">
              Inspection
            </ButtonLink>
          </>
        )}
      </div>
      {d.needsDose && b.status === "running" && <p className="rounded-2xl bg-well px-4 py-3 text-[13.5px]">{d.nextName} needs the recipe weighed out in the dye kitchen first.</p>}

      {doing === "start" && <Panel title="Take in grey" onClose={close}><StartForm b={b} unit={unit} onDone={close} /></Panel>}
      {doing === "stage" && d.next && <Panel title={`${d.nextName} done`} onClose={close}><StageForm b={b} processId={d.next} unit={unit} onDone={close} /></Panel>}
      {doing === "shade" && <Panel title="Shade check" onClose={close}><ShadeForm b={b} onDone={close} /></Panel>}
      {doing === "finish" && <Panel title="Finish batch" onClose={close}><FinishForm b={b} unit={unit} onDone={close} /></Panel>}

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <Figure label="Grey" value={fmtQty(b.qty)} unit={x.uom} note={`${fmtQu(b.kg, "kg")} by weight`} />
        <Figure label="Steps done" value={b.stages.length} unit={`of ${d.steps.length}`} note={fmtPct(x.bp, 0)} />
        <Figure label="Shade checks" value={b.checks.length || "–"} note={b.checks.length ? `Last ΔE ${(b.checks.at(-1)!.de / 100).toFixed(2)}` : b.shadeId ? "None yet" : "Bleached"} />
        <Figure label="Finished" value={out ? fmtQty(out.qty) : "–"} unit={out ? x.item?.uom : undefined} note={out ? `${out.pieces.length} rolls, ${fmtQu(out.kg, "kg")}` : "Not yet"} />
      </div>

      <Steps steps={steps} />

      <Facts
        rows={[
          ["Quality", x.item?.name ?? ""],
          ["Grey", x.grey?.name ?? ""],
          ["Shade", x.shade ? <span key="s" className="inline-flex items-center gap-2"><Swatch hex={x.shade.hex} /> {x.shade.code} {x.shade.name}</span> : "Bleached, no shade"],
          ["Recipe", d.recipe ? <Link key="r" className="underline underline-offset-2" href={`/processing/recipes?id=${d.recipe.id}`}>{d.recipe.number} v{d.recipe.version}</Link> : "None"],
          ["Order", x.order ? <Link key="o" className="underline underline-offset-2" href={`/orders/book/${x.order.id}`}>{x.order.buyerPo}</Link> : "For stock"],
          ["Route", d.route],
          ["Machine", x.machine ? `${x.machine.code}, ${x.machine.name}` : ""],
          ["Planned", `${fmtMoment(b.planStart)}, ${b.planHours} hours`],
          ["Finished lot", d.lot],
          ["Batch labels", d.labels.join(", ") || "Made when the grey comes in"],
        ]}
      />
      {b.note && <p className="whitespace-pre-line text-[14px]">{b.note}</p>}

      {d.grey.length > 0 && (
        <section>
          <h3 className="mb-2 text-[15px] font-medium">Grey taken in</h3>
          <Lines label="Grey taken in" head={["Lot", "Rolls", "Quantity"]} right={[1, 2]} rows={d.grey.map((g) => ({ key: g.lotId, cells: [g.lot, g.pkgIds.length || "Loose", fmtQu(g.qty, x.uom)] }))} />
        </section>
      )}
      {b.shadeId && (
        <section>
          <h3 className="mb-2 text-[15px] font-medium">Shade checks</h3>
          {b.checks.length === 0 ? (
            <p className="text-muted">{d.coloured ? "Not checked yet." : "Checked after dyeing."}</p>
          ) : (
            <Lines
              label="Shade checks"
              head={["When", "L*", "a*", "b*", "ΔE CMC", "Result"]}
              right={[1, 2, 3, 4]}
              rows={b.checks.map((c, n) => ({
                key: String(n),
                note: c.note || undefined,
                cells: [
                  <span key="w" className="inline-flex items-center gap-2"><Swatch hex={labToHex([c.lab[0] / 100, c.lab[1] / 100, c.lab[2] / 100])} /> {fmtMoment(c.at)}</span>,
                  (c.lab[0] / 100).toFixed(2),
                  (c.lab[1] / 100).toFixed(2),
                  (c.lab[2] / 100).toFixed(2),
                  (c.de / 100).toFixed(2),
                  <Status key="r" of="shade" value={c.result} />,
                ],
              }))}
            />
          )}
          {d.std && <p className="mt-2 text-[13px] text-muted">Matched to L* {(d.std[0] / 100).toFixed(2)}, a* {(d.std[1] / 100).toFixed(2)}, b* {(d.std[2] / 100).toFixed(2)}{d.recipe?.sampleId ? ", the approved lab dip" : ", the shade card"}. It passes at ΔE 1.00 or less; above 3.00 it is stripped and dyed again.</p>}
        </section>
      )}
      {d.doses.length > 0 && (
        <section>
          <h3 className="mb-2 text-[15px] font-medium">Dyes and chemicals</h3>
          <Lines label="Dyes and chemicals" head={["Item", "Weighed", "When", "For"]} right={[1]} rows={d.doses.map((z, n) => ({ key: String(n), cells: [z.item?.name ?? "", fmtQu(z.qty, z.item?.uom), fmtMoment(z.at), z.add ? RESULT_NAME.add : "Recipe"] }))} />
        </section>
      )}
      {b.finish && (
        <section>
          <h3 className="mb-2 text-[15px] font-medium">Off the stenter</h3>
          <Facts
            cols={4}
            rows={[
              ["Width", `${(b.finish.widthCm / 100).toFixed(1)} cm`],
              ["Weight", `${b.finish.gsm} gsm`],
              ["Shrinkage, length", fmtPct(b.finish.shrinkL, 1)],
              ["Shrinkage, width", fmtPct(b.finish.shrinkW, 1)],
            ]}
          />
          {d.prod && <p className="mt-2 text-[13px] text-muted">Finished on {fmtDayShort(d.prod.date)}, shift {d.prod.shift}. Grey in by weight: {fmtQu(d.prod.inputs.filter((i) => !i.extra).reduce((a, i) => a + (i.kg ?? i.qty), 0), "kg")}; finished: {fmtQu(out?.kg ?? 0, "kg")}.</p>}
        </section>
      )}
      <History id={b.id} />
      <EntryDrawer id={entry} onClose={() => setEntry("")} />
    </div>
  );
}
function Panel({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <section className="space-y-4 rounded-[20px] border border-line p-4" aria-label={title}>
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-[15px] font-medium">{title}</h3>
        <Button small variant="ghost" onClick={onClose}>
          Close
        </Button>
      </div>
      {children}
    </section>
  );
}
