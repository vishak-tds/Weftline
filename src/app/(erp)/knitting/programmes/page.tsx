"use client";

import { useState } from "react";
import Link from "next/link";
import { Plus, Trash2 } from "lucide-react";
import { addDays, fmtDay, fmtDayShort } from "@/engine/dates";
import { fmtPct, fmtQty, fmtQu, milli, percentOf, type Milli } from "@/engine/num";
import { EFF_FLOOR } from "@/domain/daily";
import { moveKnitRun, saveKnitRun, setKnitMachines } from "@/domain/knitting/commands";
import { couldMake, knitDoffs, programmeRows, type ProgrammeRow } from "@/domain/knitting/queries";
import { findPlace } from "@/domain/org/places";
import { freeHere } from "@/domain/production/post";
import { countOf, isKnit } from "@/domain/weaving/calc";
import type { Item, KnitRun, Machine, Unit } from "@/domain/schema";
import { programmeDoc } from "@/outputs/make";
import { Button, ButtonLink, Drawer, Modal, Round, cx } from "@/ui/kit";
import { FArea, FDate, FNum, FPick, useForm } from "@/ui/fields";
import { NumInput } from "@/ui/form";
import { List, type Column } from "@/ui/list";
import { EntryDrawer, Figure, NoUnit, useUnit } from "@/ui/make";
import { useOptions } from "@/ui/options";
import { AreaPage } from "@/ui/page";
import { Facts, FormError, History, Lines, PdfButton, Picker, useParam } from "@/ui/parts";
import { useCan, useMe, useQuery, useRun } from "@/ui/provider";
import { Status, statusOptions, statusText } from "@/ui/status";

export default function ProgrammesPage() {
  const u = useUnit("knitting");
  return (
    <AreaPage area="knitting" title="Knit programmes" sub="What to knit, on which machines, with which yarn, and by when." access={{ module: "knitting" }}>
      {u ? <Programmes unit={u.unit} mine={u.mine} /> : <NoUnit dept="knitting" />}
    </AreaPage>
  );
}
function Programmes({ unit, mine }: { unit: Unit; mine: boolean }) {
  const can = useCan();
  const { today, tenant } = useMe();
  const [id, setId] = useParam("id");
  const [adding, setAdding] = useParam("new");
  const [editing, setEditing] = useState("");
  const rows = useQuery((r) => programmeRows(r, tenant.id, today).filter((p) => p.run.unitId === unit.id), [tenant.id, today, unit.id]);
  const columns: Column<ProgrammeRow>[] = [
    { key: "number", label: "Programme", value: (x) => x.run.number },
    { key: "item", label: "Fabric", value: (x) => x.item?.name ?? "" },
    { key: "order", label: "Order", value: (x) => x.order?.buyerPo ?? "", cell: (x) => x.order?.buyerPo ?? "For stock", wideOnly: true, roomy: true },
    { key: "machines", label: "Machines", right: true, value: (x) => x.machines.length, wideOnly: true },
    { key: "qty", label: "Knitted", right: true, value: (x) => x.doneBp, cell: (x) => `${fmtQty(x.done)} of ${fmtQu(x.run.qty, "kg")}` },
    { key: "due", label: "Due", value: (x) => x.run.dueOn, cell: (x) => (x.late ? <span className="font-medium text-bad-ink">{fmtDayShort(x.run.dueOn)}, late</span> : fmtDayShort(x.run.dueOn)) },
    { key: "status", label: "Status", value: (x) => statusText("knitrun", x.run.status), cell: (x) => <Status of="knitrun" value={x.run.status} /> },
  ];
  const open = rows.find((x) => x.run.id === id);
  const edit = rows.find((x) => x.run.id === editing);
  return (
    <>
      <List
        rows={rows}
        columns={columns}
        rowKey={(x) => x.run.id}
        rowLabel={(x) => x.run.number}
        onOpen={(x) => setId(x.run.id)}
        searchHint="Search programmes or fabric"
        filters={[
          { key: "status", label: "Status", options: statusOptions("knitrun"), test: (x, v) => x.run.status === v },
          { key: "late", label: "Due", options: [{ value: "late", label: "Late" }], test: (x) => x.late },
        ]}
        exportName={can("knitting", "export") ? "knit-programmes" : undefined}
        actions={
          can("knitting", "create") &&
          mine && (
            <Button variant="dark" onClick={() => setAdding("1")}>
              <Plus size={16} aria-hidden /> New programme
            </Button>
          )
        }
      />
      <Drawer open={!!open} onClose={() => setId("")} width={760} title={open?.run.number ?? ""} sub={open?.item?.name}>
        {open && <One x={open} unit={unit} mine={mine} onEdit={() => (setId(""), setEditing(open.run.id))} />}
      </Drawer>
      <Drawer open={adding === "1"} onClose={() => setAdding("")} width={720} title="New programme" sub={unit.name}>
        {adding === "1" && <Form unit={unit} onDone={(i) => (setAdding(""), setId(i))} />}
      </Drawer>
      <Drawer open={!!edit} onClose={() => setEditing("")} width={720} title={`Change ${edit?.run.number ?? ""}`} sub={edit?.item?.name}>
        {edit && <Form unit={unit} was={edit.run} onDone={(i) => (setEditing(""), setId(i))} />}
      </Drawer>
    </>
  );
}

function One({ x, unit, mine, onEdit }: { x: ProgrammeRow; unit: Unit; mine: boolean; onEdit: () => void }) {
  const can = useCan();
  const run = useRun();
  const [entry, setEntry] = useState("");
  const [asking, setAsking] = useState<"" | "done" | "cancelled">("");
  const [moving, setMoving] = useState(false);
  const [error, setError] = useState<string>();
  const d = useQuery(
    (r) => ({
      lot: r.get("lots", x.run.lotId)?.code ?? "",
      yarns: x.run.yarns.map((y) => ({ ...y, item: r.get("items", y.itemId) })),
      doffs: knitDoffs(r, x.run.id).sort((a, b) => (a.number < b.number ? 1 : -1)),
    }),
    [x.run],
  );
  const may = mine && can("knitting", "edit");
  const left = Math.max(0, x.run.qty - x.done);
  const move = (to: "running" | "done" | "cancelled") => {
    const res = run(moveKnitRun, { id: x.run.id, to }, to === "running" ? `${x.run.number} started.` : to === "done" ? `${x.run.number} finished.` : `${x.run.number} cancelled.`);
    if (res.ok) setAsking("");
    else setError(res.message);
  };
  const open = x.run.status === "planned" || x.run.status === "running";
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <Status of="knitrun" value={x.run.status} />
        {x.late && <span className="text-[13.5px] font-medium text-bad-ink">Behind the due date</span>}
        <span className="flex-1" />
        <PdfButton small label="Programme sheet" make={(r) => programmeDoc(r, x.run.id)} />
        {x.run.status === "running" && mine && can("knitting", "create") && (
          <ButtonLink small href={`/knitting/rolls?new=${x.run.id}`}>
            Knit rolls
          </ButtonLink>
        )}
        {x.run.status === "planned" && may && (
          <>
            <Button small onClick={onEdit}>
              Change
            </Button>
            <Button small onClick={() => setAsking("cancelled")}>
              Cancel
            </Button>
            <Button small variant="dark" onClick={() => move("running")}>
              Start
            </Button>
          </>
        )}
        {x.run.status === "running" && may && (
          <Button small variant="dark" onClick={() => setAsking("done")}>
            Finish
          </Button>
        )}
      </div>
      <FormError message={error} />
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <Figure label="Knitted" value={fmtQty(x.done)} unit={`of ${fmtQty(x.run.qty)} kg`} note={fmtPct(x.doneBp, 0)} />
        <Figure label="Rolls" value={x.rolls} note={`${fmtQu(x.waste, "kg")} waste`} />
        <Figure label="A day" value={x.perDay ? fmtQty(x.perDay) : "–"} unit={x.perDay ? "kg" : undefined} note="Last three days" />
        <Figure label="Finishes" value={x.finishOn ? fmtDayShort(x.finishOn) : "–"} note={`Due ${fmtDayShort(x.run.dueOn)}`} />
      </div>
      <Facts
        rows={[
          ["Order", x.order ? <Link key="o" className="underline underline-offset-2" href={`/orders/book/${x.order.id}`}>{x.order.buyerPo}</Link> : "For stock"],
          ["Lot", d.lot],
          ["Loop length", `${x.run.loopMm} mm`],
          ["Finished weight", `${x.run.gsm} gsm`],
          ["Roll weight", fmtQu(x.run.rollKg, "kg")],
          ["Planned on", fmtDay(x.run.date)],
        ]}
      />
      {x.run.note && <p className="text-[14px]">{x.run.note}</p>}
      <section>
        <h3 className="mb-2 text-[15px] font-medium">Yarn</h3>
        <Lines label="Yarn" head={["Yarn", "Share", "For the programme", "Still to knit"]} right={[1, 2, 3]} rows={d.yarns.map((y) => ({ key: y.itemId, note: y.item?.code, cells: [y.item?.name, fmtPct(y.shareBp, 0), fmtQu(percentOf(x.run.qty, y.shareBp), "kg"), open ? fmtQu(percentOf(left, y.shareBp), "kg") : "–"] }))} />
      </section>
      <section>
        <div className="mb-2 flex items-center justify-between gap-3">
          <h3 className="text-[15px] font-medium">Machines</h3>
          {open && may && !moving && (
            <Button small onClick={() => setMoving(true)}>
              Change machines
            </Button>
          )}
        </div>
        {moving ? (
          <MachineMove run={x.run} unit={unit} onDone={() => setMoving(false)} />
        ) : x.machines.length === 0 ? (
          <p className="text-muted">No machine chosen yet. A programme needs one before it starts.</p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {x.machines.map((m) => (
              <li key={m.id}>
                <Link href={`/knitting/machines?id=${m.id}`} className="block rounded-full border border-line px-3 py-1.5 text-[13.5px] hover:border-mid">
                  <span className="font-medium">{m.code}</span> <span className="text-muted">{m.type}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section>
        <h3 className="mb-2 text-[15px] font-medium">Rolls knitted</h3>
        {d.doffs.length === 0 ? (
          <p className="text-muted">Nothing knitted yet.</p>
        ) : (
          <Lines label="Rolls knitted" head={["Entry", "Shift", "Rolls", "Fabric"]} right={[2, 3]} onRow={setEntry} rows={d.doffs.slice(0, 30).map((p) => ({ key: p.id, cells: [p.number, `${fmtDayShort(p.date)}, ${p.shift}`, p.outputs.reduce((a, o) => a + o.pieces.length, 0) || "No labels", fmtQu(p.outputs.reduce((a, o) => a + o.qty, 0), "kg")] }))} />
        )}
      </section>
      <History id={x.run.id} />
      <EntryDrawer id={entry} onClose={() => setEntry("")} />
      <Modal
        open={!!asking}
        onClose={() => setAsking("")}
        title={asking === "done" ? `Finish ${x.run.number}?` : `Cancel ${x.run.number}?`}
        footer={
          <>
            <Button onClick={() => setAsking("")}>Keep it</Button>
            <Button variant={asking === "done" ? "dark" : "bad"} onClick={() => asking && move(asking)}>
              {asking === "done" ? "Finish programme" : "Cancel programme"}
            </Button>
          </>
        }
      >
        <p>{asking === "done" ? `${fmtQu(x.done, "kg")} of ${fmtQu(x.run.qty, "kg")} is knitted. Its machines become free for the next programme.` : "Nothing has been knitted on it. The programme stays on record as cancelled."}</p>
      </Modal>
    </div>
  );
}

/* ---------- machines ---------- */
/** Which kind of machine knits a structure. */
const KIND: Record<string, string> = { "Single jersey": "Single jersey", Pique: "Single jersey", Interlock: "Interlock", "Rib 1x1": "Interlock", Fleece: "Fleece" };
interface Choice {
  m: Machine;
  on?: string;
  fits: boolean;
}
function useChoices(unit: Unit, runId: string, item?: Item): Choice[] {
  return useQuery(
    (r) => {
      const running = r.by("knitRuns", "status", "running");
      const want = KIND[String(item?.attrs.structure ?? "")] ?? "";
      return r
        .by("machines", "unit", unit.id)
        .filter((m) => m.active && m.dept === "knitting")
        .map((m) => ({ m, on: running.find((x) => x.id !== runId && x.machineIds.includes(m.id))?.number, fits: !want || m.type === want }))
        .sort((a, b) => Number(b.fits) - Number(a.fits) || Number(!!a.on) - Number(!!b.on) || (a.m.code < b.m.code ? -1 : 1));
    },
    [unit.id, runId, item?.id],
  );
}
function MachineGrid({ choices, value, onChange, error }: { choices: Choice[]; value: string[]; onChange: (ids: string[]) => void; error?: string }) {
  return (
    <fieldset>
      <legend className="mb-2 text-[13px] font-medium">Machines</legend>
      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
        {choices.map((c) => {
          const on = value.includes(c.m.id);
          return (
            <li key={c.m.id}>
              <label className={cx("flex cursor-pointer items-start gap-2 rounded-2xl border px-3 py-2", on ? "border-ink bg-well" : "border-line", c.on && "cursor-not-allowed opacity-60")}>
                <input type="checkbox" className="mt-0.5 size-4 accent-[var(--deep)]" checked={on} disabled={!!c.on} onChange={(e) => onChange(e.target.checked ? [...value, c.m.id] : value.filter((v) => v !== c.m.id))} />
                <span className="min-w-0">
                  <span className="block text-[13.5px] font-medium">{c.m.code}</span>
                  <span className="block truncate text-[12px] text-muted">{c.on ? `On ${c.on}` : c.m.status !== "running" ? `${c.m.type}, ${c.m.status === "maintenance" ? "in maintenance" : "stopped"}` : c.fits ? c.m.type : `${c.m.type}, other kind`}</span>
                </span>
              </label>
            </li>
          );
        })}
      </ul>
      {error && <p className="mt-2 text-[13px] text-bad-ink">{error}</p>}
    </fieldset>
  );
}
function MachineMove({ run: x, unit, onDone }: { run: KnitRun; unit: Unit; onDone: () => void }) {
  const run = useRun();
  const item = useQuery((r) => r.get("items", x.itemId), [x.itemId]);
  const choices = useChoices(unit, x.id, item);
  const [ids, setIds] = useState(x.machineIds);
  const [error, setError] = useState<string>();
  const save = () => {
    const res = run(setKnitMachines, { id: x.id, machineIds: ids }, "Machines changed.");
    if (res.ok) onDone();
    else setError(res.fields.machineIds ?? res.message);
  };
  return (
    <div className="space-y-4 rounded-[20px] border border-line p-4">
      <MachineGrid choices={choices} value={ids} onChange={setIds} error={error} />
      <div className="flex justify-end gap-2">
        <Button small onClick={onDone}>
          Keep as it was
        </Button>
        <Button small variant="dark" onClick={save}>
          Save machines
        </Button>
      </div>
    </div>
  );
}

/* ---------- form ---------- */
interface YarnLine {
  key: number;
  itemId: string;
  shareBp?: number;
}
function Form({ unit, was, onDone }: { unit: Unit; was?: KnitRun; onDone: (id: string) => void }) {
  const run = useRun();
  const { today } = useMe();
  const o = useOptions();
  const k = useQuery(
    (r) => {
      const floor = findPlace(r, unit.id, "floor");
      const store = findPlace(r, unit.id, "yarn");
      const yarns = r
        .by("items", "kind", "yarn")
        .filter((y) => y.active)
        .map((y) => ({ y, free: (floor ? freeHere(r, y.id, floor.id) : 0) + (store ? freeHere(r, y.id, store.id) : 0) }))
        .sort((a, b) => Number(b.y.attrs.use === "Knitting") - Number(a.y.attrs.use === "Knitting") || b.free - a.free);
      return { fabrics: r.by("items", "kind", "grey").filter((i) => i.active && isKnit(i)), yarns, items: Object.fromEntries(r.by("items", "kind", "yarn").map((y) => [y.id, y])) };
    },
    [unit.id],
  );
  const form = useForm({
    itemId: was?.itemId ?? "",
    orderId: was?.orderId ?? "",
    qty: was?.qty as Milli | undefined,
    rollKg: (was?.rollKg ?? milli(24)) as Milli | undefined,
    loopMm: was?.loopMm,
    gsm: was?.gsm,
    yarns: (was?.yarns ?? [{ itemId: "", shareBp: 10_000 }]).map((y, n): YarnLine => ({ key: n, ...y })),
    machineIds: was?.machineIds ?? [],
    dueOn: was?.dueOn ?? addDays(today, 10),
    note: was?.note ?? "",
  });
  const { v, errors } = form;
  const item = k.fabrics.find((i) => i.id === v.itemId);
  const choices = useChoices(unit, was?.id ?? "", item);
  const pickFabric = (id: string) => {
    const it = k.fabrics.find((i) => i.id === id);
    if (!it) return form.set({ itemId: id });
    const ne = Number(it.attrs.weftNe ?? 0);
    const yarn = k.yarns.find((y) => Math.abs(countOf(y.y) - ne) <= ne * 0.05)?.y;
    const want = KIND[String(it.attrs.structure ?? "")];
    form.set({
      itemId: id,
      loopMm: Number(it.attrs.loopMm) || v.loopMm,
      gsm: Number(it.attrs.gsmKnit) || v.gsm,
      yarns: yarn && v.yarns.every((y) => !y.itemId) ? [{ key: 0, itemId: yarn.id, shareBp: 10_000 }] : v.yarns,
      machineIds: v.machineIds.filter((m) => choices.find((c) => c.m.id === m)?.m.type === want),
    });
  };
  const putYarn = (key: number, p: Partial<YarnLine>) => form.set({ yarns: v.yarns.map((y) => (y.key === key ? { ...y, ...p } : y)) });
  const shareSum = v.yarns.reduce((a, y) => a + (y.shareBp ?? 0), 0);
  const first = k.items[v.yarns[0]?.itemId ?? ""];
  const perDay = v.loopMm ? v.machineIds.reduce((a, id) => a + percentOf(couldMake(choices.find((c) => c.m.id === id)!.m, { loopMm: v.loopMm! }, first), EFF_FLOOR.knitting), 0) : 0;
  const days = perDay && v.qty ? Math.ceil(v.qty / perDay) : 0;
  const ends = days ? addDays(today, days) : "";
  const save = () => {
    const res = run(
      saveKnitRun,
      { id: was?.id ?? "", date: was?.date ?? today, unitId: unit.id, itemId: v.itemId, orderId: v.orderId, qty: v.qty ?? 0, rollKg: v.rollKg ?? 0, loopMm: v.loopMm ?? 0, gsm: v.gsm ?? 0, yarns: v.yarns.filter((y) => y.itemId || y.shareBp).map((y) => ({ itemId: y.itemId, shareBp: y.shareBp ?? 0 })), machineIds: v.machineIds, dueOn: v.dueOn, note: v.note },
      was ? "Programme changed." : "Programme planned.",
    );
    if (res.ok) onDone(res.out.id);
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <div className="space-y-5">
      <FPick label="Fabric" required options={k.fabrics.map((i) => ({ value: i.id, label: i.name, note: String(i.attrs.structure ?? "") }))} value={v.itemId} onChange={pickFabric} error={errors.itemId} />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FPick label="Order" clearable placeholder="For stock" options={o.openOrders} {...form.f("orderId")} />
        <FDate label="Due" required min={today} {...form.f("dueOn")} />
      </div>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <FNum label="Quantity" required scale={1000} dp={1} unit="kg" {...form.f("qty")} />
        <FNum label="Roll weight" required scale={1000} dp={1} unit="kg" {...form.f("rollKg")} />
        <FNum label="Loop length" required dp={2} unit="mm" {...form.f("loopMm")} />
        <FNum label="Finished weight" required dp={0} unit="gsm" {...form.f("gsm")} />
      </div>
      <fieldset>
        <legend className="mb-2 text-[13px] font-medium">Yarn</legend>
        <div className="space-y-2">
          {v.yarns.map((y, n) => (
            <div key={y.key} className="grid grid-cols-[minmax(0,1fr)_110px_auto] gap-2">
              <Picker label={`Yarn ${n + 1}`} value={y.itemId} options={k.yarns.filter((x) => x.y.id === y.itemId || !v.yarns.some((z) => z.itemId === x.y.id)).map((x) => ({ value: x.y.id, label: x.y.name, note: `${fmtQu(x.free, "kg")} free` }))} onChange={(itemId) => putYarn(y.key, { itemId })} aria-invalid={errors[`yarns.${n}.itemId`] ? true : undefined} />
              <NumInput aria-label={`Share of yarn ${n + 1}`} scale={100} dp={2} unit="%" value={y.shareBp} onChange={(shareBp) => putYarn(y.key, { shareBp })} />
              <Round label={`Remove yarn ${n + 1}`} disabled={v.yarns.length === 1} onClick={() => form.set({ yarns: v.yarns.filter((z) => z.key !== y.key) })}>
                <Trash2 size={15} />
              </Round>
            </div>
          ))}
        </div>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <Button small onClick={() => form.set({ yarns: [...v.yarns, { key: Math.max(...v.yarns.map((y) => y.key)) + 1, itemId: "", shareBp: Math.max(0, 10_000 - shareSum) }] })}>
            <Plus size={15} aria-hidden /> Add a yarn
          </Button>
          <span className={cx("text-[13px]", shareSum === 10_000 ? "text-muted" : "font-medium text-bad-ink")}>Shares add up to {fmtPct(shareSum, 0)}</span>
        </div>
        {(errors.yarns || errors["yarns.0.itemId"]) && <p className="mt-2 text-[13px] text-bad-ink">{errors.yarns ?? errors["yarns.0.itemId"]}</p>}
      </fieldset>
      <MachineGrid choices={choices} value={v.machineIds} onChange={(machineIds) => form.set({ machineIds })} error={errors.machineIds} />
      <p className="rounded-2xl bg-well px-4 py-3 text-[13.5px]">
        {days ? (
          <>
            At {fmtPct(EFF_FLOOR.knitting, 0)} of full speed these machines knit about {fmtQu(perDay, "kg")} a day, so this takes {days} {days === 1 ? "day" : "days"} and ends around {fmtDay(ends)}.
            {ends > v.dueOn && <span className="font-medium text-bad-ink"> That is after the due date.</span>}
          </>
        ) : (
          "Choose machines, a yarn, the loop length and the quantity to see how long it takes."
        )}
      </p>
      <FArea label="Note" {...form.f("note")} />
      <FormError message={form.errors[""]} />
      <div className="flex justify-end">
        <Button variant="dark" onClick={save}>
          {was ? "Save changes" : "Plan programme"}
        </Button>
      </div>
    </div>
  );
}
